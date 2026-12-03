// v0.8.1 (map names): Haneda's taxiway names on the path map at a cluttered zoom, v0.8.0's (?mapnames81=0) and now.
//   node tests/browser-v081-map-names.mjs [--base <url>] [--mpp 5]
// Pictures "Claude outputs/flight-sim/v081-map-rjtt-<before|after>.png". The last line printed: "done N of 2".
import { chromium } from './pw.mjs';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, '../../../Claude outputs/flight-sim');
const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf(n); return i < 0 ? d : argv[i + 1]; };
const BASE = opt('--base', 'http://127.0.0.1:8014/games/flight-sim/'), MPP = Number(opt('--mpp', '5'));
const o = JSON.parse(readFileSync(path.join(here, '../data/airports/RJTT.json'), 'utf8')).origin;
const profile = mkdtempSync(path.join(tmpdir(), 'fs-v081-names-'));
const ctx = await chromium.launchPersistentContext(profile, { channel: 'chrome', headless: true, viewport: { width: 1440, height: 900 },
  args: ['--mute-audio', '--use-angle=metal', '--ignore-gpu-blocklist'] });
let done = 0;
try {
  const page = ctx.pages()[0] || await ctx.newPage();
  for (const [tag, q] of [['before', '&mapnames81=0'], ['after', '']]) {
    await page.goto(`${BASE}?test&origin=RJTT&dep=34R&dest=RJTT&arr=34R&view=orbit${q}`);
    await page.waitForFunction(() => window.__fs && window.__fs.map && window.__fs.frames > 30, null, { timeout: 120000 });
    await page.evaluate(() => window.__fs.map.open());
    await page.waitForTimeout(3000);
    await page.evaluate(([x, y, m]) => window.__fs.map._devView(x, y, m), [o[0], o[1], MPP]);
    await page.waitForTimeout(500);
    const f = `v081-map-rjtt-${tag}.png`;
    await page.screenshot({ path: path.join(OUT, f) });
    console.log(`  picture ${f}`);
    done++;
  }
} catch (e) {
  console.log(`FAILED ${String(e).slice(0, 300)}`);
} finally {
  await ctx.close();
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* stays */ }
}
console.log(`done ${done} of 2`);
