"""Storage backends: LocalStore (files, works offline in a classroom) and
SupabaseStore (Postgres + Storage, for cloud hosting such as Render)."""
import csv, json, os, re, threading
from datetime import datetime, timedelta

HEADER = ["Date", "Time", "Student ID", "Student Name", "Method", "Fingerprint ID", "Servo", "Status"]
SID_RE = re.compile(r"^[A-Za-z0-9_-]{1,24}$")


class LocalStore:
    kind = "local"

    def __init__(self, root):
        self.root = root
        self.faces_dir = os.path.join(root, "data", "faces")
        self.students_file = os.path.join(root, "data", "students.json")
        self.att_dir = os.path.join(root, "attendance")
        self.lock = threading.RLock()
        os.makedirs(self.faces_dir, exist_ok=True)
        os.makedirs(self.att_dir, exist_ok=True)
        if not os.path.exists(self.students_file):
            self._write_students([])

    # ---- students
    def _write_students(self, rows):
        with open(self.students_file, "w", encoding="utf-8") as f:
            json.dump(rows, f, indent=2, ensure_ascii=False)

    def students(self):
        try:
            with open(self.students_file, encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            return []

    def student_add(self, s):
        with self.lock:
            rows = self.students()
            rows.append(s)
            self._write_students(rows)

    def student_delete(self, sid):
        with self.lock:
            self._write_students([s for s in self.students() if s["student_id"] != sid])
        self.faces_clear(sid)

    # ---- faces
    def _fdir(self, sid):
        return os.path.join(self.faces_dir, sid)

    def face_count(self, sid):
        d = self._fdir(sid)
        return len([n for n in os.listdir(d) if n.lower().endswith(".jpg")]) if os.path.isdir(d) else 0

    def face_add(self, sid, jpg):
        with self.lock:
            d = self._fdir(sid)
            os.makedirs(d, exist_ok=True)
            names = [n for n in os.listdir(d) if n.lower().endswith(".jpg")]
            nums = [int(m.group(1)) for n in names if (m := re.match(r"face_(\d+)\.jpg", n))]
            idx = (max(nums) if nums else 0) + 1
            name = f"face_{idx:03}.jpg"
            with open(os.path.join(d, name), "wb") as f:
                f.write(jpg)
            return name

    def face_paths(self):
        """Yield (student_id, file_path) for every stored face sample."""
        for sid in sorted(os.listdir(self.faces_dir)):
            d = self._fdir(sid)
            if os.path.isdir(d):
                for n in sorted(os.listdir(d)):
                    if n.lower().endswith(".jpg"):
                        yield sid, os.path.join(d, n)

    def faces_clear(self, sid):
        d = self._fdir(sid)
        if os.path.isdir(d):
            for n in os.listdir(d):
                os.remove(os.path.join(d, n))
            os.rmdir(d)

    # ---- attendance
    def _apath(self, date):
        return os.path.join(self.att_dir, f"attendance_{date}.csv")

    def att_list(self, date):
        p = self._apath(date)
        if not os.path.exists(p):
            return []
        with open(p, newline="", encoding="utf-8") as f:
            return list(csv.DictReader(f))

    def att_add(self, date, row):
        """Return False if the student is already marked on that date."""
        with self.lock:
            if any(r.get("Student ID") == row["Student ID"] for r in self.att_list(date)):
                return False
            p = self._apath(date)
            new = not os.path.exists(p)
            with open(p, "a", newline="", encoding="utf-8") as f:
                w = csv.writer(f)
                if new:
                    w.writerow(HEADER)
                w.writerow([row[h] for h in HEADER])
            return True

    def att_remove(self, date, sid):
        with self.lock:
            rows = self.att_list(date)
            keep = [r for r in rows if r.get("Student ID") != sid]
            if len(keep) == len(rows):
                return False
            with open(self._apath(date), "w", newline="", encoding="utf-8") as f:
                w = csv.writer(f)
                w.writerow(HEADER)
                for r in keep:
                    w.writerow([r.get(h, "") for h in HEADER])
            return True

    def att_counts(self, dates):
        return {d: len(self.att_list(d)) for d in dates}

    def att_range(self, start, end):
        """All rows with start <= date <= end (YYYY-MM-DD strings)."""
        d0, d1 = datetime.strptime(start, "%Y-%m-%d"), datetime.strptime(end, "%Y-%m-%d")
        rows = []
        for i in range((d1 - d0).days + 1):
            rows += self.att_list((d0 + timedelta(days=i)).strftime("%Y-%m-%d"))
        return rows

    # ---- exam proctoring (sessions, alerts, evidence snapshots)
    def _edir(self):
        d = os.path.join(self.root, "data", "exam"); os.makedirs(os.path.join(d, "evidence"), exist_ok=True); return d

    def _ejson(self, name, default):
        try:
            with open(os.path.join(self._edir(), name), encoding="utf-8") as f:
                return json.load(f)
        except (OSError, ValueError):
            return default

    def _ewrite(self, name, obj):
        p = os.path.join(self._edir(), name)
        with open(p + ".tmp", "w", encoding="utf-8") as f:
            json.dump(obj, f)
        os.replace(p + ".tmp", p)

    def exam_session_save(self, sess):
        with self.lock:
            rows = [r for r in self._ejson("sessions.json", []) if r["id"] != sess["id"]] + [sess]
            self._ewrite("sessions.json", rows[-200:])

    def exam_sessions(self):
        return sorted(self._ejson("sessions.json", []), key=lambda r: r["started_at"], reverse=True)

    def exam_event_add(self, ev, jpg=None):
        with self.lock:
            if jpg:
                ev["evidence"] = f"{ev['session_id']}_{ev['id']}.jpg"
                with open(os.path.join(self._edir(), "evidence", ev["evidence"]), "wb") as f:
                    f.write(jpg)
            rows = self._ejson("events.json", []) + [ev]
            self._ewrite("events.json", rows[-5000:])

    def exam_events(self, session_id, limit=300):
        return [r for r in self._ejson("events.json", []) if r["session_id"] == session_id][-limit:]

    def evidence_get(self, name):
        p = os.path.join(self._edir(), "evidence", os.path.basename(name))
        if os.path.exists(p):
            with open(p, "rb") as f:
                return f.read()
        return None

    def kv_get(self, key, default=None, strict=False):
        return self._ejson("kv_" + re.sub(r"\W", "", key) + ".json", default)

    def kv_put(self, key, value):
        with self.lock:
            self._ewrite("kv_" + re.sub(r"\W", "", key) + ".json", value)
        return True


class SupabaseStore(LocalStore):
    """Rows live in Postgres, face images in a Storage bucket. Face images are
    cached on local disk (Render's disk is temporary) and re-downloaded at boot."""
    kind = "supabase"

    def __init__(self, root, url, key, bucket="faces"):
        super().__init__(root)
        import requests
        self.rq = requests
        self.url = url.rstrip("/")
        self.bucket = bucket
        self.h = {"apikey": key, "Authorization": "Bearer " + key}

    def _rest(self, method, table, **kw):
        hdr = {**self.h, **kw.pop("headers", {})}
        r = self.rq.request(method, f"{self.url}/rest/v1/{table}", headers=hdr, timeout=15, **kw)
        return r

    def students(self):
        r = self._rest("GET", "students", params={"select": "*", "order": "student_id"})
        r.raise_for_status()
        return [{"student_id": x["student_id"], "name": x["name"], "servo": x["servo"],
                 "fingerprint_id": x["fingerprint_id"]} for x in r.json()]

    def student_add(self, s):
        r = self._rest("POST", "students", json=s)
        r.raise_for_status()

    def student_delete(self, sid):
        self._rest("DELETE", "students", params={"student_id": "eq." + sid}).raise_for_status()
        self.faces_clear(sid)

    def face_add(self, sid, jpg):
        name = super().face_add(sid, jpg)
        r = self.rq.post(f"{self.url}/storage/v1/object/{self.bucket}/{sid}/{name}", data=jpg, timeout=30,
                         headers={**self.h, "Content-Type": "image/jpeg", "x-upsert": "true"})
        r.raise_for_status()
        return name

    def faces_clear(self, sid):
        try:
            r = self.rq.post(f"{self.url}/storage/v1/object/list/{self.bucket}", headers=self.h, timeout=15,
                             json={"prefix": sid, "limit": 1000})
            names = [f"{sid}/{o['name']}" for o in r.json()] if r.ok else []
            if names:
                self.rq.delete(f"{self.url}/storage/v1/object/{self.bucket}", headers=self.h, timeout=15,
                               json={"prefixes": names})
        except Exception:
            pass
        super().faces_clear(sid)

    def sync_faces(self):
        """Download any face images that are in Storage but not on local disk."""
        n = 0
        for s in self.students():
            sid = s["student_id"]
            r = self.rq.post(f"{self.url}/storage/v1/object/list/{self.bucket}", headers=self.h, timeout=15,
                             json={"prefix": sid, "limit": 1000})
            if not r.ok:
                continue
            os.makedirs(self._fdir(sid), exist_ok=True)
            for o in r.json():
                p = os.path.join(self._fdir(sid), o["name"])
                if o["name"].lower().endswith(".jpg") and not os.path.exists(p):
                    g = self.rq.get(f"{self.url}/storage/v1/object/{self.bucket}/{sid}/{o['name']}",
                                    headers=self.h, timeout=30)
                    if g.ok:
                        with open(p, "wb") as f:
                            f.write(g.content)
                        n += 1
        return n

    @staticmethod
    def _row(x):
        return {"Date": x["att_date"], "Time": x["att_time"][:8], "Student ID": x["student_id"],
                "Student Name": x["student_name"], "Method": x["method"],
                "Fingerprint ID": x["fingerprint_id"] if x["fingerprint_id"] is not None else "",
                "Servo": x["servo"], "Status": x["status"]}

    def att_list(self, date):
        r = self._rest("GET", "attendance", params={"att_date": "eq." + date, "order": "att_time"})
        r.raise_for_status()
        return [self._row(x) for x in r.json()]

    def att_range(self, start, end):
        r = self._rest("GET", "attendance", params=[("att_date", "gte." + start), ("att_date", "lte." + end),
                                                     ("order", "att_date,att_time"), ("limit", "20000")])
        r.raise_for_status()
        return [self._row(x) for x in r.json()]

    def att_add(self, date, row):
        fid = row["Fingerprint ID"]
        body = {"att_date": date, "att_time": row["Time"], "student_id": row["Student ID"],
                "student_name": row["Student Name"], "method": row["Method"],
                "fingerprint_id": int(fid) if str(fid).isdigit() else None,
                "servo": int(row["Servo"]), "status": row["Status"]}
        r = self._rest("POST", "attendance", json=body)
        if r.status_code == 409:
            return False
        r.raise_for_status()
        return True

    def att_remove(self, date, sid):
        r = self._rest("DELETE", "attendance", params={"att_date": "eq." + date, "student_id": "eq." + sid},
                       headers={"Prefer": "return=representation"})
        r.raise_for_status()
        return bool(r.json())

    def att_counts(self, dates):
        r = self._rest("GET", "attendance", params={"select": "att_date", "att_date": "gte." + min(dates),
                                                       "limit": 10000})
        r.raise_for_status()
        out = {d: 0 for d in dates}
        for x in r.json():
            if x["att_date"] in out:
                out[x["att_date"]] += 1
        return out

    # ---- exam proctoring in Supabase (tables exam_sessions / exam_events, bucket "evidence")
    def exam_session_save(self, sess):
        super().exam_session_save(sess)
        try:
            body = {k: sess.get(k) for k in ("id", "started_at", "ended_at", "candidate", "strictness", "summary", "student_code")}
            self._rest("POST", "exam_sessions", json=body, headers={"Prefer": "resolution=merge-duplicates"}).raise_for_status()
        except Exception:
            pass

    def exam_sessions(self):
        try:
            r = self._rest("GET", "exam_sessions", params={"select": "*", "order": "started_at.desc", "limit": 100})
            if r.ok:
                return r.json()
        except Exception:
            pass
        return super().exam_sessions()

    def exam_event_add(self, ev, jpg=None):
        super().exam_event_add(ev, jpg)
        try:
            if jpg:
                self.rq.post(f"{self.url}/storage/v1/object/evidence/{ev['evidence']}", data=jpg, timeout=30,
                             headers={**self.h, "Content-Type": "image/jpeg", "x-upsert": "true"}).raise_for_status()
            body = {k: ev.get(k) for k in ("id", "session_id", "ts", "kind", "severity", "label", "detail", "evidence")}
            self._rest("POST", "exam_events", json=body, headers={"Prefer": "resolution=merge-duplicates"}).raise_for_status()
        except Exception:
            pass

    def exam_events(self, session_id, limit=300):
        try:
            r = self._rest("GET", "exam_events", params={"select": "*", "session_id": "eq." + session_id, "order": "ts.asc", "limit": limit})
            if r.ok:
                return r.json()
        except Exception:
            pass
        return super().exam_events(session_id, limit)

    def evidence_get(self, name):
        data = super().evidence_get(name)
        if data is None:
            try:
                r = self.rq.get(f"{self.url}/storage/v1/object/evidence/{os.path.basename(name)}", headers=self.h, timeout=20)
                data = r.content if r.ok else None
            except Exception:
                data = None
        return data

    def kv_get(self, key, default=None, strict=False):
        try:
            r = self._rest("GET", "settings", params={"select": "value", "key": "eq." + key})
            if r.ok:
                return r.json()[0]["value"] if r.json() else default
            if strict:
                raise RuntimeError("settings table unreachable")
        except Exception:
            if strict:
                raise
        return super().kv_get(key, default)

    def kv_put(self, key, value):
        super().kv_put(key, value)
        try:
            self._rest("POST", "settings", json={"key": key, "value": value}, headers={"Prefer": "resolution=merge-duplicates"}).raise_for_status()
            return True
        except Exception:
            return False


def make_store(root):
    url, key = os.environ.get("SUPABASE_URL"), os.environ.get("SUPABASE_SERVICE_KEY")
    if url and key:
        return SupabaseStore(root, url, key)
    return LocalStore(root)
