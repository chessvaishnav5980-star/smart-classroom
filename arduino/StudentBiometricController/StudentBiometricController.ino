#include <SoftwareSerial.h>
#include <Adafruit_Fingerprint.h>
#include <Servo.h>
#include <EEPROM.h>

// R307S UART wiring: sensor TX -> Arduino D2; sensor RX <- Arduino D4
SoftwareSerial fingerSerial(2, 4); // Arduino RX, TX
Adafruit_Fingerprint finger = Adafruit_Fingerprint(&fingerSerial);

// One servo per chair/student. Signal pins: D3, D5, D6, D9, D10, D11.
const byte SERVO_COUNT = 6;
const byte servoPins[SERVO_COUNT] = {3, 5, 6, 9, 10, 11};
// ---- Servo calibration (v8) -------------------------------------------------
// Every seat has its own OPEN and CLOSED angle, saved in EEPROM. Use the website:
// Settings > Servo setup wizard (live slider), or the serial commands below.
// IMPORTANT: the EEPROM marker below changed (0xA8), so angles saved by older sketches are
// ignored. Older sketches kept their saved angles even after re-flashing, which is why a
// "fixed" sketch could still drive the flap the wrong way.
const byte EEPROM_MARKER_ADDR = 0;
const byte EEPROM_DURATION_ADDR = 1;
const byte EEPROM_ANGLES_ADDR = 2;          // 12 bytes: open0,closed0,open1,closed1,...
const byte EEPROM_MARKER = 0xA8;
const byte DEFAULT_OPEN = 0;                // default flap OPEN angle
const byte DEFAULT_CLOSED = 90;             // default flap CLOSED angle
byte openAngle[SERVO_COUNT];
byte closedAngle[SERVO_COUNT];
byte servoOpenSeconds = 5;
Servo chairServos[SERVO_COUNT];
bool attached[SERVO_COUNT] = {false};
bool servoActive[SERVO_COUNT] = {false};
unsigned long servoStarted[SERVO_COUNT] = {0};
unsigned long detachAt[SERVO_COUNT] = {0};
bool scanEnabled = true;
unsigned long lastScanMs = 0;
const unsigned long SCAN_INTERVAL_MS = 180;
const unsigned long SETTLE_MS = 700;        // time for the horn to arrive before power is cut

void sendLine(const String &s) {
  Serial.println(s);
}

void defaultAngles() {
  for (byte i = 0; i < SERVO_COUNT; i++) { openAngle[i] = DEFAULT_OPEN; closedAngle[i] = DEFAULT_CLOSED; }
  servoOpenSeconds = 5;
}

void loadServoConfig() {
  defaultAngles();
  if (EEPROM.read(EEPROM_MARKER_ADDR) != EEPROM_MARKER) return;
  int d = EEPROM.read(EEPROM_DURATION_ADDR);
  if (d >= 1 && d <= 15) servoOpenSeconds = d;
  for (byte i = 0; i < SERVO_COUNT; i++) {
    int o = EEPROM.read(EEPROM_ANGLES_ADDR + i * 2), c = EEPROM.read(EEPROM_ANGLES_ADDR + i * 2 + 1);
    if (o <= 180 && c <= 180 && abs(o - c) >= 10) { openAngle[i] = o; closedAngle[i] = c; }
  }
}

void saveServoConfig() {
  EEPROM.update(EEPROM_MARKER_ADDR, EEPROM_MARKER);
  EEPROM.update(EEPROM_DURATION_ADDR, servoOpenSeconds);
  for (byte i = 0; i < SERVO_COUNT; i++) {
    EEPROM.update(EEPROM_ANGLES_ADDR + i * 2, openAngle[i]);
    EEPROM.update(EEPROM_ANGLES_ADDR + i * 2 + 1, closedAngle[i]);
  }
}

// Old format line (seat 1) is kept so older web pages still understand it.
void sendServoConfig() {
  sendLine("SERVO_CONFIG:" + String(openAngle[0]) + ":" + String(closedAngle[0]) + ":" + String(servoOpenSeconds));
  String s = "SEAT_CONFIG";
  for (byte i = 0; i < SERVO_COUNT; i++) s += ":" + String(openAngle[i]) + "/" + String(closedAngle[i]);
  sendLine(s);
}

// Only one servo moves at a time and each is powered only while moving/holding.
// This keeps the supply from sagging (a sag resets the Arduino and every flap snaps closed)
// and stops servo timer interrupts from corrupting the fingerprint sensor serial link.
void moveServo(byte i, byte angle) {
  if (!attached[i]) { chairServos[i].attach(servoPins[i]); attached[i] = true; }
  chairServos[i].write(angle);
}

void releaseServo(byte i) {
  if (attached[i]) { chairServos[i].detach(); attached[i] = false; }
}

