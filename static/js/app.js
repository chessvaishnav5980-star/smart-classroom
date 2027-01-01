/* Smart Classroom front end - vanilla JS, no build step. */
(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ico = n => `<svg class="i"><use href="#i-${n}"/></svg>`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ls = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
};
const GRADS = ['#0e8f8a,#14b8a6', '#2563eb,#38bdf8', '#7c3aed,#c084fc', '#db2777,#fb7185', '#ea580c,#fbbf24', '#059669,#84cc16'];
const grad = id => { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return `linear-gradient(135deg,${GRADS[h % GRADS.length]})`; };
const setHTML = (el, html) => { if (el._h === html) return false; el._h = html; el.innerHTML = html; return true; };
const stCls = s => s === 'Present' ? 'ok' : s === 'Late' ? 'late' : 'no';
const prefs = { chime: true, voice: false, ...ls.get('prefs', {}) };
const initials = n => String(n).trim().split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();

let S = { students: [], stats: {}, device: {}, model: '', storage: 'local', today: '', events: [] };
let loaded = false;

/* ---------------------------------------------------------------- api */
async function api(path, o = {}) {
  const opt = { credentials: 'same-origin', ...o };
  if (o.json !== undefined) { opt.method = o.method || 'POST'; opt.headers = { 'Content-Type': 'application/json' }; opt.body = JSON.stringify(o.json); delete opt.json; }
  const r = await fetch(path, opt);
  let d = null; try { d = await r.json(); } catch {}
  if (r.status === 401 && d && d.login) { showLogin(); throw new Error('Login required'); }
  if (!r.ok) { const e = new Error((d && (d.error || d.message)) || r.statusText); e.data = d; throw e; }
  return d;
}

