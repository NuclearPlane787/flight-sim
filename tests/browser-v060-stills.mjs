// v0.6.0 Part 0: the "before" stills and numbers, from fixed views and a fixed clock, so later parts can be
// compared exactly (tests/v060-pixdiff.mjs). In Chrome on the Mac's GPU, through the CPU guard, from GameDump:
//   python3 games/flight-sim/tools/cpu-guard.py --minutes 20 -- node games/flight-sim/tests/browser-v060-stills.mjs \
//     --base http://127.0.0.1:8014/games/flight-sim/ --tag base [--headed] [names or groups: part1 part6 part7 ...]
// v0.6.1: --prefix <p> names the pictures <p>-<tag>-<name>.png (v060 by default); --pending adds ?pending=1 (an airport
// still in the manifest's airportsPending), --nocull ?cull=0 (draw what is out of view too), --q '<more query>' anything else.
// Headless Chrome (ANGLE on Metal) by default; the JSON records the mode and the WebGL renderer string, and marks
// the fps not valid on SwiftShader. Before and after pictures must be made the same way (both headless).
// --base is the URL of the game's folder (the page used is <base>tests/dev-world.html). Writes
// "Claude outputs/flight-sim/v060-<tag>-<name>.png" (read off the canvas in the same task as the draw) and the numbers
// to /tmp/flight-sim/v060/stills/<tag>.json: fps over 3 s, renderer.info.render calls and triangles, the JS heap.
//
// Determinism: dev-world.html's frames come from requestAnimationFrame, which this script replaces before the page
// runs. Until the capture, frames are stepped by hand with a fixed timeline (the first frame dt = 0.1 s, the clamp;
// then exactly 1/60 s), so uTime (water, twinkling lights, runway rabbits, stars) and the traffic are the same
// every run. The clock is fixed by world.sky.setTime() (dev-world never calls it), the exposure as main.js sets
// it; the weather is dev-world's default (clear). Only after the capture does the page run on real frames, for
// the fps.
import { chromium } from './pw.mjs';   // (v0.7.4: Playwright with every close on a timeout; the module itself is PW or /tmp/flight-sim/pw's)
import { mkdirSync, writeFileSync } from 'node:fs';
import { toMap } from '../src/world/frame.js';

const OUT = decodeURIComponent(new URL('../../../Claude outputs/flight-sim', import.meta.url).pathname);
const JSON_DIR = '/tmp/flight-sim/v060/stills';
const DEG = Math.PI / 180, FT = 0.3048;
const KST = (y, mo, d, h, mi = 0) => Date.UTC(y, mo - 1, d, h - 9, mi, 0);
const DAY = KST(2026, 11, 19, 13, 0), NIGHT = KST(2026, 11, 19, 22, 0);
const STEPS = 120;          // hand-stepped frames before the capture
// v0.7.0: --total N. The waits below (the centres, the fine cover, the tiles, the clip window) step a frame every
// 4 ms until what they wait for has loaded, so how many frames have passed at the capture depended on how fast the
// files came: the shaders' clock (the sea's sparkle, the lights' twinkle) differed between two runs of the same build
// wherever something had to load (found on 2026-11-21: five East Asian views didn't repeat in v0.6.4 itself). With
// --total the script steps on, after the waits, until exactly N frames have passed at the capture, whatever the
// waits took; a wait that took more than N says so. Without it the script is as it was.
const FPS_MS = 3000;

// A view looking at a ground point: the camera stands back along the heading so the point is in the middle of
// the frame at that pitch (aglFt above the point's ground, flat-ground geometry).
function look(lat, lon, aglFt, hdg, pitch) {
  const [tx, ty] = toMap(lat, lon), d = (aglFt * FT) / Math.tan(-pitch * DEG);
  const x = tx - d * Math.sin(hdg * DEG), y = ty - d * Math.cos(hdg * DEG);
  return `x=${x.toFixed(1)}&y=${y.toFixed(1)}&agl=${aglFt}&hdg=${hdg}&pitch=${pitch}&aglAt=${tx.toFixed(1)},${ty.toFixed(1)}`;
}
const PITCH = { 1000: -14, 3000: -20, 10000: -28 };

export const SHOTS = {};
// Part 1: Korea in tiles against v0.5.8.
SHOTS['gimpo-day'] = { q: 'app=RKSS:14R&ft=1200&pitch=-4.5', ms: DAY };
SHOTS['jeju-day'] = { q: 'app=RKPC:07&ft=1500&pitch=-4', ms: DAY };
SHOTS['incheon-day'] = { q: 'app=RKSI:33L&ft=1500&pitch=-4', ms: DAY };
SHOTS['seoul-night'] = { q: 'lat=37.505&lon=126.93&alt=3000&hdg=75&pitch=-14', ms: NIGHT };
// Part 6: Seoul's dense centres.
const CENTRES = { jamsil: [37.5125, 127.1000, 60], yeouido: [37.5250, 126.9250, 75], centre: [37.5665, 126.9780, 0] };
for (const [k, [la, lo, h]] of Object.entries(CENTRES)) {
  for (const ft of [3000, 10000]) {
    for (const [tod, ms] of [['day', DAY], ['night', NIGHT]]) SHOTS[`seoul-${k}-${ft}-${tod}`] = { q: look(la, lo, ft, h, PITCH[ft]), ms };
  }
}
// Part 7: the ground.
// (The brief's 37.55N 126.55E is open sea in the game's map and 33.40N 126.75E Hallasan's forested foothills, so
// the targets are moved onto the farmland nearby: Gimpo's plain north-west of the airport, Jeju's eastern fields.)
const GROUND = { 'west-gimpo': [37.68, 126.47, 0], 'nakdong': [35.13, 128.90, 200], 'jeju-farm': [33.45, 126.83, 90] };
for (const [k, [la, lo, h]] of Object.entries(GROUND)) {
  for (const ft of [1000, 3000, 10000]) SHOTS[`ground-${k}-${ft}`] = { q: look(la, lo, ft, h, PITCH[ft]), ms: DAY };
}
// The region (the evening sitting): --region puts ?eastasia=1 on the page and waits for the tiles
// (the store's round the camera, then the clip window's blocks) before the fixed timeline starts.
const FL350 = 35000;
SHOTS['world-fl350-kanto'] = { q: 'lat=35.75&lon=137.6&alt=35000&hdg=95&pitch=-9', ms: DAY };            // the Alps, Fuji, the Kanto plain and Tokyo ahead
SHOTS['world-fl350-seoul-east'] = { q: 'lat=37.45&lon=126.6&alt=35000&hdg=95&pitch=-9', ms: DAY };       // over Incheon, Seoul and the east coast ahead
SHOTS['world-fl350-shanghai-west'] = { q: 'lat=31.2&lon=122.6&alt=35000&hdg=270&pitch=-8', ms: DAY };    // Shanghai and inland China: no edge
SHOTS['world-fl350-nk-north'] = { q: 'lat=38.6&lon=126.8&alt=35000&hdg=10&pitch=-8', ms: DAY };          // North Korea to the Yalu and beyond: no edge
SHOTS['world-fl350-kyushu'] = { q: 'lat=34.6&lon=128.9&alt=35000&hdg=140&pitch=-10', ms: DAY };          // the old square's band: Tsushima, Kyushu
SHOTS['world-fl350-dmz'] = { q: 'lat=37.35&lon=127.4&alt=35000&hdg=345&pitch=-12', ms: DAY };            // the DMZ from cruise
SHOTS['world-fl350-kansai'] = { q: 'lat=34.2&lon=133.6&alt=35000&hdg=80&pitch=-10', ms: DAY };           // the Seto Inland Sea to Osaka Bay
SHOTS['world-fuji-15000'] = { q: 'lat=35.25&lon=138.25&alt=15000&hdg=75&pitch=-4', ms: DAY };            // Fuji from the west
SHOTS['world-3000-tokyo'] = { q: look(35.675, 139.76, 3000, 20, -12), ms: DAY };
SHOTS['world-3000-tokyo-night'] = { q: look(35.675, 139.76, 3000, 20, -12), ms: NIGHT };
SHOTS['world-3000-pudong'] = { q: look(31.2, 121.6, 3000, 285, -12), ms: DAY };
SHOTS['world-3000-shanghai-night'] = { q: look(31.235, 121.5, 3000, 285, -12), ms: NIGHT };
SHOTS['world-10000-osaka'] = { q: look(34.69, 135.5, 10000, 30, -20), ms: DAY };
SHOTS['world-10000-fukuoka'] = { q: look(33.59, 130.4, 10000, 160, -20), ms: DAY };
SHOTS['world-10000-busan'] = { q: look(35.16, 129.06, 10000, 30, -20), ms: DAY };
const FINALS = { ZSPD: '35L', RJTT: '34L', RJAA: '34L', RKPK: '36L', ZSSS: '36R', RJBB: '06R', RJFF: '16L', ZSQD: '34', ZSYN: '04', ZBAA: '36R', ZBAD: '35L', UHWW: '25L', ZYTX: '24', ZYTL: '28', RJCC: '19R', RJSA: '24', ZKPY: '17', ZKWS: '15R', RJSS: '27', RJSN: '28', RKTU: '24R', RKJK: '36', RJGG: '36', RJOO: '32L', RJNK: '06', RJOA: '10' };   // (the last six: v0.7.5)     // (the last six: v0.6.4)   // (ZSYN: v0.6.1; ZBAA, ZBAD: v0.6.3)
for (const [icao, end] of Object.entries(FINALS)) {
  SHOTS[`${icao}-final`] = { q: `app=${icao}:${end}&ft=1000&pitch=-4`, ms: DAY };
  SHOTS[`${icao}-final-night`] = { q: `app=${icao}:${end}&ft=1000&pitch=-4`, ms: NIGHT };
}
// Part 6's "Done when": the six cities from 3,000 ft and FL350, by day and by night (--region --cities).
const CITY6 = { tokyo: [35.672, 139.755, 20], shanghai: [31.237, 121.497, 285], seoul: [37.525, 126.925, 75], busan: [35.161, 129.150, 40], osaka: [34.690, 135.500, 20], fukuoka: [33.590, 130.400, 160] };
for (const [k, [la, lo, h]] of Object.entries(CITY6)) {
  for (const [alt, pitch] of [[3000, -12], [35000, -38]]) {
    for (const [tod, ms] of [['day', DAY], ['night', NIGHT]]) SHOTS[`cities-${k}-${alt === 3000 ? '3000' : 'fl350'}-${tod}`] = { q: look(la, lo, alt, h, pitch), ms };
  }
}
// The definition of done's two views, and the ground close to the camera far from the map's origin
// (briefs/V0-6-0.md, "Precision far from the origin": Narita is 1,160 km east of it, Gimpo 60 km west).
SHOTS['fuji-haneda-arrival'] = { q: 'lat=35.30&lon=139.62&alt=9000&hdg=268&pitch=-3', ms: DAY };          // Fuji from the arrival over Sagami Bay
SHOTS['gimhae-approach'] = { q: 'lat=35.02&lon=128.925&alt=3500&hdg=2&pitch=-6', ms: DAY };               // Gimhae's runways under Sineosan and Geumjeongsan
SHOTS['close-rkss'] = { q: 'rwy=RKSS:14R&back=150&eye=9&pitch=-14&hdg=176', ms: DAY };
SHOTS['close-rjaa'] = { q: 'rwy=RJAA:34L&back=150&eye=9&pitch=-14&hdg=10', ms: DAY };
SHOTS['close-rjtt'] = { q: 'rwy=RJTT:34L&back=150&eye=9&pitch=-14&hdg=20', ms: DAY };
SHOTS['close-zspd'] = { q: 'rwy=ZSPD:34L&back=150&eye=9&pitch=-14&hdg=20', ms: DAY };
const GROUND2 = { kanto: [36.05, 140.05, 30], yangtze: [31.25, 120.85, 280], kyushu: [33.2, 130.45, 0] };
for (const [k, [la, lo, h]] of Object.entries(GROUND2)) {
  for (const ft of [1000, 3000, 10000]) SHOTS[`ground-${k}-${ft}`] = { q: look(la, lo, ft, h, PITCH[ft]), ms: DAY };
}
// Looking almost straight down on woods and a lake (Pyeongchang): the tree rings from above.
for (const ft of [800, 1500, 2500, 5000]) SHOTS[`down-pyeongchang-${ft}`] = { q: look(37.3817, 128.4023, ft, 0, -80), ms: DAY };
// Hillside farmland (Part 7 step 2's terraces): Namhae's south coast and the Boso hills.
SHOTS['terrace-namhae-1000'] = { q: look(34.745, 127.90, 1000, 200, -14), ms: DAY };
SHOTS['terrace-namhae-3000'] = { q: look(34.745, 127.90, 3000, 200, -20), ms: DAY };
SHOTS['terrace-boso-1000'] = { q: look(35.12, 140.03, 1000, 90, -14), ms: DAY };
SHOTS['terrace-hadong-1000'] = { q: look(35.17, 127.70, 1000, 0, -14), ms: DAY };
for (const k of ['west-gimpo', 'kanto', 'yangtze']) SHOTS[`ground-${k}-1000-night`] = { q: SHOTS[`ground-${k}-1000`].q, ms: NIGHT };
// v0.6.1: the greenhouses' tunnels, low over the Nakdong delta's and Gimpo's plain's glass, and from straight above.
// v0.6.1: Gimhae's 18R, its landing threshold displaced 600 m (Korea's eAIP), from 500 ft on the approach and from 150 ft over the pavement's end.
SHOTS['RKPK-18R-final'] = { q: 'app=RKPK:18R&ft=500&pitch=-5', ms: DAY };
SHOTS['RKPK-18R-final-night'] = { q: 'app=RKPK:18R&ft=500&pitch=-5', ms: NIGHT };
SHOTS['RKPK-36L-final-night'] = { q: 'app=RKPK:36L&ft=500&pitch=-5', ms: NIGHT };
// v0.6.1: the aprons from above (the ground between an apron's pieces and round the remote stands), and the bare
// ground of the Nakdong delta's new town from low.
SHOTS['apron-rkpk'] = { q: 'x=131300&y=-90750&agl=600&hdg=30&pitch=-35', ms: DAY };
SHOTS['apron-rkpk-south'] = { q: 'x=130850&y=-91950&agl=500&hdg=25&pitch=-32', ms: DAY };
SHOTS['apron-zsyn'] = { q: 'x=-677750&y=-259750&agl=500&hdg=45&pitch=-30', ms: DAY };
SHOTS['bare-nakdong-500'] = { q: look(35.13, 128.90, 500, 200, -18), ms: DAY };
SHOTS['gh-pyeongchang-250'] = { q: look(37.3817, 128.4023, 250, 0, -14), ms: DAY };
SHOTS['gh-pyeongchang-600'] = { q: look(37.3817, 128.4023, 600, 40, -25), ms: DAY };
SHOTS['gh-nakdong-300'] = { q: look(35.13, 128.90, 300, 200, -16), ms: DAY };
SHOTS['gh-nakdong-600'] = { q: look(35.13, 128.90, 600, 200, -22), ms: DAY };
SHOTS['gh-nakdong-down-1200'] = { q: look(35.13, 128.90, 1200, 0, -80), ms: DAY };
SHOTS['gh-gimpo-300'] = { q: look(37.68, 126.47, 300, 0, -16), ms: DAY };
SHOTS['gh-gimpo-down-1200'] = { q: look(37.68, 126.47, 1200, 0, -80), ms: DAY };
const GROUPS = {
  dod: ['fuji-haneda-arrival', 'gimhae-approach'],
  down: [800, 1500, 2500, 5000].map((ft) => `down-pyeongchang-${ft}`),
  terraces: ['terrace-namhae-1000', 'terrace-namhae-3000', 'terrace-boso-1000', 'terrace-hadong-1000'],
  close: ['close-rkss', 'close-rjaa', 'close-rjtt', 'close-zspd'],
  cities6: Object.keys(SHOTS).filter((n) => n.startsWith('cities-')),
  'cities6-3000': Object.keys(SHOTS).filter((n) => n.startsWith('cities-') && n.includes('-3000-')),
  ground2: Object.keys(GROUND2).flatMap((k) => [1000, 3000, 10000].map((ft) => `ground-${k}-${ft}`)),
  region: Object.keys(SHOTS).filter((n) => n.startsWith('world-')),
  finals: Object.keys(FINALS).map((i) => `${i}-final`),
  'finals-night': Object.keys(FINALS).map((i) => `${i}-final-night`),
  part1: ['gimpo-day', 'jeju-day', 'incheon-day', 'seoul-night'],
  part6: Object.keys(SHOTS).filter((n) => n.startsWith('seoul-') && n !== 'seoul-night'),
  part7: Object.keys(SHOTS).filter((n) => n.startsWith('ground-')),
  gh: Object.keys(SHOTS).filter((n) => n.startsWith('gh-')),
};

