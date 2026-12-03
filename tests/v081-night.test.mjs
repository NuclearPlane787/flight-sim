// v0.8.1 part 4 (briefs/V0-8-1.md, cities at night; the `night` subagent): the bridge lamps on the deck and none in a
// tunnel, the motorways between the cities, the cars running on across a cell's edge and a joined way's end
// (src/world/roadlights.js, FSR2 cells from tools/bake_region_roads.py bake81), and the streets off the arterials no
// longer one even mesh (src/world/citylights.js mesh81Light / mesh81Vert).
// The baked cells are checked too where they are installed (data/roads81/, data/europe/roads81/) or staged
// (FS_ROADS81_DIR=<dir> holding eastasia/roads81 and europe/roads81); else those tests skip.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import {
  parseRoadTile, buildPieces, carsOnPiece, roadShaders, roads81Splice, deckHeight81, bridgeEnds, chainSeed,
  PIECE_M, CAR_S, ST81, RURAL81_I, LEV_TUNNEL, LEV_RURAL, BRIDGES81, RURAL81, CARS81,
} from '../src/world/roadlights.js';
import { mesh81Light, mesh81Vert, slotLayout, KIND, MESH81 } from '../src/world/citylights.js';
import { toMap } from '../src/world/frame.js';

const GAME = fileURLToPath(new URL('..', import.meta.url));
const META = () => ({ led: 0.5, left: false });
const CH = { UNIFORMS_GLSL: '', NOISE_GLSL: '', HEIGHT_GLSL: '', ATMOS_GLSL: '' };
const ALL = { bridges: true, rural: true, cars: true }, NONE = { bridges: false, rural: false, cars: false };

// An FSR2 file as bake81 writes it: lines [{ cls, flags, chain, s0, pts: [[x, y], ...], lev: [per segment] }].
function fsr2(lines) {
  const nv = lines.reduce((s, l) => s + l.pts.length, 0), ns = nv - lines.length;
  const b = Buffer.alloc(12 + 12 * lines.length + 4 * nv + ns);
  b.write('FSR2', 0, 'latin1'); b.writeUInt32LE(lines.length, 4); b.writeUInt32LE(nv, 8);
  let o = 12;
  for (const l of lines) {
    b.writeUInt8(l.cls, o); b.writeUInt8(l.flags, o + 1); b.writeUInt16LE(l.pts.length, o + 2);
    b.writeUInt32LE(l.chain, o + 4); b.writeFloatLE(l.s0, o + 8); o += 12;
  }
  for (const l of lines) {
    b.writeUInt16LE(l.pts[0][0], o); b.writeUInt16LE(l.pts[0][1], o + 2); o += 4;
    for (let k = 1; k < l.pts.length; k++) {
      b.writeInt16LE(l.pts[k][0] - l.pts[k - 1][0], o); b.writeInt16LE(l.pts[k][1] - l.pts[k - 1][1], o + 2); o += 4;
    }
  }
  for (const l of lines) for (const v of l.lev) b.writeUInt8(v, o++);
  return b;
}
const recs = (r) => Array.from({ length: r.nLamps }, (_, p) => r.lamps.subarray(p * r.stride, (p + 1) * r.stride));
const flagsOf = (rec) => Math.floor(rec[5] / 4);

test('v0.8.1 night: an FSR2 cell parses back (chain, s0, each segment\'s level); FSR1 still parses as before', () => {
  const src = [{ cls: 0, flags: 1, chain: 123456, s0: 98765.5, pts: [[0, 0], [1000, 20], [32000, 30000]], lev: [0, 1 | LEV_RURAL] },
    { cls: 2, flags: 0, chain: 7, s0: 0, pts: [[500, 500], [400, 700]], lev: [LEV_TUNNEL] }];
  const lines = parseRoadTile(fsr2(src));
  assert.equal(lines.length, 2);
  lines.forEach((l, k) => {
    assert.equal(l.cls, src[k].cls); assert.equal(l.flags, src[k].flags); assert.equal(l.chain, src[k].chain);
    assert.equal(l.s0, src[k].s0);
    assert.deepEqual([...l.x], src[k].pts.map((p) => p[0])); assert.deepEqual([...l.y], src[k].pts.map((p) => p[1]));
    assert.deepEqual([...l.lev], src[k].lev);
  });
});

