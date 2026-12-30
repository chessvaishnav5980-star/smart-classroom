"""Face detection + LBPH recognition (OpenCV)."""
import os, threading
import cv2
import numpy as np

_det_lock = threading.RLock()


class _Locked:
    """OpenCV cascades are not thread-safe: concurrent detectMultiScale calls can crash the process
    (the 'connection lost' problem). Every call goes through one lock."""
    def __init__(self, c):
        self._c = c

    def detectMultiScale(self, *a, **k):
        with _det_lock:
            return self._c.detectMultiScale(*a, **k)

    def empty(self):
        return self._c.empty()


_cascade = None


def get_cascade():
    """Load OpenCV's Haar frontal-face cascade once (path can be overridden with FACE_CASCADE)."""
    global _cascade
    if _cascade is None:
        base = getattr(getattr(cv2, "data", None), "haarcascades", "")
        for p in (os.environ.get("FACE_CASCADE"), os.path.join(base, "haarcascade_frontalface_default.xml")):
            if p and os.path.exists(p):
                c = cv2.CascadeClassifier(p)
                if not c.empty():
                    _cascade = _Locked(c)
                    break
        if _cascade is None:
            raise RuntimeError("Face cascade not found. Install opencv-contrib-python(-headless)==4.12.0.88 "
                               "or set FACE_CASCADE to a haarcascade_frontalface_default.xml path.")
    return _cascade


DET_W = 320  # detection runs on a copy this wide: ~4x fewer pixels than 640x480, crops stay full resolution


def decode(raw):
    return cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_GRAYSCALE)


def largest_face(gray, min_size=70):
    """Return (x, y, w, h) of the biggest face in full-resolution pixels, or None."""
    h, w = gray.shape[:2]
    s = DET_W / w if w > DET_W else 1.0
    small = cv2.resize(gray, (round(w * s), round(h * s)), interpolation=cv2.INTER_AREA) if s < 1 else gray
    ms = max(24, round(min_size * s))
    faces = get_cascade().detectMultiScale(small, 1.15, 5, minSize=(ms, ms))
    if not len(faces):
        return None
    x, y, fw, fh = max(faces, key=lambda z: z[2] * z[3])
    return (x / s, y / s, fw / s, fh / s)


def face_roi(gray, box):
    x, y, w, h = [int(v) for v in box]
    return cv2.resize(gray[y:y + h, x:x + w], (200, 200))


def quality_problem(gray, box, roi):
    """Reject samples that would hurt recognition. Forgiving on purpose; set QUALITY_CHECK=0 to disable."""
    if os.environ.get("QUALITY_CHECK", "1") == "0":
        return None
    m = float(roi.mean())
    if m < 35:
        return "Too dark. Face a light or a window."
    if m > 225:
        return "Too bright. Move away from direct light."
    if box[2] < 80:
        return "Move closer to the camera."
    x, y, w, h = [int(t) for t in box]
    native = gray[y:y + h, x:x + w]          # sharpness is judged before any upscaling
    if cv2.Laplacian(native, cv2.CV_64F).var() < 8:
        return "Too blurry. Hold still and wipe the lens."
    return None


class FaceEngine:
    def __init__(self, store, threshold):
        self.store, self.threshold = store, float(threshold)
        self.model, self.labels, self.note = None, {}, "Model not trained yet"
        self.lock = threading.Lock()

    def invalidate(self):
        self.model = None

    def train(self):
        with self.lock:
            by_id = {s["student_id"]: s for s in self.store.students()}
            imgs, labs, labels = [], [], {}
            for sid, path in self.store.face_paths():
                if sid not in by_id:
                    continue
                im = cv2.imread(path, 0)
                if im is None:
                    continue
                if sid not in [v["student_id"] for v in labels.values()]:
                    labels[len(labels)] = by_id[sid]
                lab = [k for k, v in labels.items() if v["student_id"] == sid][0]
                imgs.append(im)
                labs.append(lab)
            if not imgs:
                self.model, self.labels = None, {}
                self.note = "No face samples registered yet"
                return False, self.note
            m = cv2.face.LBPHFaceRecognizer_create()
            m.train(imgs, np.array(labs, dtype=np.int32))
            self.model, self.labels = m, labels
            self.note = f"Model trained: {len(imgs)} samples / {len(labels)} students"
            return True, self.note

    def ready(self):
        if self.model is None:
            self.train()
        return self.model is not None

    def enroll_image(self, raw):
        """Detect a face in an uploaded image and return a 200x200 JPEG, or an error string."""
        gray = decode(raw)
        if gray is None:
            return None, "Image could not be read"
        box = largest_face(gray)
        if box is None:
            return None, "No face detected. Use a clear, front-facing photo."
        roi = face_roi(gray, box)
        why = quality_problem(gray, box, roi)
        if why:
            return None, why
        ok, buf = cv2.imencode(".jpg", roi)
        return buf.tobytes(), "ok"

    def recognize(self, raw):
        gray = decode(raw)
        if gray is None:
            return {"status": "error", "message": "Unreadable frame"}
        h, w = gray.shape
        box = largest_face(gray)
        if box is None:
            return {"status": "no_face"}
        x, y, bw, bh = [int(v) for v in box]
        out = {"box": {"x": x / w, "y": y / h, "w": bw / w, "h": bh / h}}
        if not self.ready():
            return {**out, "status": "no_model", "message": self.note}
        pred, dist = self.model.predict(face_roi(gray, box))
        out["distance"] = round(float(dist), 1)
        if pred in self.labels and dist < self.threshold:
            return {**out, "status": "match", "student": self.labels[pred]}
        return {**out, "status": "unknown"}


