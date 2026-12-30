# Smart Classroom v8 (Nova)

What's new: browser-side strict anti-cheat (face count, head pose, eyes, phone/device, paper chit, covered camera, tab/fullscreen/paste), evidence photos + session reports saved to Supabase, per-seat servo wizard + safer firmware (v8), Render/Supabase deployment (see **DEPLOY.md**).

Anti-cheat alerts are prompts for teacher review, not proof. Local run: `setup.bat` then `run.bat`.

---

# Smart Classroom - Attendance, Exam Anti-Cheat and Silence Monitor

A school-project prototype using Python (Flask + OpenCV), a browser interface, an Arduino sketch, and optional Supabase storage. This release fixes Exam Mode camera detection and adds a polished Modes hub and browser-local classroom tools.

## Run on Windows

1. Extract the ZIP into a normal writable folder (for example, `Documents\SmartClassroom`).
2. Double-click `setup.bat` once. It changes into its own project folder before creating `.venv`, so it will not try to create that folder under `C:\Windows\System32` when launched as an administrator.
3. When setup finishes, double-click `run.bat`.
4. The launcher chooses a free local port between 8000 and 8010, starts this extracted copy, and waits for its health check before opening the website. This avoids accidentally reopening an older copy that may still be using port 8000.
5. Keep the **Smart Classroom Server** console window open while using the website.

Use Python 3.10 or newer (Python 3.13 is supported). If the page says the server connection was lost, check the server console window for a Python error. If needed, run `setup.bat` again, then `run.bat`.

## Exam Mode / Anti-Cheat

Open **Anti-Cheat** in the top navigation (or the bottom navigation on a smaller screen). It includes:

- **Start Anti-Cheat / Stop Anti-Cheat**: starts and releases the laptop webcam.
- **Camera review prompts**: the visible camera sends frames to a detection-only endpoint that returns face visibility and face count. It does not recognize a student, write attendance, or command the Arduino/servo.
- **Voice announcement controls**: test, enable/disable and stop spoken “teacher review needed” announcements, with adjustable browser speech volume. Starting Exam Mode enables voice review prompts by default when browser speech is supported. The laptop system volume also applies.
- **Alert cooldown**: reduces repeated notifications.

Important: this is a demonstration aid, not a reliable cheating detector. It does not track eye direction, prove someone looked sideways, or recognize a chit. Looking down, writing, turning, lighting changes, and normal movement may cause false alerts. A teacher must review every alert and must not treat it as proof of misconduct. Use only with school approval, clear notice, and a visible camera.

Exam Mode processes frames in memory and does not save or upload a recording. On a local installation, the frames are sent only to the Flask server running on the same laptop. If deployed to a cloud host, frames are sent to that host to perform face-position detection; for school use, prefer the local laptop installation.

## Silence Mode

Silence Mode uses the browser microphone and Web Audio API to measure sustained sound energy locally on the laptop. It does not record, transcribe, save, or upload audio. It cannot distinguish speech from coughs, chair noise, or other sounds; alerts are only review prompts. Calibrate while the room is quiet. The microphone is stopped when Silence Mode is stopped or the page is hidden.

## Existing attendance hardware

- The Arduino Uno controls the six chair servos.
- The R307 fingerprint sensor connects by UART according to the included Arduino sketch.
- Browser USB serial works in Chrome or Edge using **Connect Arduino (USB)**.
- Server-side serial can be configured with `arduino_port` in `config.json`.

The exam camera uses the laptop webcam. It does not require the ESP32-CAM, USB-to-TTL adapter, or an extra 5V supply.


## Premium classroom modes (Release 5)

Open **Modes** from the main navigation. The following tools are included:

- **Exam review**: visible laptop webcam, face visibility and multiple-face review prompts, voice announcement controls, and a teacher review feed. It does not identify a student or automatically accuse anyone.
- **Silence Mode**: local sound-level threshold monitoring with calibration, sensitivity, hold duration, cooldown and session timer. Microphone audio is not recorded, transcribed, stored or uploaded. It cannot determine who made a sound or whether the sound was speech.
- **Focus room**: 15/25/40/50-minute focus blocks, pause/reset, 5-minute break mode, task label and completed-block counter. Timer/task count are stored in browser local storage.
- **Quiz Studio**: create a deck of up to 60 multiple-choice questions, present them one at a time, and reveal/hide the answer. The question deck stays in browser local storage; the tool does not collect student answers or grades.
- **Presentation & class timer**: set a large classroom heading/message, choose a countdown, update the display and open it fullscreen. The last presentation content is saved in browser local storage.
- **Daily timetable**: add, delete and sort class periods, then send a selected period to the Presentation & class timer page. Timetable entries stay on the current browser/device.
- **Random picker & group maker**: choose each registered student once per round or shuffle the roster into balanced groups. Results are temporary and are not written to attendance.

No extra Python packages or hardware are required for these browser-local modes. Camera and microphone permissions are required only for the corresponding live monitoring features.

## Deployment

`render.yaml` is included for optional Render deployment. Set `APP_PASSWORD`, `SUPABASE_URL`, and `SUPABASE_SERVICE_KEY` in the hosting dashboard as appropriate. A free hosting instance may sleep while inactive. Webcam and microphone access require localhost or HTTPS. For an exam room, run locally on the classroom laptop rather than relying on a sleeping free cloud service.

## Tests

From the project folder, run:

```bash
.venv\Scripts\python -m unittest discover -s tests -v
```

The API tests include a check that the Exam Mode detection endpoint does not mark attendance.

## Privacy