// v0.6.3 Part 5 (--region --cities): the five new centres from 3,000 ft and FL350, and each new landmark
// close (a ground point and the heading to look along), by day and by night. Their own groups, after
// GROUPS's filters, so cities6 stays the six.
const CITY063 = { beijing: [39.912, 116.42, 75], tianjin: [39.115, 117.20, 30], shenyang: [41.795, 123.43, 0], dalian: [38.915, 121.63, 300], vladivostok: [43.112, 131.90, 340] };
for (const [k, [la, lo, h]] of Object.entries(CITY063)) {
  for (const [alt, pitch] of [[3000, -12], [35000, -38]]) {
    for (const [tod, ms] of [['day', DAY], ['night', NIGHT]]) SHOTS[`cities-${k}-${alt === 3000 ? '3000' : 'fl350'}-${tod}`] = { q: look(la, lo, alt, h, pitch), ms };
  }
}
const LANDMARK063 = {
  citic: [39.91150, 116.46024, 2500, 30, -7], cctv: [39.91381, 116.45797, 1500, 225, -8], russky: [43.06333, 131.90786, 1500, 316, -5],
  zolotoy: [43.10885, 131.89624, 1200, 268, -6], cctvtower: [39.91818, 116.30030, 2000, 270, -6], tjtower: [39.09192, 117.17534, 2000, 200, -6],
  lntower: [41.78039, 123.42795, 1500, 0, -6],
};
for (const [k, [la, lo, ft, h, pitch]] of Object.entries(LANDMARK063)) {
  for (const [tod, ms] of [['day', DAY], ['night', NIGHT]]) SHOTS[`landmark-${k}-${tod}`] = { q: look(la, lo, ft, h, pitch), ms };
}
GROUPS['cities-v063'] = Object.keys(CITY063).flatMap((k) => ['3000', 'fl350'].flatMap((a) => ['day', 'night'].map((t) => `cities-${k}-${a}-${t}`)));
GROUPS['landmarks-v063'] = Object.keys(LANDMARK063).flatMap((k) => ['day', 'night'].map((t) => `landmark-${k}-${t}`));

// v0.6.4 (--region --cities): the four new centres from 3,000 ft and FL350, and each new landmark from close
// enough to judge (v0.6.3's were too far): the camera k x its height back along the heading, at 0.55 of its
// height above the landmark's ground, looking level at its middle; with the 55° lens it fills about 40 % of
// the frame's height at k = 2.4 (at least a fifth up to k of about 5).
function near(lat, lon, H, hdg, k = 2.4) {
  const [tx, ty] = toMap(lat, lon), D = k * H, A = 0.55 * H;
  const x = tx - D * Math.sin(hdg * DEG), y = ty - D * Math.cos(hdg * DEG);
  const pitch = Math.atan2(0.5 * H - A, D) / DEG;
  return `x=${x.toFixed(1)}&y=${y.toFixed(1)}&agl=${(A / FT).toFixed(0)}&hdg=${hdg}&pitch=${pitch.toFixed(2)}&aglAt=${tx.toFixed(1)},${ty.toFixed(1)}`;
}
const CITY064 = { pyongyang: [39.022, 125.750, 60], sapporo: [43.062, 141.350, 340], sendai: [38.262, 140.875, 300], niigata: [37.917, 139.052, 30] };
for (const [k, [la, lo, h]] of Object.entries(CITY064)) {
  for (const [alt, pitch] of [[3000, -12], [35000, -38]]) {
    for (const [tod, ms] of [['day', DAY], ['night', NIGHT]]) SHOTS[`cities-${k}-${alt === 3000 ? '3000' : 'fl350'}-${tod}`] = { q: look(la, lo, alt, h, pitch), ms };
  }
}
// [lat, lon, height m, heading to look along]: the hotel from the south-south-west (two wings' slopes and the
// third's edge), the Juche Tower from over the Taedong to its west, the TV tower from down Odori Park to its
// west, the Daikannon from the south-east (the way it faces [EST]).
const LANDMARK064 = {
  ryugyong: [39.036518, 125.730868, 330, 20], juche: [39.017636, 125.763590, 170, 90],
  sapporotv: [43.061113, 141.356448, 147.2, 90], daikannon: [38.300502, 140.823634, 100, 315],
};
// (The lead's, 2026-11-21: the Sapporo TV Tower's level view down Odori Park came out behind the centre's blocks, so
// one more from above: three heights back and 1.3 heights up, looking down at its middle.)
{
  const [la, lo, H, h] = [43.061113, 141.356448, 147.2, 250];
  const [tx, ty] = toMap(la, lo), D = 3 * H, A = 1.3 * H;
  const x = tx - D * Math.sin(h * DEG), y = ty - D * Math.cos(h * DEG), pitch = Math.atan2(0.5 * H - A, D) / DEG;
  for (const [tod, ms] of [['day', DAY], ['night', NIGHT]]) SHOTS[`landmark-sapporotv-high-${tod}`] = { q: `x=${x.toFixed(1)}&y=${y.toFixed(1)}&agl=${(A / FT).toFixed(0)}&hdg=${h}&pitch=${pitch.toFixed(2)}&aglAt=${tx.toFixed(1)},${ty.toFixed(1)}`, ms };
}
for (const [k, [la, lo, H, h]] of Object.entries(LANDMARK064)) {
  for (const [tod, ms] of [['day', DAY], ['night', NIGHT]]) SHOTS[`landmark-${k}-${tod}`] = { q: near(la, lo, H, h), ms };
}
GROUPS['cities-v064'] = Object.keys(CITY064).flatMap((k) => ['3000', 'fl350'].flatMap((a) => ['day', 'night'].map((t) => `cities-${k}-${a}-${t}`)));
GROUPS['landmarks-v064'] = Object.keys(LANDMARK064).flatMap((k) => ['day', 'night'].map((t) => `landmark-${k}-${t}`));

// v0.7.0: Europe (run with FS_REGION=europe in the environment, so toMap() here is Europe's, and --q '&region=europe'
// so the page is; East Asia's shots above mean nothing in that frame). Part 3's "a flight over it": FL350 from London
// towards Madrid, 3,000 ft over London and over the Alps near Zurich; then the polders (land below the sea), Paris, the
// Pyrenees and Rome's coast.
const EU_DAY = Date.UTC(2026, 10, 19, 12, 0), EU_NIGHT = Date.UTC(2026, 10, 19, 21, 0);   // 12:00 and 21:00 UTC: early afternoon and night across Europe
// Each of Europe's airports from 1,000 ft on its final (with ?pending=1 until it is listed).
const EU_FINALS = { EGLL: '27R', LFPG: '26L', EDDF: '25C', LEMD: '32L', LSZH: '14', EGKK: '26L', LFPO: '25', EHAM: '18R', EDDM: '26R', LEBL: '24R', LIRF: '16R',
  LFBO: '14R', EDDB: '24L', LIMC: '35R', LOWW: '29', EBBR: '25L', EIDW: '28L', LPPT: '02', EKCH: '22L', EGCC: '23R',   // v0.7.1: Toulouse to Manchester
  EDDL: '23L', EDDK: '31R', LKPR: '24', LSGG: '22', LFMN: '04L', EGPH: '24', EGPF: '23', LFRS: '03', LEST: '17',     // v0.7.2: Düsseldorf to Santiago
  LOWI: '26', LXGB: '09', EDDH: '23', LIPZ: '04R', LFML: '31R', LFLL: '35R', LPPR: '17', LIRN: '24',                  // v0.7.3: Innsbruck to Naples
  ETAR: '26', EGQS: '23', EGUL: '23', EGVA: '27', LEZG: '30R', LERT: '10' };                                          // v0.7.6: the six bases
for (const [icao, end] of Object.entries(EU_FINALS)) {
  SHOTS[`${icao}-final`] = { q: `app=${icao}:${end}&ft=1000&pitch=-4`, ms: EU_DAY };
  SHOTS[`${icao}-final-night`] = { q: `app=${icao}:${end}&ft=1000&pitch=-4`, ms: EU_NIGHT };
}
SHOTS['eu-fl350-london-south'] = { q: 'lat=51.6&lon=-0.2&alt=35000&hdg=195&pitch=-9', ms: EU_DAY };      // London below, the Channel and France ahead
SHOTS['eu-fl350-biscay-madrid'] = { q: 'lat=44.2&lon=-2.6&alt=35000&hdg=190&pitch=-9', ms: EU_DAY };     // the Bay of Biscay's coast, the Cantabrian range, the meseta
SHOTS['eu-fl350-alps'] = { q: 'lat=47.9&lon=8.5&alt=35000&hdg=170&pitch=-10', ms: EU_DAY };              // Zurich, the lakes, the Alps and the Po plain beyond
SHOTS['eu-fl350-paris'] = { q: look(48.86, 2.35, 35000, 0, -38), ms: EU_DAY };
SHOTS['eu-3000-london'] = { q: look(51.507, -0.10, 3000, 80, -12), ms: EU_DAY };
SHOTS['eu-3000-london-night'] = { q: look(51.507, -0.10, 3000, 80, -12), ms: EU_NIGHT };
SHOTS['eu-3000-alps-zurich'] = { q: look(47.02, 8.65, 3000, 170, -6), ms: EU_DAY };                      // south of Zurich's lake, the Alps ahead
SHOTS['eu-3000-paris'] = { q: look(48.86, 2.33, 3000, 60, -12), ms: EU_DAY };
SHOTS['eu-3000-polders'] = { q: look(52.31, 4.76, 3000, 20, -14), ms: EU_DAY };                          // Haarlemmermeer: land below the sea
SHOTS['eu-1000-polders'] = { q: look(52.33, 4.70, 1000, 300, -10), ms: EU_DAY };                         // towards the dunes and the North Sea
SHOTS['eu-10000-thames'] = { q: look(51.48, 0.3, 10000, 270, -20), ms: EU_DAY };                         // up the estuary to London
SHOTS['eu-10000-barcelona'] = { q: look(41.38, 2.17, 10000, 320, -20), ms: EU_DAY };
SHOTS['eu-10000-rome'] = { q: look(41.85, 12.35, 10000, 60, -20), ms: EU_DAY };
SHOTS['eu-fl350-edge-vienna'] = { q: 'lat=48.0&lon=14.0&alt=35000&hdg=90&pitch=-9', ms: EU_DAY };        // beyond batch A, the 1 km level to the east edge
// v0.7.1: Europe's fields by country (ground.js's euGroundGlsl()): each kind from 1,500 ft, and two from 400 ft.
SHOTS['eu-fields-weald'] = { q: look(51.05, -0.50, 1500, 270, -14), ms: EU_DAY };                         // hedged fields, England
SHOTS['eu-fields-weald-low'] = { q: look(51.05, -0.50, 400, 270, -10), ms: EU_DAY };
SHOTS['eu-fields-meath'] = { q: look(53.50, -6.55, 1500, 300, -14), ms: EU_DAY };                         // hedged fields, Ireland
SHOTS['eu-fields-normandy'] = { q: look(49.00, -0.30, 1500, 250, -14), ms: EU_DAY };                      // the bocage (beyond the 31 m cover)
SHOTS['eu-fields-beauce'] = { q: look(48.35, 1.75, 1500, 200, -14), ms: EU_DAY };                         // big open fields, south-west of Paris
SHOTS['eu-fields-beauce-low'] = { q: look(48.35, 1.75, 400, 200, -10), ms: EU_DAY };
SHOTS['eu-fields-brandenburg'] = { q: look(52.25, 13.25, 1500, 250, -14), ms: EU_DAY };                   // open fields and pines, by Berlin
SHOTS['eu-fields-mancha'] = { q: look(40.15, -3.45, 1500, 180, -14), ms: EU_DAY };                        // dry fields and olives, south of Madrid
SHOTS['eu-fields-alentejo'] = { q: look(38.75, -8.75, 1500, 90, -14), ms: EU_DAY };                       // dry fields and olives, east of Lisbon
SHOTS['eu-fields-alentejo-low'] = { q: look(38.75, -8.75, 400, 90, -10), ms: EU_DAY };
SHOTS['eu-fields-polder-low'] = { q: look(52.33, 4.70, 400, 300, -10), ms: EU_DAY };                      // the polders' strips and ditches
SHOTS['eu-fields-leon'] = { q: 'lat=42.55&lon=-5.55&alt=6000&hdg=180&pitch=-14', ms: EU_DAY };   // (6,000 ft above the sea, about 3,200 ft above the plateau: look()'s height above the ground reads 0 beyond the 250 m data)                         // the northern Meseta: dry (the review's finding: it was hedged)
SHOTS['eu-fields-fl350-spain'] = { q: 'lat=41.6&lon=-3.4&alt=35000&hdg=200&pitch=-12', ms: EU_DAY };      // the meseta's far colour
SHOTS['eu-fields-fl350-ireland'] = { q: 'lat=53.4&lon=-5.6&alt=35000&hdg=270&pitch=-12', ms: EU_DAY };    // Ireland's far colour
// v0.7.1: Airbus's halls at Toulouse (the airport's own buildings), and where Brussels's 01/19 meets 07L/25R's east end.
SHOTS['eu-toulouse-airbus-north'] = { q: look(43.645, 1.385, 1200, 300, -14), ms: EU_DAY };                // the Lagardère plant
SHOTS['eu-toulouse-airbus-west'] = { q: look(43.625, 1.378, 1200, 250, -14), ms: EU_DAY };                 // Saint-Martin-du-Touch and the Clément Ader halls
// v0.7.4 (fix 4, Europe's aurora "North only"): the northern sky by night from 10,000 ft over the brief's seven places
// (full at 56 N and north of it, nothing at 50 N and south of it).
for (const [n, la, lo] of [['edinburgh', 55.95, -3.37], ['copenhagen', 55.62, 12.65], ['manchester', 53.35, -2.28], ['amsterdam', 52.31, 4.76],
  ['london', 51.47, -0.46], ['paris', 49.01, 2.55], ['lisbon', 38.77, -9.13]]) SHOTS[`eu-aurora-${n}`] = { q: `lat=${la}&lon=${lo}&alt=10000&hdg=0&pitch=14`, ms: Date.UTC(2026, 10, 19, 21, 0) };