# Exam-review detector: frontal AND profile Haar cascades. This is separate from
# attendance recognition and never returns a student identity.
_profile_cascade = None
_exam_detector_lock = threading.Lock()


def get_profile_cascade():
    """Load OpenCV's profile-face cascade when it is available."""
    global _profile_cascade
    if _profile_cascade is None:
        base = getattr(getattr(cv2, "data", None), "haarcascades", "")
        candidates = (os.environ.get("PROFILE_FACE_CASCADE"),
                      os.path.join(base, "haarcascade_profileface.xml"))
        for path in candidates:
            if path and os.path.isfile(path):
                cascade = cv2.CascadeClassifier(path)
                if not cascade.empty():
                    _profile_cascade = _Locked(cascade)
                    break
        # A profile cascade is helpful, but frontal detection can still work without it.
    return _profile_cascade


def exam_detector_status():
    """Diagnostic information for the Exam Mode UI; no camera access is needed."""
    try:
        frontal = get_cascade()
        profile = get_profile_cascade()
        return {
            "ready": frontal is not None and not frontal.empty(),
            "backend": "OpenCV Haar cascade",
            "frontal": "ready",
            "profile": "ready" if profile is not None else "not available (frontal detection only)",
            "opencv": getattr(cv2, "__version__", "unknown"),
        }
    except Exception as exc:
        return {
            "ready": False,
            "backend": "OpenCV Haar cascade",
            "frontal": "unavailable",
            "profile": "unavailable",
            "opencv": getattr(cv2, "__version__", "unknown"),
            "error": str(exc),
        }


def _overlap_metrics(a, b):
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    x1, y1 = max(ax, bx), max(ay, by)
    x2, y2 = min(ax + aw, bx + bw), min(ay + ah, by + bh)
    inter = max(0, x2 - x1) * max(0, y2 - y1)
    union = aw * ah + bw * bh - inter
    smaller = min(aw * ah, bw * bh)
    return (inter / union if union else 0.0, inter / smaller if smaller else 0.0)


def detect_exam_faces(raw, max_width=480):
    """Return normalized frontal/profile face boxes from an in-memory JPEG frame.

    Frontal and left/right profile cascades are combined with overlap suppression.
    This improves visibility when a person turns sideways, but remains a heuristic,
    not proof of identity or misconduct.
    """
    gray = decode(raw)
    if gray is None or gray.size == 0:
        raise ValueError("The camera frame could not be decoded as JPEG")
    frontal = get_cascade()
    profile = get_profile_cascade()
    h, w = gray.shape[:2]
    scale = min(1.0, float(max_width) / max(w, 1))
    small = cv2.resize(gray, (max(1, round(w * scale)), max(1, round(h * scale))),
                       interpolation=cv2.INTER_AREA) if scale < 1 else gray
    min_side = max(22, round(26 * scale))
    candidates = []

    front_hits = frontal.detectMultiScale(small, scaleFactor=1.08, minNeighbors=4,
                                          flags=cv2.CASCADE_SCALE_IMAGE,
                                          minSize=(min_side, min_side))
    candidates.extend((tuple(int(v) for v in box), "front") for box in front_hits)

    if profile is not None:
        prof_left = profile.detectMultiScale(small, scaleFactor=1.08, minNeighbors=4,
                                             flags=cv2.CASCADE_SCALE_IMAGE,
                                             minSize=(min_side, min_side))
        candidates.extend((tuple(int(v) for v in box), "side") for box in prof_left)
        flipped = cv2.flip(small, 1)
        prof_right = profile.detectMultiScale(flipped, scaleFactor=1.08, minNeighbors=4,
                                              flags=cv2.CASCADE_SCALE_IMAGE,
                                              minSize=(min_side, min_side))
        sw = small.shape[1]
        candidates.extend((((int(sw - x - fw), int(y), int(fw), int(fh)), "side"))
                           for x, y, fw, fh in prof_right)

    # Keep the strongest/largest boxes and collapse overlapping cascade hits.
    kept = []
    for box, view in sorted(candidates, key=lambda item: item[0][2] * item[0][3], reverse=True):
        duplicate = False
        for existing, _ in kept:
            iou, containment = _overlap_metrics(box, existing)
            if iou >= 0.28 or containment >= 0.72:
                duplicate = True
                break
        if not duplicate:
            kept.append((box, view))
    inv = 1.0 / scale
    results = []
    for (x, y, fw, fh), view in kept:
        results.append({
            "x": round(max(0.0, x * inv / w), 5),
            "y": round(max(0.0, y * inv / h), 5),
            "w": round(min(1.0, fw * inv / w), 5),
            "h": round(min(1.0, fh * inv / h), 5),
            "view": view,
        })
    return results
