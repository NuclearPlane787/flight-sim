// v0.8.1 part 1: the Cockpit view's windscreen frame, level, in a 30° bank and in a 15° climb, on the A321 and the
// 787-9, in the pushed v0.8.0 (before) and the working tree (after). Paused on final, the attitude set by hand, the HUD
// hidden, one frame drawn.
// Pictures: "Claude outputs/flight-sim/v081-cockpit-<type>-<attitude>-<before|after>.png".
//   /tmp/flight-sim/v081/gk.sh br 6 cockpit/browser.txt '^done ' node games/flight-sim/tests/browser-v081-cockpit.mjs
// Env: E2E_ROOT (default http://127.0.0.1:8014/).
import { chromium } from './pw.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, '../../../Claude outputs/flight-sim');
const ROOT = process.env.E2E_ROOT || 'http://127.0.0.1:8014/';
const TREES = { before: ROOT + 'base/games/flight-sim/', after: ROOT + 'games/flight-sim/' };
const TYPES = { a321: 'a321neo', b789: 'b787-9' };
const ATT = { level: [0, 0], bank30: [0, 30], climb15: [15, 0] };   // [pitch°, roll° (right wing down)]
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const withTimeout = (p, ms) => Promise.race([p, sleep(ms)]);
let n = 0, ok = 0;
const errors = [];

const browser = await chromium.launch({ channel: 'chrome', headless: !process.argv.includes('--headed'), args: ['--mute-audio', '--use-angle=metal', '--ignore-gpu-blocklist'] });
try {
  for (const [when, game] of Object.entries(TREES)) {
    for (const [tname, type] of Object.entries(TYPES)) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errors.push(`${when} ${tname}: ${e}`));
      try {
        await page.goto(`${game}?test&type=${type}&origin=RKSS&dep=14R&dest=RJTT&arr=34R&start=final&fuel=6000`);
        await page.waitForFunction(() => window.__fs && window.__fs.frames !== undefined && document.getElementById('loading').hidden, null, { timeout: 90000 });
        await page.waitForFunction(() => window.__fs.sim.state.t > 1, null, { timeout: 60000, polling: 200 });
        // (midday in Korea, the clock held: the pictures compare by day whatever the hour of the run)
        await page.evaluate((ms) => { window.__fs.clock.set(ms); window.__fs.clock.setRunning(false); }, Date.UTC(2026, 10, 19, 3, 0, 0));
        const got = await page.evaluate(() => window.__fs.sim.type.id);
        console.log(`${when} ${tname}: type ${got}`);
        for (const [aname, [p, r]] of Object.entries(ATT)) {
          n++;
          await page.evaluate(([p, r]) => {
            const f = window.__fs; f.setPaused(true, true); f.rig.viewId = 'captain';
            const s = f.sim.state; s.pitch = p * Math.PI / 180; s.roll = r * Math.PI / 180;
            const h = document.getElementById('hud'); if (h) h.style.visibility = 'hidden';
            f.renderOnce();
          }, [p, r]);
          await sleep(500);
          await page.evaluate(() => window.__fs.renderOnce());
          await sleep(300);
          await page.screenshot({ path: path.join(OUT, `v081-cockpit-${tname}-${aname}-${when}.png`) });
          ok++;
        }
      } catch (e) { console.log(`FAIL ${when} ${tname}: ${e.message.split('\n')[0]}`); }
      await withTimeout(ctx.close(), 8000);
    }
  }
} finally {
  await withTimeout(browser.close(), 8000);
}
if (errors.length) console.log('errors:\n' + errors.join('\n'));
console.log(`done ${ok} of ${n}`);
