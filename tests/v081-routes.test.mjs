// v0.8.1 part 2 (subagent routes): the taxi and pushback routes, East Asia's side (Europe's: v081-routes-eu.test.mjs).
// Item 1: the pushbacks still sent the way behind the nose (gate-flow.js turnBackHeading(), start()'s second pushback,
// reroute()'s walkAhead). Item 2: the stand lead-in hairpin, LEADIN_START widened airport by airport.
//   node --test tests/v081-routes.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { REGION_ID } from '../src/world/regions.js';
import { turnBackHeading, routeTurnsBack, REROUTE_TURN_DEG } from '../src/ground/gate-flow.js';

const DEG = Math.PI / 180;

test('turnBackHeading: the heading of the leg a route turns back onto within 150 m, else null', () => {
  const pts = (...p) => ({ points: p });
  assert.equal(turnBackHeading(pts([0, 0], [0, 100], [100, 100])), null, 'a right angle');
  const h = turnBackHeading(pts([0, 0], [0, 20], [2, -200]));
  assert.ok(h !== null && Math.abs(Math.abs(h) - 180 * DEG) < 2 * DEG, 'north 20 m, then back south');
  assert.equal(turnBackHeading(pts([0, 0], [0, 200], [5, 0])), null, 'the turn is past 150 m');
  assert.equal(turnBackHeading(null), null); assert.equal(turnBackHeading(pts([0, 0], [0, 9])), null);
  // it agrees with routeTurnsBack wherever either says so
  for (const r of [pts([0, 0], [0, 100], [50, 30]), pts([0, 0], [0, 100], [60, 40]), pts([0, 0], [0, 50], [0.5, 48], [40, 60])]) {
    assert.equal(turnBackHeading(r) !== null, routeTurnsBack(r));
  }
  assert.equal(REROUTE_TURN_DEG, 135);
});

if (REGION_ID === 'east-asia') {
  const { createSim } = await import('../src/sim/sim.js');
  const { createGateFlow, routeOffNose, REROUTE_OFF_NOSE } = await import('../src/ground/gate-flow.js');
  const { buildTaxiGraph, routeFromStand } = await import('../src/ground/taxi.js');
  const load = (i) => JSON.parse(readFileSync(new URL(`../data/airports/${i}.json`, import.meta.url), 'utf8'));
  const pushed = (ap, ref, end) => {
    const sim = createSim(), gate = createGateFlow({ sim, airports: [ap] });
    const r0 = gate.start({ origin: ap.icao, stand: ref, depRunway: end, fuelKg: 9000, payloadKg: 9000 });
    assert.ok(r0 && gate.phase === 'parked');
    gate.onKey('pushback');
    for (let t = 0; t < 900 && gate.phase === 'pushback'; t += 0.1) gate.update(0.1, { yaw: 0 });
    assert.equal(gate.phase, 'taxi');
    return { sim, gate, r0 };
  };

  // Jeju 6 and Cheongju 6L: the gate start's route ran down a stub and turned straight back, so the nose was turned down
  // the stub; now the pushback turns it the way the route goes. Vladivostok 4: mended by the walk.
  for (const [icao, ref, endId, stub] of [['RKPC', '6', '25', true], ['RKTU', '6L', '24L', true], ['UHWW', '4', '25L', false]]) {
    test(`${icao} ${ref} to ${endId}: after the pushback the route leaves ahead of the nose`, () => {
      const ap = load(icao), { sim, gate, r0 } = pushed(ap, ref, endId), s = sim.state, r = gate.route;
      assert.ok(routeOffNose(r, s.hdg) <= REROUTE_OFF_NOSE, `${routeOffNose(r, s.hdg).toFixed(0)}° off the nose`);
      assert.ok(!routeTurnsBack(r));
      if (stub) assert.ok(turnBackHeading(r0) !== null, 'the gate start\'s route turns back down a stub (the cause)');
      const g = buildTaxiGraph(ap), end = ap.runways.flatMap((q) => q.ends).find((e) => e.ident === endId);
      const plain = routeFromStand(g, { x: s.pos.x + Math.sin(s.hdg) * 8, y: s.pos.y + Math.cos(s.hdg) * 8 }, end);
      assert.ok(r.lengthM < plain.lengthM + 400, `${r.lengthM.toFixed(0)} m against ${plain.lengthM.toFixed(0)} m`);
    });
  }
}

// Item 2: LEADIN_START widened airport by airport (the taxi-in check in its comment); LEADIN_OUT the airports left out.
test('LEADIN_START: Lossiemouth and the 43 airports that passed the taxi-in check, none of the 9 left out', async () => {
  const { LEADIN_START, LEADIN_OUT } = await import('../src/ground/gate-flow.js');
  assert.equal(LEADIN_START.size, 44);
  assert.ok(LEADIN_START.has('EGQS'));
  assert.deepEqual(Object.keys(LEADIN_OUT).sort(), ['EDDF', 'ETAR', 'LEMD', 'RJFF', 'RKPK', 'ZSPD', 'ZSSS', 'ZSYN', 'ZYTX']);
  for (const i of Object.keys(LEADIN_OUT)) assert.ok(!LEADIN_START.has(i), i);
});

