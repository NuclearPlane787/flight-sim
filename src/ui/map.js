// The path map (N since v0.5.7, M before; the Controls page's key): a full-window overlay with the coastline, the airports and runways,
// the aircraft, the line to the destination through dragged waypoints, and, with the
// autopilot on, the predicted path in a bright colour. Click the path to jump there,
// or skip to a 15 nm final. North up. Nothing here ever says you're off course.
// v0.2.1: Change route (or a click on an airport) picks a new destination and runway in flight.
//
// createMap(root, { airports, coast, urban }) -> { open(), close(), toggle(), isOpen, update(view),
//   setPrediction(samples), onjump(sample), onskipfinal(), onroute(icao, ident) -> { ok, error? },
//   openRoute(icao?), setCoast(coast), setUrban(urban), waypoints, setWaypoints(list) }
// v0.6.3: `urban` is data/urban-region.json (the city areas and names; the region's map only).

import { C, font, KT, FT, NM, DEG, clamp, airportList, thresholdOf, buildCoast, buildUrban, pickPlaces, traceRings, traceLand, traceCoastLines, route, setWaypoints, altLabel, magDeg, headingForTrack, runwayCourseMag, courseText } from './common.js';
import { mapExtent, fineExtent, fineOutline } from '../world/region.js';
import { regionOutline, outlineIsRect } from '../world/outline.js';
import { fuelEstimate } from './setup.js';
import { circleFrom, runwayUseNote } from '../world/runways.js';
import { smoothOutline, traceClipped } from './map-outline.js';
import { buildCountries, traceBorders, layoutNames } from './map-countries.js';
import { loadRelief, RELIEF_BANDS, POLDER_RGB } from './map-relief.js';
import { airportKind } from '../world/regions.js';
import { groundShapes, placeAlong, placeAt, rankNames, namesCap, GROUND, GROUND_MPP } from './map-airports.js';

const PRED = '#c6ff2e';      // the predicted path: bright lime
// v0.7.9 (map): the switch for the map's v0.7.9 looks, on by default and read once, at import, as apron.js's lookSwitch():
// ?map79=0 on the page, FS_MAP79=0 in node. Off, the map makes exactly the canvas calls of the pushed v0.7.8
// (tests/v079-map-switch.test.mjs hashes them for fixed views in both regions).
function lookSwitch(q, env) {
  try {
    const s = (typeof location !== 'undefined' && location && location.search) || '';
    const m = new RegExp(`[?&]${q}=([01])\\b`).exec(s);
    if (m) return m[1] === '1';
  } catch (e) { /* no location */ }
  try { if (typeof process !== 'undefined' && process.env && process.env[env] === '0') return false; } catch (e) { /* no process */ }
  return true;
}
export const MAP79 = lookSwitch('map79', 'FS_MAP79');
// v0.8.1 (map names): the taxiways' names ranked (the long ones first), capped by zoom and spaced (map-airports.js
// rankNames(), namesCap()). ?mapnames81=0 on the page, FS_MAPNAMES81=0 in node: v0.8.0's names.
export const MAPNAMES81 = lookSwitch('mapnames81', 'FS_MAPNAMES81');
// v0.8.1 (map labels): the lesser label gives way. A runway end's name and course is not written where its box hits an
// airport's label or an end's label already written; "15 NM FINAL" also keeps off the runways' end labels and the
// map's panels. ?maplabels81=0 on the page, FS_MAPLABELS81=0 in node: v0.8.0's.
export const MAPLABELS81 = MAP79 && lookSwitch('maplabels81', 'FS_MAPLABELS81');   // (?map79=0 keeps v0.7.8's calls whole)
const boxHit = (b, list) => list.some((q) => !(b.x1 <= q.x0 || b.x0 >= q.x1 || b.y1 <= q.y0 || b.y0 >= q.y1));
// v0.7.9 (map), item 2 (Shane: "maybe military bases should be a different color to denote them as such"): the five pure
// bases' labels, dots and runways in amber (regions.js airportKind() 'base'), apart from the airports' cyan, the
// destination's magenta (which still wins) and the predicted path's lime; the four joint fields keep the cyan with a
// small amber diamond after the code.
export const KIND_COLOR = { base: '#ffa515', baseRunway: '#e9c78f', joint: '#ffa515' };
export const KIND_NOTE = { base: 'military base', joint: 'joint civil and military' };
// v0.6.3: the city areas' tint over the land, and a switch for comparing (?mapcities=0 draws the map without them).
const URBAN_FILL = 'rgba(226,212,176,0.27)';
const CITY_AREAS = !/[?&]mapcities=0\b/.test((typeof location !== 'undefined' && location.search) || '');
const PRED_GLOW = 'rgba(198,255,46,0.55)';
// v0.7.4: the map's four lines designed together, in an order of weight under the route (magenta 2.5 px), the
// predicted path (lime 3.5 px with a glow) and the airports: the coast a solid green (the land's own edge, v0.6.0's),
// the region's edge the strongest of the rest (long white dashes), the country borders a warm grey dash-dot (the
// charts' border style), and the 250 m data's edge the faintest (white dots).
// v0.7.4: the terminals on the map, zoomed in (item 1): a quiet fill, a slightly lighter edge, a pale label.
const TERMINAL = { fill: 'rgba(132,150,172,0.42)', edge: 'rgba(170,188,210,0.55)', text: 'rgba(236,240,246,0.92)' };
export const LINE = {
  coast: { color: '#46775a', width: 1 },
  edge: { color: 'rgba(255,255,255,0.6)', width: 1.6, dash: [8, 5], casing: 'rgba(6,16,28,0.55)', casingWidth: 3.6 },
  border: { color: 'rgba(212,188,152,0.74)', width: 1.3, dash: [9, 3, 1.5, 3] },
  // (second pass: 0.27 couldn't be found over the relief and the city tint; now bright dots on a dark casing of dots)
  inner: { color: 'rgba(255,255,255,0.68)', width: 2.3, dash: [0.1, 6], casing: 'rgba(6,16,28,0.7)', casingWidth: 4.2 },
};

