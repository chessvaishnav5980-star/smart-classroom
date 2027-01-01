"""Smart Classroom - Face + Fingerprint Attendance (Flask backend)."""
import base64, csv, gzip, hashlib, hmac, io, json, os, re, secrets, threading, time
from collections import deque
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from flask import Flask, Response, jsonify, request, send_from_directory, session

from bridge import ArduinoBridge
from storage import SID_RE, make_store
from vision import FaceEngine, decode, largest_face, detect_exam_faces, exam_detector_status

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.environ.get("APP_DATA_DIR", ROOT)  # point at a persistent disk if you have one
CFG_FILE = os.path.join(ROOT, "config.json")
DEFAULT_CFG = {"arduino_port": "", "baud_rate": 9600, "face_threshold": 65, "servo_open_seconds": 3,
               "max_students": 127, "timezone": "Asia/Kolkata", "late_after": ""}
cfg = dict(DEFAULT_CFG)
if os.path.exists(CFG_FILE):
    with open(CFG_FILE, encoding="utf-8") as f:
        cfg.update(json.load(f))
# Environment variables override config.json (handy on Render)
cfg["arduino_port"] = os.environ.get("ARDUINO_PORT", cfg["arduino_port"])
cfg["timezone"] = os.environ.get("APP_TZ", cfg["timezone"])
cfg["face_threshold"] = float(os.environ.get("FACE_THRESHOLD", cfg["face_threshold"]))
cfg["late_after"] = os.environ.get("LATE_AFTER", cfg.get("late_after", ""))
if not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", str(cfg["late_after"])):
    cfg["late_after"] = ""  # "HH:MM" (24h) or empty to disable the Late status
PASSWORD = os.environ.get("APP_PASSWORD", "")
# A public website holds student faces: refuse to serve data until a password is set.
LOCKED = bool(os.environ.get("RENDER")) and not PASSWORD
TZ = ZoneInfo(cfg["timezone"])

app = Flask(__name__, static_folder="static", static_url_path="")
app.config["MAX_CONTENT_LENGTH"] = 25 * 1024 * 1024
secret_file = os.path.join(DATA_DIR, "data", ".secret")
if os.environ.get("SECRET_KEY"):
    app.secret_key = os.environ["SECRET_KEY"]
else:
    os.makedirs(os.path.dirname(secret_file), exist_ok=True)
    if not os.path.exists(secret_file):
        with open(secret_file, "w") as f:
            f.write(secrets.token_hex(32))
    app.secret_key = open(secret_file).read().strip()
app.config.update(SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE="Lax",
                  SESSION_COOKIE_SECURE=bool(os.environ.get("RENDER")))

store = make_store(DATA_DIR)
engine = FaceEngine(store, cfg["face_threshold"])
events, ev_lock, ev_counter = deque(maxlen=200), threading.Lock(), [0]
state = {"last_match": None, "booted": False, "open": True, "notice": ""}
mark_lock = threading.Lock()
streak = {}  # student_id -> (count, last_ts) ; need 2 consecutive face hits


def now():
    return datetime.now(TZ)


def today():
    return now().strftime("%Y-%m-%d")


def log(msg, kind="info"):
    with ev_lock:
        ev_counter[0] += 1
        events.appendleft({"id": ev_counter[0], "time": now().strftime("%H:%M:%S"), "kind": kind, "msg": str(msg)})


# ---- small in-memory caches so polling and per-frame checks never hit the database
_cache = {"stu": None, "stu_t": 0.0, "day": None, "att": {}, "att_t": 0.0}
_clock = threading.Lock()


def students():
    with _clock:
        if _cache["stu"] is None or time.time() - _cache["stu_t"] > 30:
            _cache["stu"], _cache["stu_t"] = store.students(), time.time()
        return _cache["stu"]


def students_changed():
    with _clock:
        _cache["stu"] = None


def present_today():
    """{student_id: 'Present'|'Late'} for today, refreshed from storage at most every 20 s."""
    d = today()
    with _clock:
        if _cache["day"] != d or time.time() - _cache["att_t"] > 20:
            _cache["att"] = {r["Student ID"]: r.get("Status") or "Present" for r in store.att_list(d)}
            _cache["day"], _cache["att_t"] = d, time.time()
        return _cache["att"]


def find_student(sid):
    return next((s for s in students() if s["student_id"] == sid), None)


def fp_student(fid):
    return next((s for s in students() if int(s.get("fingerprint_id") or 0) == int(fid)), None)