/* ---------------------------------------------------------------- toast / modal / confetti / ripple */
function toast(msg, type = 'ok') {
  const t = document.createElement('div');
  t.className = 'toast ' + (type === 'ok' ? '' : type);
  t.innerHTML = `<i>${ico(type === 'ok' ? 'check' : 'x')}</i><span>${esc(msg)}</span>`;
  $('#toasts').prepend(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, 3800);
}
function confetti() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const box = document.createElement('div'); box.className = 'conf';
  const cols = ['#14b8a6', '#0e8f8a', '#f59e0b', '#38bdf8', '#fb7185', '#84cc16'];
  for (let i = 0; i < 46; i++) {
    const p = document.createElement('i');
    p.style.cssText = `left:${40 + Math.random() * 20}%;top:30%;background:${cols[i % 6]};--x:${(Math.random() - .5) * 90}vw;--r:${Math.random() * 720}deg;animation-delay:${Math.random() * .25}s;animation-duration:${1.3 + Math.random()}s`;
    box.appendChild(p);
  }
  document.body.appendChild(box); setTimeout(() => box.remove(), 2800);
}
function modal(html) {
  lastFocus = document.activeElement; const m = $('#modal'); m.className = 'modal'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.hidden = false; m.innerHTML = `<div class="card">${html}</div>`; const f = m.querySelector('input,button,select'); if (f) setTimeout(() => f.focus(), 30); return m;
}
let lastFocus = null;
function closeModal() { if (lastFocus && lastFocus.focus) { try { lastFocus.focus(); } catch {} lastFocus = null; } const m = $('#modal'); m.hidden = true; m.className = ''; m.innerHTML = ''; }
function confirmBox(title, msg, okLabel = 'Confirm', danger = false) {
  return new Promise(res => {
    const m = modal(`<h3>${esc(title)}</h3><p class="muted" style="margin:8px 0 18px">${esc(msg)}</p>
      <div class="row" style="justify-content:flex-end"><button class="btn g" data-r="0">Cancel</button><button class="btn ${danger ? 'd' : 'p'}" data-r="1">${esc(okLabel)}</button></div>`);
    m.onclick = e => { const b = e.target.closest('[data-r]'); if (b || e.target === m) { closeModal(); res(!!b && b.dataset.r === '1'); } };
  });
}
function showLogin() {
  if ($('#pw')) return;
  const m = modal(`<h3>${ico('lock')} Sign in</h3><p class="muted" style="margin:6px 0">Teachers, students and parents: enter your code and password. Head: leave the code empty.</p>
    <form id="loginForm"><input type="text" id="lcode" placeholder="Your code (e.g. P2180015 or MHTR00)" autocomplete="username" autocapitalize="characters" style="margin-bottom:10px">
    <input type="password" id="pw" placeholder="Password" autocomplete="current-password" required>
    <button class="btn p" style="width:100%;margin-top:14px">Sign in</button></form>`);
  m.onclick = null; $('#lcode').focus();
  $('#loginForm').onsubmit = async e => {
    e.preventDefault();
    try { await api('/api/login', { json: { code: $('#lcode').value.trim(), password: $('#pw').value } }); closeModal(); location.reload(); }
    catch (err) { toast(err.message, 'bad'); $('#pw').select(); }
  };
}
document.addEventListener('click', e => {
  const b = e.target.closest('.btn'); if (!b) return;
  const r = b.getBoundingClientRect(), s = document.createElement('span'), d = Math.max(r.width, r.height);
  s.className = 'rip'; s.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX - r.left - d / 2}px;top:${e.clientY - r.top - d / 2}px`;
  b.appendChild(s); setTimeout(() => s.remove(), 600);
});

/* ---------------------------------------------------------------- theme / install / pwa */
function setTheme(t) { document.documentElement.dataset.theme = t; $('#themeBtn use').setAttribute('href', t === 'dark' ? '#i-sun' : '#i-moon'); ls.set('theme', t); }
setTheme(ls.get('theme', matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
$('#themeBtn').onclick = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
let deferred = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; $('#installBtn').hidden = false; });
$('#installBtn').onclick = async () => { if (deferred) { deferred.prompt(); deferred = null; $('#installBtn').hidden = true; } };
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) navigator.serviceWorker.register('/sw.js').catch(() => {});

/* ---------------------------------------------------------------- router with transitions */
const VIEWS = ['home', 'live', 'modes', 'exam', 'focus', 'quiz', 'presenter', 'schedule', 'groups', 'lesson', 'exit-ticket', 'seating', 'backup', 'homework', 'poll', 'register', 'students', 'reports', 'settings', 'accounts', 'portal'];
let cur = null;
function movePill() {
  const pill = $('#pill'), a = $('#links a.on');
  if (!a) { pill.style.opacity = 0; return; }
  pill.style.opacity = 1; pill.style.left = a.offsetLeft + 'px'; pill.style.width = a.offsetWidth + 'px';
}
async function show(name) {
  if (name === cur) return;
  const old = cur && $('#v-' + cur), nu = $('#v-' + name);
  if (cur === 'live') liveLeave(); if (cur === 'exam') examLeave(); if (cur === 'register') regLeave();
  if (old) { old.classList.add('out'); old.classList.remove('show'); await sleep(190); old.classList.remove('out'); }
  cur = name;
  $$('[data-v]').forEach(a => { const on = a.dataset.v === name; a.classList.toggle('on', on); on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'); });
  movePill(); scrollTo({ top: 0, behavior: 'instant' });
  nu.classList.add('show'); document.title = 'Smart Classroom - ' + name[0].toUpperCase() + name.slice(1);
  ({ live: liveEnter, exam: examEnter, modes: renderModes, focus: renderFocus, quiz: renderQuiz, presenter: renderPresenter, schedule: renderSchedule, groups: renderGroups, lesson: renderLesson, 'exit-ticket': renderExitTickets, seating: renderSeating, backup: renderBackup, homework: renderHomework, poll: renderPoll, register: regEnter, students: () => { stuAnim = true; renderStudents(); }, reports: repEnter, settings: renderSettings, home: renderHome, accounts: accountsEnter, portal: renderPortal })[name]?.();
}
function route() {
  const h = location.hash;
  if (h && !h.startsWith('#/')) { if (!cur) show('home'); setTimeout(() => $(h)?.scrollIntoView({ behavior: 'smooth' }), 250); return; }
  let n = h.replace('#/', '') || 'home';
  if (PORTAL()) n = 'portal';
  show(VIEWS.includes(n) ? n : 'home');
}
addEventListener('hashchange', route); addEventListener('resize', movePill);
const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: .12 });
$$('.rv').forEach(el => io.observe(el));

/* ---------------------------------------------------------------- state */
function count(el, to) {
  const from = +el.dataset.v0 || 0; el.dataset.v0 = to; if (from === to) { el.textContent = to; return; }
  const t0 = performance.now();
  (function f(t) { const k = Math.min(1, (t - t0) / 900), e = 1 - Math.pow(1 - k, 3); el.textContent = Math.round(from + (to - from) * e); if (k < 1) requestAnimationFrame(f); })(t0);
}
async function refresh() {
  try { S = await api('/api/state'); } catch (e) { if (!S) { const g = $('#stuGrid'); if (g) g.innerHTML = '<div class="card"><b>Could not load data.</b><br><span class="muted">' + esc(e.message || 'Server not responding') + '. If this keeps happening, check the Supabase keys in Render and that supabase/schema.sql was run.</span></div>'; } return; }
  loaded = true; renderHome(); renderSelectors(); updateConn(); renderControls();
  if (cur === 'students') renderStudents(); if (cur === 'settings') renderSettings(); if (cur === 'register') renderReg();
  $('#modelNote').textContent = S.model || '';
}
function renderHome() { $$('[data-count]').forEach(el => count(el, S.stats?.[el.dataset.count] || 0)); }

/* ---------------------------------------------------------------- Arduino: Web Serial + server bridge */
const ser = { port: null, writer: null, on: false };
const arduinoOnline = () => ser.on || !!S.device?.connected;
async function serOpen(port) {
  await port.open({ baudRate: 9600 });
  ser.port = port; ser.on = true;
  const enc = new TextEncoderStream(); enc.readable.pipeTo(port.writable).catch(() => {}); ser.writer = enc.writable.getWriter();
  updateConn(); readLoop(port);
  setTimeout(() => sendArduino('STATUS').catch(() => {}), 2200); // Uno resets when the port opens
}
async function serConnect() {
  if (!('serial' in navigator)) return toast('USB connection needs Chrome or Edge', 'warn');
  try { await serOpen(await navigator.serial.requestPort()); toast('Arduino connected over USB'); }
  catch (e) { if (e.name !== 'NotFoundError') toast('Could not open the port: ' + e.message, 'bad'); }
}
async function readLoop(port) {
  const dec = new TextDecoderStream(); port.readable.pipeTo(dec.writable).catch(() => {});
  const rd = dec.readable.getReader(); let buf = '';
  try {
    for (;;) {
      const { value, done } = await rd.read(); if (done) break;
      buf += value; let i;
      while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (line) onLine(line); }
    }
  } catch {}
  ser.on = false; ser.writer = null; updateConn(); toast('Arduino disconnected', 'warn');
}
function applyServoConfigLine(line) {
  if (!String(line).startsWith('SERVO_CONFIG:')) return false;
  const values = String(line).slice('SERVO_CONFIG:'.length).split(':').map(Number);
  if (values.length !== 3 || values.some(v => !Number.isFinite(v))) return false;
  const cfg = { open: values[0], closed: values[1], duration: values[2] };
  if (cfg.open < 0 || cfg.open > 180 || cfg.closed < 0 || cfg.closed > 180 || Math.abs(cfg.open - cfg.closed) < 10 || cfg.duration < 1 || cfg.duration > 15) return false;
  ls.set('servoCalibration', cfg);
  if ($('#servoOpenAngle') && document.activeElement !== $('#servoOpenAngle')) $('#servoOpenAngle').value = cfg.open;
  if ($('#servoClosedAngle') && document.activeElement !== $('#servoClosedAngle')) $('#servoClosedAngle').value = cfg.closed;
  if ($('#servoOpenDuration') && document.activeElement !== $('#servoOpenDuration')) $('#servoOpenDuration').value = cfg.duration;
  if ($('#servoCalNote')) $('#servoCalNote').textContent = `Loaded from Arduino: OPEN ${cfg.open}°, CLOSED ${cfg.closed}°, hold ${cfg.duration}s.`;
  return true;
}
async function onLine(line) {
  try { wizLine(line); } catch (_) {}
  api('/api/log', { json: { msg: line } }).catch(() => {});
  if (line.startsWith('SERVO_CONFIG:')) applyServoConfigLine(line);
  if (line === 'SERVO_ANGLES_SAVED' || line === 'SERVO_DURATION_SAVED') { if ($('#servoCalNote')) $('#servoCalNote').textContent = 'Arduino confirmed the servo setting was saved.'; }
  if (line.startsWith('ERROR:') && $('#servoCalNote')) $('#servoCalNote').textContent = 'Arduino error: ' + line.slice(6);
  if (line.startsWith('MATCH:')) {
    try { const r = await api('/api/fingerprint/match', { json: { id: +line.split(':')[1] } }); if (r.marked && !r.servo_sent) sendArduino('SERVO:' + r.servo).catch(() => {}); pollEvents(); }
    catch (e) { toast(e.message || 'Unassigned fingerprint', 'warn'); }
  }
}
async function sendArduino(cmd) {
  if (ser.on && ser.writer) { await ser.writer.write(cmd + '\n'); return { ok: true }; }
  try { return await api('/api/arduino/command', { json: { cmd } }); }
  catch { throw new Error('Arduino not connected. Press "Connect Arduino (USB)".'); }
}
let scanning = true;
function updateConn() {
  const on = arduinoOnline();
  $('#navDot').className = 'dot ' + (on ? 'on' : ''); $('#navTxt').textContent = on ? 'Arduino online' : 'Arduino offline';
  $('#fpOrb').classList.toggle('wait', on && scanning);
  $('#fpNote').textContent = on ? (scanning ? 'Place an enrolled finger on the sensor.' : 'Scanning is paused.') : 'Connect the Arduino to start scanning.';
  $('#scanBtn').disabled = !on; $('#scanBtn').textContent = scanning ? 'Pause scanning' : 'Start scanning';
  $$('#serBtn span').forEach(s => s.textContent = ser.on ? 'USB connected' : 'Connect Arduino (USB)');
}
$('#serBtn').onclick = $('#serBtn2').onclick = serConnect;
$('#scanBtn').onclick = async () => { try { await sendArduino('SCAN:' + (scanning ? 0 : 1)); scanning = !scanning; updateConn(); } catch (e) { toast(e.message, 'bad'); } };
$('#pingBtn').onclick = async () => { try { await sendArduino('STATUS'); toast('Status request sent'); } catch (e) { toast(e.message, 'bad'); } };

/* ---------------------------------------------------------------- events feed + matches */
let lastEv = 0, firstPoll = true, lastKey = '', netFails = 0;
function feedItem(e) { return `<div class="fi ${esc(e.kind)}"><time>${esc(e.time)}</time><span>${esc(e.msg)}</span></div>`; }
async function pollEvents() {
  if (document.hidden) return;
  let d; try { d = await api('/api/events?since=' + lastEv); netFails = 0; $('#netbar').hidden = true; }
  catch (e) { if (e.message !== 'Login required' && ++netFails >= 2) $('#netbar').hidden = false; return; }
  lastEv = d.last;
  const feed = $('#feed');
  for (const e of d.events) {
    feed.insertAdjacentHTML('afterbegin', feedItem(e));
    if (!firstPoll && e.kind === 'match') { toast(e.msg); confetti(); }
    if (e.msg.startsWith('Arduino: SERVO_CONFIG:')) applyServoConfigLine(e.msg.slice(9));
    if (e.msg.startsWith('Arduino: SERVO_ANGLES_SAVED') || e.msg.startsWith('Arduino: SERVO_DURATION_SAVED')) { if ($('#servoCalNote')) $('#servoCalNote').textContent = 'Arduino confirmed the servo setting was saved.'; }
    if (/^Arduino: ENROLL_/.test(e.msg)) enrollEvent(e.msg.slice(9));
  }
  while (feed.children.length > 40) feed.lastChild.remove();
  if (d.last_match) {
    const k = d.last_match.student_id + d.last_match.time;
    if (k !== lastKey) { lastKey = k; if (!firstPoll) matchFx(d.last_match); else renderLast(d.last_match, false); }
  }
  firstPoll = false;
  if (d.events.some(e => e.kind === 'match')) { refresh(); if (cur === 'live') renderToday(); if (cur === 'reports') loadReport(); }
}
function renderLast(m, anim = true) {
  $('#lastCard').innerHTML = `<h3>Latest check-in</h3><div class="last ${anim ? 'pop' : ''}" style="margin-top:12px"><div class="av" style="background:${grad(m.student_id)}">${esc(initials(m.name))}</div>
    <div><b style="font-size:1.1rem">${esc(m.name)}</b><div class="muted">${esc(m.student_id)} - ${esc(m.method)} - ${esc(m.time)}</div><div class="tagrow" style="margin-top:6px"><span class="tg ${stCls(m.status || 'Present')}">${esc(m.status || 'Present')}</span><span class="tg">Servo ${esc(m.servo)}</span></div></div></div>`;
}
let wTimer = 0, actx = null;
function chime() {
  if (!prefs.chime) return;
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)(); actx.resume?.();
    const t = actx.currentTime;
    [[660, 0], [880, .12], [1320, .24]].forEach(([f, d]) => { const o = actx.createOscillator(), g = actx.createGain(); o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0, t + d); g.gain.linearRampToValueAtTime(.16, t + d + .02); g.gain.exponentialRampToValueAtTime(.001, t + d + .35);
      o.connect(g).connect(actx.destination); o.start(t + d); o.stop(t + d + .4); });
  } catch {}
}
function speak(name) {
  if (!prefs.voice || !('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance('Welcome, ' + name); speechSynthesis.cancel(); speechSynthesis.speak(u);
}
function welcome(m) {
  const w = $('#welcome'); clearTimeout(wTimer);
  $('#wAv').style.background = grad(m.student_id); $('#wAv').textContent = initials(m.name);
  $('#wSub').textContent = m.status === 'Late' ? 'Marked late' : 'Attendance saved';
  $('#wName').textContent = m.name; $('#wSeat').textContent = 'Seat ' + m.servo + ' unlocked - ' + m.method;
  w.classList.remove('out'); w.hidden = false; void w.offsetWidth; w.style.animation = 'none'; void w.offsetWidth; w.style.animation = '';
  wTimer = setTimeout(() => { w.classList.add('out'); setTimeout(() => { w.hidden = true; w.classList.remove('out'); }, 350); }, 3600);
}
function matchFx(m) {
  welcome(m); chime(); speak(m.name);
  renderLast(m); const b = $$('#servos b')[m.servo - 1];
  if (b) { b.classList.add('open'); setTimeout(() => b.classList.remove('open'), 3000); }
  const c = $('#cam'); c.classList.add('ok'); setTimeout(() => c.classList.remove('ok'), 1000);
}
async function renderToday() {
  try {
    const d = await api('/api/attendance');
    $('#todayList').innerHTML = d.rows.length ? d.rows.slice().reverse().map(r => `<div class="fi match"><time>${esc(r.Time)}</time><span>${esc(r['Student Name'])} - ${esc(r.Method)}${r.Status === 'Late' ? ' (late)' : ''}</span></div>`).join('') : '<p class="muted">Nobody yet today.</p>';
  } catch {}
}

/* ---------------------------------------------------------------- live camera */
const live = { stream: null, run: 0, want: true };
const grab = (video, w = 480) => new Promise(res => {
  const c = document.createElement('canvas'); c.width = w; c.height = Math.round(w * video.videoHeight / video.videoWidth) || 360;
  c.getContext('2d').drawImage(video, 0, 0, c.width, c.height); c.toBlob(res, 'image/jpeg', .72);
});
async function openStream(video) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera needs HTTPS or localhost');
  const s = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' }, audio: false });
  video.srcObject = s; await video.play().catch(() => {}); return s;
}
const stopStream = s => s && s.getTracks().forEach(t => t.stop());
function camUI(on, msg) {
  $('#cam').classList.toggle('run', on); $('#camPh').hidden = on; $('#camDot').className = 'dot ' + (on ? 'on' : '');
  $('#camState').textContent = on ? 'Camera on' : 'Camera off'; $('#camBtn span').textContent = on ? 'Stop camera' : 'Start camera';
  if (msg) $('#camPh div').textContent = msg;
  if (!on) $('#camTag').hidden = true;
}
async function startLive() {
  if (live.stream) return;
  try { live.stream = await openStream($('#vid')); camUI(true); const id = ++live.run; liveLoop(id); ovLoop(id); }
  catch (e) { live.stream = null; camUI(false, e.name === 'NotAllowedError' ? 'Camera permission was denied' : e.message); }
}
function stopLive() { live.run++; stopStream(live.stream); live.stream = null; $('#vid').srcObject = null; camUI(false, 'Camera is off'); }
function tag(txt, color) { const t = $('#camTag'); t.hidden = !txt; setHTML(t, txt ? `<span class="dot" style="background:${color}"></span>${esc(txt)}` : ''); }
/* Overlay: the face box glides toward each new detection instead of jumping. */
const ovs = { box: null, tgt: null, color: '#14b8a6', label: '', alpha: 0, seen: 0 };
function setTarget(box, color, label) {
  if (box) { ovs.tgt = box; ovs.color = color; ovs.label = label || ''; ovs.seen = performance.now(); if (!ovs.box) ovs.box = { ...box }; }
  else if (performance.now() - ovs.seen > 400) ovs.tgt = null;
}
function ovLoop(id) {
  const o = $('#ov'), g = o.getContext('2d');
  (function frame() {
    if (live.run !== id) { g.clearRect(0, 0, o.width, o.height); ovs.box = ovs.tgt = null; ovs.alpha = 0; return; }
    const r = o.getBoundingClientRect(), dpr = devicePixelRatio || 1;
    if (o.width !== Math.round(r.width * dpr)) { o.width = Math.round(r.width * dpr); o.height = Math.round(r.height * dpr); }
    g.clearRect(0, 0, o.width, o.height);
    ovs.alpha += ((ovs.tgt ? 1 : 0) - ovs.alpha) * .25;
    if (ovs.tgt && ovs.box) for (const k of ['x', 'y', 'w', 'h']) ovs.box[k] += (ovs.tgt[k] - ovs.box[k]) * .3;
    if (ovs.box && ovs.alpha > .03) {
      const b = ovs.box, x = (1 - b.x - b.w) * o.width, y = b.y * o.height, w = b.w * o.width, h = b.h * o.height;
      g.globalAlpha = ovs.alpha; g.lineWidth = 4 * dpr; g.strokeStyle = ovs.color; g.beginPath(); g.roundRect(x, y, w, h, 18 * dpr); g.stroke();
      if (ovs.label) { g.font = `700 ${15 * dpr}px Inter,sans-serif`; const tw = g.measureText(ovs.label).width + 20 * dpr, ty = Math.max(0, y - 32 * dpr);
        g.fillStyle = ovs.color; g.beginPath(); g.roundRect(x, ty, tw, 28 * dpr, 10 * dpr); g.fill(); g.fillStyle = '#fff'; g.fillText(ovs.label, x + 10 * dpr, ty + 19 * dpr); }
      g.globalAlpha = 1;
    }
    requestAnimationFrame(frame);
  })();
}
async function liveLoop(id) {          // next frame is sent as soon as the last answer arrives (min 90 ms gap)
  while (live.run === id) { const t0 = performance.now(); const ok = await liveTick(); await sleep(ok ? Math.max(90, 260 - (performance.now() - t0)) : 900); }
}
async function liveTick() {
  const v = $('#vid'); if (!live.stream || v.readyState < 2 || document.hidden) return true;
  try {
    const blob = await grab(v);
    const r = await api('/api/recognize', { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
    if (!live.stream) return true;
    if (r.status === 'no_face') { setTarget(null); tag('Looking for a face...', '#9bb'); }
    else if (r.status === 'no_model') { setTarget(r.box, '#f59e0b', 'Not trained'); tag('Register faces and train the model', '#f59e0b'); }
    else if (r.status === 'unknown') { setTarget(r.box, '#f59e0b', 'Unknown'); tag('Face not registered', '#f59e0b'); }
    else if (r.status === 'closed') { setTarget(r.box, '#e5484d', 'Closed'); tag('Check-in is closed by the teacher', '#e5484d'); }
    else if (r.status === 'error') { setTarget(null); tag(r.message || 'Recognition error', '#e5484d'); }
    else if (r.status === 'match') {
      setTarget(r.box, r.marked || r.already ? '#12b76a' : '#14b8a6', r.student.name);
      if (r.marked) { tag(`${r.student.name} - attendance saved`, '#12b76a'); if (!r.servo_sent) sendArduino('SERVO:' + r.servo).catch(() => {}); pollEvents(); }
      else if (r.already) tag(`${r.student.name} - already present today`, '#12b76a');
      else tag(`Confirming ${r.student.name}...`, '#14b8a6');
    }
    return true;
  } catch { return false; }
}
function liveEnter() {
  $('#servos').innerHTML = [1, 2, 3, 4, 5, 6].map(n => `<b>${n}</b>`).join(''); renderToday(); updateConn();
  if (live.want) startLive();
}
function liveLeave() { stopLive(); }
function syncPrefs() { $('#chimeBtn').setAttribute('aria-pressed', prefs.chime); $('#voiceBtn').setAttribute('aria-pressed', prefs.voice); ls.set('prefs', prefs); }
$('#chimeBtn').onclick = () => { prefs.chime = !prefs.chime; syncPrefs(); if (prefs.chime) chime(); };
$('#voiceBtn').onclick = () => { prefs.voice = !prefs.voice; syncPrefs(); if (prefs.voice) speak('test'); };
$('#kioskBtn').onclick = () => { const c = $('#camCard'); if (document.fullscreenElement) document.exitFullscreen(); else if (c.requestFullscreen) c.requestFullscreen().catch(() => toast('Full screen was blocked', 'warn')); else toast('Full screen is not supported here', 'warn'); };
document.addEventListener('fullscreenchange', () => { $('#kioskBtn').textContent = document.fullscreenElement ? 'Exit kiosk' : 'Kiosk mode'; });
syncPrefs();
$('#camBtn').onclick = () => { if (live.stream) { live.want = false; stopLive(); } else { live.want = true; startLive(); } };


/* ---------------------------------------------------------------- exam mode: strict in-browser proctoring (Human face mesh + objects + paper heuristic) */
const exam = {
  stream: null, running: false, audio: null, alarmTimer: null, alarmTimeout: null, volume: .60, voiceEnabled: true,
  engine: null, session: null, alerts: [], lastEvid: 0, pollTimer: null, seen: new Set(), sig: null, ovRaf: 0
};
const KIND_LABEL = { no_face: 'No face visible', multi_face: 'More than one face', extra_person: 'Extra person in view', looking_away: 'Looking away from screen', looking_down: 'Looking down (notes?)', looking_up: 'Looking up', phone: 'Phone detected', device: 'Device detected', paper: 'Paper / chit detected', covered: 'Camera covered or too dark', stalled: 'Video stalled', camera_lost: 'Camera lost', tab_hidden: 'Left exam tab', fullscreen_exit: 'Exited fullscreen', paste: 'Copy / paste used', repeat_down: 'Repeatedly looking down (copying?)', repeat_away: 'Repeatedly looking away', talking: 'Talking or loud noise', window_blur: 'Switched window', blocked_key: 'Blocked shortcut', right_click: 'Right-click attempted', test: 'Test alert' };
function tsDate(t) { return typeof t === 'number' ? new Date(t) : new Date(t); }
window.lightbox = lightbox; function lightbox(src) { modal(`<img src="${esc(src)}" alt="evidence" style="max-width:100%;border-radius:12px"><div class="row" style="margin-top:10px"><button class="btn" id="lbClose">Close</button></div>`); $('#lbClose').onclick = closeModal; }
function setBanner(cls, text) { const b = $('#exBanner'); b.className = 'exban ' + cls; b.textContent = text; }
function examStatusRows(rows) { $('#examStatus').innerHTML = rows.map(r => `<div class="fi"><span>${esc(r[0])}</span><b>${esc(String(r[1]))}</b></div>`).join(''); }
function announceReview(message) {
  if (!exam.voiceEnabled || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(message);
  u.volume = Math.max(0, Math.min(1, exam.volume)); u.rate = 0.95;
  window.speechSynthesis.speak(u);
}
function ensureExamAudio() {
  if (!exam.audio) { const A = window.AudioContext || window.webkitAudioContext; if (A) exam.audio = new A(); }
  if (exam.audio?.state === 'suspended') exam.audio.resume().catch(() => {});
}
function alarmTone(freq = 660) {
  if (!exam.audio || exam.volume <= 0) return;
  const t = exam.audio.currentTime, osc = exam.audio.createOscillator(), gain = exam.audio.createGain();
  osc.type = freq > 700 ? 'square' : 'sine'; osc.frequency.setValueAtTime(freq, t);
  gain.gain.setValueAtTime(0, t); gain.gain.linearRampToValueAtTime(.14 * exam.volume, t + .02);
  gain.gain.setValueAtTime(.14 * exam.volume, t + .20); gain.gain.linearRampToValueAtTime(0, t + .24);
  osc.connect(gain).connect(exam.audio.destination); osc.start(t); osc.stop(t + .25);
}
function startAlarm(autoStopMs = 0) {
  ensureExamAudio();
  if (!exam.alarmTimer) {
    $('#alarmState').textContent = 'Siren active'; $('#alarmStop').disabled = false;
    let hi = false; alarmTone(880); exam.alarmTimer = setInterval(() => { hi = !hi; alarmTone(hi ? 660 : 880); }, 350);
  }
  if (autoStopMs > 0) { clearTimeout(exam.alarmTimeout); exam.alarmTimeout = setTimeout(stopAlarm, autoStopMs); }
}
function stopAlarm() {
  clearInterval(exam.alarmTimer); exam.alarmTimer = null; clearTimeout(exam.alarmTimeout); exam.alarmTimeout = null;
  $('#alarmState').textContent = 'Voice alerts ' + (exam.voiceEnabled ? 'enabled' : 'disabled');
  $('#alarmStop').disabled = true; $('#alarmToggle').textContent = exam.voiceEnabled ? 'Disable voice alerts' : 'Enable voice alerts';
}
const WEIGHT = { critical: 12, warn: 5, warning: 5 };
function integrity() { const pen = exam.alerts.reduce((n, a) => n + (a.kind === 'test' ? 0 : (WEIGHT[a.severity] || 5)), 0); return Math.max(0, 100 - pen); }
function showCandidateWarning(text) {
  let o = $('#exWarn'); if (!o) { o = document.createElement('div'); o.id = 'exWarn'; o.style.cssText = 'position:fixed;left:50%;top:18px;transform:translateX(-50%);z-index:99999;background:#c53030;color:#fff;padding:14px 26px;border-radius:14px;font:800 1.1rem system-ui;box-shadow:0 10px 40px #0008;display:none'; document.body.appendChild(o); }
  o.textContent = '⚠ ' + text + ' — please follow the exam rules'; o.style.display = 'block'; clearTimeout(o._t); o._t = setTimeout(() => o.style.display = 'none', 4000);
}
async function startMicWatch() {
  try {
    const ms = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false } }); exam.mic = ms;
    const A = new (window.AudioContext || window.webkitAudioContext)(), an = A.createAnalyser(); an.fftSize = 1024; A.createMediaStreamSource(ms).connect(an); exam.micCtx = A;
    const buf = new Uint8Array(an.fftSize); let floor = null, loud = 0, last = 0, n = 0;
    exam.micTimer = setInterval(() => {
      an.getByteTimeDomainData(buf); let sum = 0; for (const v of buf) sum += (v - 128) * (v - 128); const rms = Math.sqrt(sum / buf.length) / 128;
      n++; if (n <= 20) { floor = floor == null ? rms : Math.max(floor, rms); return; }
      loud = rms > Math.max(floor * 2.5, floor + 0.04) ? loud + 1 : Math.max(0, loud - 1);
      if (loud >= 6 && Date.now() - last > 15000) { last = Date.now(); loud = 0; pushEvent({ kind: 'talking', severity: 'warning', detail: 'Sustained speech-level sound in the room' }); }
    }, 150);
  } catch (_) { toast('Microphone not allowed: talking detection is off', 'warn'); }
}
function stopMicWatch() { clearInterval(exam.micTimer); try { exam.mic && exam.mic.getTracks().forEach(t => t.stop()); exam.micCtx && exam.micCtx.close(); } catch (_) {} exam.mic = null; }
function renderAlerts() {
  const box = $('#examAlerts');
  if (!exam.alerts.length) { box.innerHTML = '<p class="muted">No alerts yet.</p>'; return; }
  box.innerHTML = exam.alerts.slice(0, 80).map(a => `<div class="fi"><time>${esc(tsDate(a.ts).toLocaleTimeString())}</time><span><b>${esc(KIND_LABEL[a.kind] || a.label || a.kind)}</b>${a.severity === 'critical' ? ' <small style="color:#c53030">CRITICAL</small>' : ''}<br><small>${esc(a.detail || '')}</small></span>${a.evidence ? `<img class="exthumb" loading="lazy" data-src="/api/exam/evidence/${encodeURIComponent(a.evidence)}" alt="evidence">` : ''}</div>`).join('');
  box.querySelectorAll('img.exthumb').forEach(im => { im.src = im.dataset.src; im.onclick = () => lightbox(im.dataset.src); });
  const crit = exam.alerts.filter(a => a.severity === 'critical').length;
  $('#exSum').textContent = `${exam.alerts.length} alert(s) · ${crit} critical · integrity score ${integrity()}/100`;
}
async function pushEvent(ev) {
  const rec = { ts: Date.now(), kind: ev.kind, severity: ev.severity || 'warn', label: KIND_LABEL[ev.kind] || ev.kind, detail: ev.detail || '' };
  exam.alerts.unshift(rec); renderAlerts();
  if (ev.severity === 'critical' || ev.kind === 'paper' || ev.kind === 'phone') startAlarm(4000); else alarmTone(660);
  announceReview('Alert. ' + rec.label + '.'); if (ev.kind !== 'test') showCandidateWarning(rec.label);
  if (!exam.session) return;
  let evidence = null;
  if (Date.now() - exam.lastEvid > 4000 && exam.engine) { try { evidence = exam.engine.snapshot(.7); exam.lastEvid = Date.now(); } catch (_) {} }
  try {
    const r = await api('/api/exam/event', { json: { session_id: exam.session, kind: ev.kind, severity: rec.severity, label: rec.label, detail: String(rec.detail).slice(0, 300), evidence } });
    const ev2 = r && r.event; if (ev2) { rec.id = ev2.id; exam.seen.add(ev2.id); if (ev2.evidence) rec.evidence = ev2.evidence; renderAlerts(); }
  } catch (e) { toast('Could not save alert: ' + e.message, 'bad'); }
}
function drawOverlay(s, res) {
  const c = $('#exOv'), v = $('#examVid'); if (!c || !v.videoWidth) return;
  const W = c.width = v.videoWidth, H = c.height = v.videoHeight, g = c.getContext('2d'), fs = Math.max(13, Math.round(W / 38));
  g.clearRect(0, 0, W, H); g.lineWidth = Math.max(2, W / 230); g.font = `700 ${fs}px system-ui,sans-serif`; g.textBaseline = 'top';
  const mx = (x, w) => W - (x + w) * W;                       /* the video is shown mirrored, so mirror the boxes (text stays readable) */
  const tag = (x, y, text, col) => { const tw = g.measureText(text).width + 12; g.fillStyle = col; g.fillRect(x, Math.max(0, y - fs - 8), tw, fs + 8); g.fillStyle = '#fff'; g.fillText(text, x + 6, Math.max(0, y - fs - 8) + 4); };
  const act = new Set(res ? res.active : []);
  (s.faces || []).forEach((f, i) => {
    const bad = i > 0 || act.has('looking_away') || act.has('looking_down') || act.has('looking_up') || act.has('repeat_down') || act.has('repeat_away');
    const col = i > 0 ? '#e53e3e' : bad ? '#e53e3e' : (res && res.pose && res.pose !== 'Facing screen') ? '#dd8a00' : '#1fbf84';
    g.strokeStyle = col; const x = mx(f.x, f.w), y = f.y * H; g.strokeRect(x, y, f.w * W, f.h * H);
    const p = f.pose; let lab = i > 0 ? 'EXTRA PERSON' : (res ? res.pose : 'Face');
    if (i === 0 && p && res) { const sg = res.signals; lab += `  ·  turn ${Math.round(sg.dyaw)}°  tilt ${Math.round(sg.dpitch)}°`; }
    tag(x, y, lab, col);
    if (p && i === 0) { g.fillStyle = col; const cx = x + f.w * W / 2, cy = y + f.h * H * .42; g.beginPath(); g.arc(cx + (-(p.gx || 0)) * f.w * W * .6, cy + (p.gy || 0) * f.h * H * .5, Math.max(3, W / 120), 0, 7); g.fill(); }
  });
  (s.objects || []).forEach(o => {
    if (o.label === 'person') return; const hot = ['cell phone', 'book', 'laptop', 'tv', 'remote'].includes(o.label), b = o.box;
    g.strokeStyle = hot ? '#e53e3e' : '#8899aa'; const x = mx(b[0], b[2]); g.strokeRect(x, b[1] * H, b[2] * W, b[3] * H); tag(x, b[1] * H, `${o.label.toUpperCase()} ${Math.round(o.score * 100)}%`, hot ? '#e53e3e' : '#667788');
  });
  if (s.paper && s.paper.box && (s.paper.present || s.paper.score > .25)) { const b = s.paper.box; g.strokeStyle = s.paper.present ? '#e53e3e' : '#dd8a00'; g.setLineDash([8, 5]); const x = mx(b[0], b[2]); g.strokeRect(x, b[1] * H, b[2] * W, b[3] * H); g.setLineDash([]); tag(x, b[1] * H, s.paper.present ? 'PAPER / CHIT' : 'possible paper', s.paper.present ? '#e53e3e' : '#dd8a00'); }
  if (res && res.pending && res.pending.length) { const t = res.pending.map(p => `${KIND_LABEL[p.kind] || p.kind} ${p.secs}/${p.hold}s`).join('   '); g.fillStyle = '#000a'; g.fillRect(0, H - fs - 14, W, fs + 14); g.fillStyle = '#ffd36b'; g.fillText('⏱ ' + t, 10, H - fs - 8); }
}
function onSample(s, res) {
  drawOverlay(s, res);
  if (!res) return;
  const f = (s.faces || [])[0], p = f && f.pose;
  const cls = res.status === 'alert' ? 'alert' : res.status === 'warn' ? 'warn' : 'secure';
  setBanner(cls, (res.status === 'secure' ? 'SECURE' : res.status.toUpperCase()) + (res.headline ? ' · ' + res.headline : ''));
  examStatusRows([
    ['Detector', exam.engine.engineName || 'running'],
    ['Faces', (s.faces || []).length],
    ['Head turn / tilt', p ? `${(p.yaw || 0).toFixed?.(0) ?? p.yaw}° / ${(p.pitch || 0).toFixed?.(0) ?? p.pitch}°` : '—'],
    ['Eyes open', p && p.ear != null ? p.ear.toFixed(2) : '—'],
    ['Objects', (s.objects || []).map(o => o.label).join(', ') || 'none'],
    ['Paper score', s.paper ? (s.paper.present ? 'PRESENT ' : '') + (s.paper.score ?? 0).toFixed?.(2) : '—'],
    ['Light', s.luma ? Math.round(s.luma.mean) : '—'],
    ['Looking', res.pose + (res.pending && res.pending.length ? ' (' + res.pending.map(p => (KIND_LABEL[p.kind] || p.kind) + ' ' + p.secs + 's').join(', ') + ')' : '')],
    ['Glances / min', `down ${res.signals.rep_down ?? 0}s · away ${res.signals.rep_away ?? 0}s`],
    ['Speed', exam.engine.fps ? exam.engine.fps.toFixed(1) + ' checks/s' : '—'],
    ['Active signals', (res.active || []).map(k => KIND_LABEL[k] || k).join(', ') || 'none']
  ]);
}
async function examEnter() {
  examStatusRows([['Engine', 'Not started'], ['Camera', 'Off']]);
  $('#exStuList').innerHTML = (S?.students || []).map(s => `<option value="${esc(s.student_id)}">${esc(s.name)}</option>`).join('');
  silenceStatus(); loadPast();
}
function examLeave() { stopExam(true); stopSilence(); stopAlarm(); }
async function loadPast() {
  try {
    const d = await api('/api/exam/sessions'); const list = d.sessions || d || [];
    $('#exPast').innerHTML = list.length ? list.slice(0, 15).map(s => `<div class="fi"><time>${esc(tsDate(s.started_at).toLocaleString())}</time><span>${esc(s.candidate || 'Session')} · ${esc(s.strictness || '')}</span><a class="btn sm" target="_blank" href="/api/exam/report.csv?session_id=${esc(s.id)}">CSV</a></div>`).join('') : '<p class="muted">None yet.</p>';
  } catch (_) {}
}
async function startExam() {
  if (exam.running) return;
  if (!window.Proctor) { toast('Anti-cheat engine failed to load. Refresh the page.', 'bad'); return; }
  ensureExamAudio(); exam.voiceEnabled = 'speechSynthesis' in window;
  try { if (document.documentElement.requestFullscreen && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {}); } catch (_) {}
  $('#examStart').disabled = true; setBanner('warn', 'STARTING · loading detector…');
  try {
    exam.stream = await openStream($('#examVid'));
    $('#examPh').hidden = true;
    const eng = new Proctor.Engine({
      base: '/vendor/human/', profile: $('#exStrict').value,
      onSample: onSample,
      onEvent: pushEvent,
      onState: st => { if (st && st.text) setBanner(st.cls || 'warn', st.text); },
      onEngine: (n, d) => { eng.engineName = n === 'human' ? 'Human AI (' + (d || 'ok') + ')' : n === 'server' ? 'Server fallback (faces only)' : n; }
    });
    exam.engine = eng; eng.wantFull = true;
    await eng.start($('#examVid'));
    setBanner('warn', 'CALIBRATING · look straight at the screen for 3 seconds');
    let cal = await eng.calibrate(3200);
    if (!cal.ok) { setBanner('warn', 'CALIBRATING · ' + (cal.reasons || []).join('; ') + ' — retrying'); cal = await eng.calibrate(3500); }
    if (!cal.ok) throw new Error('Calibration failed: ' + ((cal.reasons || []).join('; ') || 'face not clearly visible') + '. Sit centred, in good light, alone in view.');
    const s = await api('/api/exam/session', { json: { strictness: $('#exStrict').value, candidate: $('#exCand').value.trim(), student_code: $('#exStu').value.trim() } });
    exam.session = (s.session || s).id; exam.alerts = []; exam.seen = new Set(); renderAlerts();
    $('#exCsv').href = '/api/exam/report.csv?session_id=' + exam.session;
    exam.running = true; eng.loop(); $('#exRecal').disabled = false; $('#examStop').disabled = false;
    $('#examDot').className = 'dot on'; $('#examState').textContent = 'Exam mode active';
    setBanner('secure', 'SECURE · monitoring');
    exam.pollTimer = setInterval(pollEvents, 5000);
    if ($('#exMic') && $('#exMic').checked) startMicWatch();
    exam.t0 = Date.now(); exam.clock = setInterval(() => { const m = Math.floor((Date.now() - exam.t0) / 60000); $('#examState').textContent = 'Exam active · ' + m + ' min · score ' + integrity(); }, 5000);
  } catch (e) {
    stopExam(true);
    setBanner('off', 'OFFLINE · ' + (e.message || 'cannot start'));
    examStatusRows([['Engine', 'FAILED'], ['Reason', e.message || 'unknown']]);
    toast(e.name === 'NotAllowedError' ? 'Please allow camera access.' : (e.message || 'Anti-cheat could not start'), 'bad');
  }
}
async function pollEvents() {
  if (!exam.session) return;
  try {
    const d = await api('/api/exam/events?session_id=' + exam.session);
    (d.events || []).forEach(ev => {
      if (exam.seen.has(ev.id)) { const m = exam.alerts.find(a => a.id === ev.id); if (m && !m.evidence && ev.evidence) m.evidence = ev.evidence; return; }
      exam.seen.add(ev.id); const et = tsDate(ev.ts).getTime();
      const m = exam.alerts.find(a => !a.id && a.kind === ev.kind && Math.abs(tsDate(a.ts).getTime() - et) < 15000);
      if (m) { m.id = ev.id; m.evidence = m.evidence || ev.evidence; } else exam.alerts.push(ev);
    });
    exam.alerts.sort((a, b) => tsDate(b.ts) - tsDate(a.ts)); renderAlerts();
  } catch (_) {}
}
async function stopExam(silent) {
  const sid = exam.session, wasRunning = exam.running;
  exam.running = false; clearInterval(exam.pollTimer); exam.pollTimer = null; clearInterval(exam.clock); stopMicWatch();
  try { if (exam.engine) { exam.engine.wantFull = false; exam.engine.stop(); } } catch (_) {}
  exam.engine = null; exam.session = null;
  stopStream(exam.stream); exam.stream = null; $('#examVid').srcObject = null;
  try { if (document.fullscreenElement) document.exitFullscreen(); } catch (_) {}
  const c = $('#exOv'); if (c) c.getContext('2d').clearRect(0, 0, c.width, c.height);
  $('#examPh').hidden = false; $('#examStart').disabled = false; $('#examStop').disabled = true; $('#exRecal').disabled = true;
  $('#examDot').className = 'dot'; $('#examState').textContent = 'Exam mode off';
  if (!silent || wasRunning) setBanner('idle', 'IDLE · press Start');
  if (sid) { try { await api('/api/exam/session', { json: { action: 'end', id: sid } }); } catch (_) {} loadPast(); }
}
$('#examStart').onclick = startExam;
$('#exRecal').onclick = async () => {
  if (!exam.engine) return; const b = $('#exRecal'); b.disabled = true; setBanner('warn', 'RECALIBRATING · look straight at the screen');
  try { const c = await exam.engine.recalibrate(3200); toast(c.ok ? 'Recalibrated' : 'Not recalibrated: ' + (c.reasons || []).join('; '), c.ok ? undefined : 'warn'); }
  finally { b.disabled = false; setBanner('secure', 'SECURE · monitoring'); }
};
$('#exCheck').onclick = async () => {
  if (exam.running) return toast('Press "End & save session" first.', 'warn');
  const out = [], add = (ok, t, d) => out.push(`<div class="fi"><span>${ok === true ? '✅' : ok === false ? '❌' : '⚠️'} <b>${esc(t)}</b><br><small>${esc(d || '')}</small></span></div>`), show = () => { $('#examStatus').innerHTML = out.join(''); };
  $('#exCheck').disabled = true; setBanner('warn', 'CHECKING SETUP…'); let st = null, eng = null;
  try {
    add(window.isSecureContext, 'Secure connection (https)', window.isSecureContext ? 'OK' : 'Camera needs https or localhost'); show();
    add(!!window.Proctor, 'Anti-cheat engine loaded', window.Proctor ? 'OK' : 'proctor.js missing: re-upload static/js'); show();
    try { st = await openStream($('#examVid')); $('#examPh').hidden = true; add(true, 'Camera', st.getVideoTracks()[0].label || 'working'); } catch (e) { add(false, 'Camera', e.name === 'NotAllowedError' ? 'Permission denied: click the camera icon in the address bar and Allow' : e.message); }
    show();
    eng = new Proctor.Engine({ base: '/vendor/human/', profile: 'strict', onEngine: () => {} });
    const miss = await eng.diagnose(); add(!miss.length, 'Detector files on website', miss.length ? 'Missing: ' + miss.join(', ') + ' — upload static/vendor to GitHub' : 'All 9 files found'); show();
    if (!miss.length && st) {
      try {
        const t0 = performance.now(); await eng.start($('#examVid')); const load = (performance.now() - t0) / 1000; add(true, 'AI detector started', `${eng.backend} backend, loaded in ${load.toFixed(1)} s`); show();
        const t1 = performance.now(), smp = []; for (let i = 0; i < 4; i++) smp.push(await eng.sample()); const per = (performance.now() - t1) / 4 / 1000;
        add(per < 1.2 ? true : null, 'Speed', `${per.toFixed(2)} s per check` + (per >= 1.2 ? ' — slow computer: use Standard strictness or close other tabs' : '')); 
        const m = smp[smp.length - 1], n = m.faces.length;
        add(n === 1, 'Face', n === 1 ? 'One face found' : n ? n + ' faces in view: only the candidate should be visible' : 'No face found: sit in front of the camera with light on your face');
        add(m.luma.mean > 60 && m.luma.mean < 220 ? true : null, 'Lighting', 'Brightness ' + Math.round(m.luma.mean) + ' (ideal 80–200)');
        if (n === 1 && m.faces[0].pose) add(m.faces[0].pose.ear != null, 'Eyes / head-pose tracking', m.faces[0].pose.ear != null ? 'Working' : 'Eyes not tracked: improve light');
        add(document.documentElement.requestFullscreen ? true : null, 'Full screen', document.documentElement.requestFullscreen ? 'Supported' : 'Not supported in this browser');
      } catch (e) { add(false, 'AI detector', e.message); }
    }
    show(); const bad = out.filter(x => x.includes('❌')).length; setBanner(bad ? 'alert' : 'secure', bad ? 'SETUP PROBLEM · see list on the right' : 'SETUP OK · ready to start');
  } finally { try { eng && eng.stop(); } catch (_) {} stopStream(st); $('#examVid').srcObject = null; $('#examPh').hidden = false; $('#exCheck').disabled = false; }
};
$('#examStop').onclick = () => { stopExam(); toast('Session saved'); };
$('#exSim').onclick = () => { ensureExamAudio(); pushEvent({ kind: 'test', severity: 'critical', detail: 'Simulated alert' }); };
$('#alarmTest').onclick = () => { ensureExamAudio(); exam.voiceEnabled = true; alarmTone(); announceReview('Voice alerts are working.'); };
$('#alarmToggle').onclick = () => { exam.voiceEnabled = !exam.voiceEnabled; if (!exam.voiceEnabled && 'speechSynthesis' in window) speechSynthesis.cancel(); stopAlarm(); };
$('#alarmStop').onclick = stopAlarm;
$('#homeAlarmBtn').onclick = () => { ensureExamAudio(); alarmTone(); toast('Test tone played'); };
$('#alarmVol').oninput = e => { exam.volume = Math.min(100, +e.target.value) / 100; $('#alarmVolText').textContent = e.target.value + '%'; };


/* ---------------------------------------------------------------- silence mode: on-device sound-level alerts, never recorded or uploaded */
const silence = {
  stream: null, audio: null, source: null, filter: null, analyser: null, timer: null,
  running: false, paused: false, calibrating: false, samples: [], noiseFloor: null,
  sensitivity: 5, cooldownMs: 10000, lastAlert: 0, aboveSince: 0, belowSince: 0,
  latched: false, alerts: [], lastRms: 0, holdMs: 1200, sessionTimer: null, sessionEndsAt: null
};
function silenceStatus() {
  const mic = silence.running ? 'On' : 'Off';
  const monitor = !silence.running ? 'Inactive' : silence.paused ? 'Paused' : silence.calibrating ? 'Calibrating' : 'Listening for sustained sound';
  const bg = silence.noiseFloor === null ? 'Not calibrated' : `${(silence.noiseFloor * 100).toFixed(2)}% relative level`;
  const last = silence.alerts.length ? silence.alerts[0].time : 'None';
  $('#silenceStatus').innerHTML = `<div class="fi"><span>Microphone</span><b>${mic}</b></div><div class="fi"><span>Monitoring</span><b>${esc(monitor)}</b></div><div class="fi"><span>Background level</span><b>${esc(bg)}</b></div><div class="fi"><span>Last alert</span><b>${esc(last)}</b></div>`;
}
function silenceUI() {
  $('#silenceDot').className = 'dot ' + (silence.running && !silence.paused ? 'on' : '');
  $('#silenceState').textContent = !silence.running ? 'Silence mode off' : silence.paused ? 'Paused' : 'Silence mode active';
  $('#silenceStart').disabled = silence.running;
  $('#silenceStop').disabled = !silence.running;
  $('#silencePause').disabled = !silence.running;
  $('#silencePause').textContent = silence.paused ? 'Resume monitoring' : 'Pause for announcement';
  $('#silenceCalibrate').disabled = !silence.running || silence.paused || silence.calibrating;
  $('#silenceLevelText').textContent = !silence.running ? 'Microphone off' : silence.paused ? 'Paused' : `${(silence.lastRms * 100).toFixed(2)}%`;
  $('#silenceAlertCount').textContent = `${silence.alerts.length} alert${silence.alerts.length === 1 ? '' : 's'}`;
  $('#silenceCalStatus').textContent = silence.calibrating ? 'Keep quiet… calibrating' : silence.noiseFloor === null ? 'Not calibrated yet' : 'Room level calibrated';
  if (!silence.running) $('#silenceSessionText').textContent = 'Session not started';
  else if (!silence.sessionEndsAt) $('#silenceSessionText').textContent = 'No time limit';
  else { const left = Math.max(0, Math.ceil((silence.sessionEndsAt - Date.now()) / 1000)); $('#silenceSessionText').textContent = `Time left: ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`; }
  silenceStatus();
}
function silenceRenderAlerts() {
  $('#silenceAlerts').innerHTML = silence.alerts.length
    ? silence.alerts.map(a => `<div class="fi"><time>${esc(a.time)}</time><span><b>${esc(a.label)}</b><br><small>${esc(a.detail)}</small></span></div>`).join('')
    : '<p class="muted">No sound alerts yet.</p>';
  silenceUI();
}
function silenceAlert() {
  const now = Date.now();
  if (now - silence.lastAlert < silence.cooldownMs) return;
  silence.lastAlert = now;
  const time = new Date().toLocaleTimeString();
  silence.alerts.unshift({ time, label: 'Sustained sound detected', detail: 'A sound stayed above the room threshold. This may be speech or another noise; please review.' });
  silence.alerts = silence.alerts.slice(0, 12);
  silenceRenderAlerts();
  // The microphone monitor ignores the laptop's own alarm while it is sounding.
  startAlarm(2600); // brief buzzer, then return control to the teacher
}
function silenceRms() {
  if (!silence.analyser) return 0;
  const data = new Float32Array(silence.analyser.fftSize);
  silence.analyser.getFloatTimeDomainData(data);
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
  return Math.sqrt(sum / data.length);
}
function silenceThreshold() {
  const floor = silence.noiseFloor === null ? 0.006 : silence.noiseFloor;
  // Sensitivity 10 is most sensitive; it uses a lower threshold above the room baseline.
  const multiplier = 4.4 - (silence.sensitivity - 1) * 0.28;
  return Math.max(0.006, floor * multiplier);
}
function silenceTick() {
  if (!silence.running || silence.paused || !silence.analyser) return;
  // Do not let the laptop alarm trigger itself through the microphone.
  if (exam.alarmTimer) { silence.aboveSince = 0; silence.lastRms = 0; silenceUI(); return; }
  const rms = silenceRms();
  silence.lastRms = rms;
  $('#silenceMeter').value = Math.min(100, rms * 1000);
  if (silence.calibrating) {
    silence.samples.push(rms);
    silenceUI();
    return;
  }
  const threshold = silenceThreshold();
  const now = Date.now();
  if (rms > threshold) {
    silence.belowSince = 0;
    if (!silence.aboveSince) silence.aboveSince = now;
    if (!silence.latched && now - silence.aboveSince >= silence.holdMs) {
      silence.latched = true;
      silenceAlert();
    }
  } else {
    silence.aboveSince = 0;
    if (!silence.belowSince) silence.belowSince = now;
    if (silence.latched && now - silence.belowSince >= 900) silence.latched = false;
  }
  silenceUI();
}
async function startSilence() {
  if (silence.running) return;
  if (!navigator.mediaDevices?.getUserMedia) {
    toast('Microphone access needs HTTPS or localhost.', 'bad');
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false }, video: false
    });
    silence.stream = stream; // Keep a handle immediately so any later setup error releases the mic.
    const A = window.AudioContext || window.webkitAudioContext;
    if (!A) throw new Error('Web Audio is not supported in this browser.');
    const audio = new A();
    silence.audio = audio;
    await audio.resume();
    const source = audio.createMediaStreamSource(stream);
    const filter = audio.createBiquadFilter();
    filter.type = 'bandpass'; filter.frequency.value = 1400; filter.Q.value = 0.65;
    const analyser = audio.createAnalyser(); analyser.fftSize = 1024; analyser.smoothingTimeConstant = 0.25;
    source.connect(filter); filter.connect(analyser); // Intentionally not connected to speakers.
    silence.stream = stream; silence.audio = audio; silence.source = source;
    silence.filter = filter; silence.analyser = analyser; silence.running = true;
    silence.paused = false; silence.noiseFloor = null; silence.aboveSince = 0;
    silence.belowSince = 0; silence.latched = false; silence.lastRms = 0;
    $('#silenceMeter').value = 0;
    silence.timer = setInterval(silenceTick, 100);
    const minutes = Math.max(0, Math.min(60, Number($('#silenceDuration').value) || 0));
    silence.sessionEndsAt = minutes ? Date.now() + minutes * 60000 : null;
    if (silence.sessionEndsAt) {
      silence.sessionTimer = setInterval(() => {
        if (!silence.running || !silence.sessionEndsAt) return;
        if (Date.now() >= silence.sessionEndsAt) { stopSilence(); toast('Silence session finished.', 'ok'); }
        else silenceUI();
      }, 1000);
    }
    silenceUI();
    toast('Silence Mode started. Calibrate while the room is quiet.', 'ok');
  } catch (e) {
    stopSilence();
    toast(e.name === 'NotAllowedError' ? 'Microphone permission was denied.' : (e.message || 'Could not start microphone.'), 'bad');
  }
}
function stopSilence() {
  silence.running = false; silence.paused = false; silence.calibrating = false;
  clearInterval(silence.timer); silence.timer = null;
  clearInterval(silence.sessionTimer); silence.sessionTimer = null; silence.sessionEndsAt = null;
  if (silence.stream) silence.stream.getTracks().forEach(t => t.stop());
  silence.stream = null;
  if (silence.audio) silence.audio.close().catch(() => {});
  silence.audio = null; silence.source = null; silence.filter = null; silence.analyser = null;
  silence.aboveSince = 0; silence.belowSince = 0; silence.latched = false; silence.lastRms = 0;
  $('#silenceMeter').value = 0;
  silenceUI();
}
function pauseSilence() {
  if (!silence.running) return;
  silence.paused = !silence.paused;
  // Disable the mic track during a teacher announcement or any pause.
  silence.stream?.getAudioTracks().forEach(t => { t.enabled = !silence.paused; });
  silence.aboveSince = 0; silence.belowSince = 0; silence.latched = false;
  silenceUI();
}
function calibrateSilence() {
  if (!silence.running || silence.paused || silence.calibrating) return;
  silence.samples = []; silence.calibrating = true; silenceUI();
  const started = Date.now();
  const wait = setInterval(() => {
    if (!silence.running || !silence.calibrating) { clearInterval(wait); return; }
    if (Date.now() - started < 3000) return;
    clearInterval(wait);
    const values = silence.samples.slice().sort((a, b) => a - b);
    const p80 = values.length ? values[Math.floor((values.length - 1) * 0.8)] : 0.004;
    silence.noiseFloor = Math.max(0.0015, p80);
    silence.calibrating = false; silence.samples = [];
    toast('Background sound level calibrated.', 'ok'); silenceUI();
  }, 100);
}
$('#silenceStart').onclick = startSilence;
$('#silenceStop').onclick = stopSilence;
$('#silencePause').onclick = pauseSilence;
$('#silenceCalibrate').onclick = calibrateSilence;
$('#silenceTest').onclick = () => { ensureExamAudio(); alarmTone(); $('#alarmState').textContent = 'Test sound played'; };
$('#silenceSensitivity').oninput = e => { silence.sensitivity = +e.target.value; $('#silenceSensitivityText').textContent = `${e.target.value} / 10`; };
$('#silenceCooldown').onchange = e => { silence.cooldownMs = Math.max(5, Math.min(20, +e.target.value || 10)) * 1000; };
$('#silenceHold').onchange = e => { silence.holdMs = Math.max(500, Math.min(3000, +e.target.value || 1200)); };
document.addEventListener('visibilitychange', () => { if (document.hidden && silence.running) stopSilence(); });
window.addEventListener('pagehide', stopSilence);

/* ---------------------------------------------------------------- premium classroom modes: browser-local tools */
function renderModes() {
  const count = S.stats?.registered || 0;
  const node = $('#modeRosterNote');
  if (node) node.textContent = `${count} students in the attendance roster`;
}

/* Focus / Pomodoro timer */
const focus = {
  interval: null, endAt: 0, remaining: 25 * 60, total: 25 * 60,
  phase: 'focus', running: false, completed: ls.get('focusCompleted', 0),
  task: ls.get('focusTask', '')
};
function fmtTime(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
function focusRender() {
  const clock = $('#focusClock'); if (!clock) return;
  clock.textContent = fmtTime(focus.remaining);
  $('#focusPhase').textContent = focus.phase === 'focus' ? 'FOCUS SESSION' : 'SHORT BREAK';
  $('#focusHint').textContent = focus.running ? (focus.phase === 'focus' ? 'Stay with your current task.' : 'Step away and recharge.') : (focus.phase === 'focus' ? 'One task at a time. You can pause or reset whenever needed.' : 'A short reset before your next focus block.');
  $('#focusStart').textContent = focus.running ? 'Running…' : (focus.remaining === 0 ? 'Start next block' : (focus.phase === 'break' ? 'Start break' : 'Start focus'));
  $('#focusStart').disabled = focus.running;
  $('#focusPause').disabled = !focus.running;
  $('#focusProgress').style.width = `${focus.total ? ((focus.total - focus.remaining) / focus.total) * 100 : 0}%`;
  $('#focusCount').textContent = focus.completed;
  if (document.activeElement !== $('#focusTask')) $('#focusTask').value = focus.task;
  document.title = focus.running ? `${fmtTime(focus.remaining)} · Focus Room` : 'Smart Classroom - Focus Room';
}
function focusStopInterval() { clearInterval(focus.interval); focus.interval = null; focus.running = false; }
function focusTick() {
  if (!focus.running) return;
  focus.remaining = Math.max(0, Math.ceil((focus.endAt - Date.now()) / 1000));
  if (focus.remaining <= 0) {
    focusStopInterval();
    if (focus.phase === 'focus') {
      focus.completed += 1; ls.set('focusCompleted', focus.completed);
      focus.phase = 'break'; focus.total = 5 * 60; focus.remaining = focus.total;
      toast('Focus block complete. A short break is ready.', 'ok');
    } else {
      focus.phase = 'focus'; focus.total = Math.max(5, +$('#focusDuration').value || 25) * 60; focus.remaining = focus.total;
      toast('Break finished. Ready for another focus block.', 'ok');
    }
    focusRender(); return;
  }
  focusRender();
}
function focusStart() {
  if (focus.running) return;
  if (focus.remaining <= 0) focus.remaining = focus.total;
  focus.running = true; focus.endAt = Date.now() + focus.remaining * 1000;
  focus.interval = setInterval(focusTick, 250); focusRender();
}
function focusPause() {
  if (!focus.running) return;
  focus.remaining = Math.max(0, Math.ceil((focus.endAt - Date.now()) / 1000));
  focusStopInterval(); focusRender();
}
function focusReset() {
  focusStopInterval(); focus.phase = 'focus'; focus.total = Math.max(5, +$('#focusDuration').value || 25) * 60; focus.remaining = focus.total; focusRender();
}
function renderFocus() {
  focus.task = $('#focusTask').value || focus.task;
  $('#focusTask').value = focus.task;
  focusRender();
}
$('#focusStart').onclick = focusStart;
$('#focusPause').onclick = focusPause;
$('#focusReset').onclick = focusReset;
$('#focusDuration').onchange = () => { if (!focus.running && focus.phase === 'focus') focusReset(); };
$('#focusBreak').onclick = () => { focusPause(); focus.phase = 'break'; focus.total = 5 * 60; focus.remaining = focus.total; focusRender(); };
$('#focusTask').oninput = e => { focus.task = e.target.value; ls.set('focusTask', focus.task); };

/* Quiz Studio — all questions remain in browser local storage */
let quizQuestions = ls.get('classQuizQuestions', []);
if (!Array.isArray(quizQuestions)) quizQuestions = [];
let quizIndex = 0, quizRevealed = false, quizActive = false;
function quizRefreshCorrect() {
  const opts = $('#quizOptions').value.split(/\r?\n/).map(x => x.trim()).filter(Boolean).slice(0, 6);
  const keep = +$('#quizCorrect').value || 0;
  $('#quizCorrect').innerHTML = opts.length ? opts.map((o, i) => `<option value="${i}">${i + 1}. ${esc(o)}</option>`).join('') : '<option value="0">Add answer options first</option>';
  $('#quizCorrect').value = String(Math.min(keep, Math.max(0, opts.length - 1)));
}
function quizRenderBank() {
  $('#quizCount').textContent = `${quizQuestions.length} question${quizQuestions.length === 1 ? '' : 's'}`;
  $('#quizStart').disabled = !quizQuestions.length;
  $('#quizClear').disabled = !quizQuestions.length;
  $('#quizBank').innerHTML = quizQuestions.length ? quizQuestions.map((q, i) => `<div class="quiz-bank-row"><div><b>${String(i + 1).padStart(2, '0')}</b><span>${esc(q.question)}</span></div><button class="ib" data-qdel="${i}" title="Remove question" aria-label="Remove question">×</button></div>`).join('') : '<p class="muted">Your questions will appear here.</p>';
}
function quizRenderPlayer() {
  const active = quizActive && quizQuestions.length;
  $('#quizEmpty').hidden = !!active; $('#quizPlayer').hidden = !active;
  if (!active) { $('#quizMeta').textContent = 'Not started'; return; }
  const q = quizQuestions[quizIndex];
  $('#quizDeckTitle').textContent = $('#quizTitle').value.trim() || 'CLASS QUIZ';
  $('#quizMeta').textContent = `Question ${quizIndex + 1} of ${quizQuestions.length}`;
  $('#quizQuestionText').textContent = q.question;
  $('#quizChoices').innerHTML = q.options.map((o, i) => `<div class="quiz-choice"><i>${String.fromCharCode(65 + i)}</i><span>${esc(o)}</span></div>`).join('');
  $('#quizAnswer').hidden = !quizRevealed;
  $('#quizAnswer').textContent = quizRevealed ? `Correct answer: ${q.options[q.correct]}` : '';
  $('#quizReveal').textContent = quizRevealed ? 'Hide answer' : 'Reveal answer';
  $('#quizPrev').disabled = quizIndex === 0; $('#quizNext').disabled = quizIndex >= quizQuestions.length - 1;
}
function renderQuiz() {
  if (!$('#quizTitle').value) $('#quizTitle').value = ls.get('classQuizTitle', '');
  quizRefreshCorrect(); quizRenderBank(); quizRenderPlayer();
}
$('#quizOptions').addEventListener('input', quizRefreshCorrect);
$('#quizTitle').oninput = e => ls.set('classQuizTitle', e.target.value);
$('#quizAdd').onclick = () => {
  const question = $('#quizQuestion').value.trim();
  const options = $('#quizOptions').value.split(/\r?\n/).map(x => x.trim()).filter(Boolean).slice(0, 6);
  const correct = +$('#quizCorrect').value || 0;
  if (!question) return toast('Enter a question first.', 'warn');
  if (options.length < 2) return toast('Add at least two answer options, one per line.', 'warn');
  if (quizQuestions.length >= 60) return toast('This browser deck is limited to 60 questions.', 'warn');
  quizQuestions.push({ question, options, correct });
  ls.set('classQuizQuestions', quizQuestions);
  $('#quizQuestion').value = ''; $('#quizOptions').value = ''; quizRefreshCorrect(); quizRenderBank();
  toast('Question added to your deck.');
};
$('#quizBank').onclick = e => {
  const b = e.target.closest('[data-qdel]'); if (!b) return;
  quizQuestions.splice(+b.dataset.qdel, 1); ls.set('classQuizQuestions', quizQuestions); quizActive = false; quizRenderBank(); quizRenderPlayer();
};
$('#quizStart').onclick = () => { if (!quizQuestions.length) return; quizIndex = 0; quizRevealed = false; quizActive = true; quizRenderPlayer(); };
$('#quizReveal').onclick = () => { quizRevealed = !quizRevealed; quizRenderPlayer(); };
$('#quizPrev').onclick = () => { quizIndex = Math.max(0, quizIndex - 1); quizRevealed = false; quizRenderPlayer(); };
$('#quizNext').onclick = () => { quizIndex = Math.min(quizQuestions.length - 1, quizIndex + 1); quizRevealed = false; quizRenderPlayer(); };
$('#quizEnd').onclick = () => { quizActive = false; quizRenderPlayer(); };
$('#quizClear').onclick = async () => {
  if (!await confirmBox('Clear question deck?', 'This removes all questions stored in this browser.', 'Clear deck', true)) return;
  quizQuestions = []; quizActive = false; ls.set('classQuizQuestions', quizQuestions); quizRenderBank(); quizRenderPlayer();
};

/* Presentation display and class timer */
const presenter = { interval: null, running: false, endAt: 0, remaining: 10 * 60, total: 10 * 60 };
function presenterApply() {
  $('#presentPreviewTitle').textContent = $('#presentTitle').value.trim() || 'Classroom notice';
  $('#presentPreviewMessage').textContent = $('#presentMessage').value.trim() || 'No message has been added yet.';
}
function presenterRender() {
  $('#presentClock').textContent = presenter.remaining > 0 ? fmtTime(presenter.remaining) : '00:00';
  $('#presentStart').textContent = presenter.running ? 'Running…' : (presenter.remaining === 0 ? 'Timer complete' : 'Start timer');
  $('#presentStart').disabled = presenter.running || presenter.remaining === 0;
  $('#presentPause').disabled = !presenter.running;
  $('#presentStatus').textContent = presenter.running ? 'Timer running · Display ready' : (presenter.remaining === 0 ? 'Time is up · Teacher review' : 'Ready to present · Timer is stopped');
}
function presenterSetDuration() {
  const mins = Math.max(0, Math.min(120, +$('#presentDuration').value || 0));
  presenter.total = mins * 60; presenter.remaining = presenter.total;
  presenterRender();
}
function presenterStop() { clearInterval(presenter.interval); presenter.interval = null; presenter.running = false; }
function presenterTick() {
  if (!presenter.running) return;
  presenter.remaining = Math.max(0, Math.ceil((presenter.endAt - Date.now()) / 1000));
  if (!presenter.remaining) { presenterStop(); toast('Class timer finished.'); }
  presenterRender();
}
$('#presentApply').onclick = () => { presenterApply(); ls.set('classroomPresentation', { title: $('#presentTitle').value, message: $('#presentMessage').value, duration: $('#presentDuration').value }); toast('Display updated.'); };
$('#presentTitle').oninput = presenterApply;
$('#presentMessage').oninput = presenterApply;
$('#presentDuration').onchange = presenterSetDuration;
$('#presentStart').onclick = () => { if (presenter.running || !presenter.remaining) return; presenter.running = true; presenter.endAt = Date.now() + presenter.remaining * 1000; presenter.interval = setInterval(presenterTick, 250); presenterRender(); };
$('#presentPause').onclick = () => { if (!presenter.running) return; presenter.remaining = Math.max(0, Math.ceil((presenter.endAt - Date.now()) / 1000)); presenterStop(); presenterRender(); };
$('#presentReset').onclick = () => { presenterStop(); presenterSetDuration(); };
$('#presentFullscreen').onclick = () => { const el = $('#presentBoard'); if (document.fullscreenElement) document.exitFullscreen(); else el.requestFullscreen?.().catch(() => toast('Fullscreen was blocked by the browser.', 'warn')); };
function renderPresenter() {
  const saved = ls.get('classroomPresentation', null);
  if (saved) { $('#presentTitle').value = saved.title || 'Welcome to class'; $('#presentMessage').value = saved.message || ''; $('#presentDuration').value = saved.duration ?? '10'; }
  presenterApply();
  if (!presenter.running) presenterSetDuration(); else presenterRender();
}
function applyScheduleToPresenter(item) {
  const mins = Math.max(1, Math.round((toMins(item.end) - toMins(item.start))));
  $('#presentTitle').value = item.name;
  $('#presentMessage').value = `${item.room ? item.room + ' · ' : ''}${item.start}–${item.end}\nPlease get ready for this class period.`;
  const allowed = [5, 10, 15, 20, 30, 45, 60];
  $('#presentDuration').value = String(allowed.reduce((a, b) => Math.abs(b - mins) < Math.abs(a - mins) ? b : a, allowed[0]));
  presenterStop(); presenterSetDuration(); presenterApply();
  ls.set('classroomPresentation', { title: $('#presentTitle').value, message: $('#presentMessage').value, duration: $('#presentDuration').value });
  location.hash = '#/presenter';
}

/* Daily timetable */
let scheduleItems = ls.get('classSchedule', []);
if (!Array.isArray(scheduleItems)) scheduleItems = [];
const toMins = t => { const [h, m] = String(t || '0:0').split(':').map(Number); return h * 60 + m; };
function renderSchedule() {
  bellUpdateUI();
  $('#scheduleDate').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  scheduleItems.sort((a, b) => toMins(a.start) - toMins(b.start));
  $('#scheduleCount').textContent = `${scheduleItems.length} period${scheduleItems.length === 1 ? '' : 's'}`;
  if (!scheduleItems.length) { $('#scheduleList').innerHTML = '<p class="muted">No periods added yet. Add your first class on the left.</p>'; return; }
  const nowM = new Date().getHours() * 60 + new Date().getMinutes();
  $('#scheduleList').innerHTML = scheduleItems.map((it, i) => {
    const active = nowM >= toMins(it.start) && nowM < toMins(it.end);
    return `<div class="schedule-item ${active ? 'current' : ''}"><div class="schedule-time"><b>${esc(it.start)}</b><span>${esc(it.end)}</span></div><div class="schedule-info"><b>${esc(it.name)}</b><small>${esc(it.room || 'Class period')}${active ? ' · NOW' : ''}</small></div><div class="schedule-actions"><button class="btn sm p" data-sstart="${i}">Start</button><button class="ib" data-sdel="${i}" title="Delete period" aria-label="Delete period">×</button></div></div>`;
  }).join('');
}

function renderScheduleNow() {
  const now = new Date(), minute = now.getHours() * 60 + now.getMinutes(), sec = now.getSeconds();
  const sorted = [...scheduleItems].sort((a, b) => toMins(a.start) - toMins(b.start));
  const active = sorted.find(it => minute >= toMins(it.start) && minute < toMins(it.end));
  const upcoming = sorted.find(it => toMins(it.start) > minute);
  if (active) {
    const left = Math.max(0, toMins(active.end) * 60 - (now.getHours() * 3600 + now.getMinutes() * 60 + sec));
    $('#scheduleNowTitle').textContent = active.name;
    $('#scheduleNowHint').textContent = `${active.room ? active.room + ' · ' : ''}${active.start}–${active.end} · Time remaining`;
    $('#scheduleNowClock').textContent = fmtTime(left);
    $('#scheduleNowBadge').textContent = 'Class in progress';
  } else if (upcoming) {
    const startDelta = Math.max(0, toMins(upcoming.start) * 60 - (now.getHours() * 3600 + now.getMinutes() * 60 + sec));
    $('#scheduleNowTitle').textContent = `Next: ${upcoming.name}`;
    $('#scheduleNowHint').textContent = `${upcoming.room ? upcoming.room + ' · ' : ''}Starts at ${upcoming.start}`;
    $('#scheduleNowClock').textContent = fmtTime(startDelta);
    $('#scheduleNowBadge').textContent = 'Upcoming class';
  } else {
    $('#scheduleNowTitle').textContent = sorted.length ? 'No more classes today' : 'No class running';
    $('#scheduleNowHint').textContent = sorted.length ? 'You have reached the end of today’s timetable.' : 'Add class periods to see what’s next.';
    $('#scheduleNowClock').textContent = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    $('#scheduleNowBadge').textContent = 'Schedule idle';
  }
}
const bellPrefs = { enabled: ls.get('classBellEnabled', false), volume: ls.get('classBellVolume', 25), fired: '' };
function bellSound() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext; if (!Ctx) return;
    const ctx = new Ctx(); ctx.resume().then(() => {
      const base = ctx.currentTime, gain = ctx.createGain(); gain.gain.value = Math.max(.015, Math.min(.18, bellPrefs.volume / 100 * .18)); gain.connect(ctx.destination);
      [740, 988, 740].forEach((hz, i) => { const osc = ctx.createOscillator(); osc.type = 'sine'; osc.frequency.value = hz; osc.connect(gain); const start = base + i * .22; osc.start(start); osc.stop(start + .14); });
      setTimeout(() => ctx.close().catch(() => {}), 1300);
    });
  } catch {}
}
function bellUpdateUI() {
  const sw = $('#bellSwitch'); if (!sw) return;
  sw.setAttribute('aria-checked', bellPrefs.enabled ? 'true' : 'false');
  $('#bellVolume').value = bellPrefs.volume; $('#bellVolumeText').textContent = `${bellPrefs.volume}%`;
}
function scheduleBellPulse() {
  if (cur !== 'schedule' || document.hidden || !bellPrefs.enabled) return;
  const now = new Date(), hhmm = `${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`;
  if (now.getSeconds() > 8) return;
  const matches = [];
  scheduleItems.forEach(it => {
    if (it.start === hhmm) matches.push(`${it.name} starts`);
    if (it.end === hhmm) matches.push(`${it.name} ends`);
  });
  const minuteKey = `${now.toDateString()}-${hhmm}`;
  if (matches.length && minuteKey !== bellPrefs.fired) {
    bellPrefs.fired = minuteKey; bellSound(); toast('Class bell · ' + matches.join(' / '));
  }
}
$('#bellSwitch').onclick = () => { bellPrefs.enabled = !bellPrefs.enabled; ls.set('classBellEnabled', bellPrefs.enabled); bellUpdateUI(); toast(bellPrefs.enabled ? 'Class bell enabled for this timetable page.' : 'Class bell disabled.'); if (bellPrefs.enabled) bellSound(); };
$('#bellVolume').oninput = e => { bellPrefs.volume = +e.target.value; ls.set('classBellVolume', bellPrefs.volume); $('#bellVolumeText').textContent = `${bellPrefs.volume}%`; };
$('#bellTest').onclick = () => { bellSound(); toast('Class bell test played.'); };

$('#scheduleForm').onsubmit = e => {
  e.preventDefault();
  const item = { name: $('#scheduleName').value.trim(), start: $('#scheduleStart').value, end: $('#scheduleEnd').value, room: $('#scheduleRoom').value.trim() };
  if (!item.name) return toast('Enter a class name.', 'warn');
  if (!item.start || !item.end || toMins(item.end) <= toMins(item.start)) return toast('End time must be later than start time.', 'warn');
  scheduleItems.push(item); ls.set('classSchedule', scheduleItems); $('#scheduleName').value = ''; $('#scheduleRoom').value = ''; renderSchedule(); toast('Class period added.');
};
$('#scheduleList').onclick = e => {
  const start = e.target.closest('[data-sstart]');
  const del = e.target.closest('[data-sdel]');
  if (start) { const it = scheduleItems[+start.dataset.sstart]; if (it) applyScheduleToPresenter(it); }
  if (del) { scheduleItems.splice(+del.dataset.sdel, 1); ls.set('classSchedule', scheduleItems); renderSchedule(); toast('Period removed.'); }
};

/* Random student picker and balanced group maker */
let pickerPool = [], pickerLast = null;
function refreshPickerPool() {
  pickerPool = (S.students || []).map(st => ({ student_id: st.student_id, name: st.name, servo: st.servo })).filter(st => st.name);
  pickerLast = null;
  $('#pickerDisplay').innerHTML = '<span>✦</span><b>Ready to pick</b><small>Press the button to choose a participant.</small>';
  pickerUpdateCount();
}
function pickerUpdateCount() {
  $('#pickerCount').textContent = `${pickerPool.length} student${pickerPool.length === 1 ? '' : 's'} left in this round`;
  $('#pickStudent').disabled = !(S.students || []).length;
}
function renderGroups() { refreshPickerPool(); $('#groupResults').innerHTML = '<p class="muted">Your groups will appear here.</p>'; }
$('#pickStudent').onclick = () => {
  if (!pickerPool.length) return toast('Everyone has been selected. Reset the round to start again.', 'warn');
  const idx = Math.floor(Math.random() * pickerPool.length);
  pickerLast = pickerPool.splice(idx, 1)[0];
  $('#pickerDisplay').innerHTML = `<span>✦</span><b>${esc(pickerLast.name)}</b><small>${pickerLast.servo ? 'Seat ' + esc(pickerLast.servo) : 'Selected participant'}</small>`;
  pickerUpdateCount();
};
$('#resetPicker').onclick = refreshPickerPool;
$('#makeGroups').onclick = () => {
  const students = (S.students || []).map(st => ({ name: st.name, id: st.student_id, seat: st.servo })).filter(st => st.name);
  if (!students.length) return toast('Register students first, then create groups.', 'warn');
  for (let i = students.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [students[i], students[j]] = [students[j], students[i]]; }
  const size = Math.max(2, Math.min(6, +$('#groupSize').value || 3));
  const groups = [];
  for (let i = 0; i < students.length; i += size) groups.push(students.slice(i, i + size));
  $('#groupResults').innerHTML = `<div class="group-summary">${groups.length} groups · ${students.length} students</div>` + groups.map((g, i) => `<div class="group-box"><b>Group ${i + 1}</b><div>${g.map(st => `<span>${esc(st.name)}${st.seat ? ` <small>Seat ${esc(st.seat)}</small>` : ''}</span>`).join('')}</div></div>`).join('');
};
$('#clearGroups').onclick = () => { $('#groupResults').innerHTML = '<p class="muted">Your groups will appear here.</p>'; };


/* Lesson planner — plans remain in this browser and can be printed locally. */
let lessonPlans = ls.get('lessonPlansV1', []), selectedLessonId = null;
if (!Array.isArray(lessonPlans)) lessonPlans = [];
function lessonRenderList() {
  $('#lessonCount').textContent = `${lessonPlans.length} plan${lessonPlans.length === 1 ? '' : 's'}`;
  $('#lessonList').innerHTML = lessonPlans.length ? lessonPlans.slice().reverse().map(p => `<div class="lesson-row"><button class="lesson-select" data-lesson-view="${esc(p.id)}"><b>${esc(p.title)}</b><small>${esc(p.subject || 'General')} · ${esc(p.minutes)} min</small></button><button class="ib" data-lesson-delete="${esc(p.id)}" aria-label="Delete lesson plan" title="Delete">×</button></div>`).join('') : '<p class="muted">Your saved lesson plans will appear here.</p>';
}
function lessonPreview(p) {
  if (!p) { $('#lessonPreview').innerHTML = '<p class="muted">Choose a saved plan to preview it.</p>'; $('#lessonPrint').disabled = true; return; }
  const steps = Array.isArray(p.steps) ? p.steps : [];
  $('#lessonPreview').innerHTML = `<div class="lesson-preview-head"><span class="mode-tag">${esc(p.subject || 'LESSON PLAN')}</span><h2>${esc(p.title)}</h2><p>${esc(p.minutes)} minute lesson</p></div><h4>Learning objective</h4><p>${esc(p.objective || 'Not specified')}</p><h4>Lesson sequence</h4><ol>${steps.map(s => `<li>${esc(s)}</li>`).join('') || '<li>No steps added</li>'}</ol><h4>Materials</h4><p>${esc(p.materials || 'Not specified')}</p>`;
  $('#lessonPrint').disabled = false;
}
function renderLesson() { lessonRenderList(); lessonPreview(lessonPlans.find(p => p.id === selectedLessonId) || null); }
$('#lessonForm').onsubmit = e => {
  e.preventDefault();
  const title = $('#lessonTitle').value.trim(); if (!title) return toast('Add a lesson title first.', 'warn');
  const p = { id: `lp-${Date.now()}-${Math.random().toString(36).slice(2,7)}`, title, subject: $('#lessonSubject').value.trim(), minutes: +$('#lessonMinutes').value || 40, objective: $('#lessonObjective').value.trim(), steps: $('#lessonSteps').value.split(/\r?\n/).map(x => x.trim()).filter(Boolean).slice(0, 20), materials: $('#lessonMaterials').value.trim(), created: new Date().toISOString() };
  lessonPlans.push(p); ls.set('lessonPlansV1', lessonPlans); selectedLessonId = p.id; lessonRenderList(); lessonPreview(p); $('#lessonForm').reset(); $('#lessonMinutes').value = '40'; toast('Lesson plan saved on this device.', 'ok');
};
$('#lessonList').onclick = e => {
  const view = e.target.closest('[data-lesson-view]'), del = e.target.closest('[data-lesson-delete]');
  if (view) { selectedLessonId = view.dataset.lessonView; lessonPreview(lessonPlans.find(p => p.id === selectedLessonId)); }
  if (del) { lessonPlans = lessonPlans.filter(p => p.id !== del.dataset.lessonDelete); ls.set('lessonPlansV1', lessonPlans); if (selectedLessonId === del.dataset.lessonDelete) selectedLessonId = null; renderLesson(); toast('Lesson plan removed.'); }
};
$('#lessonPrint').onclick = () => { if (!selectedLessonId) return; window.print(); };

/* Exit ticket builder — create/display/print prompts; no response collection. */
let exitTickets = ls.get('exitTicketsV1', []);
if (!Array.isArray(exitTickets)) exitTickets = [];
function ticketCurrent() {
  return { title: $('#ticketTitle').value.trim() || 'Before you leave...', instructions: $('#ticketInstructions').value.trim() || 'Answer briefly and honestly.', prompts: $('#ticketPrompts').value.split(/\r?\n/).map(x => x.trim()).filter(Boolean).slice(0,5) };
}
function ticketPreview(t = ticketCurrent()) {
  $('#ticketPreviewTitle').textContent = t.title;
  $('#ticketPreviewInstructions').textContent = t.instructions;
  $('#ticketPreviewPrompts').innerHTML = t.prompts.length ? t.prompts.map(p => `<li>${esc(p)}</li>`).join('') : '<li>Add at least one prompt.</li>';
}
function ticketRenderList() {
  $('#ticketCount').textContent = `${exitTickets.length} ticket${exitTickets.length === 1 ? '' : 's'}`;
  $('#ticketList').innerHTML = exitTickets.length ? exitTickets.slice().reverse().map(t => `<div class="lesson-row"><button class="lesson-select" data-ticket-load="${esc(t.id)}"><b>${esc(t.title)}</b><small>${t.prompts.length} prompt${t.prompts.length === 1 ? '' : 's'}</small></button><button class="ib" data-ticket-delete="${esc(t.id)}" title="Delete ticket" aria-label="Delete">×</button></div>`).join('') : '<p class="muted">No saved tickets yet.</p>';
}
function renderExitTickets() { ticketRenderList(); ticketPreview(); }
$('#ticketPreviewBtn').onclick = () => ticketPreview();
$('#ticketSave').onclick = () => {
  const t = ticketCurrent(); if (!t.prompts.length) return toast('Add at least one prompt.', 'warn');
  t.id = `et-${Date.now()}-${Math.random().toString(36).slice(2,6)}`; exitTickets.push(t); ls.set('exitTicketsV1', exitTickets); ticketRenderList(); ticketPreview(t); toast('Exit ticket saved.', 'ok');
};
$('#ticketList').onclick = e => {
  const load = e.target.closest('[data-ticket-load]'), del = e.target.closest('[data-ticket-delete]');
  if (load) { const t = exitTickets.find(x => x.id === load.dataset.ticketLoad); if (!t) return; $('#ticketTitle').value = t.title; $('#ticketInstructions').value = t.instructions; $('#ticketPrompts').value = t.prompts.join('\n'); ticketPreview(t); }
  if (del) { exitTickets = exitTickets.filter(t => t.id !== del.dataset.ticketDelete); ls.set('exitTicketsV1', exitTickets); ticketRenderList(); }
};
$('#ticketPrint').onclick = () => { ticketPreview(); window.print(); };

/* Read-only six-seat chart based on roster assignments. */
async function renderSeating() {
  if (!loaded) await refresh();
  const students = (S.students || []).filter(s => Number.isInteger(+s.servo) && +s.servo >= 1 && +s.servo <= 6);
  const bySeat = new Map(); students.forEach(s => { if (!bySeat.has(+s.servo)) bySeat.set(+s.servo, []); bySeat.get(+s.servo).push(s); });
  $('#seatingGrid').innerHTML = Array.from({length:6}, (_,i) => { const seat = i + 1, people = bySeat.get(seat) || []; return `<div class="seat-tile ${people.length ? 'occupied' : 'empty-seat'}"><span>SEAT ${seat}</span><b>${people.length ? people.map(p => esc(p.name)).join('<br>') : 'Available'}</b><small>${people.length ? esc(people.map(p => p.student_id).join(', ')) : 'No student assigned'}</small></div>`; }).join('');
  $('#seatOccupied').textContent = `${bySeat.size} / 6 seats assigned`;
  $('#seatUnassigned').textContent = `${(S.students || []).filter(s => +s.servo < 1 || +s.servo > 6).length} students outside the six-seat layout`;
  $('#seatDetails').innerHTML = students.length ? students.slice().sort((a,b)=>a.servo-b.servo).map(s => `<div class="lesson-row"><div class="lesson-select static"><b>Seat ${esc(s.servo)} · ${esc(s.name)}</b><small>${esc(s.student_id)} · ${esc(s.today || 'Status unavailable')}</small></div></div>`).join('') : '<p class="muted">No student seat assignments found. Register students and assign chair servos 1–6.</p>';
}
$('#seatRefresh').onclick = async () => { await refresh(); await renderSeating(); toast('Seat chart refreshed.'); };

/* Browser-only data backup. Server attendance and biometric data are never exported. */
const LOCAL_BACKUP_KEYS = ['classQuizQuestions','classQuizTitle','focusCompleted','focusTask','classroomPresentation','classSchedule','lessonPlansV1','exitTicketsV1','homeworkItemsV1','quickPollCurrentV1','quickPollHistoryV1','theme','classBellEnabled','classBellVolume'];
function backupRead() {
  const values = {};
  LOCAL_BACKUP_KEYS.forEach(k => { const value = ls.get(k, undefined); if (value !== undefined) values[k] = value; });
  return { app: 'Smart Classroom Suite', format: 1, exportedAt: new Date().toISOString(), data: values };
}
function backupCount(data) {
  return Object.entries(data).reduce((n,[k,v]) => n + (Array.isArray(v) ? v.length : (v === null || v === undefined || v === '' ? 0 : 1)), 0);
}
function renderBackup() {
  const data = backupRead().data;
  const labels = { classQuizQuestions:'Quiz questions', classSchedule:'Timetable periods', lessonPlansV1:'Lesson plans', exitTicketsV1:'Exit tickets', classroomPresentation:'Presentation settings', focusCompleted:'Completed focus blocks', focusTask:'Focus task', homeworkItemsV1:'Homework assignments', quickPollCurrentV1:'Active poll', quickPollHistoryV1:'Saved poll results', theme:'Theme preference', classBellEnabled:'Class bell setting', classBellVolume:'Class bell volume' };
  const rows = Object.keys(labels).map(k => { const v = data[k], n = Array.isArray(v) ? v.length : (v === undefined || v === '' ? 0 : 1); return `<div class="backup-row"><span>${esc(labels[k])}</span><b>${n}</b></div>`; });
  $('#backupBreakdown').innerHTML = rows.join('');
  $('#backupTotal').textContent = `${backupCount(data)} saved items`;
}
$('#backupExport').onclick = () => {
  const payload = backupRead(), blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = `smart-classroom-backup-${new Date().toISOString().slice(0,10)}.json`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1500);
  toast('Browser tools backup downloaded.', 'ok');
};
$('#backupChoose').onclick = () => $('#backupFile').click();
$('#backupFile').onchange = async e => {
  const file = e.target.files?.[0]; if (!file) return;
  if (file.size > 2 * 1024 * 1024) { $('#backupStatus').textContent = 'File is too large. Choose a backup under 2 MB.'; e.target.value = ''; return; }
  try {
    const parsed = JSON.parse(await file.text());
    if (parsed.app !== 'Smart Classroom Suite' || parsed.format !== 1 || !parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) throw new Error('This does not look like a supported Smart Classroom backup.');
    const clean = {};
    LOCAL_BACKUP_KEYS.forEach(k => { if (Object.prototype.hasOwnProperty.call(parsed.data,k)) clean[k] = parsed.data[k]; });
    if (Array.isArray(clean.classQuizQuestions) && clean.classQuizQuestions.length > 60) throw new Error('The backup contains more than 60 quiz questions.');
    if (Array.isArray(clean.classSchedule) && clean.classSchedule.length > 100) throw new Error('The backup contains too many timetable periods.');
    if (Array.isArray(clean.lessonPlansV1) && clean.lessonPlansV1.length > 100) throw new Error('The backup contains too many lesson plans.');
    if (Array.isArray(clean.exitTicketsV1) && clean.exitTicketsV1.length > 100) throw new Error('The backup contains too many exit tickets.');
    if (Array.isArray(clean.homeworkItemsV1) && clean.homeworkItemsV1.length > 500) throw new Error('The backup contains too many homework assignments.');
    if (Array.isArray(clean.quickPollHistoryV1) && clean.quickPollHistoryV1.length > 50) throw new Error('The backup contains too many saved polls.');
    if (clean.homeworkItemsV1 !== undefined && (!Array.isArray(clean.homeworkItemsV1) || clean.homeworkItemsV1.some(x => !x || typeof x.title !== 'string' || x.title.length > 100))) throw new Error('The homework data in this backup is invalid.');
    if (clean.quickPollCurrentV1 !== undefined && clean.quickPollCurrentV1 !== null && (!clean.quickPollCurrentV1 || !Array.isArray(clean.quickPollCurrentV1.options) || clean.quickPollCurrentV1.options.length < 2 || clean.quickPollCurrentV1.options.length > 6 || clean.quickPollCurrentV1.options.some(x => !x || typeof x.label !== 'string' || !Number.isInteger(x.count) || x.count < 0))) throw new Error('The active poll data in this backup is invalid.');
    if (!await confirmBox('Restore browser backup?', 'Matching local classroom tools on this browser will be replaced by this backup. Attendance and biometric records are not affected.', 'Restore backup', true)) return;
    Object.entries(clean).forEach(([k,v]) => ls.set(k,v));
    $('#backupStatus').textContent = `Restored ${backupCount(clean)} saved items. Reloading the app…`;
    toast('Backup restored. Reloading…', 'ok'); setTimeout(() => location.reload(), 700);
  } catch (err) { $('#backupStatus').textContent = err.message || 'Could not read this backup file.'; toast($('#backupStatus').textContent, 'bad'); }
  finally { e.target.value = ''; }
};
$('#backupClear').onclick = async () => {
  if (!await confirmBox('Clear local classroom tools?', 'This removes local quizzes, lesson plans, exit tickets, timetable, focus data and related preferences. Server attendance and biometric records remain untouched.', 'Clear local data', true)) return;
  LOCAL_BACKUP_KEYS.forEach(k => { try { localStorage.removeItem(k); } catch {} }); toast('Local classroom tools cleared.', 'warn'); location.reload();
};


/* Homework planner — local teacher-side assignments, no student submission collection. */
let homeworkItems = ls.get('homeworkItemsV1', []);
if (!Array.isArray(homeworkItems)) homeworkItems = [];
homeworkItems = homeworkItems.filter(x => x && typeof x === 'object' && typeof x.title === 'string').slice(-500);
function homeworkRender() {
  const open = homeworkItems.filter(x => !x.done).length, done = homeworkItems.length - open;
  $('#homeworkCount').textContent = `${homeworkItems.length} assignment${homeworkItems.length === 1 ? '' : 's'}`;
  $('#homeworkOpen').textContent = `${open} open`; $('#homeworkDone').textContent = `${done} completed`;
  const nowDate = new Date(), today = `${nowDate.getFullYear()}-${String(nowDate.getMonth()+1).padStart(2,'0')}-${String(nowDate.getDate()).padStart(2,'0')}`;
  const ordered = homeworkItems.slice().sort((a,b) => (a.done - b.done) || ((a.due || '9999-99-99').localeCompare(b.due || '9999-99-99')) || b.created - a.created);
  $('#homeworkList').innerHTML = ordered.length ? ordered.map(x => {
    const overdue = !x.done && x.due && x.due < today;
    const dueLabel = x.due ? new Date(`${x.due}T00:00:00`).toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'}) : 'No due date';
    return `<article class="homework-item ${x.done ? 'is-done' : ''}"><div class="homework-item-top"><div><span class="homework-subject">${esc(x.subject || 'General')}</span><h4>${esc(x.title)}</h4></div><span class="homework-due ${overdue ? 'overdue' : ''}">${overdue ? 'Overdue · ' : ''}${esc(dueLabel)}</span></div>${x.notes ? `<p>${esc(x.notes)}</p>` : ''}<div class="row"><button class="btn sm ${x.done ? '' : 'p'}" data-hw-toggle="${esc(x.id)}">${x.done ? 'Mark open' : 'Mark completed'}</button><button class="btn sm" data-hw-delete="${esc(x.id)}">Delete</button></div></article>`;
  }).join('') : '<p class="muted">No assignments yet. Add your first assignment.</p>';
  ls.set('homeworkItemsV1', homeworkItems);
}
function renderHomework() { homeworkRender(); }
$('#homeworkForm').onsubmit = e => {
  e.preventDefault(); const title = $('#homeworkTitle').value.trim();
  if (!title) return toast('Enter an assignment title.', 'warn');
  homeworkItems.push({ id:`hw-${Date.now()}-${Math.random().toString(36).slice(2,7)}`, title, subject:$('#homeworkSubject').value.trim(), due:$('#homeworkDue').value, notes:$('#homeworkNotes').value.trim(), done:false, created:Date.now() });
  homeworkItems = homeworkItems.slice(-500); ls.set('homeworkItemsV1', homeworkItems); e.target.reset(); homeworkRender(); toast('Assignment added.', 'ok');
};
$('#homeworkList').onclick = e => {
  const toggle = e.target.closest('[data-hw-toggle]'), del = e.target.closest('[data-hw-delete]');
  if (toggle) { const item = homeworkItems.find(x => x.id === toggle.dataset.hwToggle); if (item) item.done = !item.done; homeworkRender(); }
  if (del) { homeworkItems = homeworkItems.filter(x => x.id !== del.dataset.hwDelete); homeworkRender(); toast('Assignment deleted.'); }
};
$('#homeworkClearDone').onclick = async () => { const n = homeworkItems.filter(x=>x.done).length; if (!n) return toast('No completed assignments to remove.', 'warn'); if (!await confirmBox('Remove completed assignments?', `This will remove ${n} completed item(s) from this browser.`, 'Remove completed', true)) return; homeworkItems = homeworkItems.filter(x=>!x.done); homeworkRender(); };
$('#homeworkPrint').onclick = () => window.print();
$('#homeworkExport').onclick = () => {
  const rows = [['Title','Subject','Due date','Status','Notes'], ...homeworkItems.map(x=>[x.title,x.subject,x.due,x.done?'Completed':'Open',x.notes])];
  const csv = rows.map(row => row.map(v => `"${String(v ?? '').replace(/"/g,'""')}"`).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'})), a=document.createElement('a'); a.href=url; a.download='classroom-homework.csv'; a.click(); setTimeout(()=>URL.revokeObjectURL(url),1500); toast('Homework list exported.', 'ok');
};

