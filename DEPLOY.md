# Put Smart Classroom on the internet (Render + Supabase + GitHub)

Result: `https://<your-name>.onrender.com`, password protected, data saved in Supabase.

## 1. Supabase (database + evidence photos)
1. Project `smart-classroom` already exists (or create one at supabase.com, free plan).
2. SQL Editor → paste `supabase/schema.sql` → Run. (Creates students, attendance, anti-cheat tables, private buckets `faces` and `evidence`.)
3. Project Settings → API → copy **Project URL** and the **service_role** key (secret: server only).

## 2. GitHub
1. github.com → New repository `smart-classroom` (private is fine).
2. "uploading an existing file" → drag the **contents** of this folder (max 100 files per batch; upload `static/vendor` in a second batch).

## 3. Render
1. dashboard.render.com → New → **Blueprint** → pick the repo → Apply.
2. When asked, set: `APP_PASSWORD` (your teacher password), `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`.
3. Wait for the build (~5 min). Open the URL, log in.
4. Optional: rename the service in Render (Settings → Name) to change the address.
   Free plan sleeps after 15 min idle; ping `/api/health` every 10 min with uptimerobot.com to keep it awake.

Without `APP_PASSWORD` the site refuses to work on purpose (so nobody can open it unprotected).

## 4. Use it
- Chrome or Edge, HTTPS (Render gives it). Allow camera.
- Arduino: plug into the teacher laptop, Settings → **Connect Arduino** (Web Serial). The website talks to it from the browser.
- Servo: Settings → **Servo wizard**, set OPEN/CLOSED per seat.
- Anti-cheat: Exam → Start. Keep the camera facing the student, well lit.

Third-party: Human (vladmandic, MIT) vendored under `static/vendor/human/`.

## 5. Logins (roles)
| Who | Login code | Password | Can see |
|---|---|---|---|
| Head | (leave code empty) | `APP_PASSWORD` | everything, creates teacher accounts |
| Teacher | e.g. `MHTR00` (typed by the head: Accounts page) | generated, shown once | everything except creating teachers |
| Student | student ID, e.g. `P2180015` | generated when you register the student | own attendance + teacher notes |
| Parent | `PAR-` + student ID, e.g. `PAR-P2180015` | generated when you add parent info at registration | ward's attendance, behaviour notes, exam alerts with photos |

Passwords are stored scrambled and can only be reset (Accounts → Reset password). To link exam alerts to a student's parent, type the student code in Exam → "Student code" before Start.
Accounts are stored in Supabase (`settings` table), so they survive Render restarts.

## 6. Updating the site later
GitHub repo → Add file → Upload files → drag the new folder contents (same names overwrite) → Commit. Render redeploys by itself.

## 7. If anti-cheat says "AI detector files are missing"
The exam page needs the folder `static/vendor/human/` (human.js + `models/` with 8 files). GitHub's web upload often skips big folders: open your repo, check that `static/vendor/human/models/centernet.bin` exists, upload that folder separately if not, and wait for Render to redeploy. The Exam page checks this itself and tells you exactly which file is missing.