// v0.7.6 (part 6, East Asia's aurora "Band it": full at 44 N and north of it, nothing at 40 N and south of it): the
// northern sky by night from 10,000 ft over the brief's seven places. Run without &region (East Asia is the default).
for (const [n, la, lo] of [['sapporo', 43.06, 141.35], ['vladivostok', 43.12, 131.90], ['aomori', 40.82, 140.75], ['sendai', 38.27, 140.87],
  ['tokyo', 35.68, 139.77], ['nagoya', 35.17, 136.90], ['seoul', 37.57, 126.98]]) SHOTS[`ea-aurora-${n}`] = { q: `lat=${la}&lon=${lo}&alt=10000&hdg=0&pitch=14`, ms: NIGHT };
GROUPS['ea-aurora-076'] = ['sapporo', 'vladivostok', 'aomori', 'sendai', 'tokyo', 'nagoya', 'seoul'].map((n) => `ea-aurora-${n}`);
// v0.7.4 (fix 1): Brussels's two crossings from close above 01/19: over its north end looking south across 07L/25R, and
// from 300 m past 01's threshold looking north across 07R/25L.
SHOTS['eu-ebbr-cross-north'] = { q: 'rwy=EBBR:19&back=280&eye=14&pitch=-12&hdg=194', ms: EU_DAY };
SHOTS['eu-ebbr-cross-south'] = { q: 'rwy=EBBR:01&back=-300&eye=14&pitch=-12&hdg=14', ms: EU_DAY };
SHOTS['eu-ebbr-19-low'] = { q: 'app=EBBR:19&ft=300&pitch=-8', ms: EU_DAY };
SHOTS['eu-ebbr-25R-low'] = { q: 'app=EBBR:25R&ft=300&pitch=-8', ms: EU_DAY };
GROUPS['eu-fields'] = Object.keys(SHOTS).filter((k) => k.startsWith('eu-fields-')).concat(['eu-1000-polders', 'eu-3000-polders', 'eu-3000-nofine-dijon']);
// A hole in the 31 m cover inside the 250 m data (it is baked only within 100 km of an airport): Dijon has none, and
// Reims lies on its edge, 108 km from Charles de Gaulle. The ground there draws from the 250 m cover.
SHOTS['eu-3000-nofine-dijon'] = { q: look(47.32, 5.04, 3000, 20, -14), ms: EU_DAY };
SHOTS['eu-1000-nofine-dijon'] = { q: look(47.36, 5.10, 1000, 60, -10), ms: EU_DAY };
SHOTS['eu-3000-fine-edge-reims'] = { q: look(49.20, 3.85, 3000, 250, -12), ms: EU_DAY };
SHOTS['eu-10000-fine-edge-reims'] = { q: look(49.20, 3.85, 10000, 250, -20), ms: EU_DAY };
GROUPS['europe-nofine'] = ['eu-3000-nofine-dijon', 'eu-1000-nofine-dijon', 'eu-3000-fine-edge-reims', 'eu-10000-fine-edge-reims'];
// Part 6: Europe's nine real centres from 3,000 ft (and London, Paris and Barcelona by night and from FL350).
const EU_CENTRES = { london: [51.507, -0.10, 80], paris: [48.868, 2.31, 70], frankfurt: [50.111, 8.672, 20], madrid: [40.45, -3.69, 10], zurich: [47.372, 8.54, 330],
  amsterdam: [52.372, 4.893, 20], munich: [48.14, 11.572, 340], barcelona: [41.39, 2.165, 315], rome: [41.90, 12.48, 300] };
for (const [k, [la, lo, h]] of Object.entries(EU_CENTRES)) {
  SHOTS[`eu-centre-${k}-3000-day`] = { q: look(la, lo, 3000, h, -12), ms: EU_DAY };
  SHOTS[`eu-centre-${k}-3000-night`] = { q: look(la, lo, 3000, h, -12), ms: EU_NIGHT };
  SHOTS[`eu-centre-${k}-fl350-day`] = { q: look(la, lo, 35000, h, -38), ms: EU_DAY };
  SHOTS[`eu-centre-${k}-fl350-night`] = { q: look(la, lo, 35000, h, -38), ms: EU_NIGHT };
}
// v0.7.1: nine more centres, each from 3,000 ft by day, and Berlin, Vienna and Lisbon by night.
const EU_CENTRES_071 = { toulouse: [43.598, 1.455, 320], berlin: [52.505, 13.39, 30], milan: [45.455, 9.195, 330], vienna: [48.198, 16.385, 320], brussels: [50.838, 4.365, 330],
  dublin: [53.338, -6.24, 300], lisbon: [38.70, -9.125, 330], copenhagen: [55.668, 12.60, 320], manchester: [53.470, -2.225, 300] };
for (const [k, [la, lo, h]] of Object.entries(EU_CENTRES_071)) {
  SHOTS[`eu-centre-${k}-3000-day`] = { q: look(la, lo, 3000, h, -12), ms: EU_DAY };
  SHOTS[`eu-centre-${k}-3000-night`] = { q: look(la, lo, 3000, h, -12), ms: EU_NIGHT };
}
GROUPS['europe-centres-071'] = Object.keys(EU_CENTRES_071).map((k) => `eu-centre-${k}-3000-day`).concat(['berlin', 'vienna', 'lisbon'].map((k) => `eu-centre-${k}-3000-night`));
// v0.7.2: nine more centres, each from 3,000 ft by day, and Prague, Edinburgh and Cologne by night; Edinburgh with the
// Forth and Geneva with its lake from 3,000 ft (the brief's two views).
const EU_CENTRES_072 = { duesseldorf: [51.212, 6.800, 300], cologne: [50.930, 6.985, 300], prague: [50.078, 14.445, 300], geneva: [46.195, 6.170, 320], nice: [43.690, 7.300, 300],
  edinburgh: [55.940, -3.165, 300], glasgow: [55.852, -4.230, 300], nantes: [47.205, -1.530, 300], santiago: [42.8790, -8.5440, 320] };   // (v0.7.4 part 9: Santiago's was [42.870, -8.525], 2 km south-east of the old town: now the cathedral's)
for (const [k, [la, lo, h]] of Object.entries(EU_CENTRES_072)) {
  SHOTS[`eu-centre-${k}-3000-day`] = { q: look(la, lo, 3000, h, -12), ms: EU_DAY };
  SHOTS[`eu-centre-${k}-3000-night`] = { q: look(la, lo, 3000, h, -12), ms: EU_NIGHT };
}
// (v0.7.4 part 9: Santiago's centre is small: its view from 2.5 km, at -20°, not 4.3 km.)
for (const [tod, ms] of [['day', EU_DAY], ['night', EU_NIGHT]]) SHOTS[`eu-centre-santiago-3000-${tod}`] = { q: look(...EU_CENTRES_072.santiago.slice(0, 2), 3000, 320, -20), ms };
SHOTS['eu-3000-edinburgh-forth'] = { q: look(55.93, -3.20, 3000, 310, -10), ms: EU_DAY };                  // over the city, the Forth and its bridges ahead
SHOTS['eu-3000-edinburgh-forth-night'] = { q: look(55.93, -3.20, 3000, 310, -10), ms: EU_NIGHT };
SHOTS['eu-3000-geneva-lake'] = { q: look(46.17, 6.10, 3000, 40, -10), ms: EU_DAY };                        // the city at the lake's end, the lake and the Alps beyond
SHOTS['eu-3000-geneva-lake-night'] = { q: look(46.17, 6.10, 3000, 40, -10), ms: EU_NIGHT };
SHOTS['eu-fl350-scotland'] = { q: 'lat=55.3&lon=-3.6&alt=35000&hdg=350&pitch=-12', ms: EU_DAY };            // the Central Belt and the Highlands (batch C)
SHOTS['eu-fl350-galicia'] = { q: 'lat=42.2&lon=-8.2&alt=35000&hdg=350&pitch=-12', ms: EU_DAY };             // Galicia's rias (batch C)
SHOTS['eu-fl350-bohemia'] = { q: 'lat=49.4&lon=13.6&alt=35000&hdg=40&pitch=-12', ms: EU_DAY };              // Bohemia to Prague (batch C)
GROUPS['europe-centres-072'] = Object.keys(EU_CENTRES_072).map((k) => `eu-centre-${k}-3000-day`).concat(['prague', 'edinburgh', 'cologne'].map((k) => `eu-centre-${k}-3000-night`),
  ['eu-3000-edinburgh-forth', 'eu-3000-edinburgh-forth-night', 'eu-3000-geneva-lake', 'eu-3000-geneva-lake-night', 'eu-fl350-scotland', 'eu-fl350-galicia', 'eu-fl350-bohemia']);
// v0.7.3: the showpieces' views (the brief's list) and the six centres from 3,000 ft.
SHOTS['eu-lowi-valley-26'] = { q: 'app=LOWI:26&ft=3000&pitch=-6', ms: EU_DAY };                           // the Inn valley from the final to 26, the peaks on both sides
SHOTS['eu-lowi-valley-08'] = { q: 'lat=47.262&lon=11.08&alt=7500&hdg=82&pitch=-9', ms: EU_DAY };                            // and from the west along the valley, towards 08 (08 is circling-only: no final to stand on)
SHOTS['eu-lowi-valley-26-night'] = { q: 'app=LOWI:26&ft=3000&pitch=-6', ms: EU_NIGHT };
SHOTS['eu-lxgb-rock-09'] = { q: 'app=LXGB:09&ft=1500&pitch=-5', ms: EU_DAY };                             // the Rock from the final to 09, over the bay
SHOTS['eu-lxgb-rock-27'] = { q: 'app=LXGB:27&ft=1500&pitch=-5', ms: EU_DAY };                             // and from the final to 27, over the sea east of it
SHOTS['eu-lxgb-rock-09-night'] = { q: 'app=LXGB:09&ft=1500&pitch=-5', ms: EU_NIGHT };
SHOTS['eu-lxgb-africa'] = { q: look(36.20, -5.35, 3000, 180, -5), ms: EU_DAY };                           // from north of the Rock: the Rock, the Strait and Morocco's coast beyond
SHOTS['eu-lxgb-strait-10000'] = { q: 'lat=36.25&lon=-5.45&alt=10000&hdg=190&pitch=-10', ms: EU_DAY };      // the bay, the Rock, the Strait, Jebel Musa and the Rif
SHOTS['eu-lirn-vesuvius-24'] = { q: 'app=LIRN:24&ft=2000&pitch=-4', ms: EU_DAY };                         // Naples's final to 24
SHOTS['eu-lirn-vesuvius-06'] = { q: 'app=LIRN:06&ft=2000&pitch=-4', ms: EU_DAY };                         // and to 06: Vesuvius ahead to the right
SHOTS['eu-3000-naples-vesuvius'] = { q: look(40.86, 14.20, 3000, 105, -8), ms: EU_DAY };                  // from over the bay's north shore: the city, the airport, Vesuvius
SHOTS['eu-3000-venice'] = { q: look(45.405, 12.375, 3000, 320, -14), ms: EU_DAY };                        // Venice on its islands from the south-east, the mainland beyond
SHOTS['eu-3000-venice-night'] = { q: look(45.405, 12.375, 3000, 320, -14), ms: EU_NIGHT };
SHOTS['eu-1500-venice'] = { q: look(45.425, 12.355, 1500, 320, -16), ms: EU_DAY };
const EU_CENTRES_073 = { hamburg: [53.530, 10.020, 320], venice: [45.415, 12.365, 320], marseille: [43.270, 5.395, 340], lyon: [45.735, 4.850, 340], porto: [41.125, -8.595, 330], naples: [40.825, 14.275, 330] };
for (const [k, [la, lo, h]] of Object.entries(EU_CENTRES_073)) {
  SHOTS[`eu-centre-${k}-3000-day`] = { q: look(la, lo, 3000, h, -14), ms: EU_DAY };
  SHOTS[`eu-centre-${k}-3000-night`] = { q: look(la, lo, 3000, h, -14), ms: EU_NIGHT };
}
SHOTS['eu-fl350-strait'] = { q: 'lat=37.3&lon=-5.0&alt=35000&hdg=190&pitch=-12', ms: EU_DAY };              // Andalusia, the Strait and Morocco (batch D)
SHOTS['eu-fl350-naples'] = { q: 'lat=41.9&lon=13.6&alt=35000&hdg=150&pitch=-12', ms: EU_DAY };              // Lazio to the Bay of Naples (batch D)
SHOTS['eu-fl350-porto'] = { q: 'lat=42.6&lon=-8.3&alt=35000&hdg=185&pitch=-12', ms: EU_DAY };               // Galicia's south edge to Porto (batch D: the pale wedges of v0.7.2 should be gone)
GROUPS['europe-showpieces-073'] = ['eu-lowi-valley-26', 'eu-lowi-valley-08', 'eu-lowi-valley-26-night', 'eu-lxgb-rock-09', 'eu-lxgb-rock-27', 'eu-lxgb-rock-09-night', 'eu-lxgb-africa', 'eu-lxgb-strait-10000',
  'eu-lirn-vesuvius-24', 'eu-lirn-vesuvius-06', 'eu-3000-naples-vesuvius', 'eu-3000-venice', 'eu-3000-venice-night', 'eu-1500-venice'];