/* Quick Poll — manual anonymous tally only; never stores voter identities. */
let pollCurrent = ls.get('quickPollCurrentV1', null);
if (!pollCurrent || typeof pollCurrent !== 'object' || !Array.isArray(pollCurrent.options) || pollCurrent.options.length < 2 || pollCurrent.options.length > 6 || pollCurrent.options.some(o => !o || typeof o.label !== 'string')) pollCurrent = null;
let pollHistory = ls.get('quickPollHistoryV1', []); if (!Array.isArray(pollHistory)) pollHistory = [];
pollHistory = pollHistory.filter(p => p && typeof p.title === 'string' && Array.isArray(p.options)).slice(-50);
function pollTotal() { return (pollCurrent?.options || []).reduce((n,o)=>n + Math.max(0,Number(o.count)||0),0); }
function pollRender() {
  const active = pollCurrent && Array.isArray(pollCurrent.options) && pollCurrent.options.length >= 2;
  $('#pollArchive').disabled = !active; $('#pollReset').disabled = !active; $('#pollPrint').disabled = !active;
  $('#pollTotal').textContent = `${active ? pollTotal() : 0} response${pollTotal() === 1 ? '' : 's'}`;
  if (!active) $('#pollBoard').innerHTML = '<div class="poll-empty"><b>No poll is active</b><p>Create a question to start tallying responses.</p></div>';
  else {
    const total = pollTotal();
    $('#pollBoard').innerHTML = `<div class="poll-question">${esc(pollCurrent.title)}</div>` + pollCurrent.options.map((o,i)=>{
      const count = Math.max(0,Number(o.count)||0), pct = total ? Math.round(count/total*100) : 0;
      return `<div class="poll-option"><div class="poll-option-head"><b>${esc(o.label)}</b><strong>${count} · ${pct}%</strong></div><div class="poll-track"><i style="width:${pct}%"></i></div><div class="row"><button class="btn sm p" data-poll-add="${i}">+1</button><button class="btn sm" data-poll-sub="${i}" ${count===0?'disabled':''}>−1</button></div></div>`;
    }).join('');
  }
  $('#pollHistoryCount').textContent = `${pollHistory.length} saved`;
  $('#pollHistory').innerHTML = pollHistory.length ? pollHistory.slice().reverse().slice(0,10).map(p=>`<article class="poll-history-row"><b>${esc(p.title)}</b><small>${esc(new Date(p.savedAt).toLocaleString())} · ${p.options.reduce((n,o)=>n+o.count,0)} tallied</small><p>${p.options.map(o=>`${esc(o.label)}: ${o.count}`).join(' · ')}</p></article>`).join('') : '<p class="muted">Saved poll results will appear here.</p>';
  ls.set('quickPollCurrentV1', pollCurrent); ls.set('quickPollHistoryV1', pollHistory);
}
function renderPoll() { pollRender(); }
$('#pollCreate').onclick = () => {
  const title=$('#pollTitle').value.trim(), options=$('#pollChoices').value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const unique=[...new Set(options.map(s=>s.toLocaleLowerCase()))];
  if (!title) return toast('Enter a question first.', 'warn');
  if (unique.length < 2 || unique.length > 6) return toast('Add 2–6 different options, one per line.', 'warn');
  if (unique.length !== options.length) return toast('Remove duplicate choices so each option is unique.', 'warn');
  pollCurrent={id:`poll-${Date.now()}`,title,options:options.map(label=>({label,count:0})),createdAt:new Date().toISOString()}; pollRender(); toast('Poll created. Add anonymous response tallies.', 'ok');
};
$('#pollBoard').onclick = e => {
  const add=e.target.closest('[data-poll-add]'), sub=e.target.closest('[data-poll-sub]');
  const target=add||sub; if (!target || !pollCurrent) return;
  const i=Number(target.dataset.pollAdd ?? target.dataset.pollSub); if (!Number.isInteger(i) || !pollCurrent.options[i]) return;
  pollCurrent.options[i].count=Math.max(0,(Number(pollCurrent.options[i].count)||0)+(add?1:-1)); pollRender();
};
$('#pollReset').onclick = () => { if (!pollCurrent) return; pollCurrent.options.forEach(o=>o.count=0); pollRender(); toast('Poll tally reset.', 'warn'); };
$('#pollArchive').onclick = () => {
  if (!pollCurrent) return; pollHistory.push({...pollCurrent,options:pollCurrent.options.map(o=>({...o})),savedAt:new Date().toISOString()}); pollHistory=pollHistory.slice(-50); pollCurrent=null; pollRender(); toast('Poll results saved on this device.', 'ok');
};
$('#pollPrint').onclick = () => window.print();