void closeServo(int servoNumber) {
  if (servoNumber < 1 || servoNumber > SERVO_COUNT) { sendLine("ERROR:SERVO_RANGE_1_TO_6"); return; }
  byte i = servoNumber - 1;
  moveServo(i, closedAngle[i]);
  servoActive[i] = false;
  detachAt[i] = millis() + SETTLE_MS;
  sendLine("SERVO_CLOSED:" + String(servoNumber));
}

void activateServo(int servoNumber) {
  if (servoNumber < 1 || servoNumber > SERVO_COUNT) { sendLine("ERROR:SERVO_RANGE_1_TO_6"); return; }
  byte i = servoNumber - 1;
  moveServo(i, openAngle[i]);
  servoActive[i] = true;
  detachAt[i] = 0;
  servoStarted[i] = millis();
  sendLine("SERVO_OPENED:" + String(servoNumber) + ":" + String(openAngle[i]));
}

uint8_t enrollFingerprint(uint8_t id) {
  int p = -1;
  sendLine("ENROLL_PLACE_FINGER:" + String(id));
  while (p != FINGERPRINT_OK) {
    p = finger.getImage();
    if (p == FINGERPRINT_NOFINGER) { delay(50); continue; }
    if (p != FINGERPRINT_OK) { sendLine("ENROLL_FAIL:IMAGE_1"); return p; }
  }
  p = finger.image2Tz(1);
  if (p != FINGERPRINT_OK) { sendLine("ENROLL_FAIL:CONVERT_1"); return p; }

  sendLine("ENROLL_REMOVE_FINGER:" + String(id));
  delay(1800);
  p = 0;
  while (p != FINGERPRINT_NOFINGER) {
    p = finger.getImage();
    delay(50);
  }

  sendLine("ENROLL_PLACE_SAME_FINGER_AGAIN:" + String(id));
  p = -1;
  while (p != FINGERPRINT_OK) {
    p = finger.getImage();
    if (p == FINGERPRINT_NOFINGER) { delay(50); continue; }
    if (p != FINGERPRINT_OK) { sendLine("ENROLL_FAIL:IMAGE_2"); return p; }
  }
  p = finger.image2Tz(2);
  if (p != FINGERPRINT_OK) { sendLine("ENROLL_FAIL:CONVERT_2"); return p; }
  p = finger.createModel();
  if (p != FINGERPRINT_OK) { sendLine("ENROLL_FAIL:FINGERPRINTS_DID_NOT_MATCH"); return p; }
  p = finger.storeModel(id);
  if (p != FINGERPRINT_OK) { sendLine("ENROLL_FAIL:STORE"); return p; }
  sendLine("ENROLL_OK:" + String(id));
  return FINGERPRINT_OK;
}

void scanFingerprint() {
  uint8_t p = finger.getImage();
  if (p != FINGERPRINT_OK) return;
  p = finger.image2Tz();
  if (p != FINGERPRINT_OK) { sendLine("NO_MATCH"); return; }
  p = finger.fingerFastSearch();
  if (p == FINGERPRINT_OK) {
    sendLine("MATCH:" + String(finger.fingerID) + ":" + String(finger.confidence));
  } else if (p == FINGERPRINT_NOTFOUND) {
    sendLine("NO_MATCH");
  } else {
    sendLine("SENSOR_ERROR:SEARCH");
  }
  // Wait until finger is removed to avoid sending the same match repeatedly.
  unsigned long w0 = millis();
  while (finger.getImage() != FINGERPRINT_NOFINGER && millis() - w0 < 3000) delay(80);
}

