// v0.8.1, part 3 (briefs/V0-8-1.md): a rewind past a change of the front's speed brings back the earlier front.
// A rewind keeps the weather as it is now (sim.restore(snap, { keepWeather: true })), so the front's earlier speeds
// live in the weather itself: `ends.frontHist`, the earlier segments { t0, m, kt } (weather.js frontMetres()). The
// front is still a function of place and time alone: the live sim, a restore and the predicted path (compileWeather)
// read the same front. A weather with no history (every save before v0.8.1) reads as v0.7.9's.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as W from '../src/sim/weather.js';
import { presetWeather } from '../src/sim/weather-presets.js';
import { createSim } from '../src/sim/sim.js';

const KT = 0.514444;
const ENDS = { ax: 0, ay: 0, bx: 0, by: 600000 };   // 600 km north
const storm = () => presetWeather('thunderstorm', null), clear = () => presetWeather('clear', null);
const two = () => W.normalizeWeather({ ...storm(), dep: clear(), ends: ENDS });
const viaJson = (s) => W.normalizeWeather(JSON.parse(JSON.stringify(s)));

test('the case from the brief: "To departure" at the gate, "Still" an hour later, a rewind to half an hour', () => {
  const s0 = two(), T = 3600, y = 250000;
  const s1 = W.withFront(s0, 30, 0);                       // "To departure" at the gate
  assert.deepEqual(Object.keys(s1.ends).sort(), ['ax', 'ay', 'bx', 'by', 'frontKt'], 'stored as v0.7.9 stored it');
  const s2 = W.withFront(s1, 0, T);                        // "Still", an hour later
  assert.deepEqual(s2.ends.frontHist, [{ t0: 0, kt: 30 }]);
  assert.equal(s2.ends.frontT0, T);
  assert.ok(Math.abs(s2.ends.frontM - 30 * KT * T) < 1e-6);
  // a rewind to half an hour: the front as it was then, not where it came to
  assert.ok(Math.abs(W.frontMetres(s2.ends, T / 2) - 30 * KT * T / 2) < 1e-6);
  for (const t of [0, 600, 1800, 3000, T - 1]) {
    assert.equal(W.frontMetres(s2.ends, t), W.frontMetres(s1.ends, t), `at ${t} s`);
    assert.equal(W.blendWeight(s2.ends, 0, y, t), W.blendWeight(s1.ends, 0, y, t), `the weight at ${t} s`);
  }
  for (const t of [T, T + 1, T + 7200]) assert.equal(W.frontMetres(s2.ends, t), s2.ends.frontM);
  // through a save's JSON, and through the predicted path's compiled weather
  assert.deepEqual(viaJson(s2), s2);
  const C = W.compileWeather(viaJson(s2));
  assert.deepEqual(C.ends.frontHist, s2.ends.frontHist);
  assert.equal(W.blendWeight(C.ends, 0, y, 1800), W.blendWeight(s1.ends, 0, y, 1800));
  // the history stays with the route: an edited end and a moved destination keep it
  assert.deepEqual(W.withEndWeather(s2, 'dep', clear(), ENDS).ends.frontHist, s2.ends.frontHist);
  assert.deepEqual(W.moveDestination(s2, 0, 610000).ends.frontHist, s2.ends.frontHist);
});

test('three changes: each moment reads the segment it fell in; a change made after a rewind drops the later future', () => {
  const s0 = two();
  const a = W.withFront(s0, 30, 600), b = W.withFront(a, -20, 1800), c = W.withFront(b, 0, 3000);
  const straight = (t) => (t < 600 ? 0 : t < 1800 ? 30 * KT * (t - 600) : t < 3000 ? 30 * KT * 1200 - 20 * KT * (t - 1800) : 30 * KT * 1200 - 20 * KT * 1200);
  assert.equal(c.ends.frontHist.length, 2);
  for (let t = 0; t <= 4000; t += 50) assert.ok(Math.abs(W.frontMetres(c.ends, t) - straight(t)) < 1e-6, `at ${t} s`);
  // rewound to 1200 s and set to 10 kt there: what came after 1200 s is gone, what came before stays
  const d = W.withFront(c, 10, 1200);
  assert.deepEqual(d.ends.frontHist, [{ t0: 600, kt: 30 }]);
  for (let t = 0; t <= 1200; t += 50) assert.ok(Math.abs(W.frontMetres(d.ends, t) - straight(t)) < 1e-6);
  assert.ok(Math.abs(W.frontMetres(d.ends, 2400) - (30 * KT * 600 + 10 * KT * 1200)) < 1e-6);
  assert.deepEqual(viaJson(d), d);
});