/* ---------------------------------------------------------------- register */
let sel = ls.get('sel', ''); let enrolled = ls.get('enrolled', {});
const reg = { stream: null };
function renderSelectors() {
  const taken = new Set(S.students.map(s => +s.servo));
  const fs = $('#fServo'), keep = fs.value;
  setHTML(fs, [1, 2, 3, 4, 5, 6].map(n => `<option value="${n}" ${taken.has(n) ? 'disabled' : ''}>Servo ${n}${taken.has(n) ? ' (taken)' : ''}</option>`).join(''));
  fs.value = keep && !taken.has(+keep) ? keep : ([1, 2, 3, 4, 5, 6].find(n => !taken.has(n)) || 1);
  const ff = $('#fFp'); if (!ff.dataset.touched) { const used = new Set(S.students.map(s => +s.fingerprint_id)); let n = 1; while (used.has(n)) n++; ff.value = n; }
  const ss = $('#selStu');
  setHTML(ss, S.students.length ? S.students.map(s => `<option value="${esc(s.student_id)}">${esc(s.name)} (${esc(s.student_id)})</option>`).join('') : '<option value="">No students yet</option>');
  if (!S.students.some(s => s.student_id === sel)) sel = S.students[0]?.student_id || '';
  ss.value = sel;
}
$('#fFp').oninput = e => e.target.dataset.touched = 1;
$('#selStu').onchange = e => { sel = e.target.value; ls.set('sel', sel); $('#thumbs').innerHTML = ''; resetEnroll(); renderReg(); };
const curStu = () => S.students.find(s => s.student_id === sel);
function renderReg() {
  const s = curStu(); $('#regTools').hidden = !s;
  const trained = s && s.faces > 0 && /trained/i.test(S.model);
  const items = s ? [['Student details saved', true], ['5 or more face samples (' + s.faces + ')', s.faces >= 5], ['Face model trained', !!trained], ['Fingerprint enrolled', !!enrolled[s.student_id]]] : [['Save the first student', false]];
  setHTML($('#checks'), items.map(([t, d]) => `<div class="ck ${d ? 'done' : ''}"><i>${ico('check')}</i><span>${esc(t)}</span></div>`).join(''));
  if (s) { $('#enName').textContent = s.name; $('#enId').textContent = 'Template ID ' + s.fingerprint_id; }
}
function regEnter() { renderSelectors(); renderReg(); }
function regLeave() { stopStream(reg.stream); reg.stream = null; $('#regVid').srcObject = null; $('#regPh').hidden = false; $('#regCamBtn').textContent = 'Open camera'; $('#burstBtn').disabled = true; }
$('#stuForm').onsubmit = async e => {
  e.preventDefault();
  try {
    const r = await api('/api/students', { json: { student_id: $('#fSid').value.trim(), name: $('#fName').value.trim(), servo: +$('#fServo').value, fingerprint_id: +$('#fFp').value } });
    toast('Saved ' + r.student.name);
    try { const pv = await api('/api/accounts/provision', { json: { student_id: r.student.student_id, parent_name: $('#fPName').value.trim(), parent_phone: $('#fPPhone').value.trim(), parent_email: $('#fPMail').value.trim() } }); showCreds('Logins for ' + pv.student, pv.credentials); } catch (pe) { toast('Student saved, but logins failed: ' + pe.message, 'bad'); }
    sel = r.student.student_id; ls.set('sel', sel); $('#stuForm').reset(); delete $('#fFp').dataset.touched; await refresh(); regEnter();
  } catch (err) { toast(err.message, 'bad'); }
};
$('#regCamBtn').onclick = async () => {
  if (reg.stream) return regLeave();
  try { reg.stream = await openStream($('#regVid')); $('#regPh').hidden = true; $('#regCamBtn').textContent = 'Close camera'; $('#burstBtn').disabled = false; }
  catch (e) { toast(e.name === 'NotAllowedError' ? 'Camera permission denied' : e.message, 'bad'); }
};
function ring(n, of) { $('#ring .fg').style.strokeDashoffset = 170 - 170 * Math.min(1, n / of); $('#ringTxt').textContent = n; }
function thumb(blob) { const i = new Image(); i.src = URL.createObjectURL(blob); $('#thumbs').prepend(i); }
$('#burstBtn').onclick = async () => {
  const s = curStu(); if (!s || !reg.stream) return;
  const btn = $('#burstBtn'); btn.disabled = true; ring(0, 8); let saved = 0, tries = 0;
  while (saved < 8 && tries < 18 && reg.stream) {
    tries++; const blob = await grab($('#regVid'), 640);
    try { const r = await api(`/api/students/${encodeURIComponent(s.student_id)}/faces`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob }); if (r.saved) { saved += r.saved; thumb(blob); ring(saved, 8); } }
    catch (e) { if (/cascade/i.test(e.message)) { toast(e.message, 'bad'); break; } $('#burstHint').textContent = e.data?.errors?.[0] || e.message || ''; }
    await sleep(450);
  }
  $('#burstHint').textContent = ''; btn.disabled = !reg.stream; toast(saved ? `Saved ${saved} face samples` : 'No face found. Face the camera in good light.', saved ? 'ok' : 'warn'); refresh();
};
async function uploadFiles(files) {
  const s = curStu(); if (!s || !files.length) return;
  const fd = new FormData(); [...files].forEach(f => fd.append('files', f));
  try { const r = await api(`/api/students/${encodeURIComponent(s.student_id)}/faces`, { method: 'POST', body: fd }); toast(`Saved ${r.saved} face sample(s)`); [...files].slice(0, 8).forEach(thumb); }
  catch (e) { toast(e.data?.errors?.[0] || e.message, 'bad'); }
  refresh();
}
const drop = $('#drop'), fileIn = $('#fileIn');
drop.onclick = () => fileIn.click(); fileIn.onchange = () => { uploadFiles(fileIn.files); fileIn.value = ''; };
['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', e => uploadFiles(e.dataTransfer.files));
$('#trainBtn').onclick = async () => { try { const r = await api('/api/train', { method: 'POST' }); toast(r.message); } catch (e) { toast(e.message, 'bad'); } refresh(); };
$('#clearFaces').onclick = async () => {
  const s = curStu(); if (!s || !await confirmBox('Clear face samples?', `All face samples for ${s.name} will be deleted.`, 'Clear', true)) return;
  await api(`/api/students/${encodeURIComponent(s.student_id)}/faces`, { method: 'DELETE' }); $('#thumbs').innerHTML = ''; toast('Face samples cleared'); refresh();
};
/* fingerprint enrolment tracker */
const enSteps = () => $$('#enSteps span');
function setEnroll(n, fail) { enSteps().forEach((el, i) => { el.className = i < n ? 'done' : i === n && !fail ? 'act' : ''; }); $('#enOrb').classList.toggle('wait', n >= 0 && n < 4 && !fail); }
function resetEnroll() { setEnroll(-1); }
function enrollEvent(line) {
  if (line.startsWith('ENROLL_PLACE_FINGER')) setEnroll(0);
  else if (line.startsWith('ENROLL_REMOVE_FINGER')) setEnroll(1);
  else if (line.startsWith('ENROLL_PLACE_SAME')) setEnroll(2);
  else if (line.startsWith('ENROLL_OK')) { setEnroll(4); const id = +line.split(':')[1], st = S.students.find(x => +x.fingerprint_id === id); if (st) { enrolled[st.student_id] = 1; ls.set('enrolled', enrolled); renderReg(); } toast('Fingerprint saved'); confetti(); }
  else if (line.startsWith('ENROLL_FAIL')) { setEnroll(-1, true); toast('Enrolment failed: ' + line.split(':')[1], 'bad'); }
}
$('#enBtn').onclick = async () => { const s = curStu(); if (!s) return; try { await sendArduino('ENROLL:' + s.fingerprint_id); setEnroll(0); toast('Enrolment started. Follow the prompts.'); } catch (e) { toast(e.message, 'bad'); } };
$('#delFp').onclick = async () => {
  const s = curStu(); if (!s || !await confirmBox('Delete fingerprint?', `Template ${s.fingerprint_id} will be erased from the sensor.`, 'Delete', true)) return;
  try { await sendArduino('DELETE:' + s.fingerprint_id); delete enrolled[s.student_id]; ls.set('enrolled', enrolled); renderReg(); toast('Delete command sent'); } catch (e) { toast(e.message, 'bad'); }
};