def mark_present(student, method, silent_dup=True):
    """Record attendance once per day, then ask the Arduino to open the chair servo."""
    if not state["open"] and method != "Manual":
        return {"marked": False, "already": False, "closed": True}
    with mark_lock:
        if student["student_id"] in present_today():
            return {"marked": False, "already": True}
        t = now()
        late = bool(cfg["late_after"]) and t.strftime("%H:%M") > cfg["late_after"]
        row = {"Date": t.strftime("%Y-%m-%d"), "Time": t.strftime("%H:%M:%S"), "Student ID": student["student_id"],
               "Student Name": student["name"], "Method": method, "Fingerprint ID": student.get("fingerprint_id", ""),
               "Servo": student["servo"], "Status": "Late" if late else "Present"}
        if not store.att_add(row["Date"], row):
            present_today()[student["student_id"]] = "Present"
            return {"marked": False, "already": True}
        present_today()[student["student_id"]] = row["Status"]
    ok, msg = bridge.send(f"SERVO:{int(student['servo'])}")
    state["last_match"] = {"name": student["name"], "student_id": student["student_id"], "method": method,
                           "time": row["Time"], "servo": student["servo"], "servo_sent": ok, "status": row["Status"]}
    log(f'{student["name"]} marked {row["Status"].lower()} by {method} - servo {student["servo"]}', "match")
    return {"marked": True, "already": False, "servo": int(student["servo"]), "servo_sent": ok,
            "last_match": state["last_match"]}


def on_arduino_line(line):
    log("Arduino: " + line, "arduino")
    if line.startswith("MATCH:"):
        try:
            s = fp_student(int(line.split(":")[1]))
            if s:
                mark_present(s, "Fingerprint")
            else:
                log("Unassigned fingerprint template " + line.split(":")[1], "warn")
        except Exception as e:
            log("Fingerprint event error: " + str(e), "warn")


bridge = ArduinoBridge(cfg["arduino_port"], cfg["baud_rate"], on_arduino_line)


def boot():
    try:
        if hasattr(store, "sync_faces"):
            n = store.sync_faces()
            log(f"Synced {n} face image(s) from Supabase Storage")
        ok, msg = engine.train()
        log(msg)
    except Exception as e:
        log("Startup warning: " + str(e), "warn")
    state["booted"] = True


threading.Thread(target=boot, daemon=True).start()


# ---------------------------------------------------------------- response headers + gzip
COMPRESSIBLE = {"application/json", "text/html", "text/css", "text/javascript", "application/javascript",
                "image/svg+xml", "application/manifest+json", "text/csv"}


@app.after_request
def finish(resp):
    p = request.path
    if p.startswith("/api/"):
        resp.headers["Cache-Control"] = "no-store"
    elif p.startswith("/img/"):
        resp.headers["Cache-Control"] = "public, max-age=86400"
    else:
        resp.headers.setdefault("Cache-Control", "no-cache")  # revalidate with ETag, so deploys show up at once
    if p.endswith((".js", ".css")) and not p.startswith("/api/") and "vendor" not in p:
        resp.headers["Cache-Control"] = "public, max-age=300, must-revalidate"
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("Referrer-Policy", "same-origin")
    resp.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    resp.headers.setdefault("Permissions-Policy", "camera=(self), microphone=(self), serial=(self)")
    if p.startswith("/vendor/"):
        resp.headers["Cache-Control"] = "public, max-age=604800"
    if (resp.status_code == 200 and resp.mimetype in COMPRESSIBLE and "gzip" in request.headers.get("Accept-Encoding", "")
            and "Content-Encoding" not in resp.headers):
        resp.direct_passthrough = False
        data = resp.get_data()
        if len(data) > 600:
            resp.set_data(gzip.compress(data, 5))
            resp.headers["Content-Encoding"] = "gzip"
            resp.headers["Vary"] = "Accept-Encoding"
    return resp


# ---------------------------------------------------------------- auth
@app.before_request
def guard():
    if not request.path.startswith("/api/"):
        return
    if request.path in ("/api/health", "/api/login", "/api/session"):
        return
    if LOCKED:
        return jsonify(error="Setup needed: add the APP_PASSWORD environment variable in Render, then redeploy.", setup=True), 503
    if not PASSWORD:
        return
    if not session.get("ok"):
        return jsonify(error="Login required", login=True), 401
    if session.get("role") in ("student", "parent"):
        if not (request.path.startswith("/api/me/") or request.path == "/api/logout" or request.path.startswith("/api/exam/evidence/")):
            return jsonify(error="Not allowed for this account"), 403


fails = {}  # ip -> [count, first_failure_time]


@app.post("/api/login")
def login():
    ip = request.headers.get("X-Forwarded-For", request.remote_addr or "?").split(",")[0].strip()
    n, t0 = fails.get(ip, (0, 0))
    if n >= 5 and time.time() - t0 < 300:
        return jsonify(error="Too many attempts. Try again in a few minutes."), 429
    d = request.get_json(silent=True) or {}
    pw, code = str(d.get("password", "")), str(d.get("code", "")).strip().upper()
    if code and code != "HEAD":
        try:
            acct = accounts().get(code)
        except Exception:
            return jsonify(error="Accounts are temporarily unavailable. Try again."), 503
        if not acct or not check_pw(pw, acct.get("pw", "")):
            fails[ip] = (n + 1, t0 if n and time.time() - t0 < 300 else time.time())
            time.sleep(0.6)
            return jsonify(error="Wrong code or password"), 403
        fails.pop(ip, None)
        session.clear()
        session.permanent = True
        session.update(ok=True, role=acct["role"], code=code, name=acct.get("name", code))
        return jsonify(ok=True, role=acct["role"], name=acct.get("name", code))
    if PASSWORD and not secrets.compare_digest(pw, PASSWORD):
        fails[ip] = (n + 1, t0 if n and time.time() - t0 < 300 else time.time())
        time.sleep(0.6)
        return jsonify(error="Wrong password"), 403
    fails.pop(ip, None)
    session.clear()
    session.update(ok=True, role="head", code="HEAD", name="Head")
    return jsonify(ok=True, role="head", name="Head")


