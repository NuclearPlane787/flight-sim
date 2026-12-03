// v0.8.1 part 2 (subagent routes), item 1 in Europe: the pushbacks still sent the way behind the nose after v0.7.9.
// gate-flow.js reroute()'s third try (walkAhead: the way ahead walked along the taxiways themselves, where the nose's
// straight line leaves a curving taxiway) and start()'s second pushback (the nose the way the route goes where the
// gate start's route turns straight back down a stub).
//   FS_REGION=europe node --test tests/v081-routes-eu.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inRegion } from './region-run.mjs';

if (inRegion('europe', import.meta.url)) {
  const { createSim } = await import('../src/sim/sim.js');
  const { createGateFlow, routeOffNose, routeTurnsBack, REROUTE_OFF_NOSE, REROUTE_MORE_M } = await import('../src/ground/gate-flow.js');
  const { buildTaxiGraph, routeFromStand, snapToGraph } = await import('../src/ground/taxi.js');
  const load = (i) => JSON.parse(readFileSync(new URL(`../data/europe/airports/${i}.json`, import.meta.url), 'utf8'));
  const pushed = (ap, ref, end) => {
    const sim = createSim(), gate = createGateFlow({ sim, airports: [ap] });
    const r0 = gate.start({ origin: ap.icao, stand: ref, depRunway: end, fuelKg: 9000, payloadKg: 9000 });
    assert.ok(r0 && gate.phase === 'parked', `${ap.icao} ${ref}: a gate start`);
    gate.onKey('pushback');
    for (let t = 0; t < 900 && gate.phase === 'pushback'; t += 0.1) gate.update(0.1, { yaw: 0 });
    assert.equal(gate.phase, 'taxi', `${ap.icao} ${ref}: the pushback finished`);
    return { sim, gate };
  };
  const plainOf = (ap, s, endId) => {
    const g = buildTaxiGraph(ap), end = ap.runways.flatMap((q) => q.ends).find((e) => e.ident === endId);
    return { g, plain: routeFromStand(g, { x: s.pos.x + Math.sin(s.hdg) * 8, y: s.pos.y + Math.cos(s.hdg) * 8 }, end) };
  };

  // The walk's cases: the plain plan leaves behind the nose (or doubles back), the nose's straight line found nothing.
  for (const [icao, ref, endId] of [['LFBO', 'E10', '32R'], ['LFML', '5B', '13L'], ['EDDH', '01A', '15'], ['EGCC', '2', '23L'], ['EDDB', 'B01A', '06L']]) {
    test(`${icao} ${ref} to ${endId}: after the pushback the route leaves ahead of the nose and doesn't turn back`, () => {
      const ap = load(icao), { sim, gate } = pushed(ap, ref, endId), s = sim.state, r = gate.route;
      const { g, plain } = plainOf(ap, s, endId);
      assert.ok(routeOffNose(plain, s.hdg) > REROUTE_OFF_NOSE || routeTurnsBack(plain), 'the plain plan is the fault (behind or doubling back)');
      assert.ok(routeOffNose(r, s.hdg) <= REROUTE_OFF_NOSE, `${routeOffNose(r, s.hdg).toFixed(0)}° off the nose`);
      assert.ok(!routeTurnsBack(r), 'no turn back within 150 m');
      assert.ok(r.lengthM <= plain.lengthM + REROUTE_MORE_M + 400 * r.crossings.length, `${r.lengthM.toFixed(0)} m against ${plain.lengthM.toFixed(0)} m`);
      assert.ok(r.crossings.length <= plain.crossings.length, 'no more runway crossings');
      // the walk's points lie on the taxiways, and the names and their runs agree in number
      for (let i = 1; i < Math.min(r.points.length, 12); i++) assert.ok(snapToGraph(g, r.points[i][0], r.points[i][1]).d < 1, `point ${i} on a taxiway`);
      assert.equal(r.refs.length, r.refLens.length);
      for (let i = 1; i < r.refs.length; i++) assert.notEqual(r.refs[i], r.refs[i - 1], r.refs.join(' '));
      assert.ok(r.text && r.text.includes(endId), r.text);
    });
  }

  test('Lisbon 108 to 02: the pushback turns the nose the way the route goes after the stub (the second pushback)', () => {
    const ap = load('LPPT'), { sim, gate } = pushed(ap, '108', '02'), s = sim.state, r = gate.route;
    assert.ok(routeOffNose(r, s.hdg) <= REROUTE_OFF_NOSE && !routeTurnsBack(r), `${routeOffNose(r, s.hdg).toFixed(0)}°`);
    // the plain plan from the pushback's end is good by itself: the pushback, not the reroute, mended it
    const { plain } = plainOf(ap, s, '02');
    assert.ok(routeOffNose(plain, s.hdg) <= REROUTE_OFF_NOSE && !routeTurnsBack(plain));
  });

  test('a pushback whose route already left ahead is unchanged (Prague 3 to 24 as v0.7.9 made it)', () => {
    const ap = load('LKPR'), { sim, gate } = pushed(ap, '3', '24'), r = gate.route;
    assert.deepEqual(r.refs, ['A1', 'AA', 'Z', 'T', 'A']);
    assert.ok(routeOffNose(r, sim.state.hdg) < 30);
  });
}