/* ---------------------------------------------------------------- students */
let stuAnim = false;
function renderStudents() {
  const q = $('#search').value.trim().toLowerCase();
  const list = S.students.filter(s => !q || (s.name + s.student_id).toLowerCase().includes(q));
  $('#stuCount').textContent = loaded ? `${S.students.length} registered - ${S.stats.present || 0} present today` : 'Loading...';
  if (!loaded) { setHTML($('#stuGrid'), '<div class="skel big"></div>'.repeat(3)); return; }
  const an = stuAnim; stuAnim = false;
  setHTML($('#stuGrid'), list.length ? list.map(s => `<div class="card sc hov">
      <div class="top" data-hist="${esc(s.student_id)}" title="View history" tabindex="0"><div class="av" style="background:${grad(s.student_id)}">${esc(initials(s.name))}</div><div><b style="font-size:1.08rem">${esc(s.name)}</b><div class="muted">${esc(s.student_id)}</div></div></div>
      <div class="tagrow"><span class="tg">Servo ${esc(s.servo)}</span><span class="tg">Finger #${esc(s.fingerprint_id)}</span><span class="tg ${s.faces >= 5 ? 'ok' : 'no'}">${s.faces} ${s.faces === 1 ? 'face' : 'faces'}</span><span class="tg ${stCls(s.today)}">${esc(s.today)}</span></div>
      <div class="row"><button class="btn sm" data-mark="${esc(s.student_id)}" ${s.today !== 'Absent' ? 'disabled' : ''}>Mark present</button><button class="btn sm g" data-del="${esc(s.student_id)}">${ico('trash')} Remove</button></div></div>`).join('')
    : `<div class="empty card" style="grid-column:1/-1">${ico('users')}<h3>${q ? 'No matches' : 'No students yet'}</h3><p style="margin:6px 0 16px">${q ? 'Try another search.' : 'Register the first student to get started.'}</p>${q ? '' : '<a class="btn p" href="#/register">Register a student</a>'}</div>`);
  if (an) $$('#stuGrid .sc').forEach((c, i) => { c.style.animation = `pop .5s var(--ease) both`; c.style.animationDelay = i * 60 + 'ms'; });
}
$('#search').oninput = renderStudents;
$('#stuGrid').onclick = async e => {
  const m = e.target.closest('[data-mark]'), d = e.target.closest('[data-del]');
  if (m) { try { await api('/api/attendance/manual', { json: { student_id: m.dataset.mark } }); } catch (er) { toast(er.message, 'bad'); } await refresh(); pollEvents(); }
  if (d) { const s = S.students.find(x => x.student_id === d.dataset.del); if (s && await confirmBox('Remove student?', `${s.name} and the face samples will be deleted. Delete fingerprint template ${s.fingerprint_id} from the sensor separately.`, 'Remove', true)) { await api('/api/students/' + encodeURIComponent(s.student_id), { method: 'DELETE' }); toast('Student removed', 'warn'); refresh(); } }
};