@app.post("/api/logout")
def logout():
    session.clear()
    return jsonify(ok=True)


@app.get("/api/session")
def sess():
    ok = (not PASSWORD and not LOCKED) or bool(session.get("ok"))
    return jsonify(auth_required=bool(PASSWORD), logged_in=ok, setup_required=LOCKED,
                   role=session.get("role", "head") if ok else None, name=session.get("name", ""), code=session.get("code", ""))


@app.get("/api/health")
def health():
    return jsonify(ok=True, storage=store.kind, ready=state["booted"], model=engine.model is not None)


# ---------------------------------------------------------------- state
def build_students():
    present = present_today()
    return [{**s, "faces": store.face_count(s["student_id"]), "today": present.get(s["student_id"], "Absent")}
            for s in students()], present


@app.get("/api/state")
def get_state():
    studs, present = build_students()
    return jsonify(
        students=studs,
        stats={"registered": len(studs), "present": len(present), "late": sum(1 for v in present.values() if v == "Late"),
               "absent": max(0, len(studs) - len(present)),
               "with_face": sum(1 for s in studs if s["faces"]), "with_finger": sum(1 for s in studs if s.get("fingerprint_id"))},
        last_match=state["last_match"], events=list(events)[:40],
        device={"port": cfg["arduino_port"], "configured": bridge.configured, "connected": bridge.connected,
                "error": bridge.error, "ports": [] if os.environ.get("RENDER") else bridge.ports()},
        model=engine.note, storage=store.kind, today=today(), timezone=cfg["timezone"],
        threshold=cfg["face_threshold"], late_after=cfg["late_after"], open=state["open"], notice=state["notice"], now=now().strftime("%H:%M:%S"))


@app.get("/api/events")
def get_events():
    since = int(request.args.get("since", 0))
    with ev_lock:
        new = [e for e in events if e["id"] > since]
    return jsonify(events=new[::-1], last=ev_counter[0], last_match=state["last_match"],
                   present=len(present_today()), registered=len(students()), connected=bridge.connected)


# ---------------------------------------------------------------- students
@app.post("/api/students")
def add_student():
    d = request.get_json(silent=True) or {}
    sid, name = str(d.get("student_id", "")).strip(), str(d.get("name", "")).strip()
    try:
        servo, fid = int(d.get("servo")), int(d.get("fingerprint_id"))
    except (TypeError, ValueError):
        return jsonify(error="Servo and fingerprint ID must be numbers"), 400
    cur = store.students()  # fresh read: duplicate checks must not use the cache
    if not SID_RE.match(sid):
        return jsonify(error="Student ID: 1-24 letters, numbers, - or _"), 400
    if not name or len(name) > 60:
        return jsonify(error="Enter the student's name"), 400
    if not 1 <= servo <= 6:
        return jsonify(error="Servo must be 1 to 6"), 400
    if not 1 <= fid <= 127:
        return jsonify(error="Fingerprint ID must be 1 to 127"), 400
    if len(cur) >= cfg["max_students"]:
        return jsonify(error="Student limit reached"), 400
    if any(x["student_id"].lower() == sid.lower() for x in cur):
        return jsonify(error="Student ID already exists"), 409
    if any(int(x["servo"]) == servo for x in cur):
        return jsonify(error="This servo is already assigned"), 409
    if any(int(x.get("fingerprint_id") or 0) == fid for x in cur):
        return jsonify(error="Fingerprint ID already assigned"), 409
    s = {"student_id": sid, "name": name, "servo": servo, "fingerprint_id": fid}
    store.student_add(s)
    students_changed()
    engine.invalidate()
    log(f"Student registered: {name} ({sid})")
    return jsonify(student=s), 201


@app.delete("/api/students/<sid>")
def del_student(sid):
    if not SID_RE.match(sid) or not find_student(sid):
        return jsonify(error="Not found"), 404
    store.student_delete(sid)
    students_changed()
    present_today().pop(sid, None)
    engine.invalidate()
    log(f"Student removed: {sid}. Delete its fingerprint template from the sensor separately.", "warn")
    return jsonify(ok=True)


@app.post("/api/students/<sid>/faces")
def add_faces(sid):
    if not SID_RE.match(sid) or not find_student(sid):
        return jsonify(error="Not found"), 404
    blobs = [f.read() for f in request.files.getlist("files")] or ([request.get_data()] if request.data else [])
    saved, errors = 0, []
    for raw in blobs:
        try:
            jpg, msg = engine.enroll_image(raw)
        except RuntimeError as e:
            return jsonify(error=str(e)), 500
        if jpg:
            store.face_add(sid, jpg)
            saved += 1
        else:
            errors.append(msg)
    if saved:
        engine.invalidate()
        engine.train()
        log(f"{saved} face sample(s) saved for {sid}")
    return jsonify(saved=saved, errors=errors, faces=store.face_count(sid), model=engine.note), (200 if saved else 422)