export function createMap(root, { airports, coast, urban } = {}) {
  const el = document.createElement('div');
  el.className = 'fsui-map';
  el.hidden = true;
  el.innerHTML = `
    <canvas></canvas>
    <div class="fsui-map-bar">
      <div class="fsui-map-title">MAP</div>
      <button class="fsui-b" data-a="centre" tabindex="-1">Centre</button>
      <button class="fsui-b" data-a="clear" tabindex="-1">Clear waypoints</button>
      <button class="fsui-b" data-a="route" tabindex="-1">Change route</button>
      <button class="fsui-b primary" data-a="final" tabindex="-1">Skip to 15 nm final</button>
      <button class="fsui-b" data-a="close" tabindex="-1">Close (N)</button>
    </div>
    <div class="fsui-map-info"></div>
    <div class="fsui-map-help">Drag to pan · pinch or wheel to zoom<br>Hover over the magenta line for the heading that follows it · drag it to add a waypoint · double-click a waypoint to remove it<br>Click the bright path to jump there · click an airport to fly there instead</div>
    <div class="fsui-tip" hidden></div>
    <div class="fsui-confirm" hidden><div class="q"></div><div class="row">
      <button class="fsui-b" data-a="no" tabindex="-1">Cancel</button><button class="fsui-b primary" data-a="yes" tabindex="-1">Jump</button></div></div>
    <div class="fsui-route" hidden>
      <div class="fsui-route-h">Change the route</div>
      <div class="fsui-route-row"><span class="lab">To</span><div class="fsui-seg" data-r="apt"></div></div>
      <div class="fsui-route-row"><span class="lab">Runway</span><div class="fsui-seg" data-r="rwy"></div></div>
      <div class="fsui-route-note"></div>
      <div class="row"><button class="fsui-b" data-a="rcancel" tabindex="-1">Cancel</button><button class="fsui-b primary" data-a="rset" tabindex="-1">Fly there</button></div>
    </div>`;
  root.appendChild(el);
  const canvas = el.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const info = el.querySelector('.fsui-map-info');
  const tip = el.querySelector('.fsui-tip');
  const confirmEl = el.querySelector('.fsui-confirm');
  const routeEl = el.querySelector('.fsui-route');
  let coastL = coast ? buildCoast(coast) : null;
  let urbanL = urban ? buildUrban(urban) : null;   // v0.6.3: the city areas and names (the region's map only)

  let W = 0, H = 0, dpr = 1;
  let cx = 0, cy = 0, k = 1 / 1000;      // view centre (map m) and px per metre
  let view = null, samples = [], pending = null, hover = null, dirty = true, raf = 0, lastDraw = 0;
  let isOpen = false, lastSig = '';
  let innerEdges = null, innerRings = [];   // v0.7.4: fineOutline()'s edges and the rings drawn from them
  let countriesL = null;                    // v0.7.4: the land borders and the countries' names (map-countries.js)
  let termLabels = null;                    // v0.7.4: the terminals' labels by ICAO (terminal-labels.json)
  let relief = null;                        // v0.7.4: the colour by height's image (map-relief.js loadRelief())
  const _devKeep = {}, L7 = { relief: () => relief, countries: () => countriesL, terminals: () => termLabels };
  const L7set = { relief: (v) => { relief = v; }, countries: (v) => { countriesL = v; }, terminals: (v) => { termLabels = v; } };

  // v0.5.7: the keys as bound (main.js: keys.js keyNamesOf()): the Close button's and the autopilot's in a hint.
  let keyName = (id) => ({ map: 'N', ap: 'Z' })[id] || '';
  function setKeyNames(fn) {
    if (typeof fn === 'function') keyName = fn;
    const k = keyName('map'), b = el.querySelector('[data-a="close"]');
    if (b) b.textContent = k ? `Close (${k})` : 'Close';
  }
  const api = {
    open, close, toggle, update, setPrediction, setCoast, setUrban, setKeyNames, setCountries, loadExtras,
    get isOpen() { return isOpen; },
    get waypoints() { return route.waypoints; },
    setWaypoints(list) { setWaypoints(list); redraw(); },
    onjump: null, onskipfinal: null, onroute: null,
    openRoute: (icao) => openRoute(icao),
    get routeOpen() { return !routeEl.hidden; },
    // Dev hook: open the jump confirm at a fraction along the path.
    _devScreen(x, y) { const r = canvas.getBoundingClientRect(); return [r.left + X(x), r.top + Y(y)]; },
    _devConfirm(f) { const i = Math.floor(clamp(f, 0, 1) * (ahead().length - 1)); const s = ahead()[i]; if (s) showConfirm(s); },
    // Dev hooks (v0.6.0): centre the view on a map point at a scale; time n full draws (ms each).
    _devLabelBoxes() { return { airports: [...labelLayout().values()].map((b) => ({ x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 })), runways: MAPLABELS81 ? rwyDrawn.slice() : rwyAll.slice(), final: finalBox }; },   // v0.8.1 (map labels)
    _devView(x, y, mPerPx) { cx = x; cy = y; k = 1 / mPerPx; layoutSig = ''; placeSig = ''; if (isOpen) draw(); },
    _devPlaces() { return urbanL && CITY_AREAS ? placeLayout().map((p) => ({ name: p.name, x: p.x, y: p.y, pop: p.pop })) : []; },   // v0.6.3: the names written now
    // v0.7.4: switch the new layers off and on again, for timing ({ relief, countries, terminals } as booleans)
    _devLayers(o) {
      for (const n of Object.keys(L7)) {
        if (!(n in o)) continue;
        if (!o[n] && L7[n]()) { _devKeep[n] = L7[n](); L7set[n](null); }
        if (o[n] && _devKeep[n]) { L7set[n](_devKeep[n]); delete _devKeep[n]; }
      }
      if (isOpen) draw();
    },
    _devTerminals(icao) { return (termLabels?.[icao] || []).map((L) => ({ ...L, sx: X(L.x), sy: Y(L.y) })); },
    _devCountries() { return countriesL ? countryLayout().map((n) => ({ name: n.name, box: n.box, alpha: n.alpha })) : []; },
    _devDrawMs(n = 20) { const t = performance.now(); for (let i = 0; i < n; i++) draw(); return (performance.now() - t) / n; },
    // Dev hook: a point on an airport's label (its ICAO code), in page px.
    _devLabel(icao) {
      const a = airportList(airports).find((x) => x.icao === icao), r = canvas.getBoundingClientRect();
      const B = a && labelLayout().get(a); return B ? [r.left + B.x0 + 12, r.top + B.y0 + 7] : null;
    },
  };

  const X = (x) => W / 2 + (x - cx) * k, Y = (y) => H / 2 - (y - cy) * k;
  const toMapXY = (sx, sy) => [cx + (sx - W / 2) / k, cy - (sy - H / 2) / k];

  function sizeCanvas() {
    const r = el.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 3);
    W = Math.max(1, r.width); H = Math.max(1, r.height);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
  }

  function routePts() {
    if (!view?.state) return [];
    const st = view.state, pts = [[st.pos.x, st.pos.y], ...(view.waypoints || route.waypoints)];
    if (view.dest) pts.push(thresholdOf(view.dest));
    return pts;
  }
  const ahead = () => (view?.state ? samples.filter((s) => s.t >= view.state.t - 0.01) : samples);

  function fit() {
    const pts = routePts();
    if (!pts.length) {
      const E = mapExtent(); cx = (E.x0 + E.x1) / 2; cy = (E.y0 + E.y1) / 2; k = Math.min((W - 40) / (E.x1 - E.x0), (H - 120) / (E.y1 - E.y0)); return;
    }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of pts.concat(ahead().map((s) => [s.x, s.y]))) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const span = Math.max(x1 - x0, y1 - y0, 60000);
    cx = (x0 + x1) / 2; cy = (y0 + y1) / 2;
    k = Math.min((W - 160) / Math.max(x1 - x0, 30000), (H - 200) / Math.max(y1 - y0, 30000), Math.min(W, H) / span);
  }

  function open() {
    if (isOpen) return;
    isOpen = true; el.hidden = false; sizeCanvas(); fit(); hideConfirm(); redraw();
  }
  function close() { if (!isOpen) return; isOpen = false; el.hidden = true; hideConfirm(); closeRoute(); tip.hidden = true; }
  function toggle() { isOpen ? close() : open(); }
  function setCoast(c) { coastL = c ? buildCoast(c) : null; redraw(); }
  function setUrban(u) { urbanL = u ? buildUrban(u) : null; placeSig = ''; redraw(); }
  function setCountries(doc) { countriesL = buildCountries(doc); redraw(); }
  // v0.7.4: the map's own extra layers from the region's data folder (regions.js dataUrl()): the country borders and
  // names. A missing file draws nothing. main.js calls it once; the dev page too.
  function loadExtras(base) {
    const get = (f) => fetch(base + f).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    return Promise.all([get('country-lines.json').then(setCountries), get('terminal-labels.json').then((d) => { termLabels = d?.airports || null; redraw(); }),
      loadRelief(base).then((r) => { relief = r; redraw(); })]);
  }
  function setPrediction(list) { samples = Array.isArray(list) ? list : []; hover = null; redraw(); }

  function update(v) {
    view = v;
    if (!isOpen || !v?.state) return;
    const st = v.state, ap = v.ap || {};
    const sig = [Math.round(X(st.pos.x)), Math.round(Y(st.pos.y)), Math.round(st.hdg * 50), ap.ap, ap.hdgDeg, ap.altFt, v.timeScale,
      Math.round((v.timeScaleActual || 0) * 10), v.paused, Math.round(st.t / 2), v.dest?.ident].join()
      + (MAP79 ? `|${v.taxiPhase}|${v.taxiAssigned?.points?.length}|${v.taxiAssigned?.points?.[0]?.[0]}` : '');   // v0.7.9: a new or dropped taxi route redraws
    if (sig !== lastSig) { lastSig = sig; redraw(); }
  }

  function redraw() {
    dirty = true;
    if (!isOpen || raf) return;
    const wait = Math.max(0, 1000 / 30 - (performance.now() - lastDraw));
    raf = setTimeout(() => requestAnimationFrame(() => { raf = 0; if (dirty && isOpen) draw(); }), wait);
  }

  // ---- drawing ----
  function draw() {
    dirty = false; lastDraw = performance.now();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#06101c'; ctx.fillRect(0, 0, W, H);
    const box = { x0: cx - W / 2 / k, x1: cx + W / 2 / k, y0: cy - H / 2 / k, y1: cy + H / 2 / k };
    const tf = (x, y, o) => { o[0] = X(x); o[1] = Y(y); return o; };
    if (coastL) {
      const lod = coastL.lod(1 / k);
      if (coastL.region) {
        // v0.6.0: the region's coast, by level of detail and only the cells in view (common.js).
        ctx.beginPath(); traceLand(ctx, coastL, lod, box, tf, 1.5 / k);
        ctx.fillStyle = '#1c2a22'; ctx.fill('evenodd');
        // v0.7.4 (item 11): the colour by height over the land. Its 2 km cells blur over the shore close in, so closer
        // than 600 m a pixel the sea is painted again over it (the view's rectangle with the land cut out): cheaper
        // than a clip to the coast (about 12 ms a draw close in) or a pattern fill (worse).
        if (relief) {
          drawRelief(box);
          if (1 / k < 600) {
            ctx.beginPath(); ctx.rect(-2, -2, W + 4, H + 4); traceLand(ctx, coastL, lod, box, tf, 1.5 / k);
            ctx.fillStyle = '#06101c'; ctx.fill('evenodd');
            ctx.beginPath(); traceLand(ctx, coastL, lod, box, tf, 1.5 / k);   // (the land path again, for the city areas' clip)
          }
        }
        // v0.6.3: the city areas, on the land only (the same path clips them, so none spills over a harbour).
        if (urbanL && CITY_AREAS) {
          // (Clipped only closer in than 600 m a pixel: further out a shape's overhang is under a pixel, and the
          // clip to the whole region's coast would double the draw's cost.)
          const clip = 1 / k < 600;
          if (clip) { ctx.save(); ctx.clip('evenodd'); }
          ctx.beginPath(); traceRings(ctx, urbanL.rings, urbanL.lod(1 / k), box, tf, 4 / k, true);
          ctx.fillStyle = URBAN_FILL; ctx.fill('evenodd');
          if (clip) ctx.restore();
        }
        ctx.beginPath(); traceCoastLines(ctx, coastL, lod, box, tf, 1.5 / k);
        ctx.strokeStyle = '#46775a'; ctx.lineWidth = 1; ctx.stroke();
      } else {
        ctx.beginPath(); traceRings(ctx, coastL.land, lod, box, tf, 1.5 / k);
        ctx.fillStyle = '#1c2a22'; ctx.fill('evenodd');
        ctx.strokeStyle = '#46775a'; ctx.lineWidth = 1; ctx.stroke();
      }
      ctx.beginPath(); traceRings(ctx, coastL.water, lod, box, tf, 2 / k, true);
      ctx.fillStyle = '#0b2236'; ctx.fill('evenodd');
    }
    // v0.7.4 (item 10): the land borders between countries, a warm grey dash-dot (LINE.border).
    if (countriesL) {
      ctx.beginPath(); traceBorders(ctx, countriesL, countriesL.lod(1 / k), box, tf, { x0: -20, y0: -20, x1: W + 20, y1: H + 20 });
      ctx.strokeStyle = LINE.border.color; ctx.lineWidth = LINE.border.width; ctx.setLineDash(LINE.border.dash); ctx.lineJoin = 'round';
      ctx.stroke(); ctx.setLineDash([]);
    }
    // The edge of the world data.
    {
      // v0.6.0: the region's rectangle, and inside it, fainter, the 250 m data's.
      const E = mapExtent(), F = fineExtent(), sbox = { x0: -20, y0: -20, x1: W + 20, y1: H + 20 };
      // v0.7.4 (items 2 and 3): the inner border three times v0.7.3's 0.09, still dotted and under the region's edge
      // in weight; its staircases cut diagonally (map-outline.js smoothOutline(), drawing only).
      ctx.strokeStyle = LINE.inner.color; ctx.lineWidth = LINE.inner.width; ctx.setLineDash(LINE.inner.dash); ctx.lineCap = 'round';
      // v0.6.3: the 250 m data's own outline (its tiles' outer sides); its bounding rectangle until the manifest is read.
      const edges = fineOutline();
      if (edges) {
        if (edges !== innerEdges) { innerEdges = edges; innerRings = smoothOutline(edges); }
        ctx.beginPath();
        for (const r of innerRings) traceClipped(ctx, r.flatMap(([x, y]) => [X(x), Y(y)]), true, sbox);
      } else { ctx.beginPath(); traceClipped(ctx, [X(F.x0), Y(F.y0), X(F.x1), Y(F.y0), X(F.x1), Y(F.y1), X(F.x0), Y(F.y1)], true, sbox); }
      // the casing first (larger dark dots), then the dots on it
      ctx.strokeStyle = LINE.inner.casing; ctx.lineWidth = LINE.inner.casingWidth; ctx.stroke();
      ctx.strokeStyle = LINE.inner.color; ctx.lineWidth = LINE.inner.width; ctx.stroke();
      ctx.lineCap = 'butt';
      ctx.setLineDash([]); ctx.strokeStyle = LINE.edge.casing; ctx.lineWidth = LINE.edge.casingWidth;   // the edge: a dark casing under white dashes
      { const P = outlineIsRect() ? [[E.x0, E.y0], [E.x1, E.y0], [E.x1, E.y1], [E.x0, E.y1]] : regionOutline();
        ctx.beginPath(); traceClipped(ctx, P.flatMap(([x, y]) => [X(x), Y(y)]), true, sbox); ctx.stroke(); }
      ctx.strokeStyle = LINE.edge.color; ctx.lineWidth = LINE.edge.width; ctx.setLineDash(LINE.edge.dash);
      // v0.7.0: the region's outline where it isn't a rectangle (Europe's: its corners cut, a diagonal in the south-east).
      // (v0.7.4: both cut to the screen, traceClipped(): dashing their whole length cost tens of ms a draw close in.)
      const P = outlineIsRect() ? [[E.x0, E.y0], [E.x1, E.y0], [E.x1, E.y1], [E.x0, E.y1]] : regionOutline();
      ctx.beginPath(); traceClipped(ctx, P.flatMap(([x, y]) => [X(x), Y(y)]), true, sbox); ctx.stroke();
    }
    ctx.setLineDash([]);

    if (urbanL && CITY_AREAS && coastL?.region) drawPlaces();   // v0.6.3: under the airports, the route and the path
    if (countriesL) drawCountryNames();   // v0.7.4: fading in as the map zooms out; never over a label, the lines or the aircraft
    drawAirports();
    const st = view?.state;
    // The line to the destination (magenta), with its waypoints.
    const pts = routePts();
    if (pts.length > 1 && view?.dest) {
      ctx.strokeStyle = C.magenta; ctx.lineWidth = 2.5;
      ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y)))); ctx.stroke();
      // 15 nm final fix on the extended centreline.
      const h = (view.dest.hdgGridDeg || 0) * DEG, [tx, ty] = pts[pts.length - 1];
      const fx = tx - Math.sin(h) * 15 * NM, fy = ty - Math.cos(h) * 15 * NM;
      if (!view.dest.circling && (view.dest.use === 'takeoff' || view.dest.use === 'closed')) {   // v0.7.5: the AIP's use as a note; the final is drawn as any other's (v0.7.0 drew none, and "TAKE-OFF ONLY")
        ctx.font = font(11); ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = 'rgba(255,255,255,0.7)';
        ctx.fillText(view.dest.use === 'takeoff' ? 'TAKE-OFFS ONLY IN THE AIP' : 'NOT IN USE IN THE AIP', X(tx) + 10, Y(ty) + 14);
      }
      if (view.dest.circling) {   // v0.6.2: no straight-in final to it (Gimhae 18L, 18R), so no 15 nm final drawn
        ctx.font = font(11); ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = 'rgba(255,255,255,0.7)';
        ctx.fillText('CIRCLING ONLY', X(tx) + 10, Y(ty) + 14);
      } else {
        ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1.2; ctx.setLineDash([5, 5]);
        ctx.beginPath(); ctx.moveTo(X(tx), Y(ty)); ctx.lineTo(X(fx), Y(fy)); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = C.white; ctx.beginPath(); ctx.arc(X(fx), Y(fy), 3, 0, Math.PI * 2); ctx.fill();
        ctx.font = font(11); ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = 'rgba(255,255,255,0.7)';
        // v0.7.4 (second pass): the label's first place round the fix that keeps off every airport's label and dot
        const tw = ctx.measureText('15 NM FINAL').width, fxs = X(fx), fys = Y(fy);
        const boxes = [...labelLayout().values()];
        for (const a of airportList(airports)) { const [ox, oy] = originOf(a); boxes.push({ x0: X(ox) - 6, y0: Y(oy) - 6, x1: X(ox) + 6, y1: Y(oy) + 6 }); }
        const spots = [[fxs + 6, fys], [fxs - 6 - tw, fys], [fxs - tw / 2, fys - 12], [fxs - tw / 2, fys + 12], [fxs + 6, fys - 14], [fxs - 6 - tw, fys + 14]];
        for (const d of [28, 44]) spots.push([fxs + 6, fys + d], [fxs + 6, fys - d], [fxs - 6 - tw, fys + d], [fxs - 6 - tw, fys - d], [fxs - tw / 2, fys + d], [fxs - tw / 2, fys - d]);
        if (MAPLABELS81) boxes.push(...rwyDrawn, ...overlayBoxes());   // v0.8.1: and off the runways' end labels and the panels
        const spot = spots.find(([x, y]) => boxes.every((q) => x + tw < q.x0 || x > q.x1 || y + 7 < q.y0 || y - 7 > q.y1));
        finalBox = spot ? { x0: spot[0], x1: spot[0] + tw, y0: spot[1] - 7, y1: spot[1] + 7 } : null;
        if (spot) ctx.fillText('15 NM FINAL', spot[0], spot[1]);   // (nowhere free: the fix's dot alone, never over a label)
      }
      const wps = view.waypoints || route.waypoints;
      wps.forEach(([x, y], i) => {
        ctx.fillStyle = '#000'; ctx.strokeStyle = C.magenta; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.arc(X(x), Y(y), 7, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = C.white; ctx.font = font(10, true); ctx.textAlign = 'center'; ctx.fillText(String(i + 1), X(x), Y(y) + 0.5);
      });
    }
    // The predicted path (bright), with a time mark every 5 minutes.
    const ah = ahead();
    if (ah.length > 1 && st) {
      ctx.save();
      ctx.shadowColor = PRED_GLOW; ctx.shadowBlur = 10;
      ctx.strokeStyle = PRED; ctx.lineWidth = 3.5; ctx.lineJoin = 'round';
      ctx.beginPath(); ctx.moveTo(X(st.pos.x), Y(st.pos.y)); for (const s of ah) ctx.lineTo(X(s.x), Y(s.y)); ctx.stroke();
      ctx.restore();
      ctx.font = font(11, true); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      let nextMark = 5;
      for (const s of ah) {
        const m = (s.t - st.t) / 60;
        if (m >= nextMark) {
          ctx.fillStyle = PRED; ctx.beginPath(); ctx.arc(X(s.x), Y(s.y), 4, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = 'rgba(0,0,0,0.65)'; const t = `+${nextMark}`; const tw = ctx.measureText(t).width;
          ctx.fillRect(X(s.x) + 7, Y(s.y) - 8, tw + 6, 16);
          ctx.fillStyle = PRED; ctx.fillText(t, X(s.x) + 10, Y(s.y));
          nextMark += m > 30 ? 10 : 5;
        }
      }
      if (hover) {
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.fillStyle = PRED;
        ctx.beginPath(); ctx.arc(X(hover.x), Y(hover.y), 7, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
      if (pending?.jump) {
        const s = pending.jump;
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5; ctx.fillStyle = PRED;
        ctx.beginPath(); ctx.arc(X(s.x), Y(s.y), 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
      // The path ends in the terrain: a red cross at the impact, dashed from the last sample.
      const end = ah[ah.length - 1];
      if (end.terrain) {
        const p = end.impact || end, ix = X(p.x), iy = Y(p.y);
        ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(X(end.x), Y(end.y)); ctx.lineTo(ix, iy); ctx.stroke(); ctx.setLineDash([]);
        ctx.strokeStyle = '#ff3b30'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(ix - 7, iy - 7); ctx.lineTo(ix + 7, iy + 7); ctx.moveTo(ix + 7, iy - 7); ctx.lineTo(ix - 7, iy + 7); ctx.stroke();
      }
    }
    if (MAP79 && st) drawTaxiRoute(st);   // v0.7.9: the assigned taxi route, under the aircraft
    if (st) drawAircraft(st);
    drawScale();
    drawLegend();   // v0.7.4: the colour by height's legend, bottom left
    drawInfo();
  }

  function drawAirports() { drawAirportsRegion(); }
  // ---- v0.6.0: eleven airports across 2,250 km; twelve since v0.6.1 ----
  // Each airport's label (its ICAO code over its short name) goes in the first of four places
  // round it (up right, up left, down right, down left) that overlaps no label placed before it
  // and no other airport; if none is free, the code alone; if that isn't free either, no label
  // (its runways still pick it). The destination is placed first. Close pairs (Pudong and
  // Hongqiao, Haneda and Narita) take opposite sides. Laid out once per view and reused by the
  // drawing and the pointer.
  const LBL_ICAO = font(13, true), LBL_NAME = font(11);
  const JOINT_MARK_W = 11;   // v0.7.9: the joint fields' diamond after the code (its room in the label's box)
  const kindOf = (apt) => (MAP79 ? airportKind(apt.icao) : 'civil');
  let layoutSig = '', layoutMap = new Map();
  const originOf = (apt) => apt.origin || [apt.runways?.[0]?.ends[0].x || 0, apt.runways?.[0]?.ends[0].y || 0];
  function labelLayout() {
    const list = airportList(airports), dest = destAirport();
    const sig = [W, H, cx, cy, k, list.length, dest?.icao, !!relief].join();
    if (sig === layoutSig) return layoutMap;
    layoutSig = sig; layoutMap = new Map();
    const order = dest ? [dest, ...list.filter((a) => a !== dest)] : list.slice();
    const dots = list.map((a) => { const [ox, oy] = originOf(a); return [X(ox), Y(oy)]; });
    const placed = [];
    const LB = legendBox(); if (LB) placed.push(LB);   // v0.7.4: not under the colour by height's legend
    const free = (b, self) => placed.every((q) => b.x1 < q.x0 || b.x0 > q.x1 || b.y1 < q.y0 || b.y0 > q.y1)
      && dots.every(([dx, dy], i) => i === self || dx < b.x0 - 6 || dx > b.x1 + 6 || dy < b.y0 - 6 || dy > b.y1 + 6);
    for (const apt of order) {
      const self = list.indexOf(apt), [px, py] = dots[self];
      ctx.font = LBL_ICAO; const wi = ctx.measureText(apt.icao).width + (MAP79 && airportKind(apt.icao) === 'joint' ? JOINT_MARK_W : 0);
      const name = nameOf(apt);
      ctx.font = LBL_NAME; const wn = ctx.measureText(name).width;
      const off = Math.max(10, 2200 * k);
      let got = null;
      for (const withName of [true, false]) {
        const w = withName ? Math.max(wi, wn) : wi, h = withName ? 30 : 16;
        for (const [sxs, sys] of [[1, -1], [-1, -1], [1, 1], [-1, 1]]) {
          const x0 = sxs > 0 ? px + off : px - off - w;
          const y0 = sys < 0 ? py - off - h + 7 : py + off - 7;
          const b = { x0: x0 - 3, y0: y0 - 2, x1: x0 + w + 3, y1: y0 + h };
          if (free(b, self)) { got = { ...b, tx: x0, ty: y0, left: sxs < 0, name: withName ? name : '' }; break; }
        }
        if (got) break;
      }
      if (got) { placed.push(got); layoutMap.set(apt, got); }
    }
    return layoutMap;
  }
  // ---- v0.6.3: the cities' names (Shane: "their English names appearing in that area, like google maps") ----
  // Picked by population and zoom, never touching an airport's label or dot (common.js pickPlaces()); laid out
  // once per view. Drawn before the airports, the route and the path, which stay on top.
  let placeSig = '', placeList = [];
  function placeLayout() {
    const sig = [W, H, cx, cy, k, airportList(airports).length, destAirport()?.icao].join();
    if (sig === placeSig) return placeList;
    placeSig = sig;
    const taken = [];
    for (const B of labelLayout().values()) taken.push(B);
    for (const a of airportList(airports)) { const [ox, oy] = originOf(a); taken.push({ x0: X(ox) - 7, y0: Y(oy) - 7, x1: X(ox) + 7, y1: Y(oy) + 7 }); }
    // And the map's own overlays (the bar, the help's lines, the info, the scale bar at the bottom right): a name
    // under them can't be read.
    taken.push(...overlayBoxes());
    placeList = pickPlaces(urbanL.places, {
      k, W, H, taken, toScreen: (x, y, o) => { o[0] = X(x); o[1] = Y(y); return o; },
      measure: (name, st) => { ctx.font = font(st.px, st.bold); return ctx.measureText(name).width; },
    });
    return placeList;
  }
  // ---- v0.7.4 (item 11): the colour by height and its legend ----
  function drawRelief(box) {
    const R = relief, top = R.y0 + R.ny * R.cell;
    // the cells under the view, one more on each side for the smoothing
    const cx0 = Math.max(0, Math.floor((box.x0 - R.x0) / R.cell) - 1), cx1 = Math.min(R.nx, Math.ceil((box.x1 - R.x0) / R.cell) + 1);
    const cy0 = Math.max(0, Math.floor((top - box.y1) / R.cell) - 1), cy1 = Math.min(R.ny, Math.ceil((top - box.y0) / R.cell) + 1);
    if (cx1 <= cx0 || cy1 <= cy0) return;
    const dx = X(R.x0 + cx0 * R.cell), dy = Y(top - cy0 * R.cell), dw = (cx1 - cx0) * R.cell * k, dh = (cy1 - cy0) * R.cell * k;
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'medium';
    ctx.drawImage(R.canvas, cx0, cy0, cx1 - cx0, cy1 - cy0, dx, dy, dw, dh);
  }
  const LEGEND = { x: 18, w: 40, h: 9 };
  function legendBox() {
    if (!relief) return null;
    const n = RELIEF_BANDS.length + (relief.polders ? 1 : 0);
    // above the info box (bottom left), whatever its height now
    const r = info.getBoundingClientRect(), cr = canvas.getBoundingClientRect();
    const bottom = r.height > 4 ? r.top - cr.top - 8 : H - 12;
    const kr = kindRow();   // v0.7.9: the airports' kinds, a row above the heights (none with the switch off)
    const x1 = LEGEND.x + RELIEF_BANDS.length * LEGEND.w + (relief.polders ? 12 + LEGEND.w + 34 : 14);
    return { x0: LEGEND.x - 6, y0: bottom - 44 - (kr ? KIND_ROW_H : 0), x1: kr ? Math.max(x1, LEGEND.x + kr.w + 8) : x1, y1: bottom };
  }
  // v0.7.9 (map), item 2: the legend's row of the airports' kinds this region has (East Asia: no pure base), measured once.
  const KIND_ROW_H = 20;
  let kindRowCache;
  function kindRow() {
    if (!MAP79) return null;
    if (kindRowCache !== undefined) return kindRowCache;
    const have = new Set(airportList(airports).map((a) => airportKind(a.icao)));
    const items = [['civil', 'airport'], ['base', KIND_NOTE.base], ['joint', KIND_NOTE.joint]].filter(([kd]) => have.has(kd));
    if (items.length < 2) { kindRowCache = null; return null; }
    const f = ctx.font; ctx.font = font(10);
    let w = 0;
    const row = items.map(([kd, text]) => { const tw = ctx.measureText(text).width, it = { kd, text, x: w }; w += 14 + (kd === 'joint' ? 10 : 0) + tw + 16; return it; });
    ctx.font = f;
    kindRowCache = { items: row, w: w - 16 };
    return kindRowCache;
  }
  function drawKindRow(B, kr) {
    const y = B.y0 + 11;
    ctx.font = font(10); ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    for (const it of kr.items) {
      const x = LEGEND.x + it.x;
      ctx.fillStyle = it.kd === 'base' ? KIND_COLOR.base : C.cyan;
      ctx.beginPath(); ctx.arc(x + 4, y, 3.5, 0, Math.PI * 2); ctx.fill();
      let tx = x + 14;
      if (it.kd === 'joint') { jointMark(x + 16, y, 3.5); tx += 10; }
      ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.fillText(it.text, tx, y);
    }
  }
  function drawLegend() {
    const B = legendBox(); if (!B) return;
    ctx.fillStyle = 'rgba(6,16,28,0.72)'; ctx.fillRect(B.x0, B.y0, B.x1 - B.x0, B.y1 - B.y0);
    const kr = kindRow();
    if (kr) drawKindRow(B, kr);
    const y0 = B.y0 + (kr ? KIND_ROW_H : 0);   // the heights' part, under the kinds' row (v0.7.8's B.y0)
    const y = y0 + 18;
    ctx.font = font(10); ctx.textBaseline = 'top'; ctx.textAlign = 'center'; ctx.fillStyle = 'rgba(255,255,255,0.7)';
    let x = LEGEND.x;
    ctx.textAlign = 'left'; ctx.fillText('HEIGHT, FT', x, y0 + 5); ctx.textAlign = 'center';
    RELIEF_BANDS.forEach((b, i) => {
      ctx.fillStyle = `rgb(${b.rgb.map((c) => Math.round(c * 1.15)).join(',')})`; ctx.fillRect(x, y, LEGEND.w - 1, LEGEND.h);
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.fillText(b.ft ? b.ft.toLocaleString('en-US') : '0', x, y + LEGEND.h + 3);
      x += LEGEND.w;
    });
    if (relief.polders) {
      x += 12;
      ctx.fillStyle = `rgb(${POLDER_RGB.join(',')})`; ctx.fillRect(x, y, LEGEND.w - 1, LEGEND.h);
      ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.textAlign = 'left'; ctx.fillText('below sea', x, y + LEGEND.h + 3);
    }
    ctx.textBaseline = 'middle';
  }
  function overlayBoxes() {
    const out = [], cr = canvas.getBoundingClientRect();
    for (const q of el.querySelectorAll('.fsui-map-bar, .fsui-map-help, .fsui-map-info')) {
      const r = q.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) out.push({ x0: r.left - cr.left - 6, y0: r.top - cr.top - 6, x1: r.right - cr.left + 6, y1: r.bottom - cr.top + 6 });
    }
    out.push({ x0: W - 200, y0: H - 150, x1: W, y1: H });
    const L = legendBox(); if (L) out.push(L);
    return out;
  }
  // ---- v0.7.4: the countries' names (item 10) ----
  // Laid out each draw (a few dozen names at most): they keep off the airports' labels and dots, the cities' names,
  // the map's panels, the aircraft, the magenta route and the predicted path, whichever moves.
  const COUNTRY_PX = 13, COUNTRY_FONT = font(COUNTRY_PX, true), COUNTRY_SPACING = '2.5px';
  function countryLayout() {
    const taken = overlayBoxes();
    for (const B of labelLayout().values()) taken.push(B);
    for (const a of airportList(airports)) { const [ox, oy] = originOf(a); taken.push({ x0: X(ox) - 8, y0: Y(oy) - 8, x1: X(ox) + 8, y1: Y(oy) + 8 }); }
    if (urbanL && CITY_AREAS && coastL?.region) {
      for (const p of placeLayout()) { ctx.font = font(p.px, p.bold); const w = ctx.measureText(p.name).width; taken.push({ x0: p.x - w / 2 - 3, x1: p.x + w / 2 + 3, y0: p.y - p.px / 2 - 3, y1: p.y + p.px / 2 + 3 }); }
    }
    const st = view?.state, lines = [];
    if (st) taken.push({ x0: X(st.pos.x) - 18, y0: Y(st.pos.y) - 18, x1: X(st.pos.x) + 18, y1: Y(st.pos.y) + 18 });
    const pts = routePts();
    if (pts.length > 1 && view?.dest) {
      lines.push(pts.flatMap(([x, y]) => [X(x), Y(y)]));
      const h = (view.dest.hdgGridDeg || 0) * DEG, [tx, ty] = pts[pts.length - 1];
      lines.push([X(tx), Y(ty), X(tx - Math.sin(h) * 15 * NM), Y(ty - Math.cos(h) * 15 * NM)]);
    }
    const ah = ahead();
    if (ah.length > 1 && st) { const pl = [X(st.pos.x), Y(st.pos.y)]; for (const s of ah) pl.push(X(s.x), Y(s.y)); lines.push(pl); }
    ctx.font = COUNTRY_FONT; ctx.letterSpacing = COUNTRY_SPACING;
    const list = layoutNames(countriesL, {
      mPerPx: 1 / k, W, H, px: COUNTRY_PX, taken, polylines: lines,
      toScreen: (x, y, o) => { o[0] = X(x); o[1] = Y(y); return o; },
      measure: (t, px) => { ctx.font = font(px, true); return ctx.measureText(t).width; },
    });
    ctx.letterSpacing = '0px';
    return list;
  }
  function drawCountryNames() {
    const list = countryLayout();
    if (!list.length) return;
    ctx.letterSpacing = COUNTRY_SPACING; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    for (const n of list) {
      ctx.font = font(n.px || COUNTRY_PX, true);
      ctx.strokeStyle = `rgba(6,16,28,${0.75 * n.alpha})`; ctx.lineWidth = 3.5; ctx.strokeText(n.name, n.x, n.y);
      ctx.fillStyle = `rgba(222,204,178,${0.78 * n.alpha})`; ctx.fillText(n.name, n.x, n.y);
    }
    ctx.letterSpacing = '0px';
  }
  function drawPlaces() {
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    for (const p of placeLayout()) {
      ctx.font = font(p.px, p.bold);
      ctx.strokeStyle = 'rgba(6,16,28,0.8)'; ctx.lineWidth = 3; ctx.strokeText(p.name, p.x, p.y);
      ctx.fillStyle = `rgba(232,236,244,${p.alpha})`; ctx.fillText(p.name, p.x, p.y);
    }
  }
  // ---- v0.7.4 (item 1): the terminals, zoomed in to an airport: every terminal building's shape filled quietly
  // (under the runways), and the passenger terminals' labels by the numbers the airport signs them by
  // (terminal-labels.json, tools/bake_terminal_labels.py). Shapes from 60 m a pixel in, labels from 22.
  const TERM_SHAPES_MPP = 60, TERM_LABELS_MPP = 22;
  const termCache = new WeakMap();
  function termShapes(apt) {
    let t = termCache.get(apt);
    if (!t) {
      t = (apt.buildings || []).filter((b) => b.kind === 'terminal' && b.points?.length >= 3).map((b) => {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const [x, y] of b.points) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        return { pts: b.points, x0, y0, x1, y1 };
      });
      termCache.set(apt, t);
    }
    return t;
  }
  function drawTerminals(list, box) {
    if (1 / k > TERM_SHAPES_MPP) return;
    ctx.beginPath();
    for (const apt of list) {
      for (const b of termShapes(apt)) {
        if (b.x1 < box.x0 || b.x0 > box.x1 || b.y1 < box.y0 || b.y0 > box.y1) continue;
        b.pts.forEach(([x, y], i) => (i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y)))); ctx.closePath();
      }
    }
    ctx.fillStyle = TERMINAL.fill; ctx.fill();
    ctx.strokeStyle = TERMINAL.edge; ctx.lineWidth = 1; ctx.stroke();
  }
  function drawTerminalLabels(list, box) {
    if (1 / k > TERM_LABELS_MPP || !termLabels) return;
    ctx.font = font(12, true); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    for (const apt of list) {
      for (const L of termLabels[apt.icao] || []) {
        if (L.x < box.x0 || L.x > box.x1 || L.y < box.y0 || L.y > box.y1) continue;
        ctx.strokeStyle = 'rgba(6,16,28,0.85)'; ctx.lineWidth = 3; ctx.strokeText(L.label, X(L.x), Y(L.y));
        ctx.fillStyle = TERMINAL.text; ctx.fillText(L.label, X(L.x), Y(L.y));
      }
    }
  }
  // v0.7.9: the joint fields' mark, a small amber diamond with a dark edge (centred at x, y)
  function jointMark(x, y, r = 4) {
    ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath();
    ctx.fillStyle = KIND_COLOR.joint; ctx.fill(); ctx.strokeStyle = 'rgba(6,16,28,0.85)'; ctx.lineWidth = 1; ctx.stroke();
  }
  function drawAirportsRegion() {
    const list = airportList(airports), lay = labelLayout();
    const vbox = { x0: cx - W / 2 / k, x1: cx + W / 2 / k, y0: cy - H / 2 / k, y1: cy + H / 2 / k };
    rwyDrawn = []; rwyAll = []; finalBox = null;
    const layBoxes = MAPLABELS81 ? [...lay.values()] : null;   // (built once a draw: the code review's 4th)
    if (MAP79) drawGround(list, vbox);   // v0.7.9: the aprons, taxiways and hold bars, under the terminals and runways
    drawTerminals(list, vbox);
    drawTerminalLabels(list, vbox);
    for (const apt of list) {
      const rws = apt.runways || [];
      const kind = kindOf(apt);
      ctx.lineCap = 'butt';
      let longest = 0;
      // v0.8.1 (the code review's 4th): with the labels giving way, the destination's runway comes first and its end's
      // label is always written, so the others give way to it.
      const dst = MAPLABELS81 && view?.dest ? view.dest : null;
      const order = dst && rws.some((r) => r.ends.includes(dst)) ? [...rws].sort((r1, r2) => (r2.ends.includes(dst) ? 1 : 0) - (r1.ends.includes(dst) ? 1 : 0)) : rws;
      for (const rw of order) {
        const [a, b] = rw.ends;
        longest = Math.max(longest, Math.hypot(b.x - a.x, b.y - a.y) * k);
        ctx.strokeStyle = kind === 'base' ? KIND_COLOR.baseRunway : '#d8d8d8'; ctx.lineWidth = Math.max(2.5, (rw.widthM || 45) * k);
        ctx.beginPath(); ctx.moveTo(X(a.x), Y(a.y)); ctx.lineTo(X(b.x), Y(b.y)); ctx.stroke();
        if (k > 0.012) { // closer in than Korea's 0.004: Pudong's and Haneda's parallels pile up
          ctx.fillStyle = C.white; ctx.font = font(11); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          for (const [e, o] of (b === dst ? [[b, a], [a, b]] : [[a, b], [b, a]])) {
            const L = Math.hypot(o.x - e.x, o.y - e.y) || 1;
            // v0.7.4 (second pass): the label block (the name, and closer in the course under it) placed beyond the end
            // along the runway's axis, far enough that the block's box (half its width or height, whichever the axis
            // meets first) clears the runway's stroke: before, the course sat on the runway.
            const two = k > 0.04, bw = two ? 44 : 26, bh = two ? 26 : 13;
            const ux = -(o.x - e.x) / L, uy = (o.y - e.y) / L;   // screen direction away from the runway (y down)
            const reach = Math.min(Math.abs(ux) > 1e-6 ? bw / 2 / Math.abs(ux) : Infinity, Math.abs(uy) > 1e-6 ? bh / 2 / Math.abs(uy) : Infinity);
            const dpx = reach + Math.max(5, (rw.widthM || 45) * k / 2) + 3;
            const lx = X(e.x) + ux * dpx, ly = Y(e.y) + uy * dpx;
            const rb = { x0: lx - bw / 2, x1: lx + bw / 2, y0: ly - bh / 2, y1: ly + bh / 2 };
            rwyAll.push(rb);   // (every end's box, written or not: the dev hook's)
            if (MAPLABELS81) {   // v0.8.1: give way to the airports' labels and the ends' labels already written
              if (e !== dst && (boxHit(rb, rwyDrawn) || boxHit(rb, layBoxes))) continue;
              rwyDrawn.push(rb);
            }
            if (two) {
              ctx.fillText(e.ident, lx, ly - 6);
              ctx.fillText(courseText(runwayCourseMag(e, o)) + '°', lx, ly + 6);   // v0.7.4: the end's course to 0.1° magnetic under its name
            } else ctx.fillText(e.ident, lx, ly);
          }
        }
      }
      if (MAP79 && 1 / k <= GROUND_MPP.rwyNums && nearView(apt, vbox)) paintRunwayNumbers(rws);   // v0.7.9
      const isDest = view?.dest && rws.some((r) => r.ends.includes(view.dest));
      const [ox, oy] = originOf(apt);
      if (longest < 8) { // far out: a dot, so the airport reads
        ctx.fillStyle = isDest ? C.magenta : kind === 'base' ? KIND_COLOR.base : C.cyan;
        ctx.beginPath(); ctx.arc(X(ox), Y(oy), 3, 0, Math.PI * 2); ctx.fill();
      }
      const B = lay.get(apt);
      if (!B) continue;
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.font = LBL_ICAO; ctx.fillStyle = isDest ? C.magenta : kind === 'base' ? KIND_COLOR.base : C.cyan;
      ctx.fillText(apt.icao, B.tx, B.ty + 7);
      if (kind === 'joint') jointMark(B.tx + ctx.measureText(apt.icao).width + 3 + JOINT_MARK_W / 2 - 2, B.ty + 7);
      if (B.name) { ctx.font = LBL_NAME; ctx.fillStyle = 'rgba(255,255,255,0.65)'; ctx.fillText(B.name, B.tx, B.ty + 21); }
    }
    if (MAP79) drawGroundNames();   // v0.7.9: the taxiways' names and the stands' numbers, over the runways
  }

  // ---- v0.7.9 (map), part 2: the airports in full as the map zooms in (map-airports.js) ----
  // The aprons and taxiways as pavement at their widths from 40 m a pixel in, their centrelines from 4, the hold-short
  // bars and the taxiways' names from 9, the runways' numbers painted at their thresholds from 5, the stands' numbers
  // from 2.6 (the map zooms to 1 m a pixel with the switch on; 2 before). Each airport's shapes are built once, in metres
  // from its origin, and drawn through the canvas's transform; only the airports in view are drawn.
  // (first by the runways' box and 4 km round it, which costs nothing, so an airport's shapes are only built near the view)
  const aptBoxes = new WeakMap();
  function nearView(apt, vbox) {
    let b = aptBoxes.get(apt);
    if (!b) {
      b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      for (const rw of apt.runways || []) for (const e of rw.ends) { b.x0 = Math.min(b.x0, e.x); b.x1 = Math.max(b.x1, e.x); b.y0 = Math.min(b.y0, e.y); b.y1 = Math.max(b.y1, e.y); }
      aptBoxes.set(apt, b);
    }
    const m = 4000;
    return !(b.x1 + m < vbox.x0 || b.x0 - m > vbox.x1 || b.y1 + m < vbox.y0 || b.y0 - m > vbox.y1);
  }
  function inView(apt, vbox) {
    if (!nearView(apt, vbox)) return false;
    const S = groundShapes(apt);
    if (!S) return false;
    const b = S.box, m = 200;
    return !(b.x1 + m < vbox.x0 || b.x0 - m > vbox.x1 || b.y1 + m < vbox.y0 || b.y0 - m > vbox.y1);
  }
  function airportTransform(S) {
    // map metres from the airport's origin to device pixels (y up), so a Path2D in metres draws where X(), Y() would
    ctx.setTransform(dpr * k, 0, 0, -dpr * k, dpr * X(S.ox), dpr * Y(S.oy));
  }
  function drawGround(list, vbox) {
    const mpp = 1 / k;
    if (mpp > GROUND_MPP.pave) return;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const apt of list) {
      if (!inView(apt, vbox)) continue;
      const S = groundShapes(apt);
      airportTransform(S);
      ctx.fillStyle = GROUND.pave; ctx.fill(S.aprons);
      ctx.strokeStyle = GROUND.pave;
      for (const t of S.taxi) { ctx.lineWidth = Math.max(t.w, 1.1 * mpp); ctx.stroke(t.path); }
      if (mpp <= GROUND_MPP.centre) {
        ctx.strokeStyle = GROUND.centre; ctx.lineWidth = 1.2 * mpp;
        for (const t of S.taxi) ctx.stroke(t.path);
      }
      if (mpp <= GROUND_MPP.holds) {
        ctx.strokeStyle = GROUND.hold; ctx.lineCap = 'butt'; ctx.lineWidth = Math.max(2.1, 2.4 * mpp);
        if (S.holdsA) ctx.stroke(S.holdsA);
        if (S.holdsB && mpp <= GROUND_MPP.holdsB) { ctx.setLineDash([2.5 * mpp, 2 * mpp]); ctx.stroke(S.holdsB); ctx.setLineDash([]); }
        ctx.lineCap = 'round';
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    ctx.lineCap = 'butt'; ctx.lineJoin = 'miter';
  }
  // The runway's number painted just inside each threshold, reading from the approach (dark on the runway's grey).
  function paintRunwayNumbers(rws) {
    ctx.font = font(12, true); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = GROUND.rwyNum;
    for (const rw of rws) {
      if ((rw.widthM || 45) * k < 15) continue;   // too narrow on the screen for its number
      const [a, b] = rw.ends;
      for (const [e, o] of [[a, b], [b, a]]) {
        const L = Math.hypot(o.x - e.x, o.y - e.y) || 1, ux = (o.x - e.x) / L, uy = (o.y - e.y) / L;
        const d = (e.displacedM || 0) + 30 + 12 / k;   // from the pavement's end: the displaced threshold, then a little in
        const sx = X(e.x + ux * d), sy = Y(e.y + uy * d);
        ctx.save(); ctx.translate(sx, sy); ctx.rotate(Math.atan2(ux, uy)); ctx.fillText(e.ident, 0, 0); ctx.restore();
      }
    }
  }
  let groundSig = '', groundNames = [], groundStands = [];
  let rwyDrawn = [], rwyAll = [], finalBox = null;   // v0.8.1 (map labels): the runway ends' label boxes written this draw, the final's
  const NAME_FONT = font(11, true), STAND_FONT = font(10);
  const textW = new Map();
  const widthOf = (t, f) => { const key = f + '|' + t; let w = textW.get(key); if (w === undefined) { ctx.font = f; w = ctx.measureText(t).width; textW.set(key, w); } return w; };
  function groundLayout() {
    const mpp = 1 / k;
    const sig = [W, H, cx, cy, k, destAirport()?.icao].join();
    if (sig === groundSig) return;
    groundSig = sig; groundNames = []; groundStands = [];
    if (mpp > GROUND_MPP.names) return;
    const vbox = { x0: cx - W / 2 / k, x1: cx + W / 2 / k, y0: cy - H / 2 / k, y1: cy + H / 2 / k };
    const list = airportList(airports).filter((a) => inView(a, vbox));
    if (!list.length) return;
    // kept clear: the airports' labels, the map's panels, the terminals' labels (their text about 12 px high)
    const taken = [...labelLayout().values(), ...overlayBoxes(), ...runwayLabelBoxes()];   // (and the runways' end labels)
    if (termLabels && mpp <= TERM_LABELS_MPP) {
      for (const apt of list) for (const L of termLabels[apt.icao] || []) {
        const w = widthOf(L.label, font(12, true)) + 6;
        taken.push({ x0: X(L.x) - w / 2, x1: X(L.x) + w / 2, y0: Y(L.y) - 9, y1: Y(L.y) + 9 });
      }
    }
    const toScreen = (x, y, o) => { o[0] = X(x); o[1] = Y(y); return o; };
    const view = { x0: 0, y0: 0, x1: W, y1: H };
    // the stands' numbers first when they show (each is where its stand is; the names find room round them)
    if (mpp <= GROUND_MPP.stands) {
      const items = [];
      for (const apt of list) for (const s of groundShapes(apt).stands) items.push({ text: s.ref, x: s.x, y: s.y });
      groundStands = placeAt(items, { toScreen, measure: (t) => widthOf(t, STAND_FONT), h: 12, view, taken });
    }
    const lines = [];
    for (const apt of list) for (const n of groundShapes(apt).names) lines.push({ text: n.ref, pts: n.pts });
    groundNames = MAPNAMES81
      ? placeAlong(rankNames(lines), { toScreen, measure: (t) => widthOf(t, NAME_FONT), h: 15, view, taken, ...namesCap(mpp) })
      : placeAlong(lines, { toScreen, measure: (t) => widthOf(t, NAME_FONT), h: 15, view, taken });
  }
  function drawGroundNames() {
    groundLayout();
    if (!groundNames.length && !groundStands.length) return;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (groundStands.length) {
      ctx.font = STAND_FONT; ctx.lineJoin = 'round';
      for (const s of groundStands) {
        ctx.strokeStyle = 'rgba(6,16,28,0.85)'; ctx.lineWidth = 3; ctx.strokeText(s.text, s.x, s.y);
        ctx.fillStyle = GROUND.standText; ctx.fillText(s.text, s.x, s.y);
      }
      ctx.lineJoin = 'miter';
    }
    if (groundNames.length) {
      ctx.font = NAME_FONT; ctx.lineWidth = 1;
      for (const n of groundNames) {
        const b = n.box;
        ctx.fillStyle = GROUND.nameBox; ctx.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
        ctx.strokeStyle = GROUND.nameEdge; ctx.strokeRect(b.x0 + 0.5, b.y0 + 0.5, b.x1 - b.x0 - 1, b.y1 - b.y0 - 1);
        ctx.fillStyle = GROUND.nameText; ctx.fillText(n.text, n.x, n.y + 0.5);
      }
    }
  }

  // The airport whose label is under the pointer. Labels come first, ahead of the lines over
  // them: they're what you aim at to pick an airport.
  function hitLabel(sx, sy) {
    for (const [apt, B] of labelLayout()) if (sx >= B.x0 - 2 && sx <= B.x1 + 2 && sy >= B.y0 - 2 && sy <= B.y1 + 2) return apt;
    return null;
  }
  // The airport one of whose runways is under the pointer (after the paths, which go first).
  function hitRunway(sx, sy) {
    for (const apt of airportList(airports)) {
      for (const rw of apt.runways || []) {
        const [a, b] = rw.ends;
        const ax = X(a.x), ay = Y(a.y), dx = X(b.x) - ax, dy = Y(b.y) - ay, L2 = dx * dx + dy * dy || 1;
        const t = clamp(((sx - ax) * dx + (sy - ay) * dy) / L2, 0, 1);
        if (Math.hypot(ax + t * dx - sx, ay + t * dy - sy) < Math.max(9, (rw.widthM || 45) * k / 2 + 5)) return apt;
      }
    }
    return null;
  }

  // ---- v0.7.9 (map), item 4: the taxi route the game assigned (gate-flow.js: kind 'out' to a hold, 'in' to a stand),
  // from the aircraft along what is left of it to its end, while it is the route in use: parked at the gate, in the
  // pushback, taxiing out or in. Lined up, airborne or at the stand, gate-flow's phase moves on and it goes.
  const TAXI_PHASES = new Set(['parked', 'pushback', 'taxi', 'taxi-in']);
  const TAXI_LINE = { color: '#ff7a3d', casing: 'rgba(6,16,28,0.8)', text: '#ffb08f' };
  function taxiShown() {
    const r = MAP79 ? view?.taxiAssigned : null;
    return r && TAXI_PHASES.has(view.taxiPhase) && r.points?.length > 1 ? r : null;
  }
  function drawTaxiRoute(st) {
    const r = taxiShown(); if (!r || 1 / k > GROUND_MPP.taxi) return;
    const p = r.points, ax = st.pos.x, ay = st.pos.y;
    // the point of the route nearest the aircraft (the earliest segment if two are as near): the line starts there
    let bi = 0, bd = Infinity, bx = p[0][0], by = p[0][1];
    for (let i = 0; i < p.length - 1; i++) {
      const [x0, y0] = p[i], [x1, y1] = p[i + 1], dx = x1 - x0, dy = y1 - y0, L2 = dx * dx + dy * dy || 1;
      const t = clamp(((ax - x0) * dx + (ay - y0) * dy) / L2, 0, 1), qx = x0 + t * dx, qy = y0 + t * dy;
      const d = Math.hypot(qx - ax, qy - ay);
      if (d < bd - 0.5) { bd = d; bi = i; bx = qx; by = qy; }
    }
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    for (const [style, w] of [[TAXI_LINE.casing, 6.5], [TAXI_LINE.color, 3.5]]) {
      ctx.strokeStyle = style; ctx.lineWidth = w;
      ctx.beginPath(); ctx.moveTo(X(ax), Y(ay)); ctx.lineTo(X(bx), Y(by));
      for (let j = bi + 1; j < p.length; j++) ctx.lineTo(X(p[j][0]), Y(p[j][1]));
      ctx.stroke();
    }
    ctx.lineCap = 'butt'; ctx.lineJoin = 'miter';
    // its end: a ring, and what it is (the hold short of the runway, or the stand)
    const [ex, ey] = p[p.length - 1], sx = X(ex), sy = Y(ey);
    ctx.fillStyle = TAXI_LINE.casing; ctx.strokeStyle = TAXI_LINE.color; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(sx, sy, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    const what = r.kind === 'in' ? (r.stand != null ? `STAND ${r.stand}` : '') : (r.runway ? `HOLD ${r.runway}` : '');
    if (what) {
      // in a dark box, on the first side of the ring (right, left, below, above) clear of the runways' end labels
      ctx.font = font(11, true); ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      const w = ctx.measureText(what).width + 8, h = 16, ends = runwayLabelBoxes();
      const spots = [[sx + 10, sy - h / 2], [sx - 10 - w, sy - h / 2], [sx - w / 2, sy + 10], [sx - w / 2, sy - 10 - h]];
      const [bx0, by0] = spots.find(([x, y]) => ends.every((q) => x + w < q.x0 || x > q.x1 || y + h < q.y0 || y > q.y1)) || spots[0];
      ctx.fillStyle = 'rgba(6,16,28,0.85)'; ctx.fillRect(bx0, by0, w, h);
      ctx.fillStyle = TAXI_LINE.text; ctx.fillText(what, bx0 + 4, by0 + h / 2 + 0.5);
    }
  }

  // the runways' end labels' boxes in view (where drawAirportsRegion() writes each end's name and course)
  function runwayLabelBoxes() {
    const out = [];
    if (!(k > 0.012)) return out;
    const two = k > 0.04, bw = two ? 44 : 26, bh = two ? 26 : 13;
    for (const apt of airportList(airports)) for (const rw of apt.runways || []) {
      const [a, b] = rw.ends;
      for (const [e, o] of [[a, b], [b, a]]) {
        const L = Math.hypot(o.x - e.x, o.y - e.y) || 1, ux = -(o.x - e.x) / L, uy = (o.y - e.y) / L;
        const reach = Math.min(Math.abs(ux) > 1e-6 ? bw / 2 / Math.abs(ux) : Infinity, Math.abs(uy) > 1e-6 ? bh / 2 / Math.abs(uy) : Infinity);
        const dpx = reach + Math.max(5, (rw.widthM || 45) * k / 2) + 3, lx = X(e.x) + ux * dpx, ly = Y(e.y) + uy * dpx;
        if (lx < -60 || lx > W + 60 || ly < -60 || ly > H + 60) continue;
        out.push({ x0: lx - bw / 2 - 2, x1: lx + bw / 2 + 2, y0: ly - bh / 2 - 2, y1: ly + bh / 2 + 2 });
      }
    }
    return out;
  }
  function drawAircraft(st) {
    ctx.save(); ctx.translate(X(st.pos.x), Y(st.pos.y)); ctx.rotate(st.hdg);
    ctx.fillStyle = C.yellow; ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, -12); ctx.lineTo(2, -6); ctx.lineTo(11, 1); ctx.lineTo(11, 4); ctx.lineTo(2, 1); ctx.lineTo(1.5, 8);
    ctx.lineTo(5, 11); ctx.lineTo(5, 13); ctx.lineTo(0, 11.5); ctx.lineTo(-5, 13); ctx.lineTo(-5, 11); ctx.lineTo(-1.5, 8);
    ctx.lineTo(-2, 1); ctx.lineTo(-11, 4); ctx.lineTo(-11, 1); ctx.lineTo(-2, -6); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.restore();
  }

  function drawScale() {
    const targetPx = 120, nmPx = NM * k;
    const steps = [1, 2, 5, 10, 20, 25, 50, 100, 200];
    let n = steps[0]; for (const s of steps) if (s * nmPx <= targetPx) n = s;
    const w = n * nmPx, x = W - 24 - w, y = H - 74;
    ctx.strokeStyle = C.white; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x, y - 5); ctx.lineTo(x, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y - 5); ctx.stroke();
    ctx.fillStyle = C.white; ctx.font = font(12); ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    ctx.fillText(`${n} nm`, x + w / 2, y - 3);
  }

  function drawInfo() {
    const st = view?.state; if (!st) { info.innerHTML = ''; return; }
    const ap = view.ap || {};
    const lines = [];
    const pts = routePts();
    if (view.dest && pts.length > 1) {
      let d = 0; for (let i = 1; i < pts.length; i++) d += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      const icao = airportList(airports).find((a) => a.runways?.some((r) => r.ends.includes(view.dest)))?.icao || '';
      const ete = st.gs > 20 && !st.onGround ? ` · ETE <b>${fmtMin(d / st.gs / 60)}</b>` : '';
      lines.push(`To <b>${icao} ${view.dest.ident}</b>: <b>${Math.round(d / NM)}</b> nm${ete}`);
    }
    lines.push(`<b>${altLabel(st.pos.z * FT)}</b> · <b>${Math.round(st.ias * KT)}</b> kt IAS · GS <b>${Math.round(st.gs * KT)}</b> kt`);
    const ts = view.timeScale || 1, ta = view.timeScaleActual ?? ts;
    const rate = view.paused ? '<span class="amber">PAUSED</span>' : Math.abs(ta - ts) > 0.05 * ts ? `Sim rate <span class="amber">${ts}× (reaching ${ta.toFixed(1)}×)</span>` : `Sim rate <b>${ts}×</b>`;
    lines.push(rate);
    if (!ap.ap) lines.push('<span class="amber">Engage the autopilot to see the predicted path</span>');
    else if (!ahead().length) lines.push('Predicting the path…');
    const html = lines.join('<br>');
    if (info.innerHTML !== html) info.innerHTML = html;
  }
  const fmtMin = (m) => `${Math.floor(m / 60)}:${String(Math.floor(m % 60)).padStart(2, '0')}`;

  // ---- interaction ----
  // Zoomed out to 4 km a pixel (v0.5.8), or far enough to see all of the region.
  function kMin() {
    const E = mapExtent();
    return Math.min(1 / 4000, 0.8 * Math.min(W / (E.x1 - E.x0), H / (E.y1 - E.y0)));
  }
  // The view's centre stays over the region (a long swipe can't lose it).
  function keepInRegion() {
    const E = mapExtent();
    cx = clamp(cx, E.x0, E.x1); cy = clamp(cy, E.y0, E.y1);
  }
  function hitWaypoint(sx, sy) {
    const wps = route.waypoints;
    for (let i = wps.length - 1; i >= 0; i--) if (Math.hypot(X(wps[i][0]) - sx, Y(wps[i][1]) - sy) < 10) return i;
    return -1;
  }
  function hitSegment(sx, sy) {
    const pts = routePts();
    if (!view?.dest) return -1;
    let best = -1, bd = 8;
    for (let i = 0; i < pts.length - 1; i++) {
      const ax = X(pts[i][0]), ay = Y(pts[i][1]), bx = X(pts[i + 1][0]), by = Y(pts[i + 1][1]);
      const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy || 1;
      const t = clamp(((sx - ax) * dx + (sy - ay) * dy) / L, 0, 1);
      const d = Math.hypot(ax + t * dx - sx, ay + t * dy - sy);
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }
  // The sample a click on the bright path picks: within 12 px of the line between two samples
  // (5 s of flight apart, so zoomed in they're far apart), the nearer of the two.
  function hitSample(sx, sy) {
    const a = ahead();
    let best = null, bd = 12;
    for (let i = 0; i < a.length; i++) {
      const px = X(a[i].x), py = Y(a[i].y);
      let d = Math.hypot(px - sx, py - sy), s = a[i];
      if (i + 1 < a.length) {
        const dx = X(a[i + 1].x) - px, dy = Y(a[i + 1].y) - py, L2 = dx * dx + dy * dy;
        if (L2 > 0) {
          const t = clamp(((sx - px) * dx + (sy - py) * dy) / L2, 0, 1);
          const ds = Math.hypot(px + t * dx - sx, py + t * dy - sy);
          if (ds < d) { d = ds; s = t < 0.5 ? a[i] : a[i + 1]; }
        }
      }
      if (d < bd) { bd = d; best = s; }
    }
    return best;
  }
  // A short note by the pointer, for a click that can't jump.
  let hintTimer = 0;
  function hint(text, sx, sy) {
    tip.textContent = text; tip.hidden = false;
    tip.style.left = Math.max(8, Math.min(sx + 14, W - 340)) + 'px'; tip.style.top = sy + 12 + 'px';
    clearTimeout(hintTimer); hintTimer = setTimeout(() => { tip.hidden = true; }, 4000);
  }

  let drag = null;
  const local = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  canvas.addEventListener('pointerdown', (e) => {
    e.stopPropagation(); e.preventDefault();
    if (e.button !== 0) return;
    const [sx, sy] = local(e);
    canvas.setPointerCapture(e.pointerId);
    const wi = hitWaypoint(sx, sy);
    if (wi >= 0) { drag = { kind: 'wp', i: wi, sx, sy, moved: false }; return; }
    // On an airport's label (or, below the paths, its runways): a click offers it as the new
    // destination; a drag still pans.
    const label = hitLabel(sx, sy);
    if (!label) {
      const sample = hitSample(sx, sy), seg = hitSegment(sx, sy);
      if (seg >= 0) { drag = { kind: 'seg', seg, sx, sy, moved: false, sample }; return; }
      if (sample) { drag = { kind: 'sample', sample, sx, sy, moved: false }; return; }
    }
    drag = { kind: 'pan', sx, sy, cx0: cx, cy0: cy, moved: false, airport: label || hitRunway(sx, sy) };
    canvas.classList.add('drag');
  });
  canvas.addEventListener('pointermove', (e) => {
    const [sx, sy] = local(e);
    if (!drag) {
      const label = hitLabel(sx, sy);
      const s = label ? null : hitSample(sx, sy), wp = hitWaypoint(sx, sy) >= 0 || (!label && hitSegment(sx, sy) >= 0);
      const apt = label || (s || wp ? null : hitRunway(sx, sy));
      canvas.classList.toggle('hot', !!(s || wp || apt));
      if (s !== hover) { hover = s; showTip(s, sx, sy); redraw(); } else if (s) showTip(s, sx, sy);
      // v0.6.2: over the magenta line (not a waypoint, a label or the bright path), the heading that follows it.
      const leg = !s && !label && hitWaypoint(sx, sy) < 0 ? hitSegment(sx, sy) : -1;
      if (leg >= 0) { showLegTip(leg, sx, sy); return; }
      if (tipLeg) { tip.hidden = true; tipLeg = false; }
      if (!s && apt) {
        const isDest = apt.runways?.some((r) => r.ends.includes(view?.dest));
        const kn = KIND_NOTE[kindOf(apt)], who = kn ? `${apt.icao}, ${kn}` : apt.icao;   // v0.7.9: a base's or a joint field's kind
        tip.textContent = isDest ? `${who}: click to change the runway` : `${who}: click to fly there instead`;
        tip.hidden = false; tip.style.left = sx + 14 + 'px'; tip.style.top = sy + 12 + 'px';
        tipAirport = true;
      } else if (!s && tipAirport) { tip.hidden = true; tipAirport = false; }
      return;
    }
    if (Math.hypot(sx - drag.sx, sy - drag.sy) > 4) drag.moved = true;
    if (!drag.moved) return;
    if (drag.kind === 'pan') { cx = drag.cx0 - (sx - drag.sx) / k; cy = drag.cy0 + (sy - drag.sy) / k; keepInRegion(); redraw(); }
    else if (drag.kind === 'seg') {
      const wps = route.waypoints.slice(); wps.splice(drag.seg, 0, toMapXY(sx, sy)); setWaypoints(wps);
      drag = { kind: 'wp', i: drag.seg, sx, sy, moved: true }; redraw();
    } else if (drag.kind === 'wp') {
      const wps = route.waypoints.slice(); wps[drag.i] = toMapXY(sx, sy); setWaypoints(wps); redraw();
    }
  });
  const endDrag = (e) => {
    if (!drag) return;
    e.stopPropagation();
    const d = drag; drag = null; canvas.classList.remove('drag');
    if (!d.moved && (d.kind === 'sample' || (d.kind === 'seg' && d.sample))) showConfirm(d.sample);
    else if (!d.moved && d.kind === 'seg') hint(ahead().length
      ? 'Jumps go along the bright path. To jump along this line, turn the HDG towards it first.'
      : `Turn the autopilot on${keyName('ap') ? ` (${keyName('ap')})` : ''}: its bright path is where you can jump to.`, d.sx, d.sy);
    else if (!d.moved && d.kind === 'pan' && d.airport) openRoute(d.airport.icao);
    else if (!d.moved && d.kind === 'pan') hideConfirm();
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', () => { drag = null; canvas.classList.remove('drag'); });
  canvas.addEventListener('dblclick', (e) => {
    e.stopPropagation(); e.preventDefault();
    const [sx, sy] = local(e), wi = hitWaypoint(sx, sy);
    if (wi >= 0) { const wps = route.waypoints.slice(); wps.splice(wi, 1); setWaypoints(wps); redraw(); }
  });
  // Pinch (ctrlKey) or a mouse wheel zooms around the pointer; a two-finger swipe pans.
  el.addEventListener('wheel', (e) => {
    e.preventDefault(); e.stopPropagation();
    if (e.target.closest('.fsui-confirm, .fsui-map-bar, .fsui-route')) return;
    const [sx, sy] = local(e);
    const mouse = !e.ctrlKey && e.deltaX === 0 && (e.deltaMode !== 0 || (Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 50));
    if (e.ctrlKey || mouse) {
      const before = toMapXY(sx, sy);
      const f = Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.0025) * (e.deltaMode === 1 ? 33 : 1));
      k = clamp(k * f, kMin(), MAP79 ? 1 : 1 / 2);   // v0.7.9: to 1 m a pixel, for the stands' numbers
      const after = toMapXY(sx, sy);
      cx += before[0] - after[0]; cy += before[1] - after[1];
    } else { cx += e.deltaX / k; cy -= e.deltaY / k; }
    keepInRegion(); hideConfirm(); redraw();
  }, { passive: false });
  for (const t of ['mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'touchstart']) el.addEventListener(t, (e) => e.stopPropagation());
  el.addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); }); // buttons never take focus

  el.querySelector('.fsui-map-bar').addEventListener('click', (e) => {
    const a = e.target.closest('button')?.dataset.a;
    if (a === 'close') close();
    else if (a === 'centre') { fit(); redraw(); }
    else if (a === 'clear') { setWaypoints([]); redraw(); }
    else if (a === 'route') { if (routeEl.hidden) openRoute(); else closeRoute(); }
    else if (a === 'final') { close(); api.onskipfinal?.(); }
  });
  confirmEl.addEventListener('click', (e) => {
    const a = e.target.closest('button')?.dataset.a;
    if (a === 'yes' && pending?.jump) { const s = pending.jump; hideConfirm(); close(); api.onjump?.(s); }
    else if (a === 'no') { hideConfirm(); }
  });

  function describe(s) {
    const m = Math.max(0, Math.round((s.t - (view?.state?.t ?? s.t)) / 60));
    return { time: `+${m} min`, alt: altLabel(s.z * FT) };
  }
  function showTip(s, sx, sy) {
    if (!s) { tip.hidden = true; return; }
    const d = describe(s);
    tip.textContent = `${d.time} · ${d.alt} · click to jump`;
    tip.hidden = false; tip.style.left = sx + 14 + 'px'; tip.style.top = sy + 12 + 'px';
  }
  // v0.6.2 (Shane: "setting a heading to follow them takes some guessing, so when I hover over them on the map, let it
  // show the heading I have to set to follow that line"): the magnetic heading that holds the leg's track in the wind
  // at the aircraft now (its mean wind, at its true airspeed; none below 40 m/s), at the point under the pointer: a
  // long leg's heading drifts a little along it, as the map's north and the variation turn.
  let tipLeg = false;         // the tip is showing a leg's heading
  function legHeading(seg, x, y) {
    const pts = routePts(), [ax, ay] = pts[seg], [bx, by] = pts[seg + 1];
    const T = Math.atan2(bx - ax, by - ay);                 // the leg's track, grid
    const st = view?.state, w = st?.wind;
    const H = headingForTrack(T, w?.meanX, w?.meanY, st?.tas || 0);
    return { hdg: magDeg(H, x, y), trk: magDeg(T, x, y) };
  }
  const hdg3 = (d) => courseText(d);   // v0.7.4: to 0.1° (it was the whole degree)
  function showLegTip(seg, sx, sy) {
    const [x, y] = toMapXY(sx, sy);
    const { hdg, trk } = legHeading(seg, x, y);
    const wca = ((hdg - trk + 540) % 360) - 180;
    tip.textContent = Math.abs(wca) >= 0.5 ? `Set HDG ${hdg3(hdg)}° to follow this line (track ${hdg3(trk)}°, ${Math.round(Math.abs(wca))}° into the wind)`
      : `Set HDG ${hdg3(hdg)}° to follow this line`;
    tip.hidden = false; tip.style.left = Math.max(8, Math.min(sx + 14, W - 380)) + 'px'; tip.style.top = sy + 12 + 'px';
    tipLeg = true;
  }
  function showConfirm(s) {
    pending = { jump: s };
    const d = describe(s);
    confirmEl.querySelector('.q').textContent = `Jump to ${d.time}, ${d.alt}?`;
    confirmEl.hidden = false; tip.hidden = true;
    const bw = 230, bh = 80;
    confirmEl.style.left = clamp(X(s.x) + 14, 8, W - bw - 8) + 'px';
    confirmEl.style.top = clamp(Y(s.y) - bh - 14, 60, H - bh - 8) + 'px';
    redraw();
  }
  function hideConfirm() { if (pending) { pending = null; redraw(); } confirmEl.hidden = true; }

  // ---- Changing the route (v0.2.1) ----
  // The panel under the bar: the destination, its runway, and what flying there takes. Fly
  // there hands it to main.js (onroute), which may say no (after landing, say).
  let pick = null;            // { icao, ident } chosen in the panel
  let tipAirport = false;     // the tip is showing an airport's hint
  const destAirport = () => airportList(airports).find((a) => a.runways?.some((r) => r.ends.includes(view?.dest))) || null;
  const shortName = (a) => (a.name || '').replace(/ International Airport$| Airport$/, '').replace(/^Seoul /, '');
  // v0.6.0: the airports' own short names (Haneda, Pudong).
  const nameOf = (a) => a.shortName || shortName(a);
  const wrapPi = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  // The runway end you'd fly straight in to from here: the one whose landing direction is
  // nearest the bearing from the aircraft to its threshold.
  function straightIn(apt) {
    const st = view?.state;
    // v0.7.0: a standby runway (runways.js ONE_WAY: Gatwick's 08L/26R, Orly's 02/20) is never the one picked for
    // you; it is only if the airport has nothing else to land on (none does).
    let best = null, bd = Infinity, spare = null, sd = Infinity;
    for (const r of apt.runways || []) {
      for (const [e, o] of [[r.ends[0], r.ends[1]], [r.ends[1], r.ends[0]]]) {
        if (e.circling) continue;   // v0.6.2: not one you'd fly straight in to (Gimhae 18L, 18R)
        if (e.use === 'takeoff' || e.use === 'closed') continue;   // v0.7.0: never the one picked for you (runways.js ONE_WAY: Frankfurt's 18); v0.7.5: it is in the list all the same
        const [tx, ty] = thresholdOf(e), land = Math.atan2(o.x - e.x, o.y - e.y);
        const d = st ? Math.abs(wrapPi(land - Math.atan2(tx - st.pos.x, ty - st.pos.y))) : 0;
        if (e.use === 'standby') { if (d < sd) { sd = d; spare = e.ident; } continue; }
        if (d < bd) { bd = d; best = e.ident; }
      }
    }
    return best ?? spare;
  }
  function openRoute(icao) {
    const list = airportList(airports), cur = destAirport();
    const apt = list.find((a) => a.icao === (icao || cur?.icao)) || list[0];
    if (!apt) return;
    pick = { icao: apt.icao, ident: apt === cur && view?.dest ? view.dest.ident : straightIn(apt) };
    hideConfirm(); tip.hidden = true; tipAirport = false;
    routeEl.hidden = false;
    fillRoute();
  }
  function closeRoute() { routeEl.hidden = true; pick = null; }
  function fillRoute(error = '') {
    if (!pick) return;
    const list = airportList(airports), apt = list.find((a) => a.icao === pick.icao);
    routeEl.querySelector('[data-r="apt"]').innerHTML = list.map((a) =>
      `<button data-icao="${a.icao}" class="${a.icao === pick.icao ? 'on' : ''}" tabindex="-1">${a.icao}<small>${nameOf(a)}</small></button>`).join('');
    // v0.7.5 (Shane, of Barcelona's 20: "I can't select all the runways for landing"): every end, in the order the setup
    // lists them: the ends the AIP lands on, a standby runway's, then the ends it only takes off from or doesn't use
    // (runways.js ONE_WAY: Frankfurt's 18 and 36, Madrid's 14s and 36s, Barcelona's 20), dimmed, with their note.
    const rank = (e) => (e.use === 'standby' ? 1 : e.use === 'takeoff' || e.use === 'closed' ? 2 : e.circling ? 0.5 : 0);   // (a circling-only end after the straight-in ones, as the setup's arrival list)
    const ends = (apt.runways || []).flatMap((r) => r.ends.map((e) => ({ e, r }))).sort((p, q) => rank(p.e) - rank(q.e));
    routeEl.querySelector('[data-r="rwy"]').innerHTML = ends.map(({ e, r }) =>
      `<button data-ident="${e.ident}" class="${e.ident === pick.ident ? 'on' : ''}" title="${courseText(runwayCourseMag(e, r.ends.find((x) => x !== e)))}° · ${Math.round(r.lengthM || 0).toLocaleString()} m${e.ils ? ', ILS' : ''}${rank(e) === 2 ? ', ' + runwayUseNote(apt.icao, e.ident) : ''}"${rank(e) === 2 ? ' style="opacity:0.62"' : ''} tabindex="-1">${e.ident}</button>`).join('');
    const sel = ends.find((x) => x.e.ident === pick.ident);
    const st = view?.state, lines = [];
    if (sel) {
      const same = view?.dest === sel.e;
      lines.push(`<b>${apt.icao} ${sel.e.ident}</b> · course <b>${courseText(runwayCourseMag(sel.e, sel.r.ends.find((x) => x !== sel.e)))}°</b> · ${Math.round(sel.r.lengthM || 0).toLocaleString()} m${sel.e.ils ? ` · ILS CAT ${sel.e.ils}` : ''}${same ? ' · <span class="dim">your destination now</span>' : ''}`);
      // v0.6.2: an end with no straight-in approach (Gimhae 18L, 18R)
      if (rank(sel.e) === 2) lines.push(`<span class="dim">${sel.e.ident} · ${runwayUseNote(apt.icao, sel.e.ident)}: the real airport doesn't land on it; here it is flown as any other, with the game's 3° beam.</span>`);
      if (sel.e.circling) lines.push(`<span class="warn">Circling only: no straight-in approach, so no Skip to final. It's flown by a circle from the approach to ${circleFrom(apt, sel.e.ident)?.ident || 'the other end'}.</span>`);
      if (st) {
        const [tx, ty] = thresholdOf(sel.e), nm = Math.hypot(tx - st.pos.x, ty - st.pos.y) / NM;
        const brg = Math.round(magDeg(Math.atan2(tx - st.pos.x, ty - st.pos.y), st.pos.x, st.pos.y)) || 360;
        lines.push(`<b>${Math.round(nm)}</b> nm direct, bearing <b>${String(brg).padStart(3, '0')}°</b>`);
        // Fuel: the setup's estimate for the trip, allowance for a climb included (on the safe
        // side from cruise), against what's on board.
        const need = Math.round(fuelEstimate(nm, st.type).trip / 100) * 100;
        const fob = Math.round(st.fuelKg / 100) * 100;
        const cls = fob < need ? 'bad' : fob < need + 1200 ? 'warn' : '';
        const what = cls === 'bad' ? 'not enough' : cls === 'warn' ? 'under the 1,200 kg reserve' : 'enough';
        lines.push(`Fuel <b>${fob.toLocaleString()}</b> kg; the trip takes about ${need.toLocaleString()} kg: <span class="${cls}">${what}</span>`);
      }
    }
    if (error) lines.push(`<span class="bad">${error}</span>`);
    routeEl.querySelector('.fsui-route-note').innerHTML = lines.join('<br>');
  }
  routeEl.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !pick) return;
    if (b.dataset.icao) {
      const apt = airportList(airports).find((a) => a.icao === b.dataset.icao), cur = destAirport();
      pick = { icao: apt.icao, ident: apt === cur && view?.dest ? view.dest.ident : straightIn(apt) };
      fillRoute();
    } else if (b.dataset.ident) { pick.ident = b.dataset.ident; fillRoute(); }
    else if (b.dataset.a === 'rcancel') closeRoute();
    else if (b.dataset.a === 'rset') {
      const res = api.onroute ? api.onroute(pick.icao, pick.ident) : { ok: false, error: 'Not available' };
      if (res && res.ok === false) fillRoute(res.error || 'That route can’t be set');
      else { closeRoute(); lastSig = ''; redraw(); }
    }
  });

  window.addEventListener('resize', () => { if (isOpen) { sizeCanvas(); redraw(); } });
  return api;
}
