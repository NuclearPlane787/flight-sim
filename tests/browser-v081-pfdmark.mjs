// v0.8.1: the 787-9's PFD in the secondary mode with its new amber mark (SECONDARY MODE on the status line), in the
// dev page (no WebGL). One short run; through the lock:
//   gk.sh br 3 <name>.txt '^done' node games/flight-sim/tests/browser-v081-pfdmark.mjs [base URL of the game's folder]
// Picture: Claude outputs/flight-sim/v081-pfdmark-787.png (or $OUT).
import { chromium } from './pw.mjs';

const GAME = (process.argv[2] || 'http://127.0.0.1:8014/games/flight-sim/').replace(/\/?$/, '/');
const OUT = process.env.OUT || decodeURIComponent(new URL('../../../Claude outputs/flight-sim/', import.meta.url).pathname);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio', '--use-angle=metal', '--ignore-gpu-blocklist'] });
let ok = 0, n = 0;
const check = (c, what) => { n++; if (c) ok++; console.log((c ? 'ok   ' : 'FAIL ') + what); };
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  let errs = 0;
  page.on('pageerror', (e) => { errs++; console.log('pageerror ' + e.message); });
  const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.goto(GAME + 'tests/dev-ui-boeing.html?scene=final');
  await page.waitForFunction(() => window.__ready, null, { timeout: 20000 });
  await page.evaluate(() => { const v = window.__view; v.state.law = 'secondary'; if (window.__sim) window.__sim.controls.law = 'secondary'; if (v.controls) v.controls.law = 'secondary'; v.ap.ap = false; });
  await frames(); await page.waitForTimeout(300);
  check(await page.evaluate(() => window.__view.state.law) === 'secondary', 'the 787-9 in the secondary mode');
  await (await page.$('.fsui-pfd')).screenshot({ path: OUT + 'v081-pfdmark-787.png' });
  check(errs === 0, 'no page errors');
  console.log('shot b787');
  await page.close({ timeout: 5000 }).catch(() => {});
  await ctx.close({ timeout: 5000 }).catch(() => {});
} catch (e) { console.log('error ' + e.message); }
await browser.close({ timeout: 5000 }).catch(() => {});
console.log(`done ${ok} of ${n}`);
