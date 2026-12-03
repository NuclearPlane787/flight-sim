// v0.8.1 (map names), Shane's v0.8.1 part 5: Haneda's and Frankfurt's hundred-odd taxiway names on the path map,
// fewer at each zoom and the main ones first (map-airports.js rankNames(), namesCap(); map.js behind ?mapnames81=0).
// Drawn in node through tests/v079-map-calls.mjs (the recording canvas stub) --only=<ICAO:mpp,...>: the name boxes
// counted at each zoom in the tree, in the pushed v0.8.0 (its frozen copy, when it is there) and with the switch off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { rankNames, namesCap, placeAlong } from '../src/ui/map-airports.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TREE = path.join(HERE, '..');
// The pushed v0.8.0's game folder for the "switched off is v0.8.0's" check: FS_MAP_BASE (the run's frozen copy by default);
// absent, that check is reported as skipped (the code review's 5th), not passed quietly.
const BASE = process.env.FS_MAP_BASE || '/tmp/flight-sim/v081/base/GameDump/games/flight-sim';
const HAVE_BASE = fs.existsSync(path.join(BASE, 'src/ui/map.js'));
const ZOOMS = [9, 7, 5, 3, 2, 1.2];
const run = (root, region, icao, env = {}) => {
  const out = execFileSync(process.execPath, [path.join(HERE, 'v079-map-calls.mjs'), root, '--only=' + ZOOMS.map((z) => icao + ':' + z).join(',')],
    { env: { ...process.env, FS_REGION: region, ...env }, encoding: 'utf8', maxBuffer: 1 << 26 });
  return JSON.parse(out).views;
};
const overlap = (a, b) => !(a[0] + a[2] <= b[0] || b[0] + b[2] <= a[0] || a[1] + a[3] <= b[1] || b[1] + b[3] <= a[1]);

test('rankNames: the longest taxiway (all its ways summed) first, its longest way first; namesCap grows as it zooms in', () => {
  const L = (text, len) => ({ text, pts: [[0, 0], [len, 0]] });
  const r = rankNames([L('C1', 300), L('A', 900), L('B', 700), L('A', 400), L('C1', 100), L('B', 800)]);
  assert.deepEqual(r.map((n) => n.text + n.pts[1][0]), ['B800', 'B700', 'A900', 'A400', 'C1300', 'C1100']);
  let last = 0;
  for (const z of [9, 7, 5, 3, 2, 1.2, 0.5]) { const c = namesCap(z); assert.ok(c.maxTexts >= last); last = c.maxTexts; }
  assert.equal(namesCap(1).maxTexts, Infinity);
});

test('placeAlong maxTexts: no more distinct names than the cap; gap keeps boxes apart', () => {
  const lines = Array.from({ length: 30 }, (_, i) => ({ text: 'T' + i, pts: [[0, i * 30], [1000, i * 30]] }));
  const o = placeAlong(lines, { toScreen: (x, y, q) => { q[0] = x; q[1] = y; return q; }, measure: () => 20, view: { x0: 0, y0: -50, x1: 1000, y1: 1000 }, maxTexts: 5, gap: 10 });
  assert.ok(new Set(o.map((n) => n.text)).size <= 5);
  for (let i = 0; i < o.length; i++) for (let j = i + 1; j < o.length; j++) {
    const a = o[i].box, b = o[j].box;
    assert.ok(a.x1 + 10 < b.x0 || b.x1 + 10 < a.x0 || a.y1 + 10 < b.y0 || b.y1 + 10 < a.y0);
  }
});

for (const [name, region, icao, capAt9] of [['Haneda', 'eastasia', 'RJTT', 12], ['Frankfurt', 'europe', 'EDDF', 12]]) {
  test(`${name}'s taxiway names: fewer at each zoom than v0.8.0, the far zooms capped, no two boxes overlapping; off is v0.8.0's`, () => {
    const now = run(TREE, region, icao), off = run(TREE, region, icao, { FS_MAPNAMES81: '0' });
    const base = HAVE_BASE ? run(BASE, region, icao) : null;
    const rows = [];
    for (const z of ZOOMS) {
      const v = now[icao.toLowerCase() + '-' + z], o = off[icao.toLowerCase() + '-' + z], b = base?.[icao.toLowerCase() + '-' + z];
      rows.push(`${z} m/px: ${b ? b.names : '-'} -> ${v.names} (off ${o.names})`);
      assert.ok(v.names <= o.names, `${z}: ${v.names} > ${o.names}`);
      if (b) assert.equal(o.names, b.names, `${z}: switched off, as v0.8.0`);
      for (let i = 0; i < v.boxes.length; i++) for (let j = i + 1; j < v.boxes.length; j++) assert.ok(!overlap(v.boxes[i], v.boxes[j]), `${z}: boxes ${i} and ${j} overlap`);
    }
    console.log(name + ': ' + rows.join('; '));
    assert.ok(now[icao.toLowerCase() + '-9'].names <= capAt9, 'at 9 m a pixel only the main dozen');
    assert.ok(now[icao.toLowerCase() + '-5'].names < off[icao.toLowerCase() + '-5'].names / 2, 'at 5 m a pixel well under half');
    assert.ok(now[icao.toLowerCase() + '-9'].names > 0, 'the main names still written');
  });
  test(`${name}: the frozen v0.8.0 at hand for the switched-off comparison`, { skip: !HAVE_BASE && `no v0.8.0 at ${BASE} (FS_MAP_BASE)` }, () => {
    assert.ok(HAVE_BASE);
  });
}