Get school approval and inform students before monitoring. Avoid recording or retaining camera/microphone data. Keep attendance and face data private, restrict teacher access, and provide a manual correction process.


## Exam Mode safety and accuracy update
- Exam Mode only reports camera visibility and possible multiple-face situations for teacher review.
- It does not infer cheating from head turns, looking down, gaze, or desk movement.
- Optional browser speech announces: “Teacher review needed. Please check the exam camera.”
- The camera endpoint never identifies a student, records attendance, or triggers hardware.
- A teacher must independently review any concern; camera alerts are not proof of misconduct.


## Exam Mode camera-detection fix (Release 6)
- Fixed a backend crash in `/api/exam/detect`: the earlier route used `cv2` without importing it, causing the request to return HTTP 500 and the page to display only “Detection unavailable”.
- Exam Mode now uses a dedicated OpenCV helper with frontal and mirrored profile-face cascades, overlap suppression, and a `/api/exam/status` preflight check.
- The status panel shows detector readiness, front/side face visibility, extra face count, and actual API error messages.
- Face-absence alerts require a sustained absence; multiple-face alerts require a sustained second detection; an optional side-profile review prompt requires 3–8 seconds of continuous profile visibility (4 seconds by default). Brief turns are ignored.
- This does not infer cheating or identify a student. Side-profile detection is a best-effort visual cue, not gaze tracking or intent detection.


## Premium Suite update (Release 7)
- Added a **Lesson Planner** with saved lesson plans, objectives, step sequence, materials and print/PDF output.
- Added an **Exit Ticket Builder** for creating, saving, previewing and printing end-of-lesson prompts. It does not collect student responses.
- Added a **read-only six-seat chart** based on each student's registered servo/seat assignment. It does not operate the hardware or change assignments.
- Added a **live timetable dashboard** showing the current class or countdown to the next period.
- Added an optional **class bell** at period start/end while the Timetable page is open. It is off by default, with a test button and volume control.
- All new tools store data in this browser's local storage; they do not need extra Python packages or paid APIs.

### Release 7 privacy notes
Lesson plans and exit-ticket prompts are stored on the current browser/device. Exit tickets are prompt-only and do not collect named student answers. The seating chart reads existing seat assignments and is not editable; update a student's assigned seat from the Register page. The class bell only plays while the timetable page is open and the feature has been enabled.


## Premium Suite update (Release 7.1)
- Added **Backup & Restore** for browser-local quizzes, focus settings, presentations, timetable periods, lesson plans, exit tickets, theme and class-bell preferences. Export/import uses a small JSON file. The backup includes local homework and poll data introduced in Release 7.2.
- Backup explicitly excludes server attendance records, biometric face samples, fingerprint templates, passwords and server settings.
- Restore validates supported format and basic collection limits, asks before replacing local tool data, and reloads the app.
- Improved class bell timing to reduce missed period boundaries; bell remains opt-in and only runs while the timetable page is open.


## Premium Suite update (Release 7.2)
- Added a **Homework Planner** for teacher-side assignment titles, subjects, due dates, notes, completion status, print and CSV export. It does not collect student submissions or grades.
- Added **Quick Poll** for a question and 2–6 choices, with a manual anonymous tally, percentages, saved results and print. It does not connect to student phones or track voters; the teacher enters counts from a show of hands or discussion.
- Added both tools to the Modes hub and the browser-local Backup & Restore collection.
- Improved backup export compatibility in browser contexts where local storage may be restricted; the backup helper now uses the app's guarded storage wrapper.
- These features run locally in the browser and do not need additional hardware, Python packages or paid APIs.


## Premium Suite update (Release 7.3 - servo flap direction and calibration)
- Corrected the default servo orientation: **OPEN = 0°** and **CLOSED = 90°**, reversing the previous 90°/0° mapping that could drive a mounted flap down when asked to open.
- Increased the default open hold from 3 to **5 seconds**; the hold time is adjustable from 1–15 seconds.
- Added a **Servo flap calibration** panel in Hardware and settings. Teachers can set OPEN and CLOSED angles, reverse the direction, choose a test seat, and run separate Test OPEN / Test CLOSED commands.
- The updated Arduino sketch saves angle and duration settings in EEPROM, so calibration remains after power is removed. The sketch reports its saved settings at startup and when STATUS is requested.
- Added server-side command allow-list entries for servo close, angle calibration and open duration. Invalid angle ranges and duration values are rejected by the app/firmware.

### Important servo update steps
1. Open `arduino/StudentBiometricController/StudentBiometricController.ino` in Arduino IDE, select the correct board and port, and upload the updated sketch to the Uno. Built-in `Servo`, `SoftwareSerial` and `EEPROM` libraries are used; keep the Adafruit Fingerprint Sensor library installed for the R307.
2. In the website, connect the Arduino over USB, then open **Hardware and settings → Servo flap calibration**. The defaults are OPEN 0°, CLOSED 90°, hold 5 seconds.
3. First test with the flap linkage clear of obstacles and, where practical, disconnected from the servo horn. Click **Save to Arduino**, then use **Test OPEN** and **Test CLOSED** for one selected servo. Adjust the two angle values if your mounting needs a different direction or travel. Keep the angles at least 10° apart and avoid forcing the mechanism against its stops.
4. The new firmware must be uploaded before the calibration buttons can work. An old sketch does not understand the new ANGLES, DURATION or SERVO_CLOSE commands.

Power note: use a suitable regulated external 5V supply for the servo load, with the supply ground connected to Arduino GND. Do not power multiple servos from the Uno 5V pin or laptop USB. Test one servo at a time while calibrating.