@app.delete("/api/students/<sid>/faces")
def clear_faces(sid):
    if not SID_RE.match(sid) or not find_student(sid):
        return jsonify(error="Not found"), 404
    store.faces_clear(sid)
    engine.invalidate()
    return jsonify(ok=True)


@app.post("/api/train")
def train():
    ok, msg = engine.train()
    log(msg)
    return jsonify(ok=ok, message=msg), (200 if ok else 422)


# ---------------------------------------------------------------- exam camera detection (never marks attendance)
@app.get("/api/exam/status")
def exam_detector_health():
    """Report whether the local OpenCV face detector is available."""
    return jsonify(exam_detector_status())


@app.post("/api/exam/detect")
def exam_detect():
    """Locate visible faces for teacher review only. No identity, attendance, or hardware actions.

    Frame bytes are processed in memory and discarded after this request.
    """
    raw = request.get_data(cache=False)
    if not raw:
        return jsonify(error="No camera frame received. Check that the webcam is producing frames."), 400
    try:
        faces = detect_exam_faces(raw)
        return jsonify(ok=True, detector="OpenCV frontal + profile face detection",
                       face_count=len(faces), faces=faces,
                       face=(faces[0] if faces else None))
    except ValueError as e:
        return jsonify(error=str(e)), 400
    except RuntimeError as e:
        log(f"Exam camera detector unavailable: {e}", "warning")
        return jsonify(error=f"Face detector unavailable: {e}"), 503
    except Exception as e:
        log(f"Exam camera detection failed: {type(e).__name__}: {e}", "error")
        return jsonify(error="The face detector encountered an error. Check the server console and run setup.bat again if OpenCV is missing."), 500


# ---------------------------------------------------------------- attendance recognition
@app.post("/api/recognize")
def recognize():
    try:
        res = engine.recognize(request.get_data())
    except RuntimeError as e:  # face cascade missing
        return jsonify(status="error", message=str(e))
    s = res.pop("student", None)
    if res["status"] == "match" and s and not state["open"]:
        return jsonify(status="closed", message="Check-in is closed by the teacher")
    if res["status"] == "match" and s:
        sid, t = s["student_id"], time.time()
        if sid in present_today():
            res.update(student={"name": s["name"], "student_id": sid, "servo": s["servo"]}, marked=False, already=True)
            return jsonify(res)
        c, last = streak.get(sid, (0, 0))
        c = c + 1 if t - last < 3 else 1
        streak[sid] = (c, t)
        res["student"] = {"name": s["name"], "student_id": sid, "servo": s["servo"]}
        if c >= 2:
            res.update(mark_present(s, "Face"))
        else:
            res["confirming"] = True
    return jsonify(res)


@app.post("/api/fingerprint/match")
def fp_match():
    try:
        fid = int((request.get_json(silent=True) or {}).get("id"))
    except (TypeError, ValueError):
        return jsonify(error="Bad id"), 400
    s = fp_student(fid)
    if not s:
        log(f"Unassigned fingerprint template {fid}", "warn")
        return jsonify(status="unassigned"), 404
    return jsonify(status="match", student={"name": s["name"], "student_id": s["student_id"], "servo": s["servo"]},
                   **mark_present(s, "Fingerprint"))


ANG = r"(?:0|[1-9]\d?|1[0-7]\d|180)"
CMD_RE = re.compile(r"^(SERVO:[1-6]|SERVO_CLOSE:[1-6]|ANGLES:" + ANG + ":" + ANG + r"|SANGLE:[1-6]:" + ANG + ":" + ANG + r"|JOG:[1-6]:" + ANG + r"|RESETCFG|DURATION:(?:[1-9]|1[0-5])|SCAN:[01]|ENROLL:\d{1,3}|DELETE:\d{1,3}|STATUS)$")


@app.post("/api/arduino/command")
def arduino_cmd():
    cmd = str((request.get_json(silent=True) or {}).get("cmd", "")).strip()
    if not CMD_RE.match(cmd):
        return jsonify(error="Command not allowed"), 400
    ok, msg = bridge.send(cmd)
    log(f"Command {cmd}: {msg}", "info" if ok else "warn")
    return jsonify(ok=ok, message=msg), (200 if ok else 503)


@app.post("/api/log")
def browser_log():
    """The browser relays lines it reads from the Arduino over Web Serial."""
    msg = str((request.get_json(silent=True) or {}).get("msg", ""))[:200]
    if msg:
        log("Arduino: " + msg, "arduino")
    return jsonify(ok=True)


# ---------------------------------------------------------------- attendance
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def req_date():
    d = request.args.get("date", today())
    return d if DATE_RE.match(d) else today()


@app.get("/api/attendance")
def att():
    d = req_date()
    return jsonify(date=d, rows=store.att_list(d))


@app.get("/api/attendance.csv")
def att_csv():
    d = req_date()
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["Date", "Time", "Student ID", "Student Name", "Method", "Fingerprint ID", "Servo", "Status"])
    for r in store.att_list(d):
        w.writerow(list(r.values()))
    return Response(buf.getvalue(), mimetype="text/csv",
                    headers={"Content-Disposition": f"attachment; filename=attendance_{d}.csv"})


