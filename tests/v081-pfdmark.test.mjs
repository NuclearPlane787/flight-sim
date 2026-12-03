// v0.8.1: the Boeings' degraded flight-control modes marked on their PFD, drawn in node into a recording 2D context
// (as tests/v080-laws-screens.test.mjs): amber SECONDARY MODE in the secondary mode, DIRECT MODE in the direct mode,
// centred on the autopilot's status line; nothing in the normal mode (that test's FS_LAWS_BASE comparison keeps the
// normal mode's canvas calls exact); off with FS_PFDMARK81=0 (?pfdmark81=0 in the browser).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSim } from '../src/sim/sim.js';

const KT = 0.514444, FT = 0.3048, DT = 1 / 120;
const AMBER = '#ffa515';

function recCanvas(w) {
  const texts = [];
  const st = { font: '10px sans-serif', fillStyle: '#000', strokeStyle: '#000', textAlign: 'start' };
  const px = () => { const m = /([\d.]+)px/.exec(st.font); return m ? +m[1] : 10; };
  const ctx = new Proxy({}, {
    get(t, p) {
      if (p === 'measureText') return (s) => ({ width: String(s).length * px() * 0.56 });
      if (p === 'createLinearGradient' || p === 'createRadialGradient') return () => ({ addColorStop() {} });
      if (p === 'fillText') return (s, x, y) => { texts.push({ s: String(s), x, y, col: st.fillStyle, font: st.font, align: st.textAlign }); };
      if (p in st) return st[p];
      return () => {};
    },
    set(t, p, v) { st[p] = v; return true; },
  });
  return { cv: { ctx, w, h: w, begin() {} }, texts };
}
function aloft(type, law) {
  const sim = createSim({ type });
  sim.reset({ x: 0, y: 0, hdg: 30, onGround: false, z: 9000 * FT, iasMs: 250 * KT, flapLever: 0, gearDown: false, fuelKg: 9000, payloadKg: 12000, law });
  for (let i = 0; i < 120 * 6; i++) sim.step(DT);
  return sim;
}
async function drawn(sim, mod) {
  const { createBoeingPfd } = mod || await import('../src/ui/boeing/pfd.js');
  const r = recCanvas(800);
  createBoeingPfd(r.cv).draw({ state: sim.state, ap: sim.ap, controls: sim.controls, sim }, 1000);
  return r.texts;
}
const MARK = /^(SECONDARY|DIRECT) MODE$/;

for (const type of ['b787-9', 'b777-300er']) {
  test(`${type}: amber SECONDARY MODE / DIRECT MODE on the PFD's status line; nothing in the normal mode`, async () => {
    const n = await drawn(aloft(type));
    assert.deepEqual(n.filter((t) => MARK.test(t.s)), [], 'normal mode: no mark');
    for (const [law, word] of [['secondary', 'SECONDARY MODE'], ['direct', 'DIRECT MODE']]) {
      const sim = aloft(type, law);
      assert.equal(sim.state.law, law);
      const m = (await drawn(sim)).filter((t) => MARK.test(t.s));
      assert.equal(m.length, 1, `${law}: one mark`);
      assert.equal(m[0].s, word); assert.equal(m[0].col, AMBER);
      assert.ok(Math.abs(m[0].y - 0.116 * 800) < 0.5, `${law}: on the status line (y ${m[0].y})`);
      assert.ok(Math.abs(m[0].x - 0.455 * 800) < 0.5 && m[0].align === 'center', `${law}: centred over the attitude`);
      assert.ok(/^(bold|[6-9]00) /.test(m[0].font), m[0].font);   // the PFD's bold is weight 600
    }
  });
}

test('the mark follows the law that flies (state.law), not the pilot\'s choice (controls.law at normal)', async () => {
  const sim = aloft('b787-9');
  sim.state.law = 'secondary';   // the PFD reads state.law only: drawn from the state as the sim leaves it
  assert.equal(sim.controls.law || 'normal', 'normal');
  const m = (await drawn(sim)).filter((t) => MARK.test(t.s));
  assert.deepEqual(m.map((t) => t.s), ['SECONDARY MODE']);
});

test('FS_PFDMARK81=0 turns the mark off', async () => {
  process.env.FS_PFDMARK81 = '0';
  try {
    const mod = await import('../src/ui/boeing/pfd.js?off');
    const m = (await drawn(aloft('b787-9', 'secondary'), mod)).filter((t) => MARK.test(t.s));
    assert.deepEqual(m, []);
  } finally { delete process.env.FS_PFDMARK81; }
});
