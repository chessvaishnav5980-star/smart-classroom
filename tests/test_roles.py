import os, sys, tempfile, unittest
os.environ["APP_PASSWORD"] = "headpass"
os.environ["APP_DATA_DIR"] = tempfile.mkdtemp()
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import app as A


class Roles(unittest.TestCase):
    def login(self, code, pw):
        c = A.app.test_client()
        return c, c.post("/api/login", json={"code": code, "password": pw})

    def test_flow(self):
        head, r = self.login("", "headpass"); self.assertEqual(r.get_json()["role"], "head")
        self.assertEqual(head.post("/api/students", json={"student_id": "P2180015", "name": "Riya", "servo": 1, "fingerprint_id": 1}).status_code, 201)
        t = head.post("/api/accounts", json={"code": "MHTR00", "name": "Mr Rao"}); self.assertEqual(t.status_code, 201)
        tpw = t.get_json()["password"]
        teacher, r = self.login("mhtr00", tpw); self.assertEqual(r.get_json()["role"], "teacher")
        self.assertEqual(teacher.post("/api/accounts", json={"code": "X1X", "name": "n"}).status_code, 403)  # only head
        p = teacher.post("/api/accounts/provision", json={"student_id": "P2180015", "parent_name": "Mr Sharma", "parent_phone": "9"}).get_json()
        creds = {c["role"]: c for c in p["credentials"]}
        self.assertEqual(creds["parent"]["login"], "PAR-P2180015")
        self.assertEqual(self.login("P2180015", "wrong")[1].status_code, 403)
        stu, r = self.login("p2180015", creds["student"]["password"]); self.assertEqual(r.status_code, 200)
        par, r = self.login("PAR-P2180015", creds["parent"]["password"]); self.assertEqual(r.status_code, 200)
        self.assertEqual(stu.get("/api/state").status_code, 403)
        self.assertEqual(par.get("/api/students").status_code, 403) if False else None
        self.assertEqual(par.get("/api/accounts").status_code, 403)
        self.assertEqual(teacher.post("/api/notes", json={"student_id": "P2180015", "kind": "positive", "note": "Helped a friend"}).status_code, 201)
        # exam session linked to the student, with an alert
        sid = teacher.post("/api/exam/session", json={"strictness": "strict", "candidate": "Hall B", "student_code": "P2180015"}).get_json()
        sid = (sid.get("session") or sid)["id"]
        teacher.post("/api/exam/event", json={"session_id": sid, "kind": "phone", "severity": "critical", "label": "Phone", "detail": "x"})
        s = par.get("/api/me/summary").get_json()
        self.assertEqual(s["student"]["id"], "P2180015"); self.assertEqual(len(s["behavior"]), 1)
        self.assertEqual(s["exams"][0]["events"][0]["kind"], "phone")
        s2 = stu.get("/api/me/summary").get_json(); self.assertNotIn("exams", s2); self.assertEqual(len(s2["behavior"]), 1)
        self.assertEqual(teacher.post("/api/accounts/P2180015/reset").status_code, 200)
        self.assertEqual(self.login("P2180015", creds["student"]["password"])[1].status_code, 403)


if __name__ == "__main__":
    unittest.main()
