// v0.8.1 part 6 (briefs/V0-8-1.md, "the looks"; the `looks` subagent): Barcelona's harbour basin (?harbour81) and the far
// towns' hatch and grain (?far81), both in the terrain's fragment shader (src/world/looks81.js, terrain.js, fartowns.js).
// Switched off, the terrain's shader texts and uniforms are the pushed v0.8.0's in both regions (SHA-256 of the texts
// built in node from the frozen v0.8.0 tree with tests/v079-towns-hash.mjs, every other switch at its default). On, only
// the fragment text changes, each switch on its own, and by what it says.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

globalThis.location = { href: 'http://127.0.0.1/', search: '' };
const V080 = {
  ea: { vert: '7aecf5da04d4e1364acfbabf8a7c21929da5e4820e5c931f8c566c301bfdb509', frag: '36700791cb0b008ac03b089a99e44629f30d8df016383dfe905c9e2cb73aab8c' },
  europe: { vert: '5c0430ae156011fb4a5032f8ebcff908bf41b29c7c33a36398aef4d6780fc8a4', frag: '91a839dff0a20e4feaba56d87c8fc93d4a17f6ee5e32290a6fa788682245cde9' },
};
const HELPER = fileURLToPath(new URL('./v079-towns-hash.mjs', import.meta.url));
const terrain = (region, harbour, far, towns = true) => {
  const env = { ...process.env, NODE_TEST_CONTEXT: undefined, FS_REGION: region === 'ea' ? '' : region,
    FS_HARBOUR81: harbour ? '1' : '0', FS_FAR81: far ? '1' : '0', FS_TOWNS79: towns ? '1' : '0' };
  const r = spawnSync(process.execPath, [HELPER], { encoding: 'utf8', env });
  const m = /TOWNS79 (.*)/.exec(r.stdout + r.stderr);
  assert.ok(m, r.stdout + r.stderr);
  return JSON.parse(m[1]);
};

for (const region of ['ea', 'europe']) {
  test(`v0.8.1 looks (${region}): both switches off, the terrain's shaders are v0.8.0's; each on changes only the fragment text`, () => {
    const off = terrain(region, false, false);
    assert.equal(off.vert, V080[region].vert);
    assert.equal(off.frag, V080[region].frag);
    const h = terrain(region, true, false), f = terrain(region, false, true), both = terrain(region, true, true);
    for (const t of [h, f, both]) { assert.equal(t.vert, off.vert); assert.deepEqual(t.uniforms, off.uniforms); }
    assert.notEqual(h.frag, off.frag);
    assert.notEqual(f.frag, off.frag);
    assert.notEqual(both.frag, h.frag);
    assert.notEqual(both.frag, f.frag);
    // ?far81 rides on the far towns: with ?towns79=0 it adds nothing
    assert.equal(terrain(region, false, true, false).frag, terrain(region, false, false, false).frag);
  });
}

test('v0.8.1 looks: the switches read the page\'s query, on by default', async () => {
  const L = await import('../src/world/looks81.js');
  assert.equal(L.HARBOUR81, process.env.FS_HARBOUR81 !== '0');
  assert.equal(L.FAR81, process.env.FS_FAR81 !== '0');
});

const fract = (v) => v - Math.floor(v);
const hash12 = (x, y) => { let a = fract(x * 0.1031), b = fract(y * 0.1031), c = fract(x * 0.1031); const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33); a += d; b += d; c += d; return fract((a + b) * c); };
const vnoise = (x, y) => { const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash12(ix, iy), b = hash12(ix + 1, iy), c = hash12(ix, iy + 1), d = hash12(ix + 1, iy + 1); return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy; };
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

test('v0.8.1 looks: the park blotches\' far value is their mean (no tone step where they fade)', async () => {
  const F = await import('../src/world/fartowns.js');
  let s = 0, n = 0;
  for (let y = 0; y < 400; y += 0.37) for (let x = 0; x < 400; x += 0.41) { s += ss(0.45, 0.75, vnoise(x + 9, y + 9)); n++; }
  assert.ok(Math.abs(s / n - F.PARK81_MEAN) < 0.002, `${s / n}`);
});

test('v0.8.1 looks: the far town\'s lots filtered by the footprint\'s longer side keep their mean coverage (exact box filter)', () => {
  // fartowns.js's f79Pulse() in JS: the share of [x - w/2, x + w/2] under pulses of duty d
  const pulse = (x, w, d) => { w = Math.max(w, 1e-4); const a = x - 0.5 * w - 0.5 + 0.5 * d, b = a + w;
    return ((Math.floor(b) - Math.floor(a)) * d + Math.min(fract(b), d) - Math.min(fract(a), d)) / w; };
  // a grazing pixel: 0.15 of a lot across, 3 lots along the view: per axis (v0.8.0) one axis stays a stripe (0 or 1),
  // the longer side on both (v0.8.1) gives every pixel near the mean coverage d.x * d.y
  const d = [0.7, 0.62];
  let minOld = 1, maxOld = 0, minNew = 1, maxNew = 0;
  for (let k = 0; k < 200; k++) {
    const x = k * 0.0371, y = k * 0.113;
    const o = pulse(x, 0.15, d[0]) * pulse(y, 3, d[1]), nw = pulse(x, 3, d[0]) * pulse(y, 3, d[1]);
    minOld = Math.min(minOld, o); maxOld = Math.max(maxOld, o); minNew = Math.min(minNew, nw); maxNew = Math.max(maxNew, nw);
  }
  assert.ok(maxOld - minOld > 0.5, 'v0.8.0\'s per-axis filter leaves stripes');
  assert.ok(maxNew - minNew < 0.12 && Math.abs((maxNew + minNew) / 2 - d[0] * d[1]) < 0.08, `${minNew} ${maxNew}`);
});