void handleCommand(String cmd) {
  cmd.trim();
  if (cmd.startsWith("SERVO:")) {
    activateServo(cmd.substring(6).toInt());
  } else if (cmd.startsWith("SERVO_CLOSE:")) {
    closeServo(cmd.substring(12).toInt());
  } else if (cmd.startsWith("ANGLES:")) {            // ANGLES:open:closed  -> all seats
    int splitAt = cmd.indexOf(':', 7);
    if (splitAt < 0) { sendLine("ERROR:ANGLE_FORMAT"); return; }
    int newOpen = cmd.substring(7, splitAt).toInt(), newClosed = cmd.substring(splitAt + 1).toInt();
    if (newOpen < 0 || newOpen > 180 || newClosed < 0 || newClosed > 180 || abs(newOpen - newClosed) < 10) {
      sendLine("ERROR:ANGLES_MUST_BE_0_TO_180_AND_AT_LEAST_10_APART"); return;
    }
    for (byte i = 0; i < SERVO_COUNT; i++) { openAngle[i] = newOpen; closedAngle[i] = newClosed; servoActive[i] = false; moveServo(i, newClosed); detachAt[i] = millis() + SETTLE_MS + i * 250UL; }
    saveServoConfig(); sendLine("SERVO_ANGLES_SAVED"); sendServoConfig();
  } else if (cmd.startsWith("SANGLE:")) {            // SANGLE:seat:open:closed -> one seat
    int a1 = cmd.indexOf(':', 7), a2 = a1 < 0 ? -1 : cmd.indexOf(':', a1 + 1);
    if (a1 < 0 || a2 < 0) { sendLine("ERROR:SANGLE_FORMAT"); return; }
    int seat = cmd.substring(7, a1).toInt(), o = cmd.substring(a1 + 1, a2).toInt(), c = cmd.substring(a2 + 1).toInt();
    if (seat < 1 || seat > SERVO_COUNT || o < 0 || o > 180 || c < 0 || c > 180 || abs(o - c) < 10) { sendLine("ERROR:SANGLE_RANGE"); return; }
    openAngle[seat - 1] = o; closedAngle[seat - 1] = c; saveServoConfig();
    sendLine("SERVO_ANGLES_SAVED"); sendServoConfig();
  } else if (cmd.startsWith("JOG:")) {               // JOG:seat:angle -> move now (not saved), used by the wizard
    int a1 = cmd.indexOf(':', 4);
    if (a1 < 0) { sendLine("ERROR:JOG_FORMAT"); return; }
    int seat = cmd.substring(4, a1).toInt(), ang = cmd.substring(a1 + 1).toInt();
    if (seat < 1 || seat > SERVO_COUNT || ang < 0 || ang > 180) { sendLine("ERROR:JOG_RANGE"); return; }
    moveServo(seat - 1, ang); servoActive[seat - 1] = false; detachAt[seat - 1] = millis() + 4000UL;
    sendLine("JOG_OK:" + String(seat) + ":" + String(ang));
  } else if (cmd == "RESETCFG") {                    // forget everything saved in EEPROM
    defaultAngles(); saveServoConfig();
    for (byte i = 0; i < SERVO_COUNT; i++) { servoActive[i] = false; moveServo(i, closedAngle[i]); detachAt[i] = millis() + SETTLE_MS + i * 250UL; }
    sendLine("SERVO_RESET_TO_DEFAULTS"); sendServoConfig();
  } else if (cmd.startsWith("DURATION:")) {
    int seconds = cmd.substring(9).toInt();
    if (seconds < 1 || seconds > 15) { sendLine("ERROR:DURATION_MUST_BE_1_TO_15"); return; }
    servoOpenSeconds = (byte)seconds;
    saveServoConfig();
    sendLine("SERVO_DURATION_SAVED");
    sendServoConfig();
  } else if (cmd.startsWith("SCAN:")) {
    scanEnabled = (cmd.substring(5).toInt() == 1);
    sendLine(scanEnabled ? "SCAN_ENABLED" : "SCAN_DISABLED");
  } else if (cmd.startsWith("ENROLL:")) {
    int id = cmd.substring(7).toInt();
    if (id < 1 || id > 127) { sendLine("ENROLL_FAIL:ID_MUST_BE_1_TO_127"); return; }
    bool wasScanning = scanEnabled;
    scanEnabled = false;
    enrollFingerprint((uint8_t)id);
    scanEnabled = wasScanning;
  } else if (cmd.startsWith("DELETE:")) {
    int id = cmd.substring(7).toInt();
    if (id < 1 || id > 127) { sendLine("DELETE_FAIL:ID_RANGE"); return; }
    uint8_t p = finger.deleteModel((uint8_t)id);
    sendLine(p == FINGERPRINT_OK ? "DELETE_OK:" + String(id) : "DELETE_FAIL:" + String(id));
  } else if (cmd == "STATUS") {
    sendLine("STATUS:READY");
    sendServoConfig();
  } else {
    sendLine("ERROR:UNKNOWN_COMMAND");
  }
}

void setup() {
  Serial.begin(9600);
  sendLine("BOOT:V8");                 // the website counts these: many BOOT lines = power problem
  fingerSerial.begin(57600);
  loadServoConfig();
  // Move to CLOSED one seat at a time, then release, so start-up never pulls all six at once.
  for (byte i = 0; i < SERVO_COUNT; i++) { moveServo(i, closedAngle[i]); delay(350); releaseServo(i); }
  finger.begin(57600);
  if (finger.verifyPassword()) sendLine("SENSOR_READY:R307S");
  else sendLine("SENSOR_ERROR:CHECK_WIRING_BAUD_OR_PASSWORD");
  sendServoConfig();
}

void loop() {
  if (Serial.available()) {
    String cmd = Serial.readStringUntil('\n');
    handleCommand(cmd);
  }
  unsigned long now = millis();
  for (byte i = 0; i < SERVO_COUNT; i++) {
    if (servoActive[i] && now - servoStarted[i] >= (unsigned long)servoOpenSeconds * 1000UL) {
      moveServo(i, closedAngle[i]);
      servoActive[i] = false;
      detachAt[i] = now + SETTLE_MS;
      sendLine("SERVO_CLOSED:" + String(i + 1));
    }
    if (detachAt[i] && now >= detachAt[i]) { detachAt[i] = 0; releaseServo(i); }
  }
  if (scanEnabled && now - lastScanMs >= SCAN_INTERVAL_MS) {
    lastScanMs = now;
    scanFingerprint();
  }
}