/* ---------------------------------------------------------------- reports */
function repEnter() { $('.phead', $('#v-reports')).dataset.print = new Date().toLocaleString(); const d = $('#repDate'); if (!d.value) d.value = S.today || new Date().toISOString().slice(0, 10); loadReport(); loadSummary(); }
async function loadReport() {
  const date = $('#repDate').value; $('#csvBtn').href = '/api/attendance.csv?date=' + date;
  let d; try { d = await api('/api/attendance?date=' + date); } catch { return; }
  setHTML($('#repBody'), d.rows.map((r, i) => `<tr style="animation-delay:${i * 40}ms"><td>${esc(r.Time)}</td><td><b>${esc(r['Student Name'])}</b></td><td>${esc(r['Student ID'])}</td><td><span class="tg">${esc(r.Method)}</span> ${r.Status === 'Late' ? '<span class="tg late">Late</span>' : ''}</td><td>${esc(r.Servo)}</td>
    <td>${date === S.today ? `<button class="btn sm g" data-rm="${esc(r['Student ID'])}" title="Undo">${ico('x')}</button>` : ''}</td></tr>`).join(''));
  $('#repEmpty').hidden = d.rows.length > 0;
  if (date === S.today) donut(d.rows.length, S.stats.registered || 0);
}
function donut(p, t) { const pct = t ? Math.round(p / t * 100) : 0; $('#dPct').textContent = pct + '%'; $('#donut').style.strokeDashoffset = 465 - 465 * (t ? p / t : 0); }
async function loadSummary() {
  let d; try { d = await api('/api/attendance/summary'); } catch { return; }
  const max = Math.max(d.registered, ...Object.values(d.counts), 1);
  $('#bars').innerHTML = d.days.map(k => `<div class="bar"><b>${d.counts[k]}</b><i data-h="${d.counts[k] / max * 100}"></i><small>${new Date(k + 'T00:00').toLocaleDateString(undefined, { weekday: 'short' })}</small></div>`).join('');
  requestAnimationFrame(() => requestAnimationFrame(() => $$('#bars i').forEach(i => i.style.height = i.dataset.h + '%')));
}
$('#repDate').onchange = loadReport;
$('#repBody').onclick = async e => { const b = e.target.closest('[data-rm]'); if (b) { await api('/api/attendance/' + encodeURIComponent(b.dataset.rm), { method: 'DELETE' }); toast('Attendance removed', 'warn'); refresh(); loadReport(); loadSummary(); } };

