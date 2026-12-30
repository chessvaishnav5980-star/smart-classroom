/* Smart Classroom strict proctor. Detection runs in the browser; only alert text + a small snapshot are sent to the server. */
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(); else root.Proctor = factory(); })(typeof self !== 'undefined' ? self : this, function () {
'use strict';

/* ------------------------------------------------------------ strictness profiles (times in ms, angles in degrees) */
const PROFILES = {
  standard: { name: 'Standard', minFaceW: .07, noFace: 5000, multi: 2000, away: [6000, 32], down: [6000, 20], up: [8000, 25], ear: .6, gaze: [.45, .35],
    phone: [1500, .5], device: [2500, .5], devices: ['book'], paper: [3000], paperOn: true, covered: 2500, again: 20000, gap: 8000 },
  strict: { name: 'Strict', minFaceW: .05, noFace: 3000, multi: 1000, away: [3000, 24], down: [2500, 14], up: [4000, 20], ear: .68, gaze: [.32, .22],
    phone: [800, .4], device: [1000, .4], devices: ['book', 'laptop'], paper: [1500], paperOn: true, covered: 1500, again: 12000, gap: 6000 },
  maximum: { name: 'Maximum', minFaceW: .035, noFace: 1500, multi: 400, away: [1500, 18], down: [1500, 10], up: [2500, 15], ear: .75, gaze: [.25, .16],
    phone: [400, .3], device: [500, .3], devices: ['book', 'laptop', 'tv', 'remote'], paper: [800], paperOn: true, covered: 1000, again: 8000, gap: 4000 }
};
const KINDS = {
  no_face: ['Face not visible', 'critical'], multi_face: ['Multiple faces in view', 'critical'], extra_person: ['Another person in view', 'critical'],
  looking_away: ['Looking away from the screen', 'warning'], looking_down: ['Looking down (notes / chit?)', 'warning'], looking_up: ['Looking up', 'warning'],
  phone: ['Phone detected', 'critical'], device: ['Book or device in view', 'warning'], paper: ['Paper / chit in view', 'critical'],
  covered: ['Camera covered or too dark', 'critical'], stalled: ['Detector stopped responding', 'critical'], camera_lost: ['Camera disconnected', 'critical'],
  tab_hidden: ['Left the exam tab', 'critical'], fullscreen_exit: ['Left full screen', 'warning'], paste: ['Copy / paste attempt', 'warning'], talking: ['Talking or loud noise', 'warning'], window_blur: ['Switched to another window', 'critical'], blocked_key: ['Blocked shortcut pressed', 'warning'], right_click: ['Right-click attempted', 'warning'], test: ['Test alert', 'warning']
};
const median = a => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/* ------------------------------------------------------------ face metrics from a 478-point mesh (+ Human's own angles) */
function faceMetrics(mesh, angle) {
  if (!mesh || mesh.length < 478) return { yaw: angle ? angle.yaw : 0, pitch: angle ? angle.pitch : 0, ear: null, gx: 0, gy: 0 };
  const P = i => mesh[i], d = (a, b) => Math.hypot(P(a)[0] - P(b)[0], P(a)[1] - P(b)[1]);
  const ewR = d(33, 133) || 1, ewL = d(263, 362) || 1;
  const ear = (d(159, 145) / ewR + d(386, 374) / ewL) / 2;
  /* iris 473 belongs to eye corners 33/133, iris 468 to 263/362 (verified on real photos) */
  const gx = ((P(473)[0] - (P(33)[0] + P(133)[0]) / 2) / ewR + (P(468)[0] - (P(263)[0] + P(362)[0]) / 2) / ewL) / 2;
  const gy = ((P(473)[1] - (P(159)[1] + P(145)[1]) / 2) / ewR + (P(468)[1] - (P(386)[1] + P(374)[1]) / 2) / ewL) / 2;
  return { yaw: angle ? angle.yaw : 0, pitch: angle ? angle.pitch : 0, ear, gx, gy };   /* pitch > 0 means head tilted down */
}

/* ------------------------------------------------------------ paper / chit heuristic on a small RGBA frame */
function lumaStats(rgba) {
  let s = 0, q = 0; const n = rgba.length / 4;
  for (let i = 0; i < rgba.length; i += 4) { const y = .299 * rgba[i] + .587 * rgba[i + 1] + .114 * rgba[i + 2]; s += y; q += y * y; }
  const mean = s / n; return { mean, std: Math.sqrt(Math.max(0, q / n - mean * mean)) };
}
function brightMask(rgba, w, h, exclude) {
  const V = new Uint8Array(w * h), ok = new Uint8Array(w * h), hist = new Uint32Array(256);
  for (let p = 0, i = 0; p < w * h; p++, i += 4) { const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b); V[p] = mx; hist[mx]++; ok[p] = mx > 0 && (mx - mn) / mx < .22 ? 1 : 0; }
  let acc = 0, t85 = 255; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= .85 * w * h) { t85 = v; break; } }
  const T = Math.max(150, t85), m = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) m[p] = ok[p] && V[p] >= T ? 1 : 0;
  for (const b of exclude || []) { const x0 = Math.max(0, Math.floor(b[0] * w)), x1 = Math.min(w, Math.ceil((b[0] + b[2]) * w)), y0 = Math.max(0, Math.floor(b[1] * h)), y1 = Math.min(h, Math.ceil((b[1] + b[3]) * h)); for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * w + x] = 0; }
  const e = new Uint8Array(w * h), o = new Uint8Array(w * h);           /* open: erode then dilate (removes speckle) */
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { let s = 1; for (let dy = -1; dy <= 1 && s; dy++) for (let dx = -1; dx <= 1; dx++) if (!m[(y + dy) * w + x + dx]) { s = 0; break; } e[y * w + x] = s; }
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { let s = 0; for (let dy = -1; dy <= 1 && !s; dy++) for (let dx = -1; dx <= 1; dx++) if (e[(y + dy) * w + x + dx]) { s = 1; break; } o[y * w + x] = s; }
  return o;
}
function biggestBlob(m, w, h) {
  const seen = new Uint8Array(w * h); let best = null;
  for (let s = 0; s < w * h; s++) {
    if (!m[s] || seen[s]) continue;
    const st = [s], px = []; seen[s] = 1; let x0 = w, x1 = 0, y0 = h, y1 = 0;
    while (st.length) { const p = st.pop(); px.push(p); const x = p % w, y = (p / w) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const q of [p - 1, p + 1, p - w, p + w]) { if (q < 0 || q >= w * h || seen[q] || !m[q]) continue; if ((q === p - 1 && x === 0) || (q === p + 1 && x === w - 1)) continue; seen[q] = 1; st.push(q); } }
    if (!best || px.length > best.px.length) best = { px, x0, x1, y0, y1 };
  }
  return best;
}
/* Returns {present, score, area, box, mask}. baseMask = mask taken during calibration: only NEW bright shapes count. */
function paperAnalysis(rgba, w, h, exclude, baseMask) {
  const mask = brightMask(rgba, w, h, exclude), b = biggestBlob(mask, w, h);
  if (!b) return { present: false, score: 0, area: 0, mask };
  const area = b.px.length / (w * h), bw = b.x1 - b.x0 + 1, bh = b.y1 - b.y0 + 1, fill = b.px.length / (bw * bh), aspect = bw / bh;
  const border = (b.x0 === 0) + (b.x1 === w - 1) + (b.y0 === 0) + (b.y1 === h - 1);
  let old = 0; if (baseMask) for (const p of b.px) if (baseMask[p]) old++;
  const novel = baseMask ? 1 - old / b.px.length : 1;
  const present = area >= .012 && area <= .45 && fill >= .55 && aspect > .25 && aspect < 4 && border <= 1 && novel >= .65;
  return { present, score: +(Math.min(1, area / .05) * fill * novel).toFixed(2), area: +area.toFixed(3), box: [b.x0 / w, b.y0 / h, bw / w, bh / h], mask };
}