test('v0.8.1 night: bridge lamps stand on the deck (from bank to bank, over the water), none in a tunnel', () => {
  // A road: ground 0..400, a bridge (layer 1) 400..1400 over a river, ground to 1600, a tunnel 1600..2200.
  const lines = parseRoadTile(fsr2([{ cls: 0, flags: 1, chain: 3, s0: 0,
    pts: [[0, 1000], [400, 1000], [900, 1000], [1400, 1000], [1600, 1000], [2200, 1000]], lev: [0, 1, 1, 0, LEV_TUNNEL] }]));
  const x0 = 1e5, y0 = 2e5;
  assert.deepEqual(bridgeEnds(lines[0]).map((e) => e && e.join(',')), [null, '400,1000,1400,1000', '400,1000,1400,1000', null, null]);
  const r = buildPieces(lines, x0, y0, 1, META, false, { bridges: true, rural: true, chains: true });
  assert.equal(r.stride, ST81);
  let nb = 0, nt = 0;
  for (const rec of recs(r)) {
    const mx = (rec[0] + rec[2]) / 2 - x0, f = flagsOf(rec);
    const onBridge = mx > 400 && mx < 1400, inTunnel = mx > 1600;
    assert.equal((f & 8) === 8, onBridge, `bridge flag at ${mx}`);
    assert.equal((f & 16) === 16, inTunnel, `tunnel flag at ${mx}`);
    if (onBridge) { nb++; assert.equal((f >> 6) & 7, 1); assert.deepEqual([...rec.slice(8)], [x0 + 400, y0 + 1000, x0 + 1400, y0 + 1000]); }
    else assert.deepEqual([...rec.slice(8)], [0, 0, 0, 0]);
    if (inTunnel) nt++;
  }
  assert.ok(nb >= 4 && nt >= 2, `${nb} bridge pieces, ${nt} tunnel pieces`);
  // The deck: banks 14 m and 18 m high, the river at 2 m. v0.8.0's lamps stood at the water + 10 m (12 m); now the
  // deck runs from 14 to 18 m and the lamps stand 10 m over it.
  const ground = (x) => { const u = x - x0; return u < 450 ? 14 : u > 1350 ? 18 : 2; };
  const brg = [x0 + 400, y0 + 1000, x0 + 1400, y0 + 1000], f = 1 | 8 | (1 << 6);
  for (const u of [500, 900, 1300]) {
    const d = deckHeight81([x0 + u, y0 + 1000], f, brg, ground);
    assert.ok(Math.abs(d - (14 + 4 * (u - 400) / 1000)) < 1e-9, `deck at ${u}: ${d}`);
    assert.ok(d + 10 > ground(x0 + u) + 10 + 11, 'well over v0.8.0\'s water + 10 m');
  }
  // Off a bridge the height is the ground's; a high layer over a flat road lifts the deck 5 m a layer.
  assert.equal(deckHeight81([x0 + 100, y0 + 1000], 1, brg, ground), 14);
  assert.equal(deckHeight81([x0 + 900, y0 + 1000], 8 | (3 << 6), brg, () => 30), 45);
  // The shaders: the deck where the ground was, and the tunnel's lamps and cars hidden; switched off, v0.8.0's text.
  const on = roadShaders(CH, ALL), off = roadShaders(CH, NONE);
  for (const t of [on.lamp, on.car]) {
    assert.match(t, /float hgt = deck81\(m, terrainHeight\(m\), flags\);/);
    assert.match(t, /if \(\(flags & 16\) == 16\) \{ hide\(\); return; \}/);
    assert.match(t, /attribute vec4 brg;/);
  }
  assert.match(on.lamp, /vec3 wp = vec3\(pc\.x, hgt \+ 10\.0, -pc\.y\);/);
  for (const t of [off.lamp, off.car]) { assert.doesNotMatch(t, /deck81|brg|flags & 16/); }
});

