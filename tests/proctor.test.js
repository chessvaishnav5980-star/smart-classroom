const test = require('node:test'), assert = require('node:assert'), P = require('../static/js/proctor.js');
const face = (o = {}) => ({ score: .95, x: .3, y: .2, w: .3, h: .4, pose: { yaw: 0, pitch: 0, ear: .3, gx: 0, gy: 0, ...(o.pose || {}) }, ...o });
const run = (profile, gen, secs, step = 250) => { const r = new P.Rules(profile, { yaw: 0, pitch: 0, ear: .3, gx: 0, gy: 0 }); const ev = []; let last; for (let t = 0; t <= secs * 1000; t += step) { last = r.step({ t, luma: { mean: 120, std: 40 }, objects: [], faces: [face()], paper: { present: false, score: 0 }, ...gen(t) }); ev.push(...last.events); } return { ev, last }; };
const kinds = ev => ev.map(e => e.kind);
test('normal behaviour raises nothing', () => { const { ev, last } = run('strict', () => ({}), 60); assert.deepEqual(ev, []); assert.equal(last.status, 'secure'); });
test('no face alerts after the hold time, not before', () => { assert.deepEqual(kinds(run('strict', () => ({ faces: [] }), 2.5).ev), []); assert.ok(kinds(run('strict', () => ({ faces: [] }), 3.5).ev).includes('no_face')); });
test('a one second blink of the detector is ignored', () => { assert.deepEqual(run('strict', t => t > 5000 && t < 5600 ? { faces: [] } : {}, 20).ev, []); });
test('second face alerts in strict after 1 s', () => { assert.ok(kinds(run('strict', () => ({ faces: [face(), face({ x: .7, w: .1 })] }), 2).ev).includes('multi_face')); });
test('looking down (head or eyes) alerts', () => { assert.ok(kinds(run('strict', () => ({ faces: [face({ pose: { pitch: 20 } })] }), 4).ev).includes('looking_down')); assert.ok(kinds(run('strict', () => ({ faces: [face({ pose: { ear: .15 } })] }), 4).ev).includes('looking_down')); });
test('turning away alerts in strict, not for 10 degrees', () => { assert.ok(kinds(run('strict', () => ({ faces: [face({ pose: { yaw: 35 } })] }), 5).ev).includes('looking_away')); assert.deepEqual(run('strict', () => ({ faces: [face({ pose: { yaw: 10 } })] }), 30).ev, []); });
test('phone alerts quickly and is critical', () => { const e = run('strict', () => ({ objects: [{ label: 'cell phone', score: .6 }] }), 3).ev.find(x => x.kind === 'phone'); assert.ok(e); assert.equal(e.severity, 'critical'); });
test('paper shape alerts', () => { assert.ok(kinds(run('strict', () => ({ paper: { present: true, area: .1, score: .9 } }), 4).ev).includes('paper')); });
test('dark frame is reported as covered, not as no face', () => { const k = kinds(run('strict', () => ({ faces: [], luma: { mean: 5, std: 2 } }), 4).ev); assert.ok(k.includes('covered')); assert.ok(!k.includes('no_face')); });
test('long violation reminds again', () => { const n = run('strict', () => ({ faces: [] }), 40).ev.filter(e => e.kind === 'no_face').length; assert.ok(n >= 3); });
test('maximum is stricter than standard', () => { const g = () => ({ faces: [face({ pose: { yaw: 22 } })] }); assert.ok(kinds(run('maximum', g, 4).ev).includes('looking_away')); assert.deepEqual(run('standard', g, 20).ev, []); });
test('paper heuristic finds a new white sheet but ignores a static scene', () => {
  const W = 96, H = 72, mk = paper => { const d = new Uint8ClampedArray(W * H * 4); for (let i = 0; i < W * H; i++) { d[i * 4] = 90; d[i * 4 + 1] = 70; d[i * 4 + 2] = 60; d[i * 4 + 3] = 255; } if (paper) for (let y = 40; y < 62; y++) for (let x = 55; x < 85; x++) { const i = (y * W + x) * 4; d[i] = 240; d[i + 1] = 240; d[i + 2] = 235; } return d; };
  const base = P.paperAnalysis(mk(false), W, H, [], null).mask;
  assert.equal(P.paperAnalysis(mk(false), W, H, [], base).present, false);
  assert.equal(P.paperAnalysis(mk(true), W, H, [], base).present, true);
  const wallBase = P.paperAnalysis(mk(true), W, H, [], null).mask; assert.equal(P.paperAnalysis(mk(true), W, H, [], wallBase).present, false);
});
test('calibration rejects two faces and accepts one', () => { const s = n => Array.from({ length: 10 }, () => ({ faces: Array.from({ length: n }, () => face()) })); assert.equal(P.calibrate(s(2)).ok, false); assert.equal(P.calibrate(s(1)).ok, true); assert.equal(P.calibrate(s(0)).ok, false); });

test('many short glances down add up to a copying alert even with no object seen', () => {
  const g = t => ({ faces: [face({ pose: { pitch: Math.floor(t / 1500) % 2 ? 18 : 0 } })] });
  assert.ok(kinds(run('strict', g, 40).ev).includes('repeat_down'));
  assert.deepEqual(run('strict', () => ({}), 120).ev, []);
});
test('a book at 30% confidence is caught in strict but not standard', () => {
  const o = () => ({ objects: [{ label: 'book', score: .3 }] });
  assert.ok(kinds(run('strict', o, 3).ev).includes('device')); assert.deepEqual(run('standard', o, 10).ev, []);
});
test('new sheet against a white wall is found through brightness change', () => {
  const W = 96, H = 72, mk = (sheet, v) => { const a = new Uint8ClampedArray(W * H * 4); for (let p = 0; p < W * H; p++) { const x = p % W, y = (p / W) | 0, on = sheet && x > 40 && x < 70 && y > 25 && y < 55, c = on ? 250 : v; a.set([c, c, c, 255], p * 4); } return a; };
  const b = P.paperAnalysis(mk(false, 200), W, H, [], null);
  assert.equal(P.paperAnalysis(mk(true, 200), W, H, [], b.mask, b.lum, .007).present, true);
});
