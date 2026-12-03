// v0.8.1 (ndroute): the ND after line-up at Incheon. A gate start, the pushback, then the aircraft set on 33L's end
// along it: the flow says "Lined up" and the ND (view.taxiRoute, gate.points) draws no taxi route.
// Pictures: "Claude outputs/flight-sim/v081-ndroute-taxi.png" (after the pushback, the route on the ND),
//           "v081-ndroute-lineup.png" (lined up, no route).
//   /tmp/flight-sim/v081/gk.sh br 4 ndroute/br.txt '^done ' node games/flight-sim/tests/browser-v081-ndroute.mjs
// Env: E2E_ROOT (default http://127.0.0.1:8014/).
import { chromium } from './pw.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, '../../../Claude outputs/flight-sim');
const GAME = (process.env.E2E_ROOT || 'http://127.0.0.1:8014/') + 'games/flight-sim/';
const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`); };

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio', '--use-angle=metal', '--ignore-gpu-blocklist'] });
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${GAME}?test&origin=RKSI&dep=33L&dest=RKPC&arr=07&start=runway&fuel=8000`);
  await page.waitForFunction(() => window.__fs && window.__fs.sim && document.getElementById('loading').hidden, null, { timeout: 90000 });
  const started = await page.evaluate(async () => {
    const f = window.__fs, a = f.airports.find((x) => x.icao === 'RKSI');
    const { standList } = await import('./src/ground/gate-flow.js');
    const ref = standList(a, f.sim.type).find((s) => s.gate).ref;
    f.startFlight({ origin: 'RKSI', depRunway: '33L', dest: 'RKPC', arrRunway: '07', start: 'gate', stand: ref, pax: 180, cargoKg: 1500, fuelKg: 8000, waypoints: [] }, { keepClock: true });
    return { phase: f.gate.phase, stand: f.gate.stand?.ref };
  });
  check('gate start', started.phase === 'parked', JSON.stringify(started));
  await page.evaluate(() => { window.__fs.gate.onKey('pushback'); window.__fs.setTimeScale(4); });
  const t0 = Date.now();
  while (Date.now() - t0 < 120000 && (await page.evaluate(() => window.__fs.gate.phase)) === 'pushback') await page.waitForTimeout(500);
  await page.evaluate(() => window.__fs.setTimeScale(1));
  const taxi = await page.evaluate(() => ({ phase: window.__fs.gate.phase, n: window.__fs.gate.points.length }));
  check('after the pushback: the route on the ND', taxi.phase === 'taxi' && taxi.n > 1, JSON.stringify(taxi));
  // The ND to 10 NM (its wheel: 40 → 20 → 10), so the taxi route shows.
  await page.mouse.move(1235, 270);
  for (let i = 0; i < 2; i++) { await page.mouse.wheel(0, -100); await page.waitForTimeout(150); }
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(OUT, 'v081-ndroute-taxi.png') });
  const lined = await page.evaluate(() => {
    const f = window.__fs, a = f.airports.find((x) => x.icao === 'RKSI');
    const e = a.runways.flatMap((r) => r.ends).find((q) => q.ident === '33L'), h = e.hdgGridDeg * Math.PI / 180;
    f.sim.controls.parkingBrake = true;
    f.sim.setGroundPose(e.x + Math.sin(h) * 120, e.y + Math.cos(h) * 120, h, 0);
    return true;
  });
  await page.waitForTimeout(1500);
  const after = await page.evaluate(() => ({ phase: window.__fs.gate.phase, n: window.__fs.gate.points.length, status: window.__fs.gate.status, kept: !!window.__fs.gate.route }));
  check('lined up: no route on the ND', lined && after.phase === 'departed' && after.n === 0 && /Lined up/.test(after.status) && after.kept, JSON.stringify(after));
  await page.screenshot({ path: path.join(OUT, 'v081-ndroute-lineup.png') });
  check('no page errors', errors.length === 0, errors.join(' | '));
  await ctx.close();
} finally {
  await browser.close();
}
console.log(`done ${results.filter(Boolean).length} of ${results.length}`);