test('v0.8.1 night: the motorways between the cities are drawn, fainter (and left out with ?rural81=0)', () => {
  const lines = parseRoadTile(fsr2([{ cls: 0, flags: 1, chain: 9, s0: 0, pts: [[0, 0], [600, 0], [1200, 0]], lev: [0, LEV_RURAL] }]));
  const on = buildPieces(lines, 0, 0, 1, META, false, { bridges: true, rural: true, chains: true });
  const off = buildPieces(lines, 0, 0, 1, META, false, { bridges: true, rural: false, chains: true });
  assert.equal(on.nLamps, 4); assert.equal(off.nLamps, 2);
  assert.deepEqual(recs(on).map((r) => (flagsOf(r) & 32) === 32), [false, false, true, true]);
  assert.ok(RURAL81_I > 0 && RURAL81_I < 1);
  assert.match(roadShaders(CH, ALL).lamp, new RegExp(`if \\(\\(flags & 32\\) == 32\\) I \\*= ${RURAL81_I.toFixed(2)};`));
  assert.doesNotMatch(roadShaders(CH, NONE).lamp, /flags & 32/);
});

test('v0.8.1 night: the cars run on across a 64 km cell\'s edge and a joined way\'s end (v0.8.0\'s restarted)', () => {
  // One chain: line A in cell (0, 0) ends on the cell's east edge; line B in cell (1, 0) starts there with A's arc;
  // line C (the next way of the chain, past a junction) starts where B ends.
  const sA = 51234.5;
  const A = parseRoadTile(fsr2([{ cls: 0, flags: 1, chain: 4242, s0: sA, pts: [[62800, 1000], [64000, 1000]], lev: [0] }]));
  const B = parseRoadTile(fsr2([{ cls: 0, flags: 1, chain: 4242, s0: sA + 1200, pts: [[0, 1000], [900, 1000]], lev: [0] },
    { cls: 0, flags: 1, chain: 4242, s0: sA + 2100, pts: [[900, 1000], [1500, 1000]], lev: [0] }]));
  const o = { bridges: true, rural: true, chains: true };
  const pa = buildPieces(A, 0, 0, 0, META, false, o), pb = buildPieces(B, 64000, 0, 4099, META, false, o);
  const all = [...recs({ ...pa, lamps: pa.cars, nLamps: pa.nCars }), ...recs({ ...pb, lamps: pb.cars, nLamps: pb.nCars })];
  // The pieces' arcs run on with no step, under one seed.
  for (let k = 1; k < all.length; k++) {
    const prevEnd = all[k - 1][4] + Math.hypot(all[k - 1][2] - all[k - 1][0], all[k - 1][3] - all[k - 1][1]);
    assert.ok(Math.abs(all[k][4] - prevEnd) < 0.01, `piece ${k}: ${all[k][4]} after ${prevEnd}`);
    assert.equal(all[k][7], all[0][7]);
  }
  assert.equal(all[0][7], chainSeed(4242));
  // The cars on the pieces, in the chain's arc, are the cars of one long piece over the same 2,700 m, at several clocks.
  for (const P of [0, 17.3, 1000.9, 9999.4]) {
    for (const dir of [1, -1]) {
      const got = [];
      for (const r of all) {
        const L = Math.hypot(r[2] - r[0], r[3] - r[1]);
        for (const s of carsOnPiece(r[4], L, P, 0.7, r[7], dir)) got.push(+(r[4] + s).toFixed(2));
      }
      const want = [];
      // (one long piece, cut in 36 m slot windows the way the shader's slots are)
      for (let s0 = sA; s0 < sA + 2700; s0 += PIECE_M) {
        const L = Math.min(PIECE_M, sA + 2700 - s0);
        for (const s of carsOnPiece(s0, L, P, 0.7, chainSeed(4242), dir)) want.push(+(s0 + s).toFixed(2));
      }
      got.sort((a, b) => a - b); want.sort((a, b) => a - b);
      assert.ok(got.length > 30, `${got.length} cars`);
      assert.deepEqual(got.map((v) => Math.round(v)), want.map((v) => Math.round(v)), `clock phase ${P}, dir ${dir}`);
    }
  }
  // v0.8.0's rule (no chains: each cell's line its own seed, its arc from 0) starts the pattern again at the edge.
  const oa = buildPieces(A, 0, 0, 0, META), ob = buildPieces(B, 64000, 0, 4099, META);
  assert.notEqual(oa.cars[7], ob.cars[7]);
  assert.equal(ob.cars[4], 0);
  assert.ok(CAR_S > 0);
});