GROUPS['europe-centres-073'] = Object.keys(EU_CENTRES_073).map((k) => `eu-centre-${k}-3000-day`).concat(['hamburg', 'venice', 'naples'].map((k) => `eu-centre-${k}-3000-night`), ['eu-fl350-strait', 'eu-fl350-naples', 'eu-fl350-porto']);
GROUPS['europe-centres'] = Object.keys(EU_CENTRES).map((k) => `eu-centre-${k}-3000-day`).concat(['london', 'paris', 'barcelona'].map((k) => `eu-centre-${k}-3000-night`));
GROUPS['europe-centres-all'] = Object.keys(SHOTS).filter((n) => n.startsWith('eu-centre-'));
// Part 6: Europe's landmarks close (a ground point, the model's height and the heading to look along, as its
// subagent's notes give them), by day and by night.
const EU_LANDMARKS = { shard: [51.49958, -0.09440, 309.6, 45], westminster: [51.49874, -0.11786, 98.5, 280], eye: [51.50520, -0.12594, 135, 115], stpauls: [51.50958, -0.10077, 111, 20],
  towerbridge: [51.50560, -0.08252, 65, 90], eiffel: [48.86355, 2.28668, 330, 136], arc: [48.86974, 2.29203, 49.54, 26], sacrecoeur: [48.88222, 2.34306, 84, 0], notredame: [48.84884, 2.34767, 96, 20],
  grandearche: [48.89067, 2.24216, 110, 296], commerzbank: [50.10577, 8.67126, 258.7, 20], messeturm: [50.10646, 8.65278, 256.5, 0], europaturm: [50.12770, 8.65472, 337.5, 0],
  cepsa: [40.47556, -3.69511, 248.3, 90], cristal: [40.47806, -3.69457, 249, 90], caleido: [40.47450, -3.69400, 181, 90], kio: [40.46190, -3.68778, 114, 0],
  grossmunster: [47.37014, 8.53736, 64, 90], primetower: [47.38151, 8.51720, 126, 0], olympiaturm: [48.16790, 11.55361, 291, 0], frauenkirche: [48.13861, 11.56716, 98.5, 90],
  sagrada: [41.40051, 2.17010, 172.5, 45], glories: [41.40029, 2.18543, 144.4, 45], collserola: [41.41264, 2.12028, 288.4, 315], stpeters: [41.90222, 12.45984, 136.6, 270], colosseum: [41.88608, 12.49014, 48, 20] };
for (const [k, [la, lo, H, h]] of Object.entries(EU_LANDMARKS)) {
  for (const [tod, ms] of [['day', EU_DAY], ['night', EU_NIGHT]]) SHOTS[`eu-landmark-${k}-${tod}`] = { q: near(la, lo, H, h), ms };
}
// v0.7.1: fifteen more (the landmarks' subagent's camera points), by day and by night, and each from above by day.
const EU_LANDMARKS_071 = { fernsehturm: [52.51150, 13.40386, 368, 20], brandenburg: [52.51630, 13.38657, 26, 270], stephansdom: [48.20343, 16.37023, 136.7, 20], donauturm: [48.23320, 16.41083, 252, 0],
  riesenrad: [48.21935, 16.38894, 64.75, 120], duomo: [45.46070, 9.18550, 108.5, 50], ponte25: [38.68613, -9.19378, 190, 77], cristorei: [38.67321, -9.17134, 110, 0], vascodagama: [38.78731, -9.06857, 150, 213],
  oresund: [55.56610, 12.81744, 204, 20], torso: [55.60826, 12.97284, 190, 20], poolbeg: [53.33400, -6.18982, 207.8, 0], palaisjustice: [50.83160, 4.34875, 116, 20], lovell: [53.23110, -2.30840, 89, 0],
  rocket: [43.58314, 1.49843, 53, 315] };
for (const [k, [la, lo, H, h]] of Object.entries(EU_LANDMARKS_071)) {
  for (const [tod, ms] of [['day', EU_DAY], ['night', EU_NIGHT]]) SHOTS[`eu-landmark-${k}-${tod}`] = { q: near(la, lo, H, h), ms };
  SHOTS[`eu-landmark-${k}-above-day`] = { q: look(la, lo, 1300, h, -28), ms: EU_DAY };
}
// v0.7.4 part 9, item 5: three of these points were the camera's, given to near() as the landmark's ("Found while building
// v0.7.1"): the Brandenburg Gate's, the Riesenrad's and the rocket's. Their views now look at the landmark itself (landmarks.js's
// position) at half its height, from D m off along the table's own line of sight (the Gate: from due east, over Unter den
// Linden's axis), the eye hM above the ground there; their views from above look down on the landmark, not on the camera's point.
const P9_AIM = { brandenburg: [52.5163, 13.3777, 60, 230, 90], riesenrad: [48.21665, 16.39595, 55, 260, null], rocket: [43.58696, 1.49316, 35, 220, null] };
for (const [k, [la, lo, hM, D, from]] of Object.entries(P9_AIM)) {
  const [cla, clo, H] = EU_LANDMARKS_071[k];
  const [px, py] = toMap(cla, clo), [tx, ty] = toMap(la, lo);
  const b = from === null ? Math.atan2(px - tx, py - ty) : from * DEG;   // from the landmark towards the camera
  const cx = tx + D * Math.sin(b), cy = ty + D * Math.cos(b);
  const hdg = ((Math.atan2(tx - cx, ty - cy) / DEG) + 360) % 360, pitch = Math.atan2(0.5 * H - hM, D) / DEG;
  const q = `x=${cx.toFixed(1)}&y=${cy.toFixed(1)}&agl=${Math.round(hM / FT)}&hdg=${hdg.toFixed(1)}&pitch=${pitch.toFixed(2)}&aglAt=${cx.toFixed(1)},${cy.toFixed(1)}`;
  for (const [tod, ms] of [['day', EU_DAY], ['night', EU_NIGHT]]) SHOTS[`eu-landmark-${k}-${tod}`] = { q, ms };
  SHOTS[`eu-landmark-${k}-above-day`] = { q: look(la, lo, 1300, Math.round(hdg), -28), ms: EU_DAY };
}
GROUPS['p9-aim'] = Object.keys(P9_AIM).flatMap((k) => [`eu-landmark-${k}-day`, `eu-landmark-${k}-above-day`]).concat(['eu-centre-santiago-3000-day']);
SHOTS['eu-landmark-brandenburg-close-day'] = { q: look(52.5163, 13.3822, 450, 270, -14), ms: EU_DAY };   // from over Unter den Linden, 300 m east of the gate (the level view sits on a roof)
GROUPS['europe-landmarks-071'] = Object.keys(EU_LANDMARKS_071).flatMap((k) => [`eu-landmark-${k}-day`, `eu-landmark-${k}-above-day`]).concat(['fernsehturm', 'ponte25', 'oresund', 'riesenrad', 'poolbeg'].map((k) => `eu-landmark-${k}-night`));
// v0.7.2: ten more, each from the camera point its subagent gave ([lat, lon, height above the ground in m, heading]: a
// point 800 to 1,500 m off with a clear line to the thing, over water, a park or a river), by day and by night.
// (v0.7.1's table above gave near() the camera's point where it takes the landmark's: three of its views were poor for it.)
const EU_LANDMARKS_072 = { koelnerdom: [50.94050, 6.97200, 60, 276], rheinturm: [51.21850, 6.74500, 80, 94], zizkov: [50.08900, 14.45100, 60, 178], stvitus: [50.08950, 14.41400, 80, 279],
  jetdeau: [46.21280, 6.14880, 40, 138], forthbridge: [56.00040, -3.36500, 110, 270], forthroad: [55.99050, -3.39500, 80, 336], queensferry: [56.00400, -3.43500, 100, 99],
  edinburghcastle: [55.95450, -3.19250, 60, 218], santiago: [42.87550, -8.55250, 60, 49] };
for (const [k, [la, lo, hM, h]] of Object.entries(EU_LANDMARKS_072)) {
  // (the camera AT the point: look() stands back from its point by the height over tan(-pitch), which with a pitch above
  // the horizon puts the camera a kilometre past it: the first set of these, l1, was taken from beyond each landmark)
  const [cx, cy] = toMap(la, lo), q = `x=${cx.toFixed(1)}&y=${cy.toFixed(1)}&agl=${Math.round(hM / 0.3048)}&hdg=${h}&pitch=2&aglAt=${cx.toFixed(1)},${cy.toFixed(1)}`;
  for (const [tod, ms] of [['day', EU_DAY], ['night', EU_NIGHT]]) SHOTS[`eu-landmark-${k}-${tod}`] = { q, ms };
}
SHOTS['eu-forth-bridges-3000'] = { q: look(55.975, -3.33, 3000, 300, -14), ms: EU_DAY };                    // the three bridges together, from over the south shore
SHOTS['eu-lkpr-crossing'] = { q: look(50.1068, 14.2478, 500, 40, -22), ms: EU_DAY };                         // Prague: 12's end where 06/24 crosses it (CROSSING_LEVEL), from the south-west
SHOTS['eu-lkpr-crossing-12'] = { q: look(50.1068, 14.2478, 250, 127, -14), ms: EU_DAY };                    // and along 12/30 from before 12's end
GROUPS['europe-landmarks-072'] = Object.keys(EU_LANDMARKS_072).flatMap((k) => [`eu-landmark-${k}-day`]).concat(['koelnerdom', 'jetdeau', 'forthbridge', 'queensferry', 'edinburghcastle', 'zizkov'].map((k) => `eu-landmark-${k}-night`), ['eu-forth-bridges-3000', 'eu-lkpr-crossing', 'eu-lkpr-crossing-12']);
// v0.7.3: eight more, each from its subagent's camera point (at the point, as v0.7.2's), by day and by night.
const EU_LANDMARKS_073 = { elbphil: [53.538829, 9.968091, 60, 75], hht: [53.555267, 9.983402, 120, 330], campanile: [45.425313, 12.335684, 60, 15], ndg: [43.294851, 5.372292, 120, 185],
  fourviere: [45.762499, 4.835391, 200, 270], domluis: [41.138611, -8.621161, 80, 82], bergisel: [47.258783, 11.399170, 120, 180] };
for (const [k, [la, lo, hM, h]] of Object.entries(EU_LANDMARKS_073)) {
  const [cx, cy] = toMap(la, lo), q = `x=${cx.toFixed(1)}&y=${cy.toFixed(1)}&agl=${Math.round(hM / 0.3048)}&hdg=${h}&pitch=${k === 'fourviere' ? -4 : k === 'ndg' ? -2 : 2}&aglAt=${cx.toFixed(1)},${cy.toFixed(1)}`;
  for (const [tod, ms] of [['day', EU_DAY], ['night', EU_NIGHT]]) SHOTS[`eu-landmark-${k}-${tod}`] = { q, ms };
}
GROUPS['europe-landmarks-073'] = Object.keys(EU_LANDMARKS_073).map((k) => `eu-landmark-${k}-day`).concat(['elbphil', 'campanile', 'ndg', 'domluis'].map((k) => `eu-landmark-${k}-night`));
// The low landmarks from above (in a level view the centre's blocks hide them, as the Sapporo TV Tower was hidden): the
// camera 1,300 ft over the landmark's ground, looking down at it along its heading.
for (const k of ['arc', 'colosseum', 'westminster', 'towerbridge', 'notredame', 'stpauls', 'grossmunster', 'primetower', 'sacrecoeur', 'frauenkirche']) {
  const [la, lo, , h] = EU_LANDMARKS[k];
  SHOTS[`eu-landmark-${k}-above-day`] = { q: look(la, lo, 1300, h, -28), ms: EU_DAY };
  SHOTS[`eu-landmark-${k}-above-night`] = { q: look(la, lo, 1300, h, -28), ms: EU_NIGHT };
}
SHOTS['eu-fl350-alps-night'] = { q: SHOTS['eu-fl350-alps'].q, ms: EU_NIGHT };
SHOTS['eu-3000-alps-zurich-night'] = { q: SHOTS['eu-3000-alps-zurich'].q, ms: EU_NIGHT };
// Schiphol's patch at its deepest (GLO-30's -19.5 m over about 0.6 km2 at 52.3126 N 4.9448 E, 11 km east of the field,
// where a stadium stands: radar noise at a big building, not ground). Looked at before Schiphol was listed.
SHOTS['eu-eham-deep'] = { q: look(52.3126, 4.9448, 1500, 0, -28), ms: EU_DAY };
SHOTS['eu-eham-deep-low'] = { q: look(52.3126, 4.9448, 500, 90, -12), ms: EU_DAY };
// A town by night, for the church without lit floors (cities.js's fourth splice).
SHOTS['eu-3000-nofine-dijon-night'] = { q: SHOTS['eu-3000-nofine-dijon'].q, ms: EU_NIGHT };
SHOTS['eu-1000-nofine-dijon-night'] = { q: SHOTS['eu-1000-nofine-dijon'].q, ms: EU_NIGHT };
// The definition of done's pictures still to take in the morning: the low landmarks from above; London and Paris from
// FL350 by day and night; the Alps by night from FL350 and from 3,000 ft.
GROUPS['europe-morning'] = ['arc', 'colosseum', 'westminster', 'towerbridge', 'notredame', 'stpauls', 'grossmunster', 'primetower', 'sacrecoeur', 'frauenkirche'].map((k) => `eu-landmark-${k}-above-day`)
  .concat(['westminster', 'colosseum', 'towerbridge'].map((k) => `eu-landmark-${k}-above-night`),
    ['eu-centre-london-fl350-day', 'eu-centre-london-fl350-night', 'eu-centre-paris-fl350-day', 'eu-centre-paris-fl350-night', 'eu-fl350-alps-night', 'eu-3000-alps-zurich-night']);
GROUPS['europe-landmarks'] = Object.keys(EU_LANDMARKS).map((k) => `eu-landmark-${k}-day`).concat(['shard', 'westminster', 'eye', 'eiffel', 'europaturm', 'cristal', 'sagrada', 'stpeters'].map((k) => `eu-landmark-${k}-night`));
GROUPS['europe-flight'] = ['eu-fl350-london-south', 'eu-fl350-biscay-madrid', 'eu-3000-london', 'eu-3000-alps-zurich'];
GROUPS.europe = Object.keys(SHOTS).filter((n) => n.startsWith('eu-') && !n.includes('fine') && !n.includes('centre') && !n.includes('landmark'));
// v0.7.4 part 9 (after GROUPS.europe, so that group stays as it was). Item 1: where the 250 m data's edge (fineOutline())
// meets the 1 km level in hills, the points on the seam with the largest step (/tmp probe over every covered tile's
// open side), from FL350 and 10,000 ft, by day. Item 2: towns with WorldCover's bare ground. Each region's shots mean
// something only in that region's frame (FS_REGION), as above.
const P9_EDGES = { 'eu-edge-cantabria': [43.154, -4.838, 180], 'eu-edge-connemara': [53.477, -9.578, 270], 'eu-edge-tatra': [49.529, 19.199, 180], 'eu-edge-nevada': [37.129, -3.179, 90],
  'ea-edge-taihang': [41.132, 116.272, 0], 'ea-edge-anhui': [29.952, 118.072, 270], 'ea-edge-primorye': [43.619, 133.591, 90], 'ea-edge-hokkaido': [43.926, 144.977, 0] };
