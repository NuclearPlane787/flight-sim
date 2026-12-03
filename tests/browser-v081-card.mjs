// v0.8.1 (part 1, the landing card): the score card must be opaque. v0.8.0's card was rgba(14, 19, 24, 0.94), and the
// engine panel's bright lines ("FOB", "LDG GEAR", "SPOILERS", "BRAKES") read through its lower half. One short run in
// the real game, on the A321neo (its engine panel) and the 787-9 (its EICAS), on final at Incheon's 33L: a card shown
// with a sample result (a second card made by score-panel.js's own createScorePanel() in a root beside #score: the same
// CSS and the same place as the landing's card, without flying a landing), then
//   - the card's computed background has alpha 1, and every ancestor's opacity is 1;
//   - nothing is drawn above the card: elementFromPoint() over a grid on its whole box lands inside it;
//   - the card's pixels (inset 10 px: the rounded corners and the border) are the same over a white sheet and a black
//     one put right behind it: what is behind no longer shows through (the pushed v0.8.0 is run too, as the "before").
// Pictures: v081-card-<type>.png (and v081-card-<type>-before.png from the pushed v0.8.0) in GameDump/Claude outputs/flight-sim/.
//   node games/flight-sim/tests/browser-v081-card.mjs [--no-base]     (the lead's server on 8014; prints "done N of M" last)
import { chromium } from './pw.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, '../../../Claude outputs/flight-sim');
const ROOT = process.env.E2E_ROOT || 'http://127.0.0.1:8014/';
const results = [];
const checkW = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`); };

const SAMPLE = {
  points: 85, grade: 'B', touchdown: { along: 621, cross: 0.4 },
  parts: [
    { name: 'Vertical speed', value: 269, unit: 'ft/min', share: 22, points: 20, score: 9 },
    { name: 'Peak g', value: 1.58, unit: 'g', share: 11, points: 8, score: 7 },
    { name: 'Touchdown vs aiming point', value: 221, share: 21, points: 11, score: 5 },
    { name: 'From centreline', value: 0, unit: 'm', share: 21, points: 21, score: 10 },
    { name: 'Bank', value: 0, unit: '°', share: 7, points: 7, score: 10 },
    { name: 'Pitch', value: 6.9, unit: '°', share: 7, points: 7, score: 10 },
    { name: 'Bounces', value: 0, share: 11, points: 11, score: 10 },
  ],
};

const TYPES = ['a321neo', 'b787-9'];
const BUILDS = [{ name: 'work', game: ROOT + 'games/flight-sim/', suffix: '' }];
if (!process.argv.includes('--no-base')) BUILDS.push({ name: 'base', game: ROOT + 'base/games/flight-sim/', suffix: '-before' });

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio', '--use-angle=metal', '--ignore-gpu-blocklist'] });
try {
  for (const B of BUILDS) for (const type of TYPES) {
    const tag = `${B.name} ${type}`;
    // the pushed v0.8.0 (the "before"): its results are printed, not counted
    const check = B.name === 'work' ? checkW : (name, ok, detail = '') => console.log(`  (before) ${ok ? 'pass' : 'fail'} ${name} ${detail}`);
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    try {
      await page.goto(`${B.game}?test&origin=RKSS&dep=14R&dest=RKSI&arr=33L&type=${type}&start=final`);
      await page.waitForFunction(() => window.__fs && window.__fs.frames !== undefined && document.getElementById('loading').hidden, null, { timeout: 90000 });
      await page.waitForFunction(() => window.__fs.sim.state.t > 2, null, { timeout: 60000 });
      await page.evaluate(() => window.__fs.setPaused?.(true));
      await page.evaluate(async (sample) => {
        const M = await import(new URL('src/ui/score-panel.js', location.href).href);
        const home = document.getElementById('score'), root = document.createElement('div');
        root.id = 'score-v081';
        home.after(root);
        M.createScorePanel(root).show(sample, { route: 'RKSS–RKSI', runway: '33L', runwayLengthM: 3750, runwayWidthM: 60 });
      }, SAMPLE);
      await page.waitForTimeout(500);
      const r = await page.evaluate(() => {
        const card = document.querySelector('#score-v081 .fssc-card'), box = card.getBoundingClientRect();
        const bg = getComputedStyle(card).backgroundColor, m = bg.match(/rgba?\(([^)]+)\)/), ch = m ? m[1].split(/[ ,/]+/).filter(Boolean).map(Number) : [];
        const alpha = ch.length >= 4 ? ch[3] : 1;
        const faded = [];
        for (let e = card; e; e = e.parentElement) { const o = Number(getComputedStyle(e).opacity); if (o !== 1) faded.push(`${e.tagName}#${e.id}.${e.className} ${o}`); }
        let pts = 0, outside = [];
        const under = new Set();
        for (let i = 0; i <= 10; i++) for (let j = 0; j <= 20; j++) {
          const x = box.left + 3 + (box.width - 6) * i / 10, y = box.top + 3 + (box.height - 6) * j / 20;
          pts++;
          const top = document.elementFromPoint(x, y);
          if (!card.contains(top)) outside.push(`${Math.round(x)},${Math.round(y)} ${top?.tagName}.${top?.className}`);
          for (const e of document.elementsFromPoint(x, y)) if (!card.contains(e) && e.tagName === 'CANVAS') under.add(e.id || e.className || 'canvas');
        }
        return { bg, alpha, faded, pts, outside: outside.slice(0, 5), nOutside: outside.length, under: [...under],
          box: { x: box.left, y: box.top, w: box.width, h: box.height }, text: card.innerText.slice(0, 80) };
      });
      check(`${tag}: the card is up`, r.text.includes('85'), JSON.stringify(r.box));
      check(`${tag}: background alpha 1`, r.alpha === 1, r.bg);
      check(`${tag}: no ancestor faded`, r.faded.length === 0, r.faded.join(' | '));
      check(`${tag}: nothing above the card (${r.pts} points over its box)`, r.nOutside === 0, r.outside.join(' | '));
      console.log(`  ${tag}: canvases under the card: ${r.under.join(', ')}`);
      // The pixels: a plain white sheet, then a black one, right behind the card (hiding the canvases instead changes
      // Chrome's layers, and with them the text's anti-aliasing at a few hundred glyph-edge pixels); an opaque card's
      // inside doesn't change.
      const clip = { x: Math.ceil(r.box.x + 10), y: Math.ceil(r.box.y + 10), width: Math.floor(r.box.w - 20), height: Math.floor(r.box.h - 20) };
      await page.screenshot({ path: path.join(OUT, `v081-card-${type}${B.suffix}.png`) });
      const sheet = async (color) => {
        await page.evaluate(([b, color]) => {
          let d = document.getElementById('under-v081');
          if (!d) { d = document.createElement('div'); d.id = 'under-v081'; document.getElementById('score-v081').before(d); }
          Object.assign(d.style, { position: 'fixed', left: (b.x - 20) + 'px', top: (b.y - 20) + 'px', width: (b.w + 40) + 'px', height: (b.h + 40) + 'px', zIndex: 19, background: color, pointerEvents: 'none' });
        }, [r.box, color]);
        await page.waitForTimeout(250);
        return page.screenshot({ clip });
      };
      const shown = await sheet('#ffffff');
      const hidden = await sheet('#000000');
      await page.evaluate(() => document.getElementById('under-v081')?.remove());
      const diff = await page.evaluate(async ([a, b]) => {
        const load = async (b64) => { const im = new Image(); im.src = 'data:image/png;base64,' + b64; await im.decode(); const c = new OffscreenCanvas(im.width, im.height), g = c.getContext('2d'); g.drawImage(im, 0, 0); return g.getImageData(0, 0, im.width, im.height).data; };
        const A = await load(a), Bd = await load(b);
        let max = 0, n = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
        const w = (await (async () => { const im = new Image(); im.src = 'data:image/png;base64,' + a; await im.decode(); return im.width; })());
        for (let i = 0; i < A.length; i += 4) {
          const d = Math.max(Math.abs(A[i] - Bd[i]), Math.abs(A[i + 1] - Bd[i + 1]), Math.abs(A[i + 2] - Bd[i + 2]));
          if (d) { n++; const k = i / 4, x = k % w, y = (k - x) / w; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
          if (d > max) max = d;
        }
        return { max, n, px: A.length / 4, where: n ? `x ${x0}..${x1}, y ${y0}..${y1} in the clip` : '' };
      }, [shown.toString('base64'), hidden.toString('base64')]);
      const ok = diff.max === 0;
      if (B.name === 'work') check(`${tag}: the card's pixels the same over white and over black`, ok, `max diff ${diff.max}, ${diff.n} of ${diff.px} px, ${diff.where}`);
      else console.log(`  (before) ${tag}: what's behind ${ok ? 'does not show' : 'shows'} through: max diff ${diff.max}, ${diff.n} of ${diff.px} px`);
      check(`${tag}: no page errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
    } catch (e) {
      check(`${tag}: ran`, false, String(e).slice(0, 300));
    }
    await ctx.close().catch(() => {});
  }
} finally {
  await browser.close().catch(() => {});
}
console.log(`done ${results.filter(Boolean).length} of ${results.length}`);
