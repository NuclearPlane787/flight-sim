// v0.8.1 (map labels), Shane's v0.8.1 part 5: at the middle zooms the runways' end labels and "15 NM FINAL" were
// written over other labels. Now the lesser label gives way (map.js, behind ?maplabels81=0). Drawn in node through
// tests/v079-map-calls.mjs --only=<ICAO:mpp,...>, which hands back the map's _devLabelBoxes(): the airports' label
// boxes, the runway ends' label boxes written (with the switch off: every end's box) and the final's box.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TREE = path.join(HERE, '..');
// The pushed v0.8.0's game folder for the "switched off is v0.8.0's" check: FS_MAP_BASE (the run's frozen copy by default);
// absent, that check is reported as skipped (the code review's 5th), not passed quietly.
const BASE = process.env.FS_MAP_BASE || '/tmp/flight-sim/v081/base/GameDump/games/flight-sim';
const HAVE_BASE = fs.existsSync(path.join(BASE, 'src/ui/map.js'));
const W = 1440, H = 900;
const run = (root, region, views, env = {}) => JSON.parse(execFileSync(process.execPath, [path.join(HERE, 'v079-map-calls.mjs'), root, '--only=' + views],
  { env: { ...process.env, FS_REGION: region, ...env }, encoding: 'utf8', maxBuffer: 1 << 26 })).views;
const onScreen = (a) => a.x1 > 0 && a.x0 < W && a.y1 > 0 && a.y0 < H;
const hit = (a, b) => !(a.x1 <= b.x0 || a.x0 >= b.x1 || a.y1 <= b.y0 || a.y0 >= b.y1);
function overlaps(L) {
  const r = L.runways.filter(onScreen), a = L.airports.filter(onScreen);
  let n = 0;
  for (let i = 0; i < r.length; i++) { for (let j = i + 1; j < r.length; j++) n += hit(r[i], r[j]); for (const q of a) n += hit(r[i], q); }
  if (L.final) for (const q of [...r, ...a]) n += hit(L.final, q);
  return n;
}

for (const [region, views] of [['eastasia', 'RJTT:80,RJTT:60,RJTT:40,RKSI:60,RKSI:40,RKSS:60,ZSPD:60'], ['europe', 'EGLL:60,EGLL:40,LFPG:60,EDDF:60,EGKK:60']]) {
  test(`${region}: no runway end label or "15 NM FINAL" over another label at the middle zooms; off is v0.8.0's`, () => {
    const now = run(TREE, region, views), off = run(TREE, region, views, { FS_MAPLABELS81: '0', FS_MAPNAMES81: '0' });
    let before = 0;
    const rows = [];
    for (const name of Object.keys(now)) {
      assert.equal(overlaps(now[name].labels), 0, `${name}: labels overlap`);
      const b = overlaps(off[name].labels);
      before += b;
      rows.push(`${name}: ${b} -> 0 (ends ${off[name].labels.runways.filter(onScreen).length} -> ${now[name].labels.runways.filter(onScreen).length})`);
      assert.ok(now[name].labels.runways.filter(onScreen).length > 0, `${name}: the ends still named`);
    }
    console.log(region + ': ' + rows.join('; '));
    assert.ok(before > 0, 'v0.8.0 had overlaps at these views');
    if (HAVE_BASE) {
      const base = run(BASE, region, views);
      for (const name of Object.keys(off)) assert.equal(off[name].sha, base[name].sha, `${name}: switched off, v0.8.0's canvas calls`);
    }
  });
  test(`${region}: the frozen v0.8.0 at hand for the switched-off comparison`, { skip: !HAVE_BASE && `no v0.8.0 at ${BASE} (FS_MAP_BASE)` }, () => {
    assert.ok(HAVE_BASE);
  });
}