for (const [k, [la, lo, h]] of Object.entries(P9_EDGES)) {
  const ms = k.startsWith('eu-') ? EU_DAY : DAY;
  SHOTS[`${k}-fl350`] = { q: look(la, lo, 35000, h, -12), ms };
  SHOTS[`${k}-10000`] = { q: look(la, lo, 10000, h, -20), ms };
}
SHOTS['eu-bare-lyon-3000'] = { q: look(45.735, 4.850, 3000, 340, -14), ms: EU_DAY };        // the v0.7.3 centre view's
SHOTS['ea-bare-nakdong-500'] = { q: look(35.13, 128.90, 500, 200, -18), ms: DAY };          // v0.6.1's bare-nakdong-500
SHOTS['ea-bare-nakdong-1500'] = { q: look(35.13, 128.90, 1500, 200, -20), ms: DAY };
GROUPS['p9-edge-eu'] = Object.keys(P9_EDGES).filter((k) => k.startsWith('eu-')).flatMap((k) => [`${k}-fl350`, `${k}-10000`]);
GROUPS['p9-edge-ea'] = Object.keys(P9_EDGES).filter((k) => k.startsWith('ea-')).flatMap((k) => [`${k}-fl350`, `${k}-10000`]);
GROUPS['p9-bare-eu'] = ['eu-bare-lyon-3000'];
GROUPS['p9-bare-ea'] = ['ea-bare-nakdong-500', 'ea-bare-nakdong-1500'];
// Item 4 (the patches subagent): Venice's lagoon at v0.7.3's LAND_FLOOR box's edges, where the water stepped by up to 3 m
// (tests/v074-venice-floor.test.mjs's lines): the west edge from 1,500 ft and 700 ft looking along its line, the north
// edge from 1,000 ft. With the old city from 1,500 ft and 3,000 ft (v0.7.3's views) in group p9-venice.
SHOTS['eu-venice-edge-west-1500'] = { q: look(45.4255, 12.2679, 1500, 90, -18), ms: EU_DAY };
SHOTS['eu-venice-edge-west-700'] = { q: look(45.4255, 12.2679, 700, 90, -12), ms: EU_DAY };
SHOTS['eu-venice-edge-north-1000'] = { q: look(45.4681, 12.3550, 1000, 180, -15), ms: EU_DAY };
GROUPS['p9-venice'] = ['eu-1500-venice', 'eu-3000-venice', 'eu-centre-venice-3000-day', 'eu-venice-edge-west-1500', 'eu-venice-edge-west-700', 'eu-venice-edge-north-1000'];
// Item 6 (look2: v0.7.7's landmarks). The seven low landmarks from above, as the Sapporo TV Tower's -high and P9_AIM's: the
// camera D m off the landmark (landmarks.js's point) on the side of its level view's camera point (EU_LANDMARKS), hM above
// the ground there, looking down at 0.4 of its height, by day. Tower Bridge (a bridge with v0.7.4's LANDMARKS77) from the
// river's level 160 m off, from 1,000 ft and from above, by day and by night; Madrid's four towers by night from the
// west and the east; three villages with a church from 500 ft, looking at the nave's cell (found on the CPU from rural.js's
// EU_PLACE hashes and the 31 m cover: a nave and a tower cell both built-up, a village round them): Hampshire (Britain's
// mix), the Brie east of Paris (France's, north of 46 N: slate; the Oise's point stood in a town's blocks) and Lazio near Viterbo (the south's: a low tiled cap).
const P9_LOW = { arc: [48.873778, 2.295028, 49.54, 250, 150], colosseum: [41.8903, 12.4922, 48, 260, 150], westminster: [51.49952, -0.12497, 98.5, 300, 190],
  towerbridge: [51.5056, -0.0753, 65, 280, 160], notredame: [48.85306, 2.35, 96, 280, 180], stpauls: [51.5138, -0.0983, 111, 300, 190], grossmunster: [47.37014, 8.54399, 64, 250, 150] };
const aimAt = (la, lo, H, D, hM, fromLa, fromLo, frac = 0.4) => {
  const [tx, ty] = toMap(la, lo), [px, py] = toMap(fromLa, fromLo), b = Math.atan2(px - tx, py - ty);
  const cx = tx + D * Math.sin(b), cy = ty + D * Math.cos(b);
  const hdg = ((Math.atan2(tx - cx, ty - cy) / DEG) + 360) % 360, pitch = Math.atan2(frac * H - hM, D) / DEG;
  return `x=${cx.toFixed(1)}&y=${cy.toFixed(1)}&agl=${Math.round(hM / FT)}&hdg=${hdg.toFixed(1)}&pitch=${pitch.toFixed(2)}&aglAt=${cx.toFixed(1)},${cy.toFixed(1)}`;
};
// (the Arc from down the Champs-Élysées, on its axis, so the great arch shows: its level view's point is side on)
const P9_FROM = { arc: [48.8718, 2.3012] };
for (const [k, [la, lo, H, D, hM]] of Object.entries(P9_LOW)) { const [fla, flo] = P9_FROM[k] || EU_LANDMARKS[k]; SHOTS[`eu-landmark-${k}-p9above-day`] = { q: aimAt(la, lo, H, D, hM, fla, flo), ms: EU_DAY }; }
SHOTS['eu-landmark-towerbridge-p9above-night'] = { q: SHOTS['eu-landmark-towerbridge-p9above-day'].q, ms: EU_NIGHT };
for (const [tod, ms] of [['day', EU_DAY], ['night', EU_NIGHT]]) {
  SHOTS[`eu-towerbridge-river-${tod}`] = { q: aimAt(51.5056, -0.0753, 65, 160, 10, 51.50515, -0.07747, 0.4), ms };   // (160 m off to the west-south-west, over the water the 250 m field holds there: farther off, upstream or downstream, the camera stood in the blocks the centres put in the river)
  SHOTS[`eu-towerbridge-1000-${tod}`] = { q: look(51.5056, -0.0753, 1000, 60, -14), ms };
}
SHOTS['eu-madrid-towers-west-night'] = { q: aimAt(40.4772, -3.6875, 249, 900, 120, 40.4772, -3.70, 0.5), ms: EU_NIGHT };
SHOTS['eu-madrid-towers-east-night'] = { q: aimAt(40.4772, -3.6875, 249, 900, 120, 40.4772, -3.67, 0.5), ms: EU_NIGHT };
SHOTS['eu-madrid-towers-west-day'] = { q: SHOTS['eu-madrid-towers-west-night'].q, ms: EU_DAY };   // (Torre Cepsa's day look, unchanged by its night fix)
const P9_VILLAGES = { 'gb-hampshire': [51.25713, -1.06788, 20], 'fr-brie': [48.94976, 2.74461, 200], 'it-lazio': [42.43769, 12.13596, 300] };
for (const [k, [la, lo, h]] of Object.entries(P9_VILLAGES)) SHOTS[`eu-village-${k}-500`] = { q: look(la, lo, 500, h, -24), ms: EU_DAY };
GROUPS['p9-landmarks77'] = Object.keys(P9_LOW).map((k) => `eu-landmark-${k}-p9above-day`).concat(['eu-landmark-towerbridge-p9above-night',
  'eu-towerbridge-river-day', 'eu-towerbridge-river-night', 'eu-towerbridge-1000-day', 'eu-towerbridge-1000-night', 'eu-madrid-towers-west-night', 'eu-madrid-towers-east-night'],
  Object.keys(P9_VILLAGES).map((k) => `eu-village-${k}-500`));
// Item 6 (look1: v0.7.7's terminals at night and grass through the aprons). Points in each region's own map metres
// (from the airports' files), so these mean something only with that region's page (FS_REGION and --q '&region=europe'
// for Europe's, as above). p9n: a terminal from the apron (the camera 300 m out from a gate's jet-bridge root along the
// bridge, 200 m at Heathrow's T5A, where T5B stands 300 m off, 150 m at Frankfurt; 10 m up, looking at the wall) and from 1,000 ft (the
// wall 1,222 m ahead at -14°), by night; the apron views by day too (by day nothing should change). p9g: the aprons from
// 700 ft at -35° by day, over the longest slivers of grass found between the pavement's pieces (/tmp/flight-sim/v074/look1).
const lookXY = (tx, ty, aglFt, hdg, pitch) => {
  const d = (aglFt * FT) / Math.tan(-pitch * DEG), x = tx - d * Math.sin(hdg * DEG), y = ty - d * Math.cos(hdg * DEG);
  return `x=${x.toFixed(1)}&y=${y.toFixed(1)}&agl=${aglFt}&hdg=${hdg}&pitch=${pitch}&aglAt=${tx.toFixed(1)},${ty.toFixed(1)}`;
};
const P9_TERM = { rksi: [-92776.9, 161330.5, 158.9, -92884.8, 161610.4, 'ea'], rjtt: [1109721.5, 19359.7, 323.1, 1109901.7, 19119.8, 'ea'],
  egll: [-310037.8, 502548.5, 279.0, -309840.2, 502517.2, 'eu'], eddf: [324758.2, 345605.2, 114.4, 324621.6, 345667.2, 'eu'] };   // (Frankfurt's 150 m: at 300 m a 16 m terminal block stood in front)
for (const [k, [rx, ry, hdg, ax, ay, reg]] of Object.entries(P9_TERM)) {
  const [day, night] = reg === 'eu' ? [EU_DAY, EU_NIGHT] : [DAY, NIGHT];
  const apron = `x=${ax}&y=${ay}&agl=33&hdg=${hdg}&pitch=2&aglAt=${ax},${ay}`;
  SHOTS[`p9n-${k}-apron-night`] = { q: apron, ms: night };
  SHOTS[`p9n-${k}-apron-day`] = { q: apron, ms: day };
  SHOTS[`p9n-${k}-1000-night`] = { q: lookXY(rx, ry, 1000, hdg, -14), ms: night };
}
const P9_GRASS = { lemd: [-639030, -689800, 'eu'], egkk: [-290008, 466830, 'eu'], 'egkk-south': [-289764, 466304, 'eu'], egll: [-308401, 502466, 'eu'], eddf: [324594, 345425, 'eu'],
  rksi: [-94895, 163275, 'ea'], rjtt: [1110640, 17783, 'ea'] };
for (const [k, [tx, ty, reg]] of Object.entries(P9_GRASS)) SHOTS[`p9g-${k}-700`] = { q: lookXY(tx, ty, 700, 0, -35), ms: reg === 'eu' ? EU_DAY : DAY };
// The shimmer check: two of these views again with the camera 3 m further along its line of sight.
const along3 = (q) => {
  const p = new URLSearchParams(q), h = +p.get('hdg') * DEG, pt = +p.get('pitch') * DEG, hz = 3 * Math.cos(pt);
  p.set('x', (+p.get('x') + hz * Math.sin(h)).toFixed(2)); p.set('y', (+p.get('y') + hz * Math.cos(h)).toFixed(2));
  p.set('agl', (+p.get('agl') + (3 * Math.sin(pt)) / FT).toFixed(2));
  return decodeURIComponent(p.toString());
};
SHOTS['p9n-rksi-1000-night-m3'] = { q: along3(SHOTS['p9n-rksi-1000-night'].q), ms: NIGHT };
SHOTS['p9n-egll-apron-night-m3'] = { q: along3(SHOTS['p9n-egll-apron-night'].q), ms: EU_NIGHT };
GROUPS['p9n-ea'] = ['rksi', 'rjtt'].flatMap((k) => [`p9n-${k}-apron-night`, `p9n-${k}-1000-night`, `p9n-${k}-apron-day`]).concat(['RJTT-final-night', 'ZSPD-final-night']);
GROUPS['p9n-eu'] = ['egll', 'eddf'].flatMap((k) => [`p9n-${k}-apron-night`, `p9n-${k}-1000-night`, `p9n-${k}-apron-day`]).concat(['EGLL-final-night']);
// v0.7.5. The military sides of the three airports shared with air bases (Shane: "Empty": shelters, hangars and bare
// ramps, no parked aircraft there): each from above (2,500 ft at -35 deg, looking from the civil apron across the
// field) and from the civil apron (40 ft up, level). [civil stands' centre x, y; the runways' middle x, y; the heading
// from the one to the other], from the airports' files.
const MIL075 = { rktu: [-186.6, 80083.3, -63.9, 79439.0, 169.2], rjnk: [797946.6, 80644.3, 797368.1, 79703.1, 211.6], rkjk: [-79723.8, -7869.3, -79731.6, -10309.9, 180.2] };
for (const [k, [cx, cy, mx, my, hdg]] of Object.entries(MIL075)) {
  SHOTS[`mil-${k}-above`] = { q: lookXY(mx, my, 2500, hdg, -35), ms: DAY };
  SHOTS[`mil-${k}-apron`] = { q: `x=${cx}&y=${cy}&agl=40&hdg=${hdg}&pitch=-3&aglAt=${cx},${cy}`, ms: DAY };
}
GROUPS['mil-075'] = Object.keys(MIL075).flatMap((k) => [`mil-${k}-above`, `mil-${k}-apron`]);
// v0.7.6, part 3: the six bases' military sides (Shane: "Empty": shelters, hangars and bare ramps, no parked aircraft):
// each from above (2,500 ft at -35 deg, looking from the longest runway's middle towards the shelters, or the ramp
// spots where there are none) and from that runway's middle (40 ft up, level). [the runway's middle x, y; the
// shelters' or the ramp's x, y; the heading from the one to the other], from the airports' files. Run with &region=europe.
const MIL076 = { etar: [259151.8, 274430.8, 257423.6, 273397.9, 239.1], egqs: [-441890.3, 1209807.1, -442077.1, 1210043.8, 321.7],
  egul: [-233154.4, 602688.2, -232488.8, 602243.6, 123.7], egva: [-398229.5, 531795.9, -396888.1, 532138.7, 75.7],
  lezg: [-419280.8, -574202.5, -418592.3, -575130.2, 143.4], lert: [-928304.6, -1084621.9, -928799.8, -1084844.5, 245.8] };