@app.get("/api/attendance/summary")
def att_summary():
    days = [(now() - timedelta(days=i)).strftime("%Y-%m-%d") for i in range(6, -1, -1)]
    return jsonify(days=days, counts=store.att_counts(days), registered=len(store.students()))


@app.post("/api/attendance/manual")
def att_manual():
    s = find_student(str((request.get_json(silent=True) or {}).get("student_id", "")))
    if not s:
        return jsonify(error="Not found"), 404
    return jsonify(**mark_present(s, "Manual"))


@app.delete("/api/attendance/<sid>")
def att_delete(sid):
    if not SID_RE.match(sid):
        return jsonify(error="Bad id"), 400
    ok = store.att_remove(today(), sid)
    present_today().pop(sid, None)
    if ok:
        log(f"Attendance removed for {sid}", "warn")
    return jsonify(ok=ok)


def matrix(days):
    """Class-by-day grid. A 'class day' is any day on which at least one student checked in,
    so weekends and holidays do not count as absences."""
    days = max(1, min(int(days), 92))
    dates = [(now() - timedelta(days=i)).strftime("%Y-%m-%d") for i in range(days - 1, -1, -1)]
    marks = {}
    for r in store.att_range(dates[0], dates[-1]):
        marks[(r["Student ID"], r["Date"])] = "L" if r.get("Status") == "Late" else "P"
    with_marks = {k[1] for k in marks}
    class_day = [d in with_marks for d in dates]
    rows = []
    for s in students():
        m = [marks.get((s["student_id"], d), "") for d in dates]
        cdays = sum(class_day)
        att = sum(1 for x, cd in zip(m, class_day) if x and cd)
        rows.append({"student_id": s["student_id"], "name": s["name"], "marks": m, "present": m.count("P"),
                     "late": m.count("L"), "absent": cdays - att, "rate": round(100 * att / cdays) if cdays else None})
    return {"dates": dates, "class_day": class_day, "students": rows, "class_days": sum(class_day)}


@app.get("/api/attendance/matrix")
def att_matrix():
    return jsonify(matrix(request.args.get("days", 14)))


@app.get("/api/attendance/matrix.csv")
def att_matrix_csv():
    m = matrix(request.args.get("days", 14))
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["Student ID", "Name"] + m["dates"] + ["Present", "Late", "Absent", "Attendance %"])
    for s in m["students"]:
        w.writerow([s["student_id"], s["name"]] + [x or ("-" if cd else "") for x, cd in zip(s["marks"], m["class_day"])]
                   + [s["present"], s["late"], s["absent"], "" if s["rate"] is None else s["rate"]])
    return Response(buf.getvalue(), mimetype="text/csv",
                    headers={"Content-Disposition": f"attachment; filename=attendance_matrix_{m['dates'][0]}_{m['dates'][-1]}.csv"})


@app.get("/api/students/<sid>/history")
def history(sid):
    if not SID_RE.match(sid) or not find_student(sid):
        return jsonify(error="Not found"), 404
    m = matrix(request.args.get("days", 30))
    row = next(r for r in m["students"] if r["student_id"] == sid)
    return jsonify(dates=m["dates"], class_day=m["class_day"], class_days=m["class_days"], **row)


@app.post("/api/class")
def class_control():
    """Teacher controls: open or close check-in, and set a notice shown on the live screen."""
    d = request.get_json(silent=True) or {}
    if "open" in d:
        state["open"] = bool(d["open"])
        log("Check-in opened by teacher" if state["open"] else "Check-in closed by teacher", "info" if state["open"] else "warn")
    if "notice" in d:
        state["notice"] = str(d["notice"] or "").strip()[:140]
        log("Notice updated" if state["notice"] else "Notice cleared")
    return jsonify(ok=True, open=state["open"], notice=state["notice"])


@app.post("/api/attendance/bulk")
def att_bulk():
    action = (request.get_json(silent=True) or {}).get("action")
    studs = students()
    if action == "present_all":
        n = sum(1 for st in studs if mark_present(st, "Manual").get("marked"))
        return jsonify(ok=True, changed=n)
    if action == "clear_today":
        n = 0
        for sid in list(present_today()):
            n += bool(store.att_remove(today(), sid))
            present_today().pop(sid, None)
        log(f"Teacher cleared today's attendance ({n} rows)", "warn")
        return jsonify(ok=True, changed=n)
    return jsonify(error="Unknown action"), 400


@app.post("/api/settings")
def settings():
    d = request.get_json(silent=True) or {}
    try:
        thr = float(d.get("face_threshold", cfg["face_threshold"]))
    except (TypeError, ValueError):
        return jsonify(error="Threshold must be a number"), 400
    late = str(d.get("late_after", cfg["late_after"]) or "")
    if not 30 <= thr <= 120:
        return jsonify(error="Threshold must be between 30 and 120"), 400
    if late and not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", late):
        return jsonify(error="Late time must look like 09:15"), 400
    cfg["face_threshold"], cfg["late_after"] = thr, late
    engine.threshold = thr
    saved = True
    try:  # best effort: environment variables still win after a restart
        on_disk = json.load(open(CFG_FILE, encoding="utf-8")) if os.path.exists(CFG_FILE) else {}
        on_disk.update(face_threshold=thr, late_after=late)
        with open(CFG_FILE, "w", encoding="utf-8") as f:
            json.dump(on_disk, f, indent=2)
    except OSError:
        saved = False
    log(f"Settings changed: threshold {thr:g}, late after {late or 'off'}")
    return jsonify(ok=True, saved_to_file=saved, face_threshold=thr, late_after=late)