test('v0.8.1 night: the streets off the arterials are no longer one even mesh (by block, line and density)', () => {
  const layout = slotLayout();
  const lineOf = (s) => {
    const [x, y, kind] = s;
    const alongX = Math.abs(Math.abs(y) - 0.5) < 0.01 || (kind === KIND.inner && Math.abs(Math.abs(x) - 0.156) > 0.01);
    return { key: `${alongX ? 'x' : 'y'}${(alongX ? y : x).toFixed(3)}`, along: alongX ? x : y };
  };
  const stats = (dense) => {
    let lines = 0, dark = 0;
    const gaps = new Set(), bright = new Set();
    for (let bx = 1; bx < 41; bx++) for (let by = 1; by < 41; by++) {
      if (bx % 4 === 0 || by % 4 === 0) continue;   // (the arterials' blocks: their edges stay lit)
      const per = new Map();
      for (const s of layout) {
        if (s[2] !== KIND.street && s[2] !== KIND.inner) continue;
        const { key, along } = lineOf(s);
        const v = mesh81Light(bx, by, 0, s, dense);
        if (!per.has(key)) per.set(key, []);
        per.get(key).push([along, v]);
      }
      for (const pts of per.values()) {
        lines++;
        const lit = pts.filter((p) => p[1] > 0).map((p) => p[0]).sort((a, b) => a - b);
        if (!lit.length) { dark++; continue; }
        for (const p of pts) if (p[1] > 0) bright.add(p[1].toFixed(3));
        for (let k = 1; k < lit.length; k++) gaps.add(Math.round((lit[k] - lit[k - 1]) * 10));
      }
    }
    return { lines, dark: dark / lines, gaps: [...gaps].sort(), bright: bright.size };
  };
  const mid = stats(0.5), core = stats(0.95), thin = stats(0.3);
  // v0.8.0: every line lit, one lamp every 0.1 block (40 m). Now several spacings, a share of dark streets, and
  // each lit line its own brightness.
  assert.ok(mid.gaps.length >= 3 && mid.gaps.includes(1) && mid.gaps.includes(2) && mid.gaps.includes(3), `gaps ${mid.gaps}`);
  assert.ok(mid.dark > 0.15 && mid.dark < 0.6, `dark ${mid.dark}`);
  assert.ok(mid.bright > 50, `brightness levels ${mid.bright}`);
  // Denser cover: fewer dark streets; thin suburbs: more.
  assert.ok(core.dark < mid.dark && mid.dark < thin.dark, `${core.dark} < ${mid.dark} < ${thin.dark}`);
  // The arterials (every fourth block edge at level 0, every edge from level 2) keep every lamp.
  for (const s of layout.filter((q) => q[2] === KIND.street && Math.abs(q[1] + 0.5) < 0.01)) {
    assert.ok(mesh81Light(5, 8, 0, s, 0.3) > 0);
    assert.ok(mesh81Light(5, 7, 2, s, 0.3) > 0);
  }
  // The shader splices: each anchor once; the line's lot and brightness in the text.
  assert.throws(() => mesh81Vert('nothing here'), /anchor/);
  assert.equal(typeof MESH81, 'boolean');
});

test('v0.8.1 night: the switches (on by default, FS_* = 0 off) and the splices leave v0.8.0\'s text when off', () => {
  assert.equal(BRIDGES81, process.env.FS_BRIDGES81 !== '0');
  assert.equal(RURAL81, process.env.FS_RURAL81 !== '0');
  assert.equal(CARS81, process.env.FS_CARS81 !== '0');
  assert.equal(MESH81, process.env.FS_MESH81 !== '0');
  for (const w of ['common', 'lamp', 'car']) assert.throws(() => roads81Splice('nothing', w, NONE), /anchor/);
  const on = roadShaders(CH, ALL), off = roadShaders(CH, NONE);
  assert.notEqual(on.lamp, off.lamp); assert.notEqual(on.car, off.car); assert.equal(on.frag, off.frag);
  // cars81: brighter and bigger than v0.8.0's (1.6 / 2.3, 1.8..3.5 px).
  assert.match(on.car, /float I = \(towards \? 2\.6 : 3\.6\) \* fade;/);
  assert.match(on.car, /clamp\(px \* 1\.5, 2\.8, 5\.0\)/);
  assert.match(off.car, /float I = \(towards \? 1\.6 : 2\.3\) \* fade;/);
});

