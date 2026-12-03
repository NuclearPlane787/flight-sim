// v0.8.1 (map labels): runway end labels and "15 NM FINAL" giving way at middle zooms, v0.8.0's (?maplabels81=0) and now,
// at Incheon (East Asia) and Paris CDG (Europe), 60 m a pixel. Also reads the dev hook's label boxes and counts overlaps.
//   node tests/browser-v081-map-labels.mjs [--base <url>] [--mpp 60]
// Pictures "Claude outputs/flight-sim/v081-map-labels-<icao>-<before|after>.png". The last line printed: "done N of 4".
import { chromium } from './pw.mjs';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, '../../../Claude outputs/flight-sim');
const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf(n); return i < 0 ? d : argv[i + 1]; };
const BASE = opt('--base', 'http://127.0.0.1:8014/games/flight-sim/'), MPP = Number(opt('--mpp', '60'));
const AP = [['RKSI', '', '33L', 'data/airports'], ['LFPG', '&region=europe', '27R', 'data/europe/airports']];
const profile = mkdtempSync(path.join(tmpdir(), 'fs-v081-labels-'));
const ctx = await chromium.launchPersistentContext(profile, { channel: 'chrome', headless: true, viewport: { width: 1440, height: 900 },
  args: ['--mute-audio', '--use-angle=metal', '--ignore-gpu-blocklist'] });
let done = 0;
const hit = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const overlaps = (L) => {
  if (!L) return -1;
  const all = [...(L.airports || []), ...(L.runways || []), ...(L.final ? [L.final] : [])].map((b) => b.x0 !== undefined ? b : { x0: b.x - (b.w || 0) / 2, x1: b.x + (b.w || 0) / 2, y0: b.y - (b.h || 0) / 2, y1: b.y + (b.h || 0) / 2 });
  let n = 0; for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) if (hit(all[i], all[j])) n++;
  return n;
};
try {
  const page = ctx.pages()[0] || await ctx.newPage();
  for (const [icao, reg, rw, dir] of AP) {
    const o = JSON.parse(readFileSync(path.join(here, '..', dir, `${icao}.json`), 'utf8')).origin;
    for (const [tag, q] of [['before', '&maplabels81=0'], ['after', '']]) {
      await page.goto(`${BASE}?test${reg}&origin=${icao}&dep=${rw}&dest=${icao}&arr=${rw}&view=orbit${q}`);
      await page.waitForFunction(() => window.__fs && window.__fs.map && window.__fs.frames > 30, null, { timeout: 120000 });
      await page.evaluate(() => window.__fs.map.open());
      await page.waitForTimeout(3000);
      await page.evaluate(([x, y, m]) => window.__fs.map._devView(x, y, m), [o[0], o[1], MPP]);
      await page.waitForTimeout(600);
      const L = await page.evaluate(() => (window.__fs.map._devLabelBoxes ? window.__fs.map._devLabelBoxes() : null));
      const f = `v081-map-labels-${icao.toLowerCase()}-${tag}.png`;
      await page.screenshot({ path: path.join(OUT, f) });
      console.log(`  ${icao} ${tag}: picture ${f}; runway labels ${L ? (L.runways || []).length : '?'}; overlaps among the label boxes ${overlaps(L)}`);
      done++;
    }
  }
} catch (e) {
  console.log(`FAILED ${String(e).slice(0, 300)}`);
} finally {
  await ctx.close();
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* stays */ }
}
console.log(`done ${done} of 4`);