# ---------------------------------------------------------------- anti-cheat sessions, alerts, evidence
EXAM = {"id": None}
KIND_RE = re.compile(r"^[a-z_]{2,24}$")


def exam_summary(sid):
    ev = store.exam_events(sid, 5000)
    by = {}
    for e in ev:
        by[e["kind"]] = by.get(e["kind"], 0) + 1
    return {"total": len(ev), "critical": sum(1 for e in ev if e.get("severity") == "critical"), "by_kind": by}


@app.post("/api/exam/session")
def exam_session():
    d = request.get_json(silent=True) or {}
    if d.get("action") == "end":
        sid = str(d.get("id") or EXAM["id"] or "")
        row = next((r for r in store.exam_sessions() if r["id"] == sid), None)
        if not row:
            return jsonify(error="Session not found"), 404
        row["ended_at"] = now().isoformat(timespec="seconds")
        row["summary"] = exam_summary(sid)
        store.exam_session_save(row)
        if EXAM["id"] == sid:
            EXAM["id"] = None
        log(f"Anti-cheat session ended: {row['summary']['total']} alert(s)", "info")
        return jsonify(session=row)
    strict = d.get("strictness") if d.get("strictness") in ("standard", "strict", "maximum") else "strict"
    row = {"id": secrets.token_hex(6), "started_at": now().isoformat(timespec="seconds"), "ended_at": None,
           "candidate": str(d.get("candidate") or "")[:60], "strictness": strict, "summary": None,
           "student_code": (str(d.get("student_code") or "").strip()[:24] or None)}
    store.exam_session_save(row)
    EXAM["id"] = row["id"]
    log(f"Anti-cheat session started ({strict})", "info")
    return jsonify(session=row), 201


@app.post("/api/exam/event")
def exam_event():
    d = request.get_json(silent=True) or {}
    sid = str(d.get("session_id") or "")
    if not re.fullmatch(r"[0-9a-f]{12}", sid):
        return jsonify(error="Bad session"), 400
    kind = str(d.get("kind") or "")
    if not KIND_RE.match(kind):
        return jsonify(error="Bad kind"), 400
    if len(store.exam_events(sid, 600)) >= 600:
        return jsonify(error="Alert limit reached for this session"), 429
    jpg = None
    img = str(d.get("evidence") or "")
    if img.startswith("data:image/jpeg;base64,"):
        try:
            raw = base64.b64decode(img.split(",", 1)[1], validate=True)
            if raw[:3] == b"\xff\xd8\xff" and len(raw) <= 300_000:
                jpg = raw
        except ValueError:
            pass
    ev = {"id": secrets.token_hex(5), "session_id": sid, "ts": now().isoformat(timespec="seconds"), "kind": kind,
          "severity": "critical" if d.get("severity") == "critical" else "warning",
          "label": str(d.get("label") or kind)[:80], "detail": str(d.get("detail") or "")[:240], "evidence": None}
    store.exam_event_add(ev, jpg)
    log(f"ANTI-CHEAT {ev['severity'].upper()}: {ev['label']}. {ev['detail']}", "warn")
    return jsonify(event=ev), 201


@app.get("/api/exam/sessions")
def exam_sessions():
    return jsonify(sessions=store.exam_sessions()[:40], active=EXAM["id"])


@app.get("/api/exam/events")
def exam_events():
    sid = request.args.get("session_id", "")
    if not re.fullmatch(r"[0-9a-f]{12}", sid):
        return jsonify(events=[])
    return jsonify(events=store.exam_events(sid), summary=exam_summary(sid))


@app.get("/api/exam/evidence/<name>")
def exam_evidence(name):
    if not re.fullmatch(r"[0-9a-f]{12}_[0-9a-f]{10}\.jpg", name):
        return jsonify(error="Not found"), 404
    if session.get("role") in ("student", "parent"):
        acct = accounts().get(session.get("code", ""), {})
        sess_row = next((r for r in store.exam_sessions() if r["id"] == name[:12]), None)
        if session.get("role") != "parent" or not sess_row or sess_row.get("student_code") != acct.get("ward"):
            return jsonify(error="Not found"), 404
    data = store.evidence_get(name)
    if data is None:
        return jsonify(error="Not found"), 404
    return Response(data, mimetype="image/jpeg", headers={"Cache-Control": "private, max-age=3600"})