for (const [k, [cx, cy, tx, ty, hdg]] of Object.entries(MIL076)) {
  SHOTS[`mil-${k}-above`] = { q: lookXY(tx, ty, 2500, hdg, -35), ms: EU_DAY };
  SHOTS[`mil-${k}-runway`] = { q: `x=${cx}&y=${cy}&agl=40&hdg=${hdg}&pitch=-3&aglAt=${cx},${cy}`, ms: EU_DAY };
}
GROUPS['mil-076'] = Object.keys(MIL076).flatMap((k) => [`mil-${k}-above`, `mil-${k}-runway`]);
// Zaragoza's civil apron and terminal (its parked airliners), from 600 ft looking north-north-east at the stands' middle.
SHOTS['lezg-civil-apron'] = { q: lookXY(-414750, -575560, 600, 20, -28), ms: EU_DAY };
SHOTS['lezg-civil-apron-night'] = { q: lookXY(-414750, -575560, 600, 20, -28), ms: EU_NIGHT };
// v0.7.6: batch E's new ground: the Moray coast with Lossiemouth from 10,000 ft (looking east along the firth's south
// shore), Caithness and Orkney from FL350, the Bay of Cádiz with Rota from 10,000 ft, Devon from FL350.
SHOTS['eu-10000-moray'] = { q: 'lat=57.62&lon=-4.05&alt=10000&hdg=85&pitch=-12', ms: EU_DAY };
SHOTS['eu-fl350-orkney'] = { q: 'lat=57.9&lon=-3.6&alt=35000&hdg=10&pitch=-12', ms: EU_DAY };
SHOTS['eu-10000-cadiz'] = { q: 'lat=36.75&lon=-6.45&alt=10000&hdg=150&pitch=-12', ms: EU_DAY };
SHOTS['eu-fl350-devon'] = { q: 'lat=51.7&lon=-3.0&alt=35000&hdg=230&pitch=-12', ms: EU_DAY };
GROUPS['europe-batch-e-076'] = ['eu-10000-moray', 'eu-fl350-orkney', 'eu-10000-cadiz', 'eu-fl350-devon'];
// v0.7.6, part 7: a gate at each of the four airports whose jet bridges and stop bars are laid out for the nose on the
// stand point (apron-geom.js gateFit()): from 45 m up, 95 m behind and 55 m right of a bridged gate with bridged
// neighbours, looking at it. [the camera's x, y; its heading; the stand]. With &gatefit=0 the same view is v0.7.5's.
const GATE076 = { rjgg: [849815.3, -87256.8, 44.5, '73'], rjoo: [725746.8, -105162, 297.6, '5'], rjoa: [497567, -159425.9, 328.1, '3'], rktu: [-190.1, 79957.4, 298.7, '5'] };
for (const [k, [cx, cy, hdg]] of Object.entries(GATE076)) {
  SHOTS[`gate-${k}`] = { q: `x=${cx}&y=${cy}&agl=45&hdg=${hdg}&pitch=-20&aglAt=${cx},${cy}`, ms: DAY };
  SHOTS[`gate-${k}-night`] = { q: `x=${cx}&y=${cy}&agl=45&hdg=${hdg}&pitch=-20&aglAt=${cx},${cy}`, ms: NIGHT };
}
GROUPS['gates-076'] = Object.keys(GATE076).map((k) => `gate-${k}`).concat(['gate-rjgg-night']);
// v0.7.8 lead, part 1: the same four gates from beside the nose, so that the stop bar, the lead-in line's end and the
// bridge's cab show (the pictures-only review of v0.7.6: "the gate pairs' camera too far"). GATE076's camera stands 95 m
// behind and 55 m right of the stand point looking at it, so the point is 110 m along its view and the stand's heading
// 30 degrees right of it; this camera is 34 m to the right of the nose, 5 m behind it and 9 m up, looking across at it.
// With &gates78=0 the same view is v0.7.7's. (The player's own aircraft at a gate: tests/browser-v078-gates.mjs.)
for (const [k, [cx, cy, hdg]] of Object.entries(GATE076)) {
  const sx = cx + 109.8 * Math.sin(hdg * DEG), sy = cy + 109.8 * Math.cos(hdg * DEG), hs = (hdg + 30.07) * DEG;
  const x = (sx + 34 * Math.cos(hs) - 5 * Math.sin(hs)).toFixed(1), y = (sy - 34 * Math.sin(hs) - 5 * Math.cos(hs)).toFixed(1);
  SHOTS[`gate78-${k}`] = { q: `x=${x}&y=${y}&agl=9&hdg=${((hdg + 30.07 + 270) % 360).toFixed(1)}&pitch=-13&aglAt=${x},${y}`, ms: DAY };
}
GROUPS['gates-078'] = Object.keys(GATE076).map((k) => `gate78-${k}`);
// v0.7.8 lead (--q '&region=europe'): Kaiserslautern's centre from 3,000 ft, from the south over the Betzenberg looking
// north across the station to the old town, and from the west as from Ramstein's side.
SHOTS['kl78-south-3000'] = { q: look(49.418, 7.772, 3000, 0, -14), ms: EU_DAY };
SHOTS['kl78-west-3000'] = { q: look(49.444, 7.725, 3000, 90, -14), ms: EU_DAY };
GROUPS['kl-078'] = ['kl78-south-3000', 'kl78-west-3000'];
// v0.7.5, part 7: the parked aircraft whose tails stood over a taxiway behind (traffic-layout.js tailOverLine()), from
// 500 ft at -50 deg, looking along each stand's heading: Naples's 45 (the finding) and Vienna's A55 in Europe's page,
// Narita's 431 and Gimpo's 914 in East Asia's. Taken with and without `&tailfit=0` (--q), as before and after.
const PARKED075 = { 'eu-lirn-45': [861234.9, -618923.3, 305.6, 'eu'], 'eu-loww-a55': [921708.7, 197787.9, 286.8, 'eu'], 'ea-rjaa-431': [1161692.5, 50385.1, 119.3, 'ea'], 'ea-rkss-914': [-62939.6, 172693.2, 225.5, 'ea'] };
for (const [k, [x, y, hdg, reg]] of Object.entries(PARKED075)) SHOTS[`parked-${k}`] = { q: lookXY(x - 25 * Math.sin(hdg * DEG), y - 25 * Math.cos(hdg * DEG), 500, hdg, -50), ms: reg === 'eu' ? EU_DAY : DAY };
GROUPS['parked-075-eu'] = Object.keys(PARKED075).filter((k) => k.startsWith('eu-')).map((k) => `parked-${k}`);
GROUPS['parked-075-ea'] = Object.keys(PARKED075).filter((k) => k.startsWith('ea-')).map((k) => `parked-${k}`);
GROUPS['p9g-eu'] = Object.keys(P9_GRASS).filter((k) => P9_GRASS[k][2] === 'eu').map((k) => `p9g-${k}-700`);
GROUPS['p9g-ea'] = Object.keys(P9_GRASS).filter((k) => P9_GRASS[k][2] === 'ea').map((k) => `p9g-${k}-700`);
// v0.7.5 part 6 (--region --cities): Nagoya's and Hiroshima's centres from 3,000 ft by day and by night; the five
// landmarks level (D m off, the eye hM above the ground there, looking at half the height) and from above (aimAt's,
// 250 m off and 150 m up; the torii's 200 m off and 100 m up), from the side of a clear line [lat, lon of a point that
// way]: Nagoya Castle from Meijo Park to the north, the TV tower from down Hisaya-odori to the south, the torii from the
// sea to the north-west (the shrine behind it), the Dome from the Peace Park across the river to the south-west, Osaka
// Castle from the Nishinomaru garden to the south-west; the castles and the tower by night too. Itami's 32L final at
// 4 nm and 1,500 ft looking along it (the threshold from OurAirports, 34.7722 N 135.4520 E, 315 true), a point of
// its own (RJOO's file comes with this version's airports).
const CITY075 = { nagoya: [35.176, 136.895, 340], hiroshima: [34.396, 132.462, 20] };
for (const [k, [la, lo, h]] of Object.entries(CITY075)) {
  for (const [tod, ms] of [['day', DAY], ['night', NIGHT]]) SHOTS[`cities-${k}-3000-${tod}`] = { q: look(la, lo, 3000, h, -12), ms };
}
const LANDMARK075 = { // id: [lat, lon, H, from lat, from lon, level D, level hM]
  nagoyacastle: [35.185582, 136.899086, 55.6, 35.1905, 136.8988, 420, 45], nagoyatv: [35.172298, 136.90834, 180, 35.1650, 136.9081, 520, 70],
  torii: [34.297297, 132.318135, 16.6, 34.2995, 132.3158, 130, 8], abombdome: [34.395468, 132.45347, 25, 34.3935, 132.4518, 260, 38],
  osakacastle: [34.68728, 135.525843, 55, 34.6850, 135.5228, 420, 45] };
for (const [k, [la, lo, H, fla, flo, D, hM]] of Object.entries(LANDMARK075)) {
  for (const [tod, ms] of [['day', DAY], ['night', NIGHT]]) SHOTS[`landmark-${k}-${tod}`] = { q: aimAt(la, lo, H, D, hM, fla, flo, 0.5), ms };
  SHOTS[`landmark-${k}-above-day`] = { q: aimAt(la, lo, H, k === 'torii' ? 200 : 250, k === 'torii' ? 100 : 150, fla, flo, 0.4), ms: DAY };
}
{
  const [tx, ty] = toMap(34.7722, 135.4520), [cx, cy] = toMap(34.72505, 135.50938);   // 4 nm out on 135 true
  const hdg = ((Math.atan2(tx - cx, ty - cy) / DEG) + 360) % 360, pitch = -Math.atan2(1500 * FT, Math.hypot(tx - cx, ty - cy)) / DEG;
  const q = `x=${cx.toFixed(1)}&y=${cy.toFixed(1)}&agl=1500&hdg=${hdg.toFixed(1)}&pitch=${pitch.toFixed(2)}&aglAt=${cx.toFixed(1)},${cy.toFixed(1)}`;
  SHOTS['rjoo-32l-final-osaka-day'] = { q, ms: DAY };
  SHOTS['rjoo-32l-final-osaka-night'] = { q, ms: NIGHT };
}
GROUPS['ea-centres-075'] = Object.keys(CITY075).flatMap((k) => [`cities-${k}-3000-day`, `cities-${k}-3000-night`]).concat(['rjoo-32l-final-osaka-day', 'rjoo-32l-final-osaka-night']);
GROUPS['ea-landmarks-075'] = Object.keys(LANDMARK075).flatMap((k) => [`landmark-${k}-day`, `landmark-${k}-above-day`])
  .concat(['nagoyacastle', 'nagoyatv', 'osakacastle'].map((k) => `landmark-${k}-night`));
// v0.7.6 part 5 (--q '&region=europe'): Zaragoza's centre from 3,000 ft by day and by night, from the north across the
// Ebro; the three landmarks level (D m off, the eye hM above the ground there, looking at half the height) and from above
// (aimAt's, 250 m off and 150 m up), from the side of a clear line [lat, lon of a point that way]: Ely Cathedral from
// the park to the south, the Pilar from across the Ebro to the north, Cádiz Cathedral from the sea to the south-east;
// the Pilar by night too. (Ely's level view 70 m up: at 40 m the park's trees filled the lower half.)
const EU_CENTRES_076 = { zaragoza: [41.6535, -0.8790, 185] };
for (const [k, [la, lo, h]] of Object.entries(EU_CENTRES_076)) {
  SHOTS[`eu-centre-${k}-3000-day`] = { q: look(la, lo, 3000, h, -14), ms: EU_DAY };
  SHOTS[`eu-centre-${k}-3000-night`] = { q: look(la, lo, 3000, h, -14), ms: EU_NIGHT };
}
const EU_LANDMARKS_076 = { // id: [lat, lon, H, from lat, from lon, level D, level hM]
  ely: [52.398681, 0.263558, 66, 52.3950, 0.2625, 500, 70], pilar: [41.656771, -0.878523, 92, 41.6610, -0.8783, 420, 40],
  cadiz: [36.528932, -6.295312, 54, 36.5265, -6.2925, 380, 30] };
for (const [k, [la, lo, H, fla, flo, D, hM]] of Object.entries(EU_LANDMARKS_076)) {
  for (const [tod, ms] of [['day', EU_DAY], ['night', EU_NIGHT]]) SHOTS[`eu-landmark-${k}-${tod}`] = { q: aimAt(la, lo, H, D, hM, fla, flo, 0.5), ms };
  SHOTS[`eu-landmark-${k}-above-day`] = { q: aimAt(la, lo, H, 250, 150, fla, flo, 0.4), ms: EU_DAY };
}
GROUPS['europe-centres-076'] = Object.keys(EU_CENTRES_076).flatMap((k) => [`eu-centre-${k}-3000-day`, `eu-centre-${k}-3000-night`]);
GROUPS['europe-landmarks-076'] = Object.keys(EU_LANDMARKS_076).flatMap((k) => [`eu-landmark-${k}-day`, `eu-landmark-${k}-above-day`]).concat(['eu-landmark-pilar-night']);
// v0.7.7 country (--q '&region=europe'; ?fields77=0 for v0.7.6's): the countryside by the country raster. Across the
// Loire (the hedges' southern edge), across the Pyrenees at the Bidasoa (France, Spain), Kent, Calais (France: no longer
// hedged), the Fens (no longer polders), Flevoland's polders from 3,000 ft, the Ebro's dry plain by Zaragoza.
SHOTS['eu77-loire'] = { q: look(47.30, -0.55, 1500, 180, -14), ms: EU_DAY };
SHOTS['eu77-bidasoa'] = { q: look(43.36, -1.70, 3000, 200, -14), ms: EU_DAY };
SHOTS['eu77-kent'] = { q: look(51.22, 1.15, 1500, 300, -14), ms: EU_DAY };
SHOTS['eu77-calais'] = { q: look(50.85, 1.90, 1500, 180, -14), ms: EU_DAY };
SHOTS['eu77-fens'] = { q: look(52.55, 0.10, 1500, 0, -14), ms: EU_DAY };
SHOTS['eu77-flevoland-3000'] = { q: look(52.50, 5.60, 3000, 30, -14), ms: EU_DAY };
SHOTS['eu77-norfolk'] = { q: look(52.65, 1.55, 1500, 0, -14), ms: EU_DAY };          // East Anglia: hedged now (v0.7.1's line ended at 1.5 E)
SHOTS['eu77-holland-10000'] = { q: look(52.30, 4.75, 10000, 30, -20), ms: EU_DAY };  // the polders' near and far share of strips (the fields' fade crosses the frame)
SHOTS['eu77-bardenas'] ={ q: look(42.20, -1.45, 1500, 180, -14), ms: EU_DAY };      // the Bardenas Reales: WorldCover's bare ground below the snow line
GROUPS['country-077'] = ['eu77-loire', 'eu77-bidasoa', 'eu77-kent', 'eu77-calais', 'eu77-fens', 'eu77-flevoland-3000', 'eu77-norfolk', 'eu77-bardenas',
  'eu-fields-meath', 'eu-fields-normandy', 'eu-fields-alentejo', 'eu-3000-polders', 'eu-fields-polder-low', 'eu-bare-lyon-3000', 'LEZG-final'];
// v0.7.7 towns (--q '&region=europe'; ?towns77=0 for v0.7.6's): Toulouse's southern suburbs looking north to the old
// town, Zaragoza's north bank from the south across the Ebro, the Main below the Commerzbank Tower and the Thames by
// Tower Bridge close up (1,000 ft), with the centres' existing views from 3,000 ft.
SHOTS['towns77-toulouse-suburbs'] = { q: look(43.575, 1.440, 3000, 0, -14), ms: EU_DAY };
SHOTS['towns77-zaragoza-north'] = { q: look(41.668, -0.880, 3000, 0, -14), ms: EU_DAY };
SHOTS['towns77-main'] = { q: look(50.1065, 8.6745, 1000, 350, -18), ms: EU_DAY };
SHOTS['towns77-thames'] = { q: look(51.5070, -0.0700, 1000, 280, -18), ms: EU_DAY };
GROUPS['towns-077'] = ['frankfurt', 'london', 'paris', 'toulouse', 'zaragoza', 'munich', 'milan', 'lyon'].map((k) => `eu-centre-${k}-3000-day`)
  .concat(['eu-3000-london', 'eu-3000-paris', 'eu-3000-nofine-dijon', 'towns77-toulouse-suburbs', 'towns77-zaragoza-north', 'towns77-main', 'towns77-thames', 'ground77-arena-1500', 'ground77-lucerne-3000']);   // (the last two: country's views, taken for the suburbs)