// The baked cells, where installed or staged.
const DIR = (r) => process.env.FS_ROADS81_DIR ? `${process.env.FS_ROADS81_DIR}/${r}/roads81` : `${GAME}data/${r === 'europe' ? 'europe/' : ''}roads81`;
function segsNear(region, lat, lon, R) {
  const dir = DIR(region);
  const ix = JSON.parse(readFileSync(`${dir}/roads.json`));
  const [px, py] = toMap(lat, lon);
  const out = [];
  for (const [key, t] of Object.entries(ix.tiles)) {
    const [i, j] = key.split('_').map(Number);
    const x0 = ix.x0 + i * ix.cell, y0 = ix.y0 + j * ix.cell;
    if (px < x0 - R || px > x0 + ix.cell + R || py < y0 - R || py > y0 + ix.cell + R) continue;
    for (const l of parseRoadTile(gunzipSync(readFileSync(`${dir}/${t.file}`)))) {
      for (let v = 1; v < l.x.length; v++) {
        const mx = x0 + (l.x[v] + l.x[v - 1]) / 2, my = y0 + (l.y[v] + l.y[v - 1]) / 2;
        if (Math.hypot(mx - px, my - py) < R) out.push({ cls: l.cls, lev: l.lev[v - 1], len: Math.hypot(l.x[v] - l.x[v - 1], l.y[v] - l.y[v - 1]) });
      }
    }
  }
  return out;
}
const haveEA = existsSync(`${DIR('eastasia')}/roads.json`), haveEU = existsSync(`${DIR('europe')}/roads.json`);
test('v0.8.1 night (baked cells): the Han\'s bridges are bridges, the Aqua-Line\'s tunnel a tunnel', { skip: (!haveEA && 'roads81 not installed or staged') || (process.env.FS_REGION === 'europe' && 'East Asia\'s places, projected in East Asia\'s frame (the default region)') }, () => {
  // Mapo Bridge and Wonhyo Bridge over the Han (the river's middle), Tokyo Bay Aqua-Line's tunnel half (Kawasaki to
  // Umihotaru) and its bridge half (Umihotaru to Kisarazu).
  for (const [la, lo, what] of [[37.5345, 126.9375, 'Mapo'], [37.5265, 126.9455, 'Wonhyo']]) {
    const s = segsNear('eastasia', la, lo, 250);
    assert.ok(s.some((q) => q.lev & 7), `${what}: a bridge segment (${s.length} segments)`);
  }
  const tun = segsNear('eastasia', 35.50, 139.83, 2500);
  assert.ok(tun.length && tun.filter((q) => q.lev & LEV_TUNNEL).reduce((a, q) => a + q.len, 0) > 0.8 * tun.reduce((a, q) => a + q.len, 0), 'the Aqua-Line\'s tunnel half: tunnel');
  const bri = segsNear('eastasia', 35.44, 139.90, 1500);
  assert.ok(bri.length && bri.some((q) => q.lev & 7), 'the Aqua-Line\'s bridge half: bridge');
  // Between Daejeon and Gimcheon (the Gyeongbu expressway east of Okcheon): motorway segments, rural.
  const rur = segsNear('eastasia', 36.3, 127.6, 6000);
  assert.ok(rur.some((q) => q.cls === 0 && (q.lev & LEV_RURAL)), 'a rural motorway between the cities');
  const ix = JSON.parse(readFileSync(`${DIR('eastasia')}/roads.json`));
  assert.ok(ix.totals.bytes < 10.5e6, `East Asia's cells ${ix.totals.bytes} bytes`);
});
test('v0.8.1 night (baked cells): Europe within its budget, with rural motorways', { skip: !haveEU && 'roads81 not installed or staged' }, () => {
  const ix = JSON.parse(readFileSync(`${DIR('europe')}/roads.json`));
  assert.ok(ix.totals.bytes < 10.5e6, `Europe's cells ${ix.totals.bytes} bytes`);
  assert.ok(ix.totals.kmRural[0] > 10000, 'rural motorways km');
});