@app.get("/api/exam/report.csv")
def exam_report():
    sid = request.args.get("session_id", "")
    if not re.fullmatch(r"[0-9a-f]{12}", sid):
        return jsonify(error="Bad session"), 400
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["Time", "Severity", "Alert", "Detail", "Snapshot"])
    for e in store.exam_events(sid, 5000):
        w.writerow([e["ts"], e["severity"], e["label"], e["detail"], "yes" if e.get("evidence") else ""])
    return Response(buf.getvalue(), mimetype="text/csv", headers={"Content-Disposition": f"attachment; filename=anticheat_{sid}.csv"})


# ---------------------------------------------------------------- hardening
@app.errorhandler(Exception)
def on_error(e):
    from werkzeug.exceptions import HTTPException
    if isinstance(e, HTTPException):
        if request.path.startswith("/api/"):
            return jsonify(error=e.description), e.code
        return e
    app.logger.exception("Unhandled error")
    log(f"Server error on {request.path}: {e}", "warn")
    return jsonify(error="Server error. It was logged and the site is still running."), 500


def _hook_threads(args):
    log(f"Background thread error: {args.exc_value}", "warn")


threading.excepthook = _hook_threads

# ---------------------------------------------------------------- pages
# ---------------------------------------------------------------- accounts, roles, notes, portal
_acct = {"d": None, "n": None}
_alock = threading.RLock()
PW_ALPHA = "abcdefghjkmnpqrstuvwxyz23456789"
CODE_RE = re.compile(r"^[A-Za-z0-9_-]{3,24}$")


def accounts():
    with _alock:
        if _acct["d"] is None:
            _acct["d"] = store.kv_get("accounts", {}, strict=True) or {}
        return _acct["d"]


def notes_list():
    with _alock:
        if _acct["n"] is None:
            _acct["n"] = store.kv_get("notes", [], strict=True) or []
        return _acct["n"]


def save_accounts():
    store.kv_put("accounts", _acct["d"])


def save_notes():
    _acct["n"] = _acct["n"][-5000:]
    store.kv_put("notes", _acct["n"])


def hash_pw(pw):
    salt = secrets.token_hex(8)
    return salt + "$" + hashlib.pbkdf2_hmac("sha256", pw.encode(), salt.encode(), 60000).hex()


def check_pw(pw, stored):
    try:
        salt, h = stored.split("$", 1)
        return hmac.compare_digest(hashlib.pbkdf2_hmac("sha256", pw.encode(), salt.encode(), 60000).hex(), h)
    except Exception:
        return False


def gen_pw():
    return "".join(secrets.choice(PW_ALPHA) for _ in range(8))


def role():
    return session.get("role", "head") if (PASSWORD and session.get("ok")) or not PASSWORD else None


def need_staff():
    if role() not in ("head", "teacher"):
        return jsonify(error="Teachers only"), 403


def public_acct(code, a):
    return {"code": code, "role": a["role"], "name": a.get("name", ""), "ward": a.get("ward"), "phone": a.get("phone", ""),
            "email": a.get("email", ""), "created": a.get("created", "")}


def make_acct(code, rl, name, ward=None, phone="", email="", pw=None):
    pw = pw or gen_pw()
    accounts()[code.upper()] = {"role": rl, "name": name, "ward": ward, "phone": phone, "email": email,
                                "pw": hash_pw(pw), "created": now().isoformat(timespec="seconds")}
    return pw


@app.get("/api/accounts")
def acct_list():
    if (e := need_staff()):
        return e
    try:
        return jsonify(accounts=[public_acct(c, a) for c, a in sorted(accounts().items())])
    except Exception as ex:
        return jsonify(error="Accounts unavailable: " + str(ex)), 503


@app.post("/api/accounts")
def acct_create():
    """Head creates teacher accounts (e.g. MHTR00). Students/parents come from /provision."""
    if role() != "head":
        return jsonify(error="Only the head can create teacher accounts"), 403
    d = request.get_json(silent=True) or {}
    code, name = str(d.get("code", "")).strip().upper(), str(d.get("name", "")).strip()[:60]
    if not CODE_RE.match(code) or code == "HEAD" or not name:
        return jsonify(error="Enter a name and a code of 3-24 letters/numbers (e.g. MHTR00)"), 400
    with _alock:
        if code in accounts():
            return jsonify(error="That code already exists"), 409
        pw = make_acct(code, "teacher", name)
        save_accounts()
    return jsonify(code=code, name=name, role="teacher", password=pw), 201


@app.post("/api/accounts/provision")
def acct_provision():
    """Create/reset the student login (code = student ID) and the parent login (PAR-<ID>) for one student."""
    if (e := need_staff()):
        return e
    d = request.get_json(silent=True) or {}
    stu = find_student(str(d.get("student_id", "")).strip())
    if not stu:
        return jsonify(error="Unknown student"), 404
    sid, out = stu["student_id"], []
    pname, phone, email = str(d.get("parent_name") or "").strip()[:60], str(d.get("parent_phone") or "").strip()[:20], str(d.get("parent_email") or "").strip()[:80]
    reset = bool(d.get("reset"))
    with _alock:
        ac = accounts()
        sc, pc = sid.upper(), "PAR-" + sid.upper()
        if sc not in ac or reset:
            out.append({"role": "student", "code": sid, "login": sid, "name": stu["name"], "password": make_acct(sc, "student", stu["name"], ward=sid)})
        if pname or pc in ac:
            if pc not in ac or reset:
                out.append({"role": "parent", "code": pc, "login": pc, "name": pname or "Parent of " + stu["name"],
                            "password": make_acct(pc, "parent", pname or "Parent of " + stu["name"], ward=sid, phone=phone, email=email)})
            else:  # update contact details only
                ac[pc].update({k: v for k, v in (("name", pname), ("phone", phone), ("email", email)) if v})
        save_accounts()
    return jsonify(student=stu["name"], credentials=out)