test('old saves (no history) read as v0.7.9; the history is capped and cleaned', () => {
  // a v0.7.9 front set in flight, as a v0.7.9 save holds it
  const old = W.normalizeWeather({ ...storm(), dep: clear(), ends: { ...ENDS, frontKt: 30, frontM: 5000, frontT0: 3600 } });
  assert.equal('frontHist' in old.ends, false);
  for (const t of [0, 1800, 3600]) assert.equal(W.frontMetres(old.ends, t), 5000);
  assert.equal(W.frontMetres(old.ends, 4600), 5000 + 30 * KT * 1000);
  // no front: nothing new is stored
  assert.equal(JSON.stringify(W.withFront(two(), 0, 1800)), JSON.stringify(two()));
  // the cap: many changes keep the last FRONT_HIST_MAX segments
  let s = two();
  for (let i = 1; i <= 40; i++) s = W.withFront(s, i % 2 ? 20 : -20, i * 100);
  assert.equal(s.ends.frontHist.length, W.FRONT_HIST_MAX);
  assert.equal(s.ends.frontHist[s.ends.frontHist.length - 1].t0, 3900);
  assert.deepEqual(viaJson(s), s);
  // junk in a hand-edited save: dropped, kept in time order, before now's segment
  const j = W.normalizeWeather({ ...storm(), dep: clear(), ends: { ...ENDS, frontM: 100, frontT0: 500, frontHist: [null, 3, { t0: 100, kt: 999 }, { t0: 50, kt: 5 }, { t0: 700, kt: 5 }, { t0: 'x', m: 1 }] } });
  assert.deepEqual(j.ends.frontHist, [{ t0: 100, kt: W.FRONT_KT_MAX }]);
  assert.equal(W.normalizeWeather({ ...storm(), dep: clear(), ends: { ...ENDS, frontHist: 'no' } }).ends.frontHist, undefined);
});

// The sim: the straight flight (the front's speed changed at 120 s) against a rewind from each moment before it, made
// with the later weather kept, as main.js's rewindNow() does. 1 km south of the blend's edge at 60 kt toward the
// departure: the edge passes the aircraft at about 32 s, so the air at it changes all through.
test('the sim: a rewind to each moment before the change reads the air the straight run had', () => {
  const sA = W.withFront(two(), 60, 0), CHANGE = 120 * 60, END = 180 * 60;
  const sim = createSim();
  sim.setWeather(sA);
  sim.reset({ x: 0, y: 199000, hdg: 0, onGround: true, parkingBrake: true });
  const snaps = [], air = new Map();
  let sB = null;
  for (let i = 0; i < END; i++) {
    if (i % 600 === 0 && i < CHANGE) snaps.push({ i, snap: JSON.parse(JSON.stringify(sim.snapshot())) });
    if (i === CHANGE) { sB = W.withFront(sim.weather, 0, sim.state.t); sim.setWeather(sB); }   // "Still"
    sim.step(1 / 60);
    if (i % 60 === 59) air.set(i, [sim.state.t, sim.state.wind?.kt ?? 0, sim.state.altInd]);
  }
  assert.ok(sB.ends.frontHist && sB.ends.frontHist.length === 1);
  const first = air.get(59), last = air.get(CHANGE - 1);
  assert.notEqual(first[2], last[2], 'the air at the aircraft changes before the change (the front is passing)');
  const sBj = viaJson(sB);   // the weather as a save holds it
  assert.deepEqual(sBj, sB);
  for (const { i: i0, snap } of snaps) {
    const r = createSim();
    r.setWeather(sBj);
    r.restore(snap, { keepWeather: true });
    for (let i = i0; i < CHANGE; i++) {
      r.step(1 / 60);
      if (i % 60 === 59) assert.deepEqual([r.state.t, r.state.wind?.kt ?? 0, r.state.altInd], air.get(i), `rewound to step ${i0}, at step ${i}`);
    }
  }
});
