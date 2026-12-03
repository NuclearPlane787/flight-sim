// v0.8.1 (part 7), small leftovers: the rudder's line in every engine-out checklist (in flight, after the thrust
// lever's line); the alerts' list not built when nothing is wrong (one shared frozen empty list, the hydraulics on and
// well included); and the gear-up card's rule in words.
//   node --test tests/v081-p7.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSim } from '../src/sim/sim.js';
import { armed } from '../src/sim/failures.js';
import { newDesign } from '../src/sim/designs.js';
import { WORK_P } from '../src/sim/hydraulics.js';
import { alertsOf, nextStep } from '../src/sim/checklists.js';
import { run, KT, FT } from './sim-helpers.mjs';

const fail = (sim, kind, target = 0, seed = 1) => sim.setFailures(armed(sim.failures, { kind, target, when: { type: 'now' } }, sim.state.t, seed));
const byId = (sim, id) => alertsOf(sim).find((a) => a.id === id);
function cruise(type) {
  const sim = type ? createSim({ type }) : createSim();
  sim.reset({ x: 0, y: 0, hdg: 0, onGround: false, z: 12000 * FT, iasMs: 290 * KT, flapLever: 0, gearDown: false, fuelKg: 9000, payloadKg: 12000 });
  return sim;
}
function ground(type) {
  const sim = type ? createSim({ type }) : createSim();
  sim.reset({ x: 0, y: 0, hdg: 0, onGround: true, flapLever: 1, gearDown: true, fuelKg: 8000, payloadKg: 10000 });
  return sim;
}

test('the rudder line in each engine-out checklist, in flight, straight after the thrust lever line', () => {
  for (const [t, word] of [[undefined, 'RUDDER ..... AS RQRD'], ['b787-9', 'RUDDER ..... AS NEEDED'], ['b777-300er', 'RUDDER ..... AS NEEDED']]) {
    for (const [kind, id] of [['eng-fire', 'fire-1'], ['eng-flameout', 'eng-1'], ['eng-seize', 'eng-1']]) {
      const sim = cruise(t);
      sim.controls.thrust = 0.5;
      fail(sim, kind, 1);
      run(sim, 0.5);
      const a = byId(sim, id);
      assert.ok(a, `${t || 'a321'} ${kind}: ${id}`);
      assert.match(a.steps[0].text, /^THR(UST)? LEVER/, `${t || 'a321'} ${kind}: the lever first`);
      assert.equal(a.steps[1].text, word); assert.equal(a.steps[1].kind, 'note');
      assert.equal(a.steps.filter((s) => /^RUDDER/.test(s.text)).length, 1);
      assert.equal(nextStep(a), 0, 'a note: the next step is still the lever');
    }
    // An engine shut down in flight by its switch (no failure): the rudder's line first, before the relight.
    const sim = cruise(t);
    sim.engineSwitch(0, false); run(sim, 2);
    const s = byId(sim, 'eng-0');
    assert.ok(s, 'ENG SHUT DOWN');
    assert.equal(s.steps[0].text, word);
  }
});

test('on the ground no rudder line (a fire at the stand)', () => {
  const sim = ground();
  fail(sim, 'eng-fire', 0);
  run(sim, 0.5);
  const a = byId(sim, 'fire-0');
  assert.ok(a);
  assert.equal(a.steps.some((s) => /^RUDDER/.test(s.text)), false);
});

test('nothing wrong: one shared frozen empty list every frame, the hydraulics on and well', () => {
  for (const t of [undefined, 'b787-9', newDesign('b777-300er', { id: 'x4', count: 4 })]) {
    const sim = cruise(t);
    sim.controls.thrust = 0.5;
    run(sim, 1);
    const first = alertsOf(sim);
    assert.equal(first.length, 0); assert.ok(Object.isFrozen(first));
    for (let k = 0; k < 60; k++) { run(sim, 1 / 30); assert.equal(alertsOf(sim), first); assert.equal(alertsOf(sim.state, sim.controls, sim.type?.family), first); }
    const g = ground(t); run(g, 1);
    assert.equal(alertsOf(g), first);
    // At the stand with the engines shut down (engines not burning: v0.8.0 went the long way and made a new empty
    // list every frame there): the shared one.
    for (let i = 0; i < g.state.engines.length; i++) g.engineSwitch(i, false);
    run(g, 2);
    assert.ok(g.state.engines.every((e) => e.lit === false), 'shut down');
    for (let k = 0; k < 30; k++) { run(g, 1 / 30); assert.equal(alertsOf(g), first); }
  }
});

test('the hydraulics on and well (a failure repaired, the pressures still settling): the quiet path', () => {
  const sim = cruise();
  sim.controls.thrust = 0.5;
  run(sim, 0.5);
  const none = alertsOf(sim);
  fail(sim, 'hyd-pump', 0);
  run(sim, 3);
  assert.equal(sim.repair('all'), true);
  let seen = 0;
  for (let k = 0; k < 300; k++) {
    run(sim, 1 / 30);
    const H = sim.state.hyd;
    if (H.on && H.p.every((p) => p >= WORK_P) && !(H.law | 0) && !H.pumps.some((p) => p.failed)) { seen++; assert.equal(alertsOf(sim), none); }
  }
  assert.ok(seen > 0, 'a frame with the hydraulics on and nothing wrong');
});

test('a failure flight still gets its alerts, and back to the shared empty list once repaired', () => {
  for (const kind of ['hyd-pump', 'hyd-elec', 'hyd-sys', 'eng-flameout', 'flaps-jam']) {
    const sim = cruise();
    sim.controls.thrust = 0.5;
    run(sim, 0.5);
    const none = alertsOf(sim);
    if (kind === 'hyd-elec') sim.hydPump?.('Y-ELEC', true);
    if (kind === 'flaps-jam') { sim.controls.flapLever = 1; }
    fail(sim, kind, kind === 'hyd-elec' ? 2 : 0);
    run(sim, 3);
    if (kind === 'flaps-jam') { sim.controls.flapLever = 3; run(sim, 3); }
    const a = alertsOf(sim);
    assert.ok(a.length > 0, `${kind}: an alert`);
    assert.ok(!Object.isFrozen(a));
    assert.equal(sim.repair('all'), true);
    if (kind === 'eng-flameout') { sim.engineSwitch(0, false); sim.engineSwitch(0, true); run(sim, 90); }
    if (kind === 'hyd-elec') sim.hydPump?.('Y-ELEC', false);
    run(sim, 5);
    assert.equal(alertsOf(sim), none, `${kind}: repaired, the shared empty list again`);
  }
});