@app.post("/api/accounts/<code>/reset")
def acct_reset(code):
    if (e := need_staff()):
        return e
    code = code.upper()
    with _alock:
        a = accounts().get(code)
        if not a:
            return jsonify(error="Not found"), 404
        if a["role"] == "teacher" and role() != "head":
            return jsonify(error="Only the head can reset a teacher"), 403
        pw = gen_pw()
        a["pw"] = hash_pw(pw)
        save_accounts()
    return jsonify(code=code, name=a.get("name"), role=a["role"], password=pw)


@app.delete("/api/accounts/<code>")
def acct_delete(code):
    if (e := need_staff()):
        return e
    code = code.upper()
    with _alock:
        a = accounts().get(code)
        if not a:
            return jsonify(error="Not found"), 404
        if a["role"] == "teacher" and role() != "head":
            return jsonify(error="Only the head can remove a teacher"), 403
        accounts().pop(code)
        save_accounts()
    return jsonify(ok=True)


@app.get("/api/notes")
def notes_get():
    if (e := need_staff()):
        return e
    sid = request.args.get("student_id", "")
    rows = [n for n in notes_list() if not sid or n["student_id"] == sid]
    return jsonify(notes=rows[-200:][::-1])


@app.post("/api/notes")
def notes_add():
    if (e := need_staff()):
        return e
    d = request.get_json(silent=True) or {}
    stu, text = find_student(str(d.get("student_id", ""))), str(d.get("note", "")).strip()[:500]
    kind = d.get("kind") if d.get("kind") in ("positive", "concern", "neutral") else "neutral"
    if not stu or not text:
        return jsonify(error="Pick a student and write a note"), 400
    with _alock:
        notes_list().append({"id": secrets.token_hex(5), "student_id": stu["student_id"], "student": stu["name"], "kind": kind,
                             "note": text, "author": session.get("name", "Teacher"), "ts": now().isoformat(timespec="seconds")})
        save_notes()
    return jsonify(ok=True), 201


@app.delete("/api/notes/<nid>")
def notes_del(nid):
    if (e := need_staff()):
        return e
    with _alock:
        _acct["n"] = [n for n in notes_list() if n["id"] != nid]
        save_notes()
    return jsonify(ok=True)


@app.get("/api/me/summary")
def me_summary():
    """What a student sees (own attendance + behaviour) or a parent sees (plus integrity alerts with photos)."""
    rl = session.get("role")
    if rl not in ("student", "parent"):
        return jsonify(error="Portal is for student and parent logins"), 403
    acct = accounts().get(session.get("code", ""), {})
    ward = acct.get("ward")
    stu = find_student(ward) if ward else None
    if not stu:
        return jsonify(error="Linked student not found"), 404
    end = today()
    start = (now() - timedelta(days=90)).strftime("%Y-%m-%d")
    rows = store.att_range(start, end)
    class_days = sorted({r["Date"] for r in rows})
    mine = {r["Date"]: r for r in rows if r["Student ID"] == ward}
    days = [{"date": d, "status": mine[d].get("Status") or "Present", "time": mine[d].get("Time", ""), "method": mine[d].get("Method", "")} if d in mine
            else {"date": d, "status": "Absent", "time": "", "method": ""} for d in class_days]
    present = sum(1 for x in days if x["status"] in ("Present", "Late"))
    out = {"role": rl, "student": {"id": ward, "name": stu["name"]}, "viewer": acct.get("name", ""),
           "attendance": {"days": days[::-1][:90], "present": present, "late": sum(1 for x in days if x["status"] == "Late"),
                          "total": len(days), "percent": round(100 * present / len(days)) if days else None},
           "behavior": [n for n in notes_list() if n["student_id"] == ward][-60:][::-1]}
    if rl == "parent":
        sess_rows = [s for s in store.exam_sessions() if s.get("student_code") == ward][:15]
        out["exams"] = [{"id": s["id"], "started_at": s["started_at"], "ended_at": s.get("ended_at"), "strictness": s.get("strictness"),
                         "candidate": s.get("candidate"),
                         "events": [{"ts": e["ts"], "kind": e["kind"], "severity": e["severity"], "label": e.get("label"),
                                     "detail": e.get("detail"), "evidence": e.get("evidence")} for e in store.exam_events(s["id"], 200)]}
                        for s in sess_rows]
    return jsonify(out)


@app.get("/")
def index():
    return send_from_directory(app.static_folder, "index.html")


if __name__ == "__main__":
    app.run(host=os.environ.get("HOST", "127.0.0.1"), port=int(os.environ.get("PORT", 8000)), threaded=True)