$('#repTabs').onclick = e => { const b = e.target.closest('button'); if (!b) return; $$('#repTabs button').forEach(x => x.classList.toggle('on', x === b)); const mx = b.dataset.t === 'matrix'; $('#repDaily').hidden = mx; $('#repMatrix').hidden = !mx; if (mx) loadMatrix(); };
$('#printBtn').onclick = () => print();
async function loadMatrix() {
  const n = $('#mxDays').value; $('#mxCsv').href = '/api/attendance/matrix.csv?days=' + n;
  let d; try { d = await api('/api/attendance/matrix?days=' + n); } catch { return; }
  const dates = d.dates, rows = d.students || [];
  $('#mxEmpty').hidden = rows.length > 0;
  const head = `<tr><th>Student</th>${dates.map(k => `<th>${new Date(k + 'T00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' }).replace(' ', '<br>')}</th>`).join('')}<th>Rate</th></tr>`;
  const body = rows.map(r => {
    const rate = r.rate ?? 0, rc = rate >= 85 ? 'hi' : rate >= 65 ? 'mid' : 'lo';
    return `<tr><td>${esc(r.name)}</td>${dates.map((k, i) => { const v = r.marks[i], c = !d.class_day[i] ? 'n' : v === 'P' ? 'p' : v === 'L' ? 'l' : 'a'; return `<td><span class="cell ${c}" title="${esc(k)}">${c === 'p' ? '&#10003;' : c === 'l' ? 'L' : c === 'a' ? '&times;' : ''}</span></td>`; }).join('')}<td><span class="rate ${rc}">${r.rate == null ? '-' : r.rate + '%'}</span></td></tr>`;
  }).join('');
  $('#mxTable').innerHTML = `<thead>${head}</thead><tbody>${body}</tbody>`;
}
$('#mxDays').onchange = loadMatrix;

/* student history modal */
async function openHistory(sid) {
  const s = S.students.find(x => x.student_id === sid); if (!s) return;
  const m = modal(`<div class="row" style="justify-content:space-between"><h3>${esc(s.name)}</h3><button class="btn g sm" data-x aria-label="Close">${ico('x')}</button></div><p class="muted">Loading...</p>`);
  m.onclick = e => { if (e.target === m || e.target.closest('[data-x]')) closeModal(); };
  let d; try { d = await api(`/api/students/${encodeURIComponent(sid)}/history?days=30`); } catch (e) { toast(e.message, 'bad'); closeModal(); return; }
  const days = d.dates || [], rate = d.rate ?? 0, C = 2 * Math.PI * 32;
  const cc = (i) => !d.class_day[i] ? '' : d.marks[i] === 'P' ? 'p' : d.marks[i] === 'L' ? 'l' : 'a';
  $('.card', m).innerHTML = `<div class="row" style="justify-content:space-between"><div class="row"><div class="av" style="background:${grad(sid)}">${esc(initials(s.name))}</div><div><h3>${esc(s.name)}</h3><div class="muted">${esc(sid)} - last ${days.length} days</div></div></div><button class="btn g sm" data-x aria-label="Close">${ico('x')}</button></div>
    <div class="row" style="margin-top:18px;gap:18px"><div class="hring"><svg width="76" height="76"><circle class="bg" cx="38" cy="38" r="32"/><circle class="fg" cx="38" cy="38" r="32" stroke-dasharray="${C}" stroke-dashoffset="${C}"/></svg><b>${d.rate == null ? '-' : rate + '%'}</b></div><div class="muted">Attendance rate across ${d.class_days} class days</div></div>
    <div class="hm">${days.map((k, i) => `<i class="${cc(i)}" title="${esc(k)}" style="animation-delay:${i * 18}ms"></i>`).join('')}</div>
    <div class="legend"><i class="c p"></i>Present <i class="c l"></i>Late <i class="c a"></i>Absent <i class="c n"></i>No class</div>
    <div class="hstats"><div><b>${d.present}</b><span>Present</span></div><div><b>${d.late}</b><span>Late</span></div><div><b>${d.absent}</b><span>Absent</span></div><div><b>${d.class_days ?? 0}</b><span>Class days</span></div></div>`;
  requestAnimationFrame(() => requestAnimationFrame(() => { const f = $('.hring .fg', m); if (f) f.style.strokeDashoffset = C - C * (rate || 0) / 100; }));
}
$('#stuGrid').addEventListener('click', e => { const t = e.target.closest('[data-hist]'); if (t) openHistory(t.dataset.hist); });
$('#stuGrid').addEventListener('keydown', e => { if (e.key === 'Enter') { const t = e.target.closest('[data-hist]'); if (t) openHistory(t.dataset.hist); } });
addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#modal').hidden && !$('#pw')) closeModal(); });

/* teacher controls */
function renderControls() {
  const on = S.open !== false, sw = $('#openSw');
  sw.setAttribute('aria-checked', on); $('#openNote').textContent = on ? 'Face and fingerprint scans mark attendance.' : 'Closed. Scans are ignored.';
  $('#closedBar').hidden = on; const nb = $('#noticeBar'); nb.hidden = !S.notice; nb.textContent = S.notice || '';
  if (document.activeElement !== $('#noticeIn')) $('#noticeIn').value = S.notice || '';
  if (!$('#seatRow').children.length) $('#seatRow').innerHTML = [1, 2, 3, 4, 5, 6].map(n => `<button data-seat="${n}">${n}</button>`).join('');
  const thr = $('#thr'); if (document.activeElement !== thr && S.threshold) { thr.value = S.threshold; $('#thrVal').textContent = S.threshold; }
  if (document.activeElement !== $('#lateIn')) $('#lateIn').value = S.late_after || '';
}
$('#openSw').onclick = async () => { const to = $('#openSw').getAttribute('aria-checked') !== 'true'; await api('/api/class', { json: { open: to } }); toast(to ? 'Check-in opened' : 'Check-in closed', to ? 'ok' : 'warn'); refresh(); };
$('#noticeBtn').onclick = async () => { await api('/api/class', { json: { notice: $('#noticeIn').value } }); toast($('#noticeIn').value ? 'Notice shown on the live screen' : 'Notice cleared'); refresh(); };
$('#allBtn').onclick = async () => { if (!await confirmBox('Mark everyone present?', 'Every student who is still absent today will be marked present (Manual).', 'Mark all')) return; const r = await api('/api/attendance/bulk', { json: { action: 'present_all' } }); toast(`${r.changed} marked present`); confetti(); refresh(); };
$('#clearBtn').onclick = async () => { if (!await confirmBox('Clear today?', 'All of today\'s attendance records will be deleted. This cannot be undone.', 'Clear', true)) return; const r = await api('/api/attendance/bulk', { json: { action: 'clear_today' } }); toast(`${r.changed} records cleared`, 'warn'); refresh(); };
$('#seatRow').onclick = async e => { const b = e.target.closest('[data-seat]'); if (!b) return; try { await sendArduino('SERVO:' + b.dataset.seat); toast('Opening seat ' + b.dataset.seat); } catch (er) { toast(er.message || 'Arduino not connected', 'warn'); } };
$('#thr').oninput = () => { $('#thrVal').textContent = $('#thr').value; };
$('#saveSet').onclick = async () => { try { const r = await api('/api/settings', { json: { face_threshold: +$('#thr').value, late_after: $('#lateIn').value } }); $('#setNote').textContent = r.saved_to_file ? 'Saved' : 'Saved until restart'; toast('Settings saved'); refresh(); } catch (e) { toast(e.message, 'bad'); } };

/* closed-state feedback from the camera loop */
const _tag = tag; /* eslint-disable-line */

/* ---------------------------------------------------------------- futuristic effects */
(function fx() {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches; if (reduce) return;
  const cv = $('#bubbles'), g = cv.getContext('2d'); let w, h, B = [], mx = -1e3, my = -1e3, run = true;
  const size = () => { const dpr = Math.min(devicePixelRatio || 1, 2); w = innerWidth; h = innerHeight; cv.width = w * dpr; cv.height = h * dpr; g.setTransform(dpr, 0, 0, dpr, 0, 0); const n = Math.round(Math.min(46, w * h / 38000)); while (B.length < n) B.push(mk(true)); B.length = n; };
  const mk = init => ({ x: Math.random() * w, y: init ? Math.random() * h : h + 40, r: 4 + Math.random() * 22, v: .15 + Math.random() * .5, ph: Math.random() * 6.28, hue: [190, 260, 310][Math.random() * 3 | 0] });
  size(); addEventListener('resize', size);
  document.addEventListener('visibilitychange', () => { run = !document.hidden; if (run) loop(); });
  addEventListener('pointermove', e => { mx = e.clientX; my = e.clientY; const gl = $('#glow'); gl.style.opacity = 1; gl.style.transform = `translate(${mx}px,${my}px)`; }, { passive: true });
  function loop(t = 0) {
    if (!run) return; g.clearRect(0, 0, w, h);
    const dark = document.documentElement.dataset.theme === 'dark';
    for (const b of B) {
      b.y -= b.v; b.x += Math.sin(t / 1800 + b.ph) * .35;
      const dx = b.x - mx, dy = b.y - my, d = Math.hypot(dx, dy); if (d < 120 && d > 0) { b.x += dx / d * 2.2; b.y += dy / d * 2.2; }
      if (b.y < -40) Object.assign(b, mk(false), { x: Math.random() * w });
      const gr = g.createRadialGradient(b.x - b.r / 3, b.y - b.r / 3, b.r / 6, b.x, b.y, b.r);
      gr.addColorStop(0, `hsla(${b.hue},95%,${dark ? 75 : 60}%,.05)`); gr.addColorStop(1, `hsla(${b.hue},95%,${dark ? 65 : 50}%,${dark ? .28 : .2})`);
      g.fillStyle = gr; g.beginPath(); g.arc(b.x, b.y, b.r, 0, 6.283); g.fill();
      g.strokeStyle = `hsla(${b.hue},95%,70%,${dark ? .5 : .35})`; g.lineWidth = 1; g.stroke();
    }
    requestAnimationFrame(loop);
  }
  loop();
  /* 3D tilt on cards (desktop pointer only) */
  if (matchMedia('(hover:hover)').matches) document.addEventListener('pointermove', e => {
    const c = e.target.closest && e.target.closest('.card.hov'); if (!c) return; const r = c.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
    c.style.transform = `perspective(900px) rotateX(${(-y * 6).toFixed(2)}deg) rotateY(${(x * 8).toFixed(2)}deg) translateY(-6px)`;
  }, { passive: true });
  document.addEventListener('pointerout', e => { const c = e.target.closest && e.target.closest('.card.hov'); if (c && !c.contains(e.relatedTarget)) c.style.transform = ''; });
})();

