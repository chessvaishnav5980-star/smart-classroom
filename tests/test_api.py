"""Run: python -m unittest discover -s tests -v   (from the project folder)
The face detector is stubbed so the tests need no camera or Haar file."""
import gzip, os, sys, tempfile, time, unittest

TMP = tempfile.mkdtemp()
os.environ["APP_DATA_DIR"] = TMP
os.environ.pop("APP_PASSWORD", None)
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

import cv2, numpy as np
import vision
vision.largest_face = lambda g, m=70: (0, 0, g.shape[1], g.shape[0])   # whole frame is "the face"
import app as A


def face_jpg(seed):
    rng = np.random.default_rng(seed)
    img = cv2.GaussianBlur(rng.integers(0, 255, (200, 200), dtype=np.uint8), (9, 9), 0)
    return cv2.imencode(".jpg", img)[1].tobytes()


def stripes_jpg():
    img = np.tile((np.arange(200) // 8 % 2 * 255).astype(np.uint8), (200, 1))   # structurally unlike the noise "faces"
    return cv2.imencode(".jpg", img)[1].tobytes()


class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.c = A.app.test_client()
        cls.f1, cls.f2 = face_jpg(1), face_jpg(2)

    def add(self, sid, servo, fp, name="Test"):
        return self.c.post("/api/students", json={"student_id": sid, "name": name, "servo": servo, "fingerprint_id": fp})

    def test_1_validation_and_duplicates(self):
        self.assertEqual(self.add("A1", 1, 1, "Asha").status_code, 201)
        self.assertEqual(self.add("a1", 2, 2).status_code, 409)       # id (case-insensitive)
        self.assertEqual(self.add("B1", 1, 3).status_code, 409)       # servo
        self.assertEqual(self.add("B1", 2, 1).status_code, 409)       # fingerprint
        self.assertEqual(self.add("../x", 3, 3).status_code, 400)     # path traversal
        self.assertEqual(self.add("C1", 9, 3).status_code, 400)       # servo range
        self.assertEqual(self.add("B1", 2, 2, "Bala").status_code, 201)

    def test_2_face_flow_and_confirmation(self):
        self.assertEqual(self.c.post("/api/students/A1/faces", data=self.f1, content_type="image/jpeg").json["saved"], 1)
        self.assertEqual(self.c.post("/api/students/B1/faces", data=self.f2, content_type="image/jpeg").json["saved"], 1)
        r1 = self.c.post("/api/recognize", data=self.f1).json
        self.assertEqual((r1["status"], r1["student"]["student_id"], r1.get("confirming")), ("match", "A1", True))
        r2 = self.c.post("/api/recognize", data=self.f1).json
        self.assertTrue(r2["marked"])                                   # second consecutive hit marks
        # already present: no storage access at all
        calls = []; orig = A.store.att_list
        A.store.att_list = lambda d: (calls.append(d), orig(d))[1]
        try:
            r3 = self.c.post("/api/recognize", data=self.f1).json
        finally:
            A.store.att_list = orig
        self.assertTrue(r3["already"] and not calls)
        self.assertEqual(self.c.post("/api/recognize", data=stripes_jpg()).json["status"], "unknown")
        # Exam detector diagnostics are available and the camera endpoint is detection-only.
        diag = self.c.get("/api/exam/status")
        self.assertEqual(diag.status_code, 200)
        self.assertIn("ready", diag.json)
        before = len(A.present_today())
        exam = self.c.post("/api/exam/detect", data=self.f1, content_type="image/jpeg")
        self.assertEqual(exam.status_code, 200)
        self.assertTrue(exam.json["ok"])
        self.assertIn("face_count", exam.json)
        self.assertIn("faces", exam.json)
        self.assertEqual(exam.json["face_count"], len(exam.json["faces"]))
        self.assertEqual(len(A.present_today()), before)

    def test_3_fingerprint_late_and_manual(self):
        A.cfg["late_after"] = "00:00"                                    # everyone after midnight is late
        self.assertEqual(self.c.post("/api/fingerprint/match", json={"id": 2}).json["last_match"]["status"], "Late")
        self.assertEqual(self.c.post("/api/fingerprint/match", json={"id": 77}).status_code, 404)
        A.cfg["late_after"] = ""
        st = {s["student_id"]: s["today"] for s in self.c.get("/api/state").json["students"]}
        self.assertEqual(st, {"A1": "Present", "B1": "Late"})
        self.assertEqual(self.c.get("/api/state").json["stats"]["late"], 1)

    def test_4_polling_does_not_touch_storage(self):
        n = []
        a, b = A.store.students, A.store.att_list
        A.store.students = lambda: (n.append(1), a())[1]; A.store.att_list = lambda d: (n.append(1), b(d))[1]
        try:
            for _ in range(20):
                self.assertEqual(self.c.get("/api/events?since=0").status_code, 200)
        finally:
            A.store.students, A.store.att_list = a, b
        self.assertEqual(len(n), 0)

    def test_5_commands_csv_gzip_headers(self):
        self.assertEqual(self.c.post("/api/arduino/command", json={"cmd": "rm -rf /"}).status_code, 400)
        self.assertEqual(self.c.post("/api/arduino/command", json={"cmd": "SERVO:2"}).status_code, 503)  # no Arduino here
        # New flap calibration commands pass the server allow-list; the bridge is absent in tests.
        for command in ("SERVO_CLOSE:2", "ANGLES:0:90", "ANGLES:180:90", "DURATION:5"):
            self.assertEqual(self.c.post("/api/arduino/command", json={"cmd": command}).status_code, 503)
        self.assertEqual(self.c.post("/api/arduino/command", json={"cmd": "ANGLES:181:90"}).status_code, 400)
        self.assertEqual(self.c.post("/api/arduino/command", json={"cmd": "DURATION:20"}).status_code, 400)
        csv = self.c.get("/api/attendance.csv")
        self.assertIn("text/csv", csv.mimetype); self.assertIn("A1", csv.get_data(as_text=True))
        g = self.c.get("/", headers={"Accept-Encoding": "gzip"})
        self.assertEqual(g.headers.get("Content-Encoding"), "gzip")
        self.assertIn(b"<!doctype html>", gzip.decompress(g.data).lower())
        self.assertEqual(self.c.get("/api/health").headers["Cache-Control"], "no-store")

    def test_7_reports_history_settings_quality(self):
        self.assertEqual(self.add("C1", 3, 3, "Chitra").status_code, 201)
        self.c.post("/api/attendance/manual", json={"student_id": "C1"})
        m = self.c.get("/api/attendance/matrix?days=7").json
        self.assertEqual((len(m["dates"]), m["class_days"], m["class_day"][-1]), (7, 1, True))
        row = next(s for s in m["students"] if s["student_id"] == "C1")
        self.assertEqual((row["marks"][-1], row["rate"], row["absent"]), ("P", 100, 0))
        h = self.c.get("/api/students/C1/history?days=30").json
        self.assertEqual((len(h["dates"]), h["present"]), (30, 1))
        self.assertIn("Attendance %", self.c.get("/api/attendance/matrix.csv?days=7").get_data(as_text=True))
        self.assertEqual(self.c.get("/api/students/nope/history").status_code, 404)
        # settings validation
        self.assertEqual(self.c.post("/api/settings", json={"face_threshold": 5}).status_code, 400)
        self.assertEqual(self.c.post("/api/settings", json={"late_after": "9am"}).status_code, 400)
        cfg_file, before = A.CFG_FILE, os.path.exists(A.CFG_FILE) and open(A.CFG_FILE).read()
        try:
            ok = self.c.post("/api/settings", json={"face_threshold": 70, "late_after": "09:15"}).json
            self.assertEqual((ok["face_threshold"], A.engine.threshold, A.cfg["late_after"]), (70.0, 70.0, "09:15"))
        finally:
            A.cfg["late_after"], A.cfg["face_threshold"], A.engine.threshold = "", 65.0, 65.0
            if before is not False: open(cfg_file, "w").write(before)
        # sample quality gate
        dark = cv2.imencode(".jpg", np.full((200, 200), 10, np.uint8))[1].tobytes()
        flat = cv2.imencode(".jpg", np.full((200, 200), 128, np.uint8))[1].tobytes()
        r = self.c.post("/api/students/C1/faces", data=dark, content_type="image/jpeg")
        self.assertEqual(r.status_code, 422); self.assertIn("dark", r.json["errors"][0])
        self.assertIn("blurry", self.c.post("/api/students/C1/faces", data=flat, content_type="image/jpeg").json["errors"][0])

    def test_8_login_lockout(self):
        A.PASSWORD = "secret"; real_sleep = A.time.sleep; A.time.sleep = lambda s: None
        try:
            codes = [self.c.post("/api/login", json={"password": "bad"}).status_code for _ in range(6)]
            self.assertEqual(codes, [403] * 5 + [429])
            self.assertEqual(self.c.post("/api/login", json={"password": "secret"}).status_code, 429)  # still locked
        finally:
            A.PASSWORD = ""; A.time.sleep = real_sleep; A.fails.clear()

    def test_9_teacher_controls(self):
        self.assertFalse(self.c.post("/api/class", json={"open": False, "notice": "Quiz at 10"}).json["open"])
        st = self.c.get("/api/state").json
        self.assertEqual((st["open"], st["notice"]), (False, "Quiz at 10"))
        self.c.delete("/api/attendance/A1")
        r = self.c.post("/api/fingerprint/match", json={"id": 1}).json
        self.assertTrue(r["closed"] and not r["marked"])          # scans ignored while closed
        self.assertTrue(self.c.post("/api/attendance/manual", json={"student_id": "A1"}).json["marked"])  # teacher still can
        self.c.post("/api/class", json={"open": True, "notice": ""})
        self.assertEqual(self.c.post("/api/attendance/bulk", json={"action": "bogus"}).status_code, 400)
        n = len(self.c.get("/api/state").json["students"])
        self.assertGreaterEqual(self.c.post("/api/attendance/bulk", json={"action": "clear_today"}).json["changed"], 1)
        self.assertEqual(self.c.post("/api/attendance/bulk", json={"action": "present_all"}).json["changed"], n)

    def test_6_undo_and_delete(self):
        self.assertTrue(self.c.delete("/api/attendance/A1").json["ok"])
        self.assertEqual(self.c.get("/api/state").json["stats"]["present"], 1)
        self.assertTrue(self.c.delete("/api/students/B1").json["ok"])
        self.assertEqual(self.c.get("/api/state").json["stats"]["registered"], 1)

    def test_7_anticheat_sessions_alerts_evidence(self):
        import base64
        r = self.c.post("/api/exam/session", json={"strictness": "maximum", "candidate": "Asha"})
        self.assertEqual(r.status_code, 201); sid = r.json["session"]["id"]
        jpg = face_jpg(5); data = "data:image/jpeg;base64," + base64.b64encode(jpg).decode()
        e = self.c.post("/api/exam/event", json={"session_id": sid, "kind": "paper", "severity": "critical", "label": "Paper / chit in view", "detail": "x", "evidence": data})
        self.assertEqual(e.status_code, 201); ev = e.json["event"]; self.assertTrue(ev["evidence"])
        self.assertEqual(self.c.post("/api/exam/event", json={"session_id": sid, "kind": "BAD KIND!"}).status_code, 400)
        self.assertEqual(self.c.post("/api/exam/event", json={"session_id": "zz", "kind": "paper"}).status_code, 400)
        self.assertEqual(self.c.post("/api/exam/event", json={"session_id": sid, "kind": "looking_down", "evidence": "data:image/jpeg;base64,AAAA"}).status_code, 201)  # fake jpeg ignored
        img = self.c.get("/api/exam/evidence/" + ev["evidence"]); self.assertEqual(img.status_code, 200); self.assertEqual(img.data, jpg)
        self.assertEqual(self.c.get("/api/exam/evidence/../app.py").status_code, 404)
        L = self.c.get("/api/exam/events?session_id=" + sid).json; self.assertEqual(len(L["events"]), 2); self.assertEqual(L["summary"]["critical"], 1)
        end = self.c.post("/api/exam/session", json={"action": "end", "id": sid}).json["session"]; self.assertEqual(end["summary"]["total"], 2)
        self.assertIn("Paper", self.c.get("/api/exam/report.csv?session_id=" + sid).get_data(as_text=True))

    def test_8_servo_commands_whitelist(self):
        for ok in ("JOG:2:45", "SANGLE:3:0:90", "RESETCFG", "ANGLES:0:90", "SERVO:1"):
            self.assertNotEqual(self.c.post("/api/arduino/command", json={"cmd": ok}).status_code, 400, ok)
        for bad in ("JOG:7:45", "SANGLE:1:0:181", "FORMAT", "JOG:1:45;x"):
            self.assertEqual(self.c.post("/api/arduino/command", json={"cmd": bad}).status_code, 400, bad)

    def test_9_unhandled_error_is_json(self):
        orig = A.build_students
        A.build_students = lambda: (_ for _ in ()).throw(ValueError('x'))
        r = self.c.get("/api/state"); self.assertEqual(r.status_code, 500); self.assertIn("error", r.json)
        A.build_students = orig


if __name__ == "__main__":
    unittest.main()
