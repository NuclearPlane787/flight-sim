// v0.8.1 (part 5): v0.7.9's map tooltip and zoom limit, checked in Chrome (v0.7.9 checked them in node only).
//   node tests/browser-v081-map-chrome.mjs [--base <url>]
// Europe: the map open from Heathrow; the pointer over Lossiemouth (a military base) and over Heathrow itself: the
// tooltip names the kind ("EGQS, military base: click to fly there instead") or none; then the mouse wheel zoomed in far
// past the limit: the scale stops at 1 m a pixel (100 m = 100 px), and zoomed out it stops at the region's limit.
// Picture "Claude outputs/flight-sim/v081-map-tooltip.png". The last line printed: "done N of M".
import { chromium } from './pw.mjs';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, '../../../Claude outputs/flight-sim');
const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf(n); return i < 0 ? d : argv[i + 1]; };
const BASE = opt('--base', 'http://127.0.0.1:8014/games/flight-sim/');
const org = (icao) => JSON.parse(readFileSync(path.join(here, '../data/europe/airports', `${icao}.json`), 'utf8')).origin;
const profile = mkdtempSync(path.join(tmpdir(), 'fs-v081-mapchrome-'));
const ctx = await chromium.launchPersistentContext(profile, { channel: 'chrome', headless: true, viewport: { width: 1440, height: 900 },
  args: ['--mute-audio', '--use-angle=metal', '--ignore-gpu-blocklist'] });
let ok = 0, total = 0;
const check = (cond, what, got) => { total++; if (cond) ok++; console.log(`${cond ? 'PASS' : 'FAIL'} ${what}${got !== undefined ? ` (${got})` : ''}`); };
const errors = [];
try {
  const page = ctx.pages()[0] || await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${BASE}?test&region=europe&origin=EGLL&dep=27R&dest=EGLL&arr=27R&view=orbit`);
  await page.waitForFunction(() => window.__fs && window.__fs.map && window.__fs.frames > 30, null, { timeout: 120000 });
  await page.evaluate(() => window.__fs.map.open());
  await page.waitForTimeout(2500);
  const tipAt = async (icao, mpp) => {
    const o = org(icao);
    await page.evaluate(([x, y, m]) => window.__fs.map._devView(x, y, m), [o[0], o[1], mpp]);
    await page.waitForTimeout(400);
    const [sx, sy] = await page.evaluate(([x, y]) => window.__fs.map._devScreen(x, y), [o[0], o[1]]);
    await page.mouse.move(sx - 40, sy - 40); await page.mouse.move(sx, sy, { steps: 4 });
    await page.waitForTimeout(300);
    return page.evaluate(() => { const t = document.querySelector('.fsui-tip'); return t && !t.hidden ? t.textContent : ''; });
  };
  const qs = await tipAt('EGQS', 40);
  check(/^EGQS, military base: click to fly there instead$/.test(qs), 'the tooltip over Lossiemouth names a military base', JSON.stringify(qs));
  await page.screenshot({ path: path.join(OUT, 'v081-map-tooltip.png') });
  const ll = await tipAt('LEBL', 40);
  check(/^LEBL: click to fly there instead$/.test(ll), 'the tooltip over Barcelona names no kind', JSON.stringify(ll));
  const scale = () => page.evaluate(() => { const a = window.__fs.map._devScreen(0, 0), b = window.__fs.map._devScreen(100, 0); return Math.hypot(b[0] - a[0], b[1] - a[1]); });
  const o = org('EGLL');
  await page.evaluate(([x, y]) => window.__fs.map._devView(x, y, 3), [o[0], o[1]]);
  await page.mouse.move(720, 450);
  for (let i = 0; i < 30; i++) { await page.mouse.wheel(0, -100); await page.waitForTimeout(20); }
  await page.waitForTimeout(300);
  const pxIn = await scale();
  check(Math.abs(pxIn - 100) < 0.5, 'the wheel zooms in no closer than 1 m a pixel (100 m = 100 px)', pxIn.toFixed(2));
  for (let i = 0; i < 80; i++) { await page.mouse.wheel(0, 100); await page.waitForTimeout(10); }
  await page.waitForTimeout(300);
  const pxOut = await scale();
  for (let i = 0; i < 10; i++) { await page.mouse.wheel(0, 100); await page.waitForTimeout(10); }
  await page.waitForTimeout(300);
  const pxOut2 = await scale();
  check(pxOut < 1 && Math.abs(pxOut2 - pxOut) < 1e-6, 'zoomed out it stops at the region limit', `${pxOut.toFixed(5)} then ${pxOut2.toFixed(5)} px per 100 m`);
  check(errors.length === 0, 'no page errors', errors.slice(0, 2).join(' | '));
} catch (e) {
  console.log(`FAILED ${String(e).slice(0, 300)}`);
} finally {
  await ctx.close();
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* stays */ }
}
console.log(`done ${ok} of ${total}`);
