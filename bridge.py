"""Optional server-side Arduino serial link (used when the PC running the server
is the one plugged into the Arduino). On cloud hosting this stays idle and the
browser talks to the Arduino through the Web Serial API instead."""
import threading, time

try:
    import serial
    from serial.tools import list_ports
except Exception:  # pyserial is optional
    serial = None
    list_ports = None


class ArduinoBridge:
    def __init__(self, port, baud, on_line):
        self.port, self.baud, self.on_line = port, int(baud), on_line
        self.ser, self.error = None, None
        self.lock = threading.Lock()
        if port and serial:
            threading.Thread(target=self._loop, daemon=True).start()
        elif port:
            self.error = "pyserial is not installed"

    @property
    def configured(self):
        return bool(self.port)

    @property
    def connected(self):
        return self.ser is not None

    @staticmethod
    def ports():
        return [p.device for p in list_ports.comports()] if list_ports else []

    def _loop(self):
        while True:
            if self.ser is None:
                try:
                    self.ser = serial.Serial(self.port, self.baud, timeout=0.2, write_timeout=1)
                    time.sleep(2)
                    self.error = None
                except Exception as e:
                    self.error = str(e)
                    time.sleep(5)
                    continue
            try:
                line = self.ser.readline().decode(errors="ignore").strip()
                if line:
                    self.on_line(line)
            except Exception as e:
                self.error = str(e)
                try:
                    self.ser.close()
                except Exception:
                    pass
                self.ser = None

    def send(self, cmd):
        if not self.ser:
            return False, self.error or "Arduino not connected to the server"
        try:
            with self.lock:
                self.ser.write((cmd.strip() + "\n").encode())
            return True, "Command sent"
        except Exception as e:
            return False, str(e)