/* ------------------------------------------------------------ rule engine (pure: no DOM, easy to test) */
class Rules {
  constructor(profile, base) { this.p = PROFILES[profile] || PROFILES.strict; this.base = base || { yaw: 0, pitch: 0, ear: null, gx: 0, gy: 0 }; this.st = {}; this.hold = {}; }
  _track(key, on, t, hold, clear = 1200, grace = 700) {
    const c = this.st[key] || (this.st[key] = { ts: 0, fs: 0, active: false, last: -1e9, n: 0 }); let raise = false;
    if (on) { c.fs = 0; if (!c.ts) c.ts = t; } else { if (!c.fs) c.fs = t; if (c.ts && t - c.fs >= grace) c.ts = 0; }
    const sustained = c.ts && t - c.ts >= hold;
    if (sustained) { if (!c.active) { c.active = true; if (t - c.last >= this.p.gap) raise = true; } else if (t - c.last >= this.p.again) raise = true; }
    if (!on && c.active && c.fs && t - c.fs >= clear) c.active = false;
    if (raise) { c.last = t; c.n++; }
    return { raise, active: c.active, secs: c.ts ? (t - c.ts) / 1000 : 0 };
  }
  /* one-off page events (tab hidden etc.) */
  event(kind, t, detail) { const k = KINDS[kind]; return { kind, label: k[0], severity: k[1], detail: detail || '', t }; }
  step(s) {
    const P = this.p, b = this.base, t = s.t, out = [], act = [];
    const faces = (s.faces || []).filter(f => f.score >= .4 && f.w >= P.minFaceW);
    const main = faces.slice().sort((a, c) => c.w * c.h - a.w * a.h)[0];
    const covered = !!s.luma && (s.luma.mean < 22 || s.luma.std < 5);
    const objs = s.objects || [], persons = objs.filter(o => o.label === 'person' && o.score >= .5).length;
    const sig = { faces: faces.length, luma: s.luma ? Math.round(s.luma.mean) : null, objects: objs.map(o => o.label), paper: s.paper ? s.paper.score : 0, dyaw: 0, dpitch: 0, earRatio: 1, gx: 0, gy: 0 };
    let away = false, down = false, up = false, detA = '', detD = '', detU = '';
    if (main && main.pose) {
      const m = main.pose; sig.dyaw = Math.abs(m.yaw - b.yaw); sig.dpitch = m.pitch - b.pitch; sig.gx = Math.abs(m.gx - b.gx); sig.gy = m.gy - b.gy;
      sig.earRatio = m.ear != null && b.ear ? m.ear / b.ear : 1;
      away = sig.dyaw > P.away[1] || sig.gx > P.gaze[0];
      down = sig.dpitch > P.down[1] || sig.earRatio < P.ear || sig.gy > P.gaze[1];
      up = -sig.dpitch > P.up[1];
      detA = `Head turned ${Math.round(sig.dyaw)}deg / eyes ${sig.gx.toFixed(2)} off centre`; detD = `Head down ${Math.round(sig.dpitch)}deg, eyes ${Math.round(sig.earRatio * 100)}% open`; detU = `Head up ${Math.round(-sig.dpitch)}deg`;
    }
    const phone = objs.find(o => o.label === 'cell phone' && o.score >= P.phone[1]);
    const dev = objs.find(o => P.devices.includes(o.label) && o.score >= P.device[1]);
    const C = [
      ['covered', covered, P.covered, covered ? `Brightness ${sig.luma}, contrast ${Math.round(s.luma.std)}` : ''],
      ['no_face', !covered && !faces.length && !s.noDetector, P.noFace, 'No face found in the camera view'],
      ['multi_face', faces.length >= 2, P.multi, `${faces.length} faces in view`],
      ['extra_person', persons >= 2 && faces.length < 2, P.multi, `${persons} people in view`],
      ['looking_away', away, P.away[0], detA], ['looking_down', down, P.down[0], detD], ['looking_up', up, P.up[0], detU],
      ['phone', !!phone, P.phone[0], phone ? `Phone seen (${Math.round(phone.score * 100)}%)` : ''],
      ['device', !!dev, P.device[0], dev ? `${dev.label} seen (${Math.round(dev.score * 100)}%)` : ''],
      ['paper', P.paperOn && !!(s.paper && s.paper.present), P.paper[0], s.paper ? `Bright paper-like shape covering ${Math.round(s.paper.area * 100)}% of the view` : '']
    ];
    for (const [k, on, hold, detail] of C) {
      const r = this._track(k, on, t, hold);
      if (r.active) act.push(k);
      if (r.raise) out.push({ kind: k, label: KINDS[k][0], severity: KINDS[k][1], detail: detail + (r.secs > 4 ? ` (for ${Math.round(r.secs)} s)` : ''), t });
    }
    const crit = act.filter(k => KINDS[k][1] === 'critical'), warn = act.filter(k => KINDS[k][1] !== 'critical');
    const top = crit[0] || warn[0];
    return { status: crit.length ? 'alert' : warn.length ? 'warn' : 'secure', headline: top ? KINDS[top][0] : 'All clear', active: act, signals: sig, events: out };
  }
}
/* Calibration: median of samples taken while the person looks at the screen. */
function calibrate(samples) {
  const one = samples.filter(s => s.faces && s.faces.length === 1 && s.faces[0].pose), reasons = [];
  if (samples.length < 4) reasons.push('Not enough camera frames yet');
  else if (one.length < samples.length * .6) reasons.push(samples.some(s => s.faces && s.faces.length > 1) ? 'More than one face in view' : 'Your face is not clearly visible. Face the camera in good light.');
  if (reasons.length) return { ok: false, reasons };
  const f = k => median(one.map(s => s.faces[0].pose[k])), w = median(one.map(s => s.faces[0].w));
  const base = { yaw: f('yaw'), pitch: f('pitch'), ear: f('ear') || null, gx: f('gx'), gy: f('gy') };
  if (w < .1) reasons.push('Move closer to the camera');
  if (Math.abs(base.yaw) > 30) reasons.push('Face the screen straight on');
  if (base.ear != null && base.ear < .12) reasons.push('Eyes are not visible. Remove glare or open your eyes wide.');
  return { ok: !reasons.length, reasons, base };
}