window.addEventListener('beforeprint', () => { document.body.dataset.printView = cur || ''; });
window.addEventListener('afterprint', () => { delete document.body.dataset.printView; });

/* ---------------------------------------------------------------- servo flap calibration */
let servoStatusLastAt = 0;
function currentServoCalibration() {
  const saved = ls.get('servoCalibration', { open: 0, closed: 90, duration: 5 });
  return { open: Number(saved.open ?? 0), closed: Number(saved.closed ?? 90), duration: Number(saved.duration ?? 5) };
}
function renderServoCalibration() {
  const cfg = currentServoCalibration();
  if (document.activeElement !== $('#servoOpenAngle')) $('#servoOpenAngle').value = cfg.open;
  if (document.activeElement !== $('#servoClosedAngle')) $('#servoClosedAngle').value = cfg.closed;
  if (document.activeElement !== $('#servoOpenDuration')) $('#servoOpenDuration').value = cfg.duration;
  if (document.activeElement !== $('#servoTestSeat') && !$('#servoTestSeat').value) $('#servoTestSeat').value = '1';
}
$('#servoReverse').onclick = () => {
  const open = $('#servoOpenAngle').value, closed = $('#servoClosedAngle').value;
  $('#servoOpenAngle').value = closed; $('#servoClosedAngle').value = open;
  $('#servoCalNote').textContent = 'Direction reversed. Save to Arduino, then test with the mechanism clear.';
};
$('#servoSaveCalibration').onclick = async () => {
  const open = Number($('#servoOpenAngle').value), closed = Number($('#servoClosedAngle').value), duration = Number($('#servoOpenDuration').value);
  if (!Number.isInteger(open) || !Number.isInteger(closed) || open < 0 || open > 180 || closed < 0 || closed > 180 || Math.abs(open - closed) < 10) return toast('Choose two angles from 0–180° that are at least 10° apart.', 'warn');
  if (!Number.isInteger(duration) || duration < 1 || duration > 15) return toast('Open duration must be 1–15 seconds.', 'warn');
  try {
    $('#servoCalNote').textContent = 'Sending calibration to Arduino…';
    await sendArduino(`ANGLES:${open}:${closed}`);
    await sendArduino(`DURATION:${duration}`);
    ls.set('servoCalibration', { open, closed, duration });
    $('#servoCalNote').textContent = 'Calibration commands sent. Wait for the Arduino confirmation, then test the flap.';
    toast('Servo calibration sent to Arduino');
  } catch (e) { $('#servoCalNote').textContent = e.message || 'Could not send calibration.'; toast(e.message || 'Arduino not connected', 'warn'); }
};
$('#servoTestOpen').onclick = async () => {
  const seat = Number($('#servoTestSeat').value || 1);
  try { await sendArduino('SERVO:' + seat); toast('OPEN test sent to servo ' + seat); }
  catch (e) { toast(e.message || 'Arduino not connected', 'warn'); }
};
$('#servoTestClose').onclick = async () => {
  const seat = Number($('#servoTestSeat').value || 1);
  try { await sendArduino('SERVO_CLOSE:' + seat); toast('CLOSED test sent to servo ' + seat); }
  catch (e) { toast(e.message || 'Arduino not connected', 'warn'); }
};


/* servo wizard (per-seat live jog) */
const wiz = { o: null, c: null, boots: 0, last: 0 };
let wizTimer = null;
const wizNote = () => { $('#wizNote').textContent = `OPEN: ${wiz.o ?? 'not set'}° · CLOSED: ${wiz.c ?? 'not set'}°`; };
$('#wizSlider').oninput = e => { const a = +e.target.value; $('#wizAngle').textContent = a + '°'; clearTimeout(wizTimer); wizTimer = setTimeout(() => sendArduino(`JOG:${$('#wizSeat').value}:${a}`).catch(x => toast(x.message || 'Arduino not connected', 'warn')), 120); };
$('#wizSeat').onchange = () => { wiz.o = wiz.c = null; wizNote(); };
$('#wizOpen').onclick = () => { wiz.o = +$('#wizSlider').value; wizNote(); };
$('#wizClosed').onclick = () => { wiz.c = +$('#wizSlider').value; wizNote(); };
$('#wizSave').onclick = async () => {
  if (wiz.o == null || wiz.c == null) return toast('Set both OPEN and CLOSED first.', 'warn');
  if (Math.abs(wiz.o - wiz.c) < 10) return toast('OPEN and CLOSED must differ by at least 10°.', 'warn');
  try { await sendArduino(`SANGLE:${$('#wizSeat').value}:${wiz.o}:${wiz.c}`); toast('Seat saved. Testing…'); setTimeout(() => sendArduino('SERVO:' + $('#wizSeat').value).catch(() => {}), 900); }
  catch (e) { toast(e.message || 'Arduino not connected', 'warn'); }
};
$('#wizReset').onclick = async () => { try { await sendArduino('RESETCFG'); toast('Servo settings reset to defaults'); } catch (e) { toast(e.message || 'Arduino not connected', 'warn'); } };
function wizLine(line) {
  if (line.startsWith('BOOT:')) { const n = Date.now(); if (n - wiz.last < 30000) wiz.boots++; else wiz.boots = 0; wiz.last = n;
    if (wiz.boots >= 2) { $('#wizNote').textContent = 'Arduino keeps restarting: this is a POWER problem. Give the servos their own 5 V supply (common GND) and add a 470–1000 µF capacitor.'; toast('Arduino restarting repeatedly: check servo power', 'bad'); } }
  if (line.startsWith('SEAT_CONFIG:')) { const parts = line.slice(12).split(':'), i = +$('#wizSeat').value - 1, q = (parts[i] || '').split('/'); if (q.length === 2 && document.activeElement !== $('#wizSlider')) $('#wizNote').textContent = `Seat ${i + 1} stored on Arduino: OPEN ${q[0]}°, CLOSED ${q[1]}°`; }
}

/* ---------------------------------------------------------------- boot */
function renderSettings() {
  const d = S.device || {}, row = (ok, t, s) => `<div class="ck ${ok ? 'done' : ''}"><i>${ico(ok ? 'check' : 'x')}</i><span><b>${esc(t)}</b><br><small class="muted">${esc(s)}</small></span></div>`;
  renderServoCalibration();
  if (arduinoOnline() && Date.now() - servoStatusLastAt > 5000) { servoStatusLastAt = Date.now(); sendArduino('STATUS').catch(() => {}); }
  setHTML($('#sysList'), [
    row(true, 'Storage: ' + (S.storage === 'supabase' ? 'Supabase (cloud)' : 'Local files'), 'Time zone ' + (S.timezone || '')),
    row(/trained/i.test(S.model), 'Face model', S.model || '-'),
    row(ser.on, 'Arduino over USB (browser)', ser.on ? 'Connected' : 'Not connected'),
    row(d.connected, 'Arduino on the server PC', d.configured ? (d.connected ? d.port : (d.error || 'Offline')) : 'Not configured. Set arduino_port in config.json.'),
    row(true, 'Face distance threshold', String(S.threshold) + ' (lower is stricter)'),
    row(!!S.late_after, 'Late marking', S.late_after ? 'Students arriving after ' + S.late_after + ' are marked Late' : 'Off. Set late_after (HH:MM) in config.json')
  ].join(''));
}

/* ---------------------------------------------------------------- boot */
async function boot2() {
  if (PORTAL()) { document.body.classList.add('portal'); $('#logoutBtn').hidden = false; route(); return; }
  await refresh(); route(); $('#logoutBtn').hidden = !authRequired;
  pollEvents(); renderToday();
  if (!window.__timers) { window.__timers = 1; setInterval(() => { if (!document.hidden) pollEvents(); }, 4000); setInterval(() => { if (!document.hidden) refresh(); }, 15000); }
  if ('serial' in navigator) navigator.serial.getPorts().then(p => { if (p[0] && !ser.on) serOpen(p[0]).catch(() => {}); }).catch(() => {});
}
let authRequired = false;
$('#logoutBtn').onclick = async () => { await api('/api/logout', { method: 'POST' }); location.reload(); };

/* ---------------------------------------------------------------- roles: accounts, behaviour notes, parent/student portal */
let ROLE = 'head', WHO = {};
const PORTAL = () => ROLE === 'student' || ROLE === 'parent';
const fmtDT = t => { const d = new Date(t); return isNaN(d) ? '' : d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }); };
function showCreds(title, list) {
  const rows = list.map(c => `<div class="card" style="margin:10px 0;padding:14px"><b>${esc(c.role[0].toUpperCase() + c.role.slice(1))}: ${esc(c.name || '')}</b><br>Login code: <code style="font-size:1.1rem"><b>${esc(c.login || c.code)}</b></code><br>Password: <code style="font-size:1.1rem"><b>${esc(c.password)}</b></code></div>`).join('') || '<p class="muted">Nothing new was created (accounts already exist). Use “Reset” to issue a new password.</p>';
  modal(`<h3>${esc(title)}</h3><p class="muted">Write these down or print now. Passwords are stored scrambled, so they cannot be shown again (only reset).</p>${rows}<div class="row" style="margin-top:12px;gap:10px"><button class="btn p" id="credPrint">Print</button><button class="btn" id="credClose">Done</button></div>`);
  $('#credClose').onclick = closeModal;
  $('#credPrint').onclick = () => { const w = open('', '_blank'); w.document.write('<title>Login details</title><body style="font:16px system-ui;padding:24px"><h2>Smart Classroom login</h2>' + rows.replace(/class="card"/g, 'style="border:1px solid #999;border-radius:8px;margin:10px 0;padding:12px"') + '<p>Open the school website and sign in with the code and password above.</p>'); w.document.close(); w.print(); };
}
async function accountsEnter() {
  $('#acTeacherCard').hidden = ROLE !== 'head';
  const fill = () => { $('#nStu').innerHTML = (S?.students || []).map(s => `<option value="${esc(s.student_id)}">${esc(s.student_id)} · ${esc(s.name)}</option>`).join(''); };
  fill(); await Promise.all([loadAccounts(), loadNotes()]);
}
async function loadAccounts() {
  try {
    const { accounts } = await api('/api/accounts');
    const tr = a => `<tr><td><b>${esc(a.code)}</b></td><td>${esc(a.role)}</td><td>${esc(a.name)}${a.phone ? '<br><small>' + esc(a.phone) + '</small>' : ''}</td><td style="text-align:right"><button class="btn sm" data-reset="${esc(a.code)}">Reset password</button> <button class="btn sm d" data-del="${esc(a.code)}">Remove</button></td></tr>`;
    const t = accounts.filter(a => a.role === 'teacher'), o = accounts.filter(a => a.role !== 'teacher');
    $('#acTeachers').innerHTML = t.length ? `<table class="tbl"><tbody>${t.map(tr).join('')}</tbody></table>` : '<p class="muted">No teacher accounts yet.</p>';
    $('#acOthers').innerHTML = o.length ? `<table class="tbl"><tbody>${o.map(tr).join('')}</tbody></table>` : '<p class="muted">Logins are created when you register a student.</p>';
  } catch (e) { $('#acOthers').innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
}
async function loadNotes() {
  try {
    const { notes } = await api('/api/notes');
    $('#nList').innerHTML = notes.length ? notes.slice(0, 40).map(n => `<div class="fi"><time>${esc(fmtDT(n.ts))}</time><span><b>${esc(n.student)}</b> <small class="tg">${esc(n.kind)}</small><br>${esc(n.note)}<br><small>by ${esc(n.author)}</small></span><button class="btn sm d" data-ndel="${esc(n.id)}">x</button></div>`).join('') : '<p class="muted">No notes yet.</p>';
  } catch (e) { $('#nList').innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-reset],[data-del],[data-ndel]'); if (!b) return;
  try {
    if (b.dataset.reset) { const r = await api('/api/accounts/' + encodeURIComponent(b.dataset.reset) + '/reset', { method: 'POST' }); showCreds('New password', [{ role: r.role, name: r.name, login: r.code, password: r.password }]); }
    else if (b.dataset.del) { if (!await confirmBox('Remove account', 'Remove ' + b.dataset.del + '? They will no longer be able to sign in.', 'Remove', true)) return; await api('/api/accounts/' + encodeURIComponent(b.dataset.del), { method: 'DELETE' }); loadAccounts(); }
    else { await api('/api/notes/' + b.dataset.ndel, { method: 'DELETE' }); loadNotes(); }
  } catch (err) { toast(err.message, 'bad'); }
});
$('#acTeacherForm').onsubmit = async e => {
  e.preventDefault();
  try { const r = await api('/api/accounts', { json: { code: $('#tCode').value.trim(), name: $('#tName').value.trim() } }); showCreds('Teacher account created', [{ role: 'teacher', name: r.name, login: r.code, password: r.password }]); $('#acTeacherForm').reset(); loadAccounts(); }
  catch (err) { toast(err.message, 'bad'); }
};
$('#noteForm').onsubmit = async e => {
  e.preventDefault();
  try { await api('/api/notes', { json: { student_id: $('#nStu').value, kind: $('#nKind').value, note: $('#nText').value } }); $('#nText').value = ''; toast('Note saved'); loadNotes(); }
  catch (err) { toast(err.message, 'bad'); }
};
async function renderPortal() {
  const box = $('#portalBody'); box.innerHTML = '<p class="muted">Loading…</p>';
  try {
    const d = await api('/api/me/summary'), a = d.attendance;
    $('#portalTitle').textContent = (d.role === 'parent' ? 'Parent view · ' : 'My record · ') + d.student.name;
    $('#portalSub').textContent = 'Student code ' + d.student.id + ' · signed in as ' + (d.viewer || WHO.name || '');
    const stat = (n, l) => `<div class="card" style="text-align:center"><div style="font-size:2rem;font-weight:800">${n}</div><div class="muted">${l}</div></div>`;
    const beh = d.behavior.length ? d.behavior.map(n => `<div class="fi"><time>${esc(fmtDT(n.ts))}</time><span><b>${n.kind === 'positive' ? '👍 Positive' : n.kind === 'concern' ? '⚠ Concern' : 'Note'}</b><br>${esc(n.note)}<br><small>by ${esc(n.author)}</small></span></div>`).join('') : '<p class="muted">No notes from teachers yet.</p>';
    const days = a.days.length ? a.days.slice(0, 45).map(x => `<div class="fi"><time>${esc(x.date)}</time><span><b style="color:${x.status === 'Absent' ? '#c53030' : x.status === 'Late' ? '#b7791f' : '#12805c'}">${esc(x.status)}</b>${x.time ? ' · ' + esc(x.time) : ''}${x.method ? ' · ' + esc(x.method) : ''}</span></div>`).join('') : '<p class="muted">No class days recorded yet.</p>';
    let ex = '';
    if (d.role === 'parent') {
      ex = `<div class="card" style="margin-top:18px"><h3>Exam integrity alerts</h3><p class="muted">Automatic alerts raised by the exam camera, with a still photo. They are prompts for the teacher to review, not proof of cheating.</p>` +
        (d.exams.length ? d.exams.map(s => `<h4 style="margin:14px 0 6px">${esc(fmtDT(s.started_at))} · ${esc(s.strictness || '')} · ${s.events.length} alert(s)</h4>` + (s.events.length ? s.events.map(v => `<div class="fi"><time>${esc(fmtDT(v.ts))}</time><span><b>${esc(v.label || v.kind)}</b>${v.severity === 'critical' ? ' <small style="color:#c53030">CRITICAL</small>' : ''}<br><small>${esc(v.detail || '')}</small></span>${v.evidence ? `<img class="exthumb" loading="lazy" src="/api/exam/evidence/${encodeURIComponent(v.evidence)}" onclick="lightbox(this.src)" alt="evidence photo">` : ''}</div>`).join('') : '<p class="muted">No alerts. 👍</p>')).join('') : '<p class="muted">No monitored exams yet.</p>') + '</div>';
    }
    box.innerHTML = `<div class="grid g3">${stat(a.percent == null ? '–' : a.percent + '%', 'Attendance (90 days)')}${stat(a.present + '/' + a.total, 'Days present')}${stat(a.late, 'Times late')}</div>
      <div class="grid g2" style="margin-top:18px;align-items:start"><div class="card"><h3>Attendance</h3><div class="feed" style="max-height:420px;overflow:auto">${days}</div></div><div class="card"><h3>Behaviour &amp; teacher notes</h3><div class="feed" style="max-height:420px;overflow:auto">${beh}</div></div></div>${ex}`;
  } catch (e) { box.innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
}
(async () => {
  try {
    const s = await api('/api/session'); authRequired = s.auth_required; ROLE = s.role || 'head'; WHO = s;
    if (s.auth_required && !s.logged_in) { route(); showLogin(); return; }
    if (ROLE === 'teacher') document.body.classList.add('teacher');
  } catch {}
  await boot2();
})();
})();
