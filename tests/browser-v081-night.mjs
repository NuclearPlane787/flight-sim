// v0.8.1 part 4 (briefs/V0-8-1.md, cities at night; the `night` subagent): the night views before and after, from
// fixed views and a fixed clock, frames stepped by hand as tests/browser-v060-stills.mjs does (its INIT and waits,
// without its frame-rate part: frame rates are the lead's, on mains and alone). From GameDump, through the lock:
//   /tmp/flight-sim/v081/gk.sh br 15 night/shots.txt '^done' node games/flight-sim/tests/browser-v081-night.mjs \
//     --base http://127.0.0.1:8014/games/flight-sim/ --tag after [--stage <dir>] [--q '&mesh81=0'] [names]
// --stage <dir>: the roads81 cells not yet installed in data/ are served from <dir>/eastasia/roads81/ and
// <dir>/europe/roads81/ (Playwright's route; nothing written anywhere). Writes
// "Claude outputs/flight-sim/v081-night-<name>-<tag>.png". Last line: "done N of M".
import { chromium } from './pw.mjs';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { toMap } from '../src/world/frame.js';

const OUT = decodeURIComponent(new URL('../../../Claude outputs/flight-sim', import.meta.url).pathname);
const DEG = Math.PI / 180, FT = 0.3048;
const KST = (y, mo, d, h, mi = 0) => Date.UTC(y, mo - 1, d, h - 9, mi, 0);
const NIGHT = KST(2026, 11, 19, 22, 0), EU_NIGHT = Date.UTC(2026, 10, 19, 21, 0);
const STEPS = 120;

function look(lat, lon, aglFt, hdg, pitch) {
  const [tx, ty] = toMap(lat, lon), d = (aglFt * FT) / Math.tan(-pitch * DEG);
  const x = tx - d * Math.sin(hdg * DEG), y = ty - d * Math.cos(hdg * DEG);
  return `x=${x.toFixed(1)}&y=${y.toFixed(1)}&agl=${aglFt}&hdg=${hdg}&pitch=${pitch}&aglAt=${tx.toFixed(1)},${ty.toFixed(1)}`;
}
const EU = '&region=europe';
export const SHOTS = {
  // The three cities from 3,000 ft (v0.7.9's lt79 views).
  'seoul': { q: look(37.53, 126.98, 3000, 20, -14), ms: NIGHT },
  'tokyo': { q: look(35.68, 139.76, 3000, 20, -14), ms: NIGHT },
  'paris': { q: look(48.857, 2.35, 3000, 60, -14), ms: EU_NIGHT, r: EU },
  // The Han's bridges, looking east along the river from over Yeouido's west end, 1,200 ft.
  'han': { q: look(37.527, 126.965, 1200, 95, -9), ms: NIGHT },
  // Tokyo Bay's Aqua-Line from the south-east: the bridge from Kisarazu to Umihotaru, the tunnel on to Kawasaki.
  'tokyobay': { q: look(35.4636, 139.8733, 2500, 315, -10), ms: NIGHT },
  // Haneda's final by night over the bay (the reviewer's view: lamps where the Aqua-Line dives under the bay).
  'haneda': { q: look(35.515, 139.80, 2000, 320, -9), ms: NIGHT },
  // A motorway between two cities: the Gyeongbu expressway east of Okcheon; the A5 and A7 by Alsfeld (Hessen).
  'gyeongbu': { q: look(36.3, 127.6, 4000, 60, -12), ms: NIGHT },
  'a5': { q: look(50.75, 9.55, 4000, 10, -12), ms: EU_NIGHT, r: EU },
};

const INIT = () => {
  let queued = null, fakeNow = null;
  const st = window.__raf = { count: 0 };
  window.requestAnimationFrame = (cb) => { queued = cb; return 1; };
  st.has = () => !!queued;
  st.step = (n) => {
    for (let i = 0; i < n; i++) {
      const cb = queued; if (!cb) throw new Error('no frame queued');
      queued = null;
      fakeNow = fakeNow === null ? performance.now() + 1e6 : fakeNow + 1000 / 60;
      st.count++;
      cb(fakeNow);
    }
  };
};