/* ------------------------------------------------------------ browser engine */
class Engine {
  constructor(o) { Object.assign(this, { base: '/vendor/human/', profile: 'strict', onSample() {}, onEvent() {}, onState() {}, onEngine() {} }, o); this.rules = null; this.running = false; this.mode = 'none'; }
  async loadHuman() {
    if (!window.Human) await new Promise((res, rej) => { const s = document.createElement('script'); s.src = this.base + 'human.js'; s.onload = res; s.onerror = () => rej(new Error('detector files missing')); document.head.appendChild(s); });
    let lastErr;
    for (const backend of ['webgl', 'cpu']) {
      try {
        const h = new window.Human.Human({ backend, modelBasePath: this.base + 'models/', warmup: 'none', cacheSensitivity: 0, skipAllowed: false, filter: { enabled: true },
          face: { enabled: true, detector: { modelPath: 'blazeface.json', maxDetected: 5, minConfidence: .3, rotation: false, skipFrames: 0, skipTime: 0 }, mesh: { enabled: true }, iris: { enabled: true }, emotion: { enabled: false }, description: { enabled: false }, antispoof: { enabled: false }, liveness: { enabled: false } },
          body: { enabled: false }, hand: { enabled: false }, gesture: { enabled: false }, object: { enabled: true, modelPath: 'centernet.json', minConfidence: .25, maxDetected: 10, skipFrames: 0, skipTime: 0 } });
        await h.load(); await h.init(); this.human = h; this.backend = h.tf.getBackend(); return true;
      } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error('detector failed to start');
  }
  async start(video) {
    this.video = video; this.cv = document.createElement('canvas'); this.cv.width = 480; this.cv.height = 360; this.cx = this.cv.getContext('2d', { willReadFrequently: true });
    this.sm = document.createElement('canvas'); this.sm.width = 96; this.sm.height = 72; this.sx = this.sm.getContext('2d', { willReadFrequently: true });
    try { this.onEngine('loading'); await this.loadHuman(); this.mode = 'human'; this.onEngine('human', this.backend); }
    catch (e) {
      try { const r = await fetch('/api/exam/status').then(x => x.json()); if (!r.ready) throw 0; this.mode = 'server'; this.onEngine('server'); }
      catch { this.mode = 'none'; this.onEngine('none', String(e && e.message || e)); throw new Error('No detector could start. Check your internet or the server, then reload.'); }
    }
    this.running = true; this.lastOk = performance.now(); this.baseMask = null;
    this._pageEvents(); this._watch(); return this.mode;
  }
  stop() { this.running = false; clearInterval(this.wd); (this._off || []).forEach(f => f()); this._off = []; }
  frame() { this.cx.drawImage(this.video, 0, 0, 480, 360); return this.cv; }
  snapshot(q = .6) { try { return this.cv.toDataURL('image/jpeg', q); } catch { return null; } }
  async sample() {
    const t = performance.now(), cv = this.frame(); this.sx.drawImage(cv, 0, 0, 96, 72);
    const small = this.sx.getImageData(0, 0, 96, 72).data, s = { t, luma: lumaStats(small), faces: [], objects: [], noDetector: false };
    if (this.mode === 'human') {
      const r = await this.human.detect(cv);
      s.faces = r.face.map(f => ({ score: f.score, x: f.box[0] / 480, y: f.box[1] / 360, w: f.box[2] / 480, h: f.box[3] / 360, pose: faceMetrics(f.mesh, f.rotation && f.rotation.angle ? { yaw: f.rotation.angle.yaw * 180 / Math.PI, pitch: f.rotation.angle.pitch * 180 / Math.PI } : null) }));
      s.objects = (r.object || []).map(o => ({ label: o.label, score: o.score, box: [o.box[0] / 480, o.box[1] / 360, o.box[2] / 480, o.box[3] / 360] }));
    } else if (this.mode === 'server') {
      const blob = await new Promise(res => this.cv.toBlob(res, 'image/jpeg', .7));
      const r = await fetch('/api/exam/detect', { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob }).then(x => x.json());
      if (!r.faces) throw new Error(r.error || 'server detector failed');
      s.faces = r.faces.map(f => ({ score: .9, x: f.x, y: f.y, w: f.w, h: f.h, pose: null }));
    }
    s.paper = paperAnalysis(small, 96, 72, s.faces.map(f => [f.x - f.w * .15, f.y - f.h * .2, f.w * 1.3, f.h * 1.5]), this.baseMask);
    this.lastOk = performance.now(); this.last = s; return s;
  }
  async calibrate(ms = 3200) {
    const arr = [], end = performance.now() + ms; let lastPaper = null;
    const hard = performance.now() + 40000;
    while (this.running && (performance.now() < end || arr.length < 5) && performance.now() < hard) { const s = await this.sample(); arr.push(s); lastPaper = s.paper.mask; this.onSample(s, null); }
    const c = calibrate(arr);
    if (this.mode === 'server') { c.ok = arr.filter(s => s.faces.length === 1).length >= arr.length * .6; c.base = { yaw: 0, pitch: 0, ear: null, gx: 0, gy: 0 }; c.reasons = c.ok ? [] : ['Exactly one face must be visible']; }
    if (c.ok) { this.baseMask = lastPaper; this.rules = new Rules(this.profile, c.base); }
    return c;
  }
  async loop() {
    this.fps = 0;
    while (this.running) {
      const t0 = performance.now();
      try { const s = await this.sample(), r = this.rules.step(s); this.fps = .8 * this.fps + .2 * (1000 / Math.max(1, performance.now() - t0)); this.onSample(s, r); r.events.forEach(e => this.onEvent(e)); }
      catch (e) { await new Promise(r => setTimeout(r, 500)); }
      await new Promise(r => setTimeout(r, Math.max(30, 220 - (performance.now() - t0))));
    }
  }
  _watch() {
    this.wd = setInterval(() => {
      if (!this.running || !this.rules) return;
      const tr = this.video.srcObject && this.video.srcObject.getVideoTracks()[0];
      if (!tr || tr.readyState === 'ended') this._once('camera_lost', 'The camera stream ended');
      else if (performance.now() - this.lastOk > 12000) this._once("stalled", "No detection result for 12 s");
    }, 1000);
  }
  _once(kind, detail) { const t = performance.now(), c = this.rules.st['x_' + kind] || (this.rules.st['x_' + kind] = { last: -1e9 }); if (t - c.last > 10000) { c.last = t; this.onEvent(this.rules.event(kind, t, detail)); } }
  _pageEvents() {
    const on = (tgt, ev, fn) => { tgt.addEventListener(ev, fn); (this._off = this._off || []).push(() => tgt.removeEventListener(ev, fn)); };
    const fire = (k, d) => { if (this.rules) this.onEvent(this.rules.event(k, performance.now(), d)); };
    on(document, 'visibilitychange', () => { if (document.hidden) fire('tab_hidden', 'The exam tab was hidden or another window opened'); });
    on(document, 'fullscreenchange', () => { if (!document.fullscreenElement && this.wantFull) fire('fullscreen_exit', 'Full screen was closed'); });
    on(window, 'blur', () => { if (!document.hidden) fire('window_blur', 'Focus left the exam window'); });
    on(document, 'contextmenu', e => { e.preventDefault(); fire('right_click', 'Right-click menu blocked'); });
    on(document, 'keydown', e => { const k = (e.key || '').toLowerCase(), c = e.ctrlKey || e.metaKey;
      if (k === 'f12' || k === 'printscreen' || (c && e.shiftKey && ['i', 'j', 'c', 's'].includes(k)) || (c && ['u', 's', 'p', 'a', 'f', 'g'].includes(k)) || (e.altKey && k === 'tab') || k === 'meta' || k === 'os') { if (k !== 'meta' && k !== 'os') e.preventDefault(); fire('blocked_key', 'Pressed ' + (c ? 'Ctrl+' : '') + (e.shiftKey ? 'Shift+' : '') + (e.altKey ? 'Alt+' : '') + k.toUpperCase()); } });
    on(document, 'paste', () => fire('paste', 'Paste attempted on this page')); on(document, 'copy', () => fire('paste', 'Copy attempted on this page'));
  }
}
return { PROFILES, KINDS, faceMetrics, lumaStats, paperAnalysis, Rules, calibrate, Engine };
});