if (REGION_ID === 'east-asia') {
  const { createGateFlow, LEADIN_START } = await import('../src/ground/gate-flow.js');
  const load = (i) => JSON.parse(readFileSync(new URL(`../data/airports/${i}.json`, import.meta.url), 'utf8'));
  // The sharpest turn as tests/v079-taxi-routes.mjs measures it (legs of 4 m or more, a turn made over up to 40 m).
  const sharpest = (P) => {
    const legs = [];
    for (let k = 1; k < P.length; k++) { const dx = P[k][0] - P[k - 1][0], dy = P[k][1] - P[k - 1][1], L = Math.hypot(dx, dy); if (L >= 0.5) legs.push({ h: Math.atan2(dx, dy), L }); }
    let worst = 0;
    for (let i = 0; i < legs.length; i++) {
      if (legs[i].L < 4) continue;
      let gap = 0;
      for (let j = i + 1; j < legs.length && gap <= 40; j++) {
        if (legs[j].L >= 4) { worst = Math.max(worst, Math.abs(((legs[j].h - legs[i].h) / DEG + 540) % 360 - 180)); break; }
        gap += legs[j].L;
      }
    }
    return worst;
  };
  const taxiIn = (ap, ident, frac) => {
    const [e, o] = ap.runways.flatMap((rw) => [[rw.ends[0], rw.ends[1]], [rw.ends[1], rw.ends[0]]]).find(([x]) => x.ident === ident);
    const L = Math.hypot(o.x - e.x, o.y - e.y), ux = (o.x - e.x) / L, uy = (o.y - e.y) / L;
    const state = { onGround: true, gs: 10, hdg: Math.atan2(ux, uy), pos: { x: e.x + ux * L * frac, y: e.y + uy * L * frac, z: 0 } };
    return createGateFlow({ sim: { state, type: null }, airports: [ap] }).afterLanding(state);
  };
  for (const [icao, ident, frac, stand] of [['RJTT', '34R', 0.75, '506'], ['RKSI', '15L', 0.3, '262']]) {
    test(`${icao} ${ident} at ${frac * 100} %: the taxi-in turns into stand ${stand}'s lead-in, no hairpin (one without the rule)`, () => {
      const ap = load(icao);
      const r = taxiIn(ap, ident, frac);
      assert.equal(r.stand, stand);
      assert.ok(sharpest(r.points.slice(2)) <= 100, `${sharpest(r.points.slice(2)).toFixed(0)}°`);
      LEADIN_START.delete(icao);
      try {
        const r0 = taxiIn(ap, ident, frac);
        assert.equal(r0.stand, stand);
        assert.ok(sharpest(r0.points.slice(2)) > 170, `without the rule ${sharpest(r0.points.slice(2)).toFixed(0)}°`);
        assert.ok(r.lengthM < r0.lengthM, 'and shorter');
      } finally { LEADIN_START.add(icao); }
    });
  }
}

// Item 3: Gimhae's terminals. tools/bake_region_airports.py's BUILDING_KEEP_RELS reads its two passenger terminals (OSM
// relations outside OSM's aerodrome outline); the staged file adds those two buildings and nothing else, and the gates'
// rules give every one of its sixteen gates a bridge (none before). Skipped until the lead installs the file.
{
  const ap = JSON.parse(readFileSync(new URL('../data/airports/RKPK.json', import.meta.url), 'utf8'));
  const terms = (ap.buildings || []).filter((b) => b.kind === 'terminal');
  test('Gimhae: its two passenger terminals are terminals, and all sixteen gates have a jet bridge', { skip: terms.length ? false : 'RKPK.json not installed yet (staged by routes)' }, async () => {
    const G = await import('../src/world/apron-geom.js');
    assert.deepEqual(terms.map((b) => b.name).sort(), ['Gimhae International Airport Domestic Passenger Terminal', 'Gimhae International Airport International Passenger Terminal']);
    const rings = terms.map((b) => G.openRing(b.points));
    const gates = ap.stands.filter((s) => s.gate);
    assert.equal(gates.length, 16);
    const none = gates.filter((s) => !G.jetBridge(s, rings, 80, G.gateFit(ap.icao), null, G.gateMore(ap))).map((s) => s.ref);
    assert.deepEqual(none, [], `no bridge at ${none.join(' ')}`);
  });
}
test('the bake keeps Gimhae\'s two terminal relations, and only Gimhae\'s', () => {
  const py = readFileSync(new URL('../tools/bake_region_airports.py', import.meta.url), 'utf8');
  assert.match(py, /BUILDING_KEEP_RELS = \{'RKPK': \(frozenset\(\{4450291, 4450292\}\)/);
  assert.equal((py.match(/BUILDING_KEEP_RELS\[/g) || []).length, 0, 'no other airport added');
});