// v0.7.7 lead (--q '&region=europe'): the ground's data. The IJsselmeer from 3,000 ft over Lelystad and from 300 ft at
// the Houtribdijk's root (v0.7.6: 2 to 8 m under the sea; now -0.25 m), Loch Ness and Lake Lucerne from 3,000 ft (their
// surfaces climbed the banks), Amsterdam's stadium from 1,500 ft (a pit to -19.5 m in Schiphol's patch), and Cristo Rei
// on Almada's cliff from over the Tagus and with the 25 de Abril bridge from the east.
SHOTS['ground77-ijsselmeer-3000'] = { q: look(52.56, 5.43, 3000, 350, -14), ms: EU_DAY };
SHOTS['ground77-ijsselmeer-shore'] = { q: look(52.535, 5.425, 300, 320, -5), ms: EU_DAY };
SHOTS['ground77-lochness-3000'] = { q: look(57.27, -4.50, 3000, 45, -14), ms: EU_DAY };
SHOTS['ground77-lucerne-3000'] = { q: look(47.02, 8.42, 3000, 90, -14), ms: EU_DAY };
SHOTS['ground77-arena-1500'] = { q: look(52.3143, 4.9419, 1500, 90, -14), ms: EU_DAY };
SHOTS['ground77-cristorei-river'] = { q: look(38.67861, -9.17134, 400, 180, -4), ms: EU_DAY };
SHOTS['ground77-cristorei-close'] = { q: look(38.67861, -9.17134, 250, 180, -6), ms: EU_DAY };      // 725 m north of it, over the river's south bank
SHOTS['ground77-ponte25-east'] = { q: look(38.6885, -9.1772, 300, 262, -4), ms: EU_DAY };
GROUPS['ground-077'] = ['ground77-ijsselmeer-3000', 'ground77-ijsselmeer-shore', 'ground77-lochness-3000', 'ground77-lucerne-3000',
  'ground77-arena-1500', 'ground77-cristorei-river', 'ground77-ponte25-east', 'EHAM-final', 'eu-3000-polders'];
// v0.7.8 trees (part 4: trees and towers). Hiroshima's Peace Park from 400 ft south of the museum looking north (the
// Dome beyond), and from 1,500 ft; Itami's 32L close in (1.5 km out, 400 ft, over the fence) and Kunsan's final to 18
// (4 km out at 700 ft, and 8 km out at 1,500 ft), from the airports' files (grid x, y of the threshold; the grid
// heading of the landing); with v0.7.5's Dome, castles, Hiroshima and Itami views. Europe's (--q '&region=europe'):
// London, Paris and Frankfurt from 3,000 ft, to show nothing else moved.
SHOTS['trees78-peacepark-400'] = { q: look(34.3935, 132.4527, 400, 0, -12), ms: DAY };
SHOTS['trees78-peacepark-1500'] = { q: look(34.3935, 132.4527, 1500, 0, -18), ms: DAY };
{
  const fin = (tx, ty, hdg, outM, ft) => {
    const x = tx - outM * Math.sin(hdg * DEG), y = ty - outM * Math.cos(hdg * DEG), pitch = -Math.atan2(ft * FT, outM) / DEG;
    return `x=${x.toFixed(1)}&y=${y.toFixed(1)}&agl=${ft}&hdg=${hdg}&pitch=${pitch.toFixed(2)}&aglAt=${x.toFixed(1)},${y.toFixed(1)}`;
  };
  SHOTS['trees78-rjoo-32l-fence'] = { q: fin(726501.1, -106794.7, 310.4, 1500, 400), ms: DAY };
  SHOTS['trees78-rkjk-18-final'] = { q: fin(-79980.1, -8960.9, 169.56, 4000, 700), ms: DAY };
  SHOTS['trees78-rkjk-18-far'] = { q: fin(-79980.1, -8960.9, 169.56, 8000, 1500), ms: DAY };
}
GROUPS['trees-078-ea'] = ['trees78-peacepark-400', 'trees78-peacepark-1500', 'landmark-abombdome-day', 'landmark-abombdome-above-day',
  'landmark-nagoyacastle-above-day', 'landmark-osakacastle-above-day', 'trees78-rjoo-32l-fence', 'rjoo-32l-final-osaka-day',
  'trees78-rkjk-18-final', 'trees78-rkjk-18-far', 'cities-hiroshima-3000-day'];
GROUPS['trees-078-eu'] = ['eu-3000-london', 'eu-3000-paris', 'eu-centre-frankfurt-3000-day'];
// v0.7.8 trees, second job: Kanazawa's new real centre from 3,000 ft by day, from the south-west (the castle and Kenrokuen
// ahead, the station beyond), and from 1,500 ft.
SHOTS['trees78-kanazawa-3000'] = { q: look(36.566, 136.657, 3000, 30, -12), ms: DAY };
SHOTS['trees78-kanazawa-1500'] = { q: look(36.566, 136.657, 1500, 30, -14), ms: DAY };
GROUPS['trees-078-kanazawa'] = ['trees78-kanazawa-3000', 'trees78-kanazawa-1500'];
// v0.7.8 trees, second job (FS_REGION=europe, --q '&region=europe'): the Fens round Ely from 3,000 ft and 10,000 ft looking
// north towards the Wash, and the Thames from 10,000 ft (which must not change).
SHOTS['fens78-ely-3000'] = { q: look(52.42, 0.26, 3000, 0, -12), ms: EU_DAY };
SHOTS['fens78-ely-10000'] = { q: look(52.50, 0.20, 10000, 0, -20), ms: EU_DAY };
GROUPS['fens-078'] = ['fens78-ely-3000', 'fens78-ely-10000', 'eu-10000-thames'];
// v0.7.8 trees, third job (FS_REGION=europe, --q '&region=europe'): the Alps' snow. Mont Blanc from over Geneva's south
// (10,000 ft, looking south-east), with the older Alps views; East Asia's Fuji from the west to show nothing moved there.
SHOTS['snow78-geneva-montblanc'] = { q: 'lat=46.12&lon=6.20&alt=10000&hdg=125&pitch=-3', ms: EU_DAY };
GROUPS['snow-078-eu'] = ['eu-3000-alps-zurich', 'eu-fl350-alps', 'eu-lowi-valley-26', 'snow78-geneva-montblanc'];
GROUPS['snow-078-ea'] = ['world-fuji-15000'];
// v0.7.8 marks (part 3: landmarks and bases; ?landmarks78=0 and ?bases78=0 for the old). East Asia: the two castles level
// and from above (v0.7.5's views) and the three bases' military sides from above (v0.7.5's). Europe (--q '&region=europe'):
// Tower Bridge from above (v0.7.4's) and from over the river, and its south end from above, looking north along the bridge
// (300 m off, 120 m up); the Elbphilharmonie level from across the Elbe to the south-south-east (400 m off, 40 m up) and
// from above (250 m off, 150 m up); the Bergisel jump from the town's side to the north (450 m off, 40 m up, its new point
// 105 m south of the article's: the base copy's tower stands at the slope's foot in the same frame) and from the west
// (side on, 400 m off, 60 m up), and from above; the four European bases with shelters from above (v0.7.6's), and
// Lossiemouth's shelters closer (800 ft at -30, looking at their site).
const BG78 = [47.24889 - 105 / 111195, 11.39917];
const TBS78 = [51.5056 - 197 / 111195, -0.0753];
SHOTS['mk78-towerbridge-south-above'] = { q: aimAt(TBS78[0], TBS78[1], 20, 300, 120, 51.5056 - 600 / 111195, -0.0760, 0.4), ms: EU_DAY };
SHOTS['mk78-elbphil-level'] = { q: aimAt(53.54139, 9.98417, 108, 400, 40, 53.5380, 9.9870, 0.5), ms: EU_DAY };
SHOTS['mk78-elbphil-above'] = { q: aimAt(53.54139, 9.98417, 108, 250, 150, 53.5380, 9.9870, 0.4), ms: EU_DAY };
SHOTS['mk78-bergisel-north'] = { q: aimAt(BG78[0], BG78[1], 93, 450, 40, 47.2560, 11.3995, 0.4), ms: EU_DAY };
SHOTS['mk78-bergisel-west'] = { q: aimAt(BG78[0], BG78[1], 93, 400, 60, BG78[0], 11.3900, 0.4), ms: EU_DAY };
SHOTS['mk78-bergisel-above'] = { q: aimAt(BG78[0], BG78[1], 93, 300, 200, 47.2530, 11.3940, 0.3), ms: EU_DAY };
SHOTS['mk78-egqs-shelters'] = { q: lookXY(-442077.1, 1210043.8, 800, 321.7, -30), ms: EU_DAY };
GROUPS['marks-078-ea'] = ['landmark-nagoyacastle-day', 'landmark-nagoyacastle-above-day', 'landmark-osakacastle-day', 'landmark-osakacastle-above-day',
  'mil-rktu-above', 'mil-rjnk-above', 'mil-rkjk-above'];
GROUPS['marks-078-eu'] = ['eu-landmark-towerbridge-p9above-day', 'eu-towerbridge-river-day', 'mk78-towerbridge-south-above', 'mk78-elbphil-level', 'mk78-elbphil-above',
  'mk78-bergisel-north', 'mk78-bergisel-west', 'mk78-bergisel-above', 'mil-etar-above', 'mil-egqs-above', 'mil-egul-above', 'mil-lezg-above', 'mk78-egqs-shelters'];
// The baked items (Europe): Zaragoza's civil apron (stands 1 and 2) and its shelters closer (800 ft at -30, looking at
// the north-west row), Fairford from above (v0.7.6's) and its hardstands closer, Notre-Dame de la Garde level (v0.7.3's)
// and from above (300 m off, 200 m up, from the Vieux-Port's side to the north), the Rock from both finals (v0.7.3's).
SHOTS['mk78-lezg-shelters'] = { q: lookXY(-419537.4, -575074.2, 800, 120, -30), ms: EU_DAY };
SHOTS['mk78-egva-hardstands'] = { q: lookXY(-398465, 531567, 1000, 90, -35), ms: EU_DAY };
SHOTS['mk78-ndg-above'] = { q: aimAt(43.2841, 5.3710, 72.7, 300, 200, 43.2950, 5.3700, 0.3), ms: EU_DAY };
GROUPS['marks-078-eu2'] = ['lezg-civil-apron', 'mk78-lezg-shelters', 'mil-egva-above', 'mk78-egva-hardstands', 'eu-landmark-ndg-day', 'mk78-ndg-above', 'eu-lxgb-rock-09', 'eu-lxgb-rock-27'];

// v0.7.9 lights (part 3: cities at night; ?lights79=0 for v0.7.8's): the six cities of the check by night from 3,000 ft
// and FL100 (East Asia's three with --region --cities --ground; Europe's three with FS_REGION=europe and --q
// '&region=europe'), and a motorway's cars close up, twice 1.5 s apart (the cars a function of the clock alone):
// Seoul's Gyeongbu expressway south of Yangjae looking down it and London's M25 by South Mimms looking east, from 1,000 ft.
{
  const LT79 = { seoul: [37.53, 126.98, 20, 'ea'], tokyo: [35.68, 139.76, 20, 'ea'], shanghai: [31.23, 121.47, 285, 'ea'],
    paris: [48.857, 2.35, 60, 'eu'], london: [51.507, -0.11, 80, 'eu'], frankfurt: [50.11, 8.68, 60, 'eu'] };
  for (const [k, [la, lo, h, r]] of Object.entries(LT79)) {
    const ms = r === 'eu' ? EU_NIGHT : NIGHT;
    SHOTS[`lt79-${k}-3000`] = { q: look(la, lo, 3000, h, -14), ms };
    SHOTS[`lt79-${k}-fl100`] = { q: look(la, lo, 10000, h, -24), ms };
  }
  SHOTS['lt79-cars-seoul-a'] = { q: look(37.455, 127.048, 1000, 150, -25), ms: NIGHT };
  SHOTS['lt79-cars-seoul-b'] = { q: look(37.455, 127.048, 1000, 150, -25), ms: NIGHT + 1500 };
  SHOTS['lt79-cars-london-a'] = { q: look(51.7095, -0.29, 1000, 95, -25), ms: EU_NIGHT };
  SHOTS['lt79-cars-london-b'] = { q: look(51.7095, -0.29, 1000, 95, -25), ms: EU_NIGHT + 1500 };
  GROUPS['lights-079-ea'] = Object.keys(LT79).filter((k) => LT79[k][3] === 'ea').flatMap((k) => [`lt79-${k}-3000`, `lt79-${k}-fl100`]).concat(['lt79-cars-seoul-a', 'lt79-cars-seoul-b']);
  GROUPS['lights-079-eu'] = Object.keys(LT79).filter((k) => LT79[k][3] === 'eu').flatMap((k) => [`lt79-${k}-3000`, `lt79-${k}-fl100`]).concat(['lt79-cars-london-a', 'lt79-cars-london-b']);
}
// v0.7.9 taxi (part 5's Fairford line): Fairford's hardstands from above, the south-east loop's and the south-west row's,
// where v0.7.9 joins them to the taxiways (PAVE_JOIN); Europe's (FS_REGION=europe, --q '&region=europe').
SHOTS['tx79-egva-se'] = { q: lookXY(-397560, 531180, 2500, 0, -62), ms: EU_DAY };
SHOTS['tx79-egva-sw'] = { q: lookXY(-398350, 531480, 2000, 0, -62), ms: EU_DAY };
GROUPS['taxi-079-eu'] = ['tx79-egva-se', 'tx79-egva-sw'];
// v0.7.9 towns (part 7: the far towns by day; ?towns79=0 for v0.7.8's): London, Paris, Seoul and Tokyo from 3,000 ft and
// FL100 by day, each looking across the town at a shallow pitch so the near buildings and the far ground are both in
// frame (East Asia's with --region --cities --ground; Europe's with FS_REGION=europe and --q '&region=europe'); the
// hand-over: Seoul's south-western suburbs (Gwangmyeong) from 3,000 ft, the camera 5.0, 6.5 and 7.5 km from the point
// (inside the buildings' 8 km ring) and 8.5, 9.5 and 11 km (outside), looking east at it; one night view a region.
{
  const TW79 = { seoul: [37.55, 126.99, 75, 'ea'], tokyo: [35.68, 139.76, 340, 'ea'], london: [51.507, -0.11, 80, 'eu'], paris: [48.857, 2.35, 60, 'eu'] };
  for (const [k, [la, lo, h, r]] of Object.entries(TW79)) {
    const ms = r === 'eu' ? EU_DAY : DAY;
    SHOTS[`tw79-${k}-3000`] = { q: look(la, lo, 3000, h, -8), ms };
    SHOTS[`tw79-${k}-fl100`] = { q: look(la, lo, 10000, h, -12), ms };
  }
  SHOTS['tw79-seoul-fl100-night'] = { q: SHOTS['tw79-seoul-fl100'].q, ms: NIGHT };
  SHOTS['tw79-london-fl100-night'] = { q: SHOTS['tw79-london-fl100'].q, ms: EU_NIGHT };
  for (const km of [5.0, 6.5, 7.5, 8.5, 9.5, 11.0]) {
    const p = -Math.atan((3000 * FT) / (km * 1000)) / DEG;
    SHOTS[`tw79-handover-${km.toFixed(1)}`] = { q: look(37.475, 126.865, 3000, 90, +p.toFixed(3)), ms: DAY };
  }
  GROUPS['towns-079-ea'] = ['seoul', 'tokyo'].flatMap((k) => [`tw79-${k}-3000`, `tw79-${k}-fl100`]).concat(['tw79-seoul-fl100-night'], [5.0, 6.5, 7.5, 8.5, 9.5, 11.0].map((km) => `tw79-handover-${km.toFixed(1)}`));
  GROUPS['towns-079-eu'] = ['london', 'paris'].flatMap((k) => [`tw79-${k}-3000`, `tw79-${k}-fl100`]).concat(['tw79-london-fl100-night']);
}
// v0.7.9 looks (part 8: the looks still weak; ?trees79=0, ?bergisel79=0, ?ndg79=0 for v0.7.8's). The park trees: the Bois
// de Boulogne from 1,500 ft (Hyde Park lies west of London's real centre, so its trees are the forest's: not a park's)
// and Parc Monceau from 1,000 ft, with v0.7.8's Peace Park and Kanazawa views (East Asia); the Bergisel jump, Notre-Dame
// de la Garde and the Rock from v0.7.8's views, and the Rock from over the bay to its west at 2,000 ft; Barcelona's harbour.
SHOTS['lk79-bois-1500'] = { q: look(48.862, 2.2495, 1500, 0, -20), ms: EU_DAY };
SHOTS['lk79-monceau-1000'] = { q: look(48.8797, 2.3088, 1000, 0, -25), ms: EU_DAY };
SHOTS['lk79-rock-west'] = { q: look(36.126, -5.3445, 2000, 90, -8), ms: EU_DAY };
SHOTS['lk79-rock-north'] = { q: look(36.130, -5.3440, 1500, 180, -10), ms: EU_DAY };
GROUPS['looks-079-eu'] = ['lk79-bois-1500', 'lk79-monceau-1000', 'mk78-bergisel-north', 'mk78-bergisel-west', 'mk78-bergisel-above',
  'eu-landmark-ndg-day', 'mk78-ndg-above', 'eu-lxgb-rock-09', 'eu-lxgb-rock-27', 'lk79-rock-west', 'lk79-rock-north'];
