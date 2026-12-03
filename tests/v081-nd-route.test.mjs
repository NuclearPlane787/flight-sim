// v0.8.1 (ndroute): the ND's taxi route (gate.points, main.js view.taxiRoute) is drawn while taxiing out and in, and
// gone once lined up on the runway, once airborne and at the stand. The route itself is kept (saves, the stand's ref).
//   node --test games/flight-sim/tests/v081-nd-route.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSim } from '../src/sim/sim.js';
import { createGateFlow, standList } from '../src/ground/gate-flow.js';
import { NOSE_X } from '../src/geometry.js';
import { KT, DEG, DT } from './sim-helpers.mjs';

const here = new URL('..', import.meta.url).pathname;
const AP = Object.fromEntries(['RKSS', 'RKPC', 'RKSI'].map((i) => [i, JSON.parse(readFileSync(here + `data/airports/${i}.json`, 'utf8'))]));
const AIRPORTS = Object.values(AP);
const viaJson = (o) => JSON.parse(JSON.stringify(o));
const d2 = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);
const flatGround = (ap) => { const g = { h: ap.elevM, kind: 'ground' }; return () => { g.h = ap.elevM; g.kind = 'ground'; return g; }; };
const frame = (sim, gate) => { sim.step(DT); sim.step(DT); gate.update(1 / 60, sim.controls); };
const endOf = (ap, id) => ap.runways.flatMap((r) => r.ends).find((e) => e.ident === id);

// A gate start, the pushback to its end: phase 'taxi' with a route.
function toTaxi(icao, depRunway) {
  const ap = AP[icao], ground = flatGround(ap);
  const ref = standList(ap).find((s) => s.gate).ref;
  const plan = { origin: icao, depRunway, dest: 'RKPC', arrRunway: '07', start: 'gate', stand: ref, fuelKg: 6000, pax: 180, cargoKg: 1500 };
  const sim = createSim({ ground });
  const gate = createGateFlow({ sim, airports: AIRPORTS });
  gate.start(plan);
  assert.equal(gate.phase, 'parked');
  assert.ok(gate.points.length >= 2, `${icao}: parked, the route on the ND`);
  gate.onKey('pushback');
  let n = 0;
  while (gate.phase === 'pushback' && n < 60 * 400) { frame(sim, gate); n++; }
  assert.equal(gate.phase, 'taxi');
  return { ap, sim, gate, plan, ground };
}

for (const [icao, rwy] of [['RKSS', '14R'], ['RKSI', '33L']]) {
  test(`${icao} ${rwy}: the ND's route while taxiing, gone once lined up (and after a load)`, () => {
    const { ap, sim, gate, plan, ground } = toTaxi(icao, rwy);
    assert.ok(gate.points.length >= 2, 'taxiing: the route on the ND');
    assert.equal(gate.points, gate.route.points, 'taxiing: the route itself');
    // On the runway's end, along it: lined up.
    const e = endOf(ap, rwy), h = e.hdgGridDeg * DEG;
    const x = e.x + Math.sin(h) * 100, y = e.y + Math.cos(h) * 100;
    sim.setGroundPose(x, y, h, 0);
    gate.update(1 / 60, sim.controls);
    assert.equal(gate.phase, 'departed');
    assert.match(gate.status, new RegExp(`Lined up on runway ${rwy}`));
    assert.deepEqual(gate.points, [], 'lined up: no route on the ND');
    assert.ok(gate.route && gate.route.points.length >= 2, 'the route is kept');
    // A save made lined up loads without the ND's route too.
    const saved = viaJson({ sim: sim.snapshot(), gate: gate.serialize() });
    const sim2 = createSim({ ground });
    const gate2 = createGateFlow({ sim: sim2, airports: AIRPORTS });
    gate2.deserialize(saved.gate, plan); sim2.restore(saved.sim); gate2.afterLoad();
    assert.equal(gate2.phase, 'departed');
    assert.deepEqual(gate2.points, []);
    // Airborne: still none.
    for (let i = 0; i < 30; i++) frame(sim, gate);
    assert.deepEqual(gate.points, []);
  });
}

test('RKSS: lifting off straight from the taxi (never lined up) leaves no route on the ND', () => {
  const { sim, gate } = toTaxi('RKSS', '14R');
  sim.reset({ x: sim.state.pos.x, y: sim.state.pos.y, z: 900, hdg: 1, onGround: false, iasMs: 140 });
  gate.update(1 / 60, sim.controls);
  assert.equal(gate.phase, 'departed');
  assert.deepEqual(gate.points, []);
});

test('RKPC after landing: the ND\'s route on the taxi-in, gone at the stand (and after a load)', () => {
  const ap = AP.RKPC, ground = flatGround(ap);
  const plan = { origin: 'RKSS', depRunway: '14R', dest: 'RKPC', arrRunway: '07', start: 'gate', stand: standList(AP.RKSS).find((s) => s.gate).ref, fuelKg: 6000, pax: 180, cargoKg: 1500 };
  const sim = createSim({ ground });
  const gate = createGateFlow({ sim, airports: AIRPORTS });
  gate.start(plan);
  const [a, b] = ap.runways[0].ends;
  const len = d2(a.x, a.y, b.x, b.y), ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
  const x = a.x + ux * 1400, y = a.y + uy * 1400, hdg = Math.atan2(ux, uy);
  sim.reset({ x, y, hdg, onGround: true, fuelKg: 3000 });
  sim.setGroundPose(x, y, hdg, 20 * KT);
  gate.update(1 / 60, sim.controls);
  const r = gate.afterLanding(sim.state);
  assert.ok(r && gate.phase === 'taxi-in');
  assert.ok(gate.points.length >= 2, 'taxi-in: the route on the ND');
  const st = gate.stand, h = st.hdgGridDeg * DEG;
  sim.setGroundPose(st.x - Math.sin(h) * NOSE_X, st.y - Math.cos(h) * NOSE_X, h, 0);
  gate.update(1 / 60, sim.controls);
  assert.equal(gate.phase, 'arrived');
  assert.deepEqual(gate.points, [], 'at the stand: no route on the ND');
  assert.ok(gate.route && gate.route.stand === st.ref, 'the route (and its stand) kept');
  assert.equal(gate.afterLanding(sim.state), gate.route, 'no second route');
  const saved = viaJson({ sim: sim.snapshot(), gate: gate.serialize() });
  const sim2 = createSim({ ground });
  const gate2 = createGateFlow({ sim: sim2, airports: AIRPORTS });
  gate2.deserialize(saved.gate, plan); sim2.restore(saved.sim); gate2.afterLoad();
  assert.equal(gate2.phase, 'arrived');
  assert.deepEqual(gate2.points, []);
  assert.ok(gate2.route, 'kept through the load');
});