const a = process.argv.slice(2), opt = { base: null, tag: null, q: '', stage: null, names: [] };
for (let i = 0; i < a.length; i++) {
  if (a[i] === '--base') opt.base = a[++i];
  else if (a[i] === '--tag') opt.tag = a[++i];
  else if (a[i] === '--q') opt.q = a[++i];
  else if (a[i] === '--stage') opt.stage = a[++i];
  else opt.names.push(a[i]);
}
if (!opt.base || !opt.tag) { console.error('usage: --base <url> --tag <tag> [--stage dir] [--q more] [names]'); process.exit(2); }
if (!opt.base.endsWith('/')) opt.base += '/';
if (!opt.names.length) opt.names = Object.keys(SHOTS);
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio', '--use-angle=metal', '--ignore-gpu-blocklist'] });
let ok = 0;
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(INIT);
  if (opt.stage) {
    await ctx.route(/\/data\/(europe\/)?roads81\/([^/?]+)/, (route) => {
      const m = /\/data\/(europe\/)?roads81\/([^/?]+)/.exec(route.request().url());
      const f = `${opt.stage}/${m[1] ? 'europe' : 'eastasia'}/roads81/${m[2]}`;
      if (!existsSync(f)) return route.fulfill({ status: 404, body: '' });
      return route.fulfill({ status: 200, body: readFileSync(f), contentType: f.endsWith('.json') ? 'application/json' : 'application/octet-stream' });
    });
  }
  for (const name of opt.names) {
    const shot = SHOTS[name];
    if (!shot) { console.log('unknown shot', name); continue; }
    const page = await ctx.newPage();
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    const q = shot.q.replace(/&aglAt=[^&]*/, '');
    await page.goto(`${opt.base}tests/dev-world.html?hud=0&${q}&eastasia=1&cities=1&ground=1${shot.r || ''}${opt.q}`);
    try {
      await page.waitForFunction(() => window.__dev && window.__raf && window.__raf.has(), null, { timeout: 90000, polling: 250 });
    } catch { console.log(name, 'did not start', errors.slice(0, 3).join(' | ')); await page.close(); continue; }
    const aglAt = /aglAt=([-\d.]+),([-\d.]+)/.exec(shot.q);
    const r = await page.evaluate(async ({ ms, aglAt, steps }) => {
      const d = window.__dev, w = d.world, cam = d.cam;
      if (w.centres) {
        await w.centres.ready;
        for (let i = 0; i < 4000; i++) {
          window.__raf.step(1);
          if (i > 20 && ![...w.centres.centres.values()].some((c) => ['building', 'staging'].includes(c.state))) break;
          await new Promise((res) => setTimeout(res, 4));
        }
      }
      if (w.terrain.fine) {
        for (let i = 0; i < 1500; i++) { window.__raf.step(1); if (i > 5 && !w.terrain.fine.pending) break; await new Promise((res) => setTimeout(res, 4)); }
      }
      if (w.heightfield.tiles) {
        const T = w.heightfield.tiles;
        await T.whenReady(cam.x, cam.y, 40000, 'camera');
        if (aglAt) await T.whenReady(aglAt[0], aglAt[1], 5000, 'target');
        const clip = w.uniforms.__clip;
        for (let i = 0; i < 3000; i++) {
          window.__raf.step(1);
          if (i > 5 && (!clip || !clip.window.pending()) && !(w.uniforms.__near && w.uniforms.__near.pending)) break;
          await new Promise((res) => setTimeout(res, 4));
        }
      }
      const { toGeo } = await import(new URL('../src/world/frame.js', location.href).href);
      const q = new URLSearchParams(location.search);
      if (aglAt && q.has('agl')) cam.z = w.heightAt(aglAt[0], aglAt[1]) + parseFloat(q.get('agl')) * 0.3048;
      const [lat, lon] = toGeo(cam.x, cam.y);
      w.sky.setTime(ms, lat, lon);
      if (Number.isFinite(w.sky.state.exposure)) d.renderer.toneMappingExposure = w.sky.state.exposure;
      // The road cells: step until they are fetched and parsed (one a frame), then the fixed steps.
      for (let i = 0; i < 600; i++) {
        window.__raf.step(1);
        await new Promise((res) => setTimeout(res, 8));
        const rl = w.roadLights;
        if (i > 30 && (!rl || !rl.index || rl.counts.cells > 0)) break;
      }
      for (let i = 0; i < 60; i++) { window.__raf.step(1); await new Promise((res) => setTimeout(res, 8)); }
      for (let i = 0; i < steps; i += 10) { window.__raf.step(Math.min(10, steps - i)); await new Promise((res) => setTimeout(res, 0)); }
      window.__raf.step(1);
      const url = d.renderer.domElement.toDataURL('image/png');
      const rl = w.roadLights;
      return { url, night: w.uniforms.uNight.value, roads: rl ? { dir: rl.dir, ...rl.counts } : null };
    }, { ms: shot.ms, aglAt: aglAt ? [parseFloat(aglAt[1]), parseFloat(aglAt[2])] : null, steps: STEPS });
    const file = `${OUT}/v081-night-${name}-${opt.tag}.png`;
    writeFileSync(file, Buffer.from(r.url.split(',')[1], 'base64'));
    console.log(`${name}: night ${r.night.toFixed(2)} roads ${JSON.stringify(r.roads)}${errors.length ? ' errors: ' + errors.slice(0, 3).join(' | ') : ''}`);
    ok++;
    await page.close();
  }
} finally {
  await browser.close();
}
console.log(`done ${ok} of ${opt.names.length}`);