GROUPS['looks-079-ea'] = ['trees78-peacepark-400', 'trees78-peacepark-1500', 'trees78-kanazawa-3000', 'trees78-kanazawa-1500'];
GROUPS['looks-079-eu-code'] = GROUPS['looks-079-eu'].filter((n) => !/rock/.test(n));   // (items 1, 2 and 4: the switched ones)
GROUPS['looks-079-ea-code'] = ['trees78-peacepark-400', 'trees78-peacepark-1500'];
GROUPS['looks-079-eu-data'] = GROUPS['looks-079-eu'].filter((n) => /rock/.test(n));   // (item 5: data, no switch)
GROUPS['looks-079-ea-data'] = ['trees78-kanazawa-3000', 'trees78-kanazawa-1500'];     // (item 3: data, no switch)
// v0.8.1 looks (part 6; ?harbour81=0, ?far81=0 for v0.8.0's): Barcelona's port and its coast patch's east edge
// (x -152,230) from above and from the south-east (FS_REGION=europe, --q '&region=europe'), with LEBL-final and the
// v0.7.9 far towns' views (tw79-*-3000).
SHOTS['lk81-bcn-above'] = { q: lookXY(-154500, -626000, 20000, 0, -89), ms: EU_DAY };
SHOTS['lk81-bcn-se'] = { q: lookXY(-153500, -627000, 3000, 315, -12), ms: EU_DAY };
GROUPS['looks-081-eu'] = ['LEBL-final', 'lk81-bcn-above', 'lk81-bcn-se', 'eu-10000-barcelona', 'tw79-paris-3000', 'tw79-london-3000', 'tw79-paris-fl100'];
// (the code review's second round: a wide river mouth for the harbour rule's depth, the Nakdong by Gimhae from 3,000 ft, looking south)
SHOTS['lk81-nakdong'] = { q: look(35.16, 128.94, 3000, 180, -14), ms: DAY };
GROUPS['looks-081-ea'] = ['tw79-seoul-3000', 'tw79-tokyo-3000'];
GROUPS['looks-081-mouth'] = ['lk81-nakdong'];

// The page's frame clock, replaced before the page runs.
const INIT = () => {
  const native = window.requestAnimationFrame.bind(window);
  let queued = null, fakeNow = null, offset = 0, real = false;
  const st = window.__raf = { frames: 0, stamps: [], count: 0 };   // count: frames stepped by hand (v0.7.0, for --total)
  window.requestAnimationFrame = (cb) => {
    if (real) return native((ts) => { st.frames++; st.stamps.push(ts); cb(ts + offset); });
    queued = cb; return 1;
  };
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
  st.goReal = () => {
    real = true; offset = fakeNow - performance.now();
    const cb = queued; queued = null;
    if (cb) native((ts) => { st.frames++; st.stamps.push(ts); cb(ts + offset); });
  };
};

function args() {
  const a = process.argv.slice(2), o = { base: null, tag: null, names: [] };
  for (let i = 0; i < a.length; i++) {
    if (['--headed', '--region', '--cities', '--ground', '--pending', '--nocull'].includes(a[i])) continue;
    else if (a[i] === '--base') o.base = a[++i];
    else if (a[i] === '--tag') o.tag = a[++i];
    else if (a[i] === '--q') o.q = a[++i];             // v0.6.1: more for the page's query ("&trees=1")
    else if (a[i] === '--prefix') o.prefix = a[++i];
    else if (a[i] === '--total') o.total = Number(a[++i]);   // v0.7.0: see TOTAL below   // v0.6.1: the pictures' prefix (v060 by default; v061 for v0.6.1's)
    else o.names.push(a[i]);
  }
  if (!o.base || !o.tag) { console.error('usage: node browser-v060-stills.mjs --base <game folder url> --tag <tag> [names|part1|part6|part7]'); process.exit(2); }
  if (!o.base.endsWith('/')) o.base += '/';
  if (!o.names.length) o.names = Object.keys(SHOTS);
  o.names = o.names.flatMap((n) => GROUPS[n] || [n]);
  for (const n of o.names) if (!SHOTS[n]) { console.error('unknown shot', n); process.exit(2); }
  return o;
}

const opt = args();
mkdirSync(OUT, { recursive: true });
mkdirSync(JSON_DIR, { recursive: true });
// Headless by default (Shane's rule: no visible windows while he uses the Mac); --headed for a visible window.
const HEADED = process.argv.includes('--headed');
const REGION = process.argv.includes('--region');
// Part 6's and Part 7's own flags (?cities=1, ?ground=1), with or without the region.
// Always explicit, whatever the shipped defaults: without --region, --cities or --ground the page is v0.5.8's Korea.
// (v0.7.0: v0.6.0's flags are gone, so ?eastasia=, ?cities= and ?ground= are ignored: every still is the region's
// game, with or without --region, --cities and --ground, which are kept as harmless no-ops.)
const EXTRA = `&cities=${process.argv.includes('--cities') ? 1 : 0}&ground=${process.argv.includes('--ground') ? 1 : 0}${process.argv.includes('--pending') ? '&pending=1' : ''}${process.argv.includes('--nocull') ? '&cull=0' : ''}`;   // (--pending, v0.6.1: an airport still in the manifest's airportsPending)
const browser = await chromium.launch(HEADED
  ? { channel: 'chrome', headless: false, args: ['--mute-audio', '--window-size=1440,960', '--enable-precise-memory-info', '--js-flags=--expose-gc'] }
  : { channel: 'chrome', headless: true, args: ['--mute-audio', '--use-angle=metal', '--ignore-gpu-blocklist', '--enable-precise-memory-info', '--js-flags=--expose-gc'] });
const MODE = HEADED ? 'headed' : 'headless';
const results = [];
let failed = 0;
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(INIT);
  for (const name of opt.names) {
    const shot = SHOTS[name];
    const page = await ctx.newPage();
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    // aglAt (ours, ignored by the page): the height is taken over the target, not under the camera.
    const q = shot.q.replace(/&aglAt=[^&]*/, '');
    const t0 = Date.now();
    const log = (m) => { if (process.env.V060_DEBUG) console.log(`  [${((Date.now() - t0) / 1000).toFixed(1)} s] ${name}: ${m}`); };
    await page.goto(`${opt.base}tests/dev-world.html?hud=0&${q}&eastasia=${REGION ? 1 : 0}${EXTRA}${opt.q || ''}`);
    log('loaded');
    try {
      await page.waitForFunction(() => window.__dev && window.__raf && window.__raf.has(), null, { timeout: 90000, polling: 250 });
    } catch {
      console.log(name, 'did not start', errors.join('\n'));
      results.push({ name, error: 'timeout', errors }); failed++;
      await page.close(); continue;
    }
    log('world ready');
    const aglAt = /aglAt=([-\d.]+),([-\d.]+)/.exec(shot.q);
    const r = await page.evaluate(async ({ ms, aglAt, steps, region, total }) => {
      const d = window.__dev, w = d.world, cam = d.cam;
      let tilesMs = 0;
      // Part 6's real centres, when they are on: every centre in range built (none loading, building or staging).
      if (w.centres) {
        await w.centres.ready;
        for (let i = 0; i < 4000; i++) {
          window.__raf.step(1);
          if (i > 20 && ![...w.centres.centres.values()].some((c) => ['building', 'staging'].includes(c.state))) break;
          await new Promise((res) => setTimeout(res, 4));
        }
      }
      // Part 7's fine cover round the camera, when it is on.
      if (w.terrain.fine) {
        for (let i = 0; i < 1500; i++) { window.__raf.step(1); if (i > 5 && !w.terrain.fine.pending) break; await new Promise((res) => setTimeout(res, 4)); }
      }
      if (region && w.heightfield.tiles) {
        // The region: the tiles round the camera and the target, then every block of the clip window.
        const T = w.heightfield.tiles, t0 = performance.now();
        await T.whenReady(cam.x, cam.y, 40000, 'camera');
        if (aglAt) await T.whenReady(aglAt[0], aglAt[1], 5000, 'target');
        const clip = w.uniforms.__clip;
        for (let i = 0; i < 3000; i++) {
          window.__raf.step(1);
          if (i > 5 && (!clip || !clip.window.pending()) && !(w.uniforms.__near && w.uniforms.__near.pending)) break;   // the window's blocks and the patches' slots
          await new Promise((res) => setTimeout(res, 4));
        }
        tilesMs = performance.now() - t0;
      }
      const { toGeo } = await import(new URL('../src/world/frame.js', location.href).href);
      const q = new URLSearchParams(location.search);
      // v0.7.4 part 9, item 5: the target's tiles resident first, in every run (without --region nothing waited for them,
      // so a target whose tile wasn't loaded yet, the 1 km level's beyond the 250 m data above all, read as 0 m: the
      // views over León's plateau). A wait on the loader only: no frame is stepped.
      if (aglAt && q.has('agl') && w.heightfield.tiles) await w.heightfield.tiles.whenReady(aglAt[0], aglAt[1], 5000, 'target');
      if (aglAt && q.has('agl')) cam.z = w.heightAt(aglAt[0], aglAt[1]) + parseFloat(q.get('agl')) * 0.3048;
      const [lat, lon] = toGeo(cam.x, cam.y);
      w.sky.setTime(ms, lat, lon);
      if (Number.isFinite(w.sky.state.exposure)) d.renderer.toneMappingExposure = w.sky.state.exposure;
      const pre = window.__raf.count, pad = total ? total - 1 - steps - pre : 0;
      for (let i = 0; i < pad; i += 10) { window.__raf.step(Math.min(10, pad - i)); await new Promise((res) => setTimeout(res, 0)); }
      for (let i = 0; i < steps; i += 10) { window.__raf.step(Math.min(10, steps - i)); await new Promise((res) => setTimeout(res, 0)); }
      // The capture: one more frame, then the canvas read in the same task.
      window.__raf.step(1);
      const stepped = window.__raf.count;
      const url = d.renderer.domElement.toDataURL('image/png');
      const ri = d.renderer.info.render;
      const gl = d.renderer.getContext(), dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const glRenderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      return { url, glRenderer, lat, lon, pre, stepped, cam: { ...cam }, calls: ri.calls, triangles: ri.triangles, stats: { ...w.stats }, sun: w.sky.state.sunAltDeg, night: w.uniforms.uNight.value, exposure: d.renderer.toneMappingExposure, loadMs: d.loadMs, tilesMs, storeTiles: w.heightfield.tiles ? w.heightfield.tiles.resident().length : 0, misses: w.heightfield.tiles ? w.heightfield.tiles.misses : 0 };
    }, { ms: shot.ms, aglAt: aglAt ? [parseFloat(aglAt[1]), parseFloat(aglAt[2])] : null, steps: STEPS, region: REGION, total: opt.total || 0 });
    const file = `${OUT}/${opt.prefix || 'v060'}-${opt.tag}-${name}.png`;
    writeFileSync(file, Buffer.from(r.url.split(',')[1], 'base64'));
    log('captured');
    // The frame rate on real frames, then the heap after a GC.
    const perf = await page.evaluate(async (fpsMs) => {
      const st = window.__raf; st.goReal();
      await new Promise((res) => setTimeout(res, 500));
      const n0 = st.stamps.length;
      await new Promise((res) => setTimeout(res, fpsMs));
      const s = st.stamps.slice(n0), dts = s.slice(1).map((t, i) => t - s[i]);
      const span = s[s.length - 1] - s[0];
      const ri = window.__dev.renderer.info.render;
      if (window.gc) window.gc();
      await new Promise((res) => setTimeout(res, 100));
      return { fps: (s.length - 1) * 1000 / span, worstMs: Math.max(...dts), frames: s.length, callsLive: ri.calls, trianglesLive: ri.triangles, heapMB: performance.memory.usedJSHeapSize / 1048576 };
    }, FPS_MS);
    const { url, ...rest } = r;
    const swiftshader = /swiftshader/i.test(r.glRenderer);
    const out = { name, file, mode: MODE, swiftshader, fpsValid: !swiftshader, ms: shot.ms, q: shot.q, ...rest, ...perf, secs: (Date.now() - t0) / 1000, errors };
    results.push(out);
    if (opt.total) console.log(`  ${name}: ${r.pre} frames stepped in the waits, ${r.stepped} at the capture${r.stepped !== opt.total ? ` (NOT the ${opt.total} asked for: the waits took more)` : ''}`);
    console.log(`${name}: ${perf.fps.toFixed(1)} fps (worst ${perf.worstMs.toFixed(1)} ms), ${r.calls} calls, ${(r.triangles / 1000).toFixed(0)}k tris, heap ${perf.heapMB.toFixed(0)} MB, sun ${r.sun.toFixed(1)}°, night ${r.night.toFixed(2)}, ${out.secs.toFixed(0)} s, ${MODE}, ${r.glRenderer}${swiftshader ? ' (SwiftShader: fps not valid)' : ''}` +
      (errors.length ? `\n  ${errors.slice(0, 5).join('\n  ')}` : ''));
    await page.close();
  }
} finally {
  await browser.close();
}
writeFileSync(`${JSON_DIR}/${opt.tag}.json`, JSON.stringify(results, null, 2));
console.log(`wrote ${JSON_DIR}/${opt.tag}.json (${results.length} shots${failed ? `, ${failed} failed` : ''})`);
process.exit(failed ? 1 : 0);
