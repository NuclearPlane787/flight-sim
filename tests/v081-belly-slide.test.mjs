// v0.8.1 (part 7, "Found while building v0.8.0"): a belly slide counts as the ground for the fly-by-wire's mode, the
// ground spoilers and the law's environment, though state.onGround (the wheels) stays false. Landings with the gear left
// up at Gimpo's 14R, flown in node by tests/v080-gear-land.mjs's pilot, with the spoilers armed; the same landing with
// the gear down is unchanged (the golden flights hold that for normal flights).
import test from 'node:test';
import assert from 'node:assert/strict';
import { land } from './v080-gear-land.mjs';

function slideTrace() {
  const t = { slideSteps: 0, fltMin: 1, fltAtEnd: null, gspMax: 0, envGround: 0, wheelsGround: 0, fltEarlyMin: 1, early: 0 };
  return {
    t,
    setup: (sim) => { sim.controls.spoilersArmed = true; },
    trace: (sim) => {
      const X = sim._core, s = sim.state;
      if (X.scrapes === 0) return;
      t.slideSteps++;
      t.fltMin = Math.min(t.fltMin, X.flt); t.fltAtEnd = X.flt;
      // (the code review's 2nd: in the first second on the skids the slide doesn't count yet, so a scrape before a
      // go-around leaves the flight mode: X.flt still 1 then)
      if (X.groundTime <= 1) { t.early++; t.fltEarlyMin = Math.min(t.fltEarlyMin, X.flt); }
      t.gspMax = Math.max(t.gspMax, s.groundSpoilers);
      if (s.onGround) t.wheelsGround++;
    },
  };
}

for (const type of ['a321neo', 'b787-9']) {
  test(`${type}: a gear-up slide puts the law in its ground mode and the ground spoilers out`, () => {
    const tr = slideTrace();
    const r = land(type, 'up', { setup: tr.setup, trace: tr.trace });
    assert.equal(r.crashed, null, `no crash (${r.crashed})`);
    assert.ok(r.stopped, 'slid to a stop');
    assert.ok(tr.t.slideSteps > 120, `slid on the belly for more than a second (${tr.t.slideSteps} steps)`);
    assert.equal(tr.t.wheelsGround, 0, 'no wheel on the ground: state.onGround stays false');
    assert.ok(tr.t.fltMin < 0.01, `the fly-by-wire's flight/ground blend reached the ground mode (min ${tr.t.fltMin})`);
    assert.ok(tr.t.gspMax > 0.5, `the ground spoilers came out (max ${tr.t.gspMax})`);
    assert.ok(tr.t.early > 60, `the first second on the skids was sampled (${tr.t.early} steps; the code review's second round)`);
    assert.equal(tr.t.fltEarlyMin, 1, 'in the first second on the skids the fly-by-wire stays in its flight mode');
  });
}

test('a321neo: with the gear down nothing scrapes, so the slide rule never applies', () => {
  const tr = slideTrace();
  const r = land('a321neo', 'down', { setup: tr.setup, trace: tr.trace });
  assert.equal(r.crashed, null);
  assert.equal(tr.t.slideSteps, 0);
});
