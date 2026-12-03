"""v0.7.9 (briefs/V0-7-9.md part 3): the main roads, from OpenStreetMap (ODbL), for the city lights at night.

OSM's motorways, trunks, primary roads and motorway links, clipped to the region's map rectangle, simplified and
quantised, in one small gzipped file per 64 km cell of the region's lattice (cell (i, j) covers x0 + i*64 km .. +64 km,
x0/y0 the lattice origin from bake_common.lattice(); 64 km rather than 32 so that data/ holds about 40 % as many
files, each taking a disk block), so the game loads only the
cells near the camera. Written to a staging folder only: FS_ROADS_OUT (required); it refuses the game's data/.

Stages (each its own guarded command; filter skips an extract whose output exists, unless --force):
  filter  osmium tags-filter w/highway=motorway,trunk,primary,motorway_link, one pass per extract, into FS_ROADS_WORK
          (default /tmp/flight-sim/v079/lights/osm/<name>-roads.osm.pbf). The extracts are never read whole by Python.
  bake    pyosmium over the filtered files (node locations from the small files only), dedupe by way id, project
          (bake_common.to_map), clip, Douglas-Peucker to SIMPLIFY_M, cut at the 64 km cells, quantise to 1 m.

  python3 tools/cpu-guard.py --minutes 15 -- /tmp/flight-sim/venv/bin/python -I tools/bake_region_roads.py filter kanto
  FS_ROADS_OUT=/tmp/.../install python3 tools/cpu-guard.py --minutes 15 -- /tmp/flight-sim/venv/bin/python -I \
      tools/bake_region_roads.py bake            (FS_REGION=europe for Europe)

The format (little-endian), roads/<i>_<j>.bin.gz (gzip 9, mtime 0):
  header  u32 magic 'FSR1', u32 lineCount, u32 vertexCount
  lineCount records of 4 bytes: u8 class (0 motorway, 1 trunk, 2 primary, 3 motorway link), u8 flags (bit 0: one way,
      the vertices in the direction of travel), u16 nVerts (2..65535)
  then every line's vertices in record order: its first as u16 x, u16 y, metres east and north of the cell's south-west
      corner (0..64000), the rest as i16 dx, dy from the one before (a line cut at a cell's edge ends exactly on it, and
      the next cell's line starts there).
Only inside the cities: a vertex is kept where Natural Earth's urban areas (reference/raw/ne/ne_10m_urban_areas,
public domain), grown by URBAN_BUF_M, cover its 1 km cell; a road leaving town ends at its last vertex inside. Natural
Earth's roads aren't in reference/raw/, so the countryside's roads are left out (briefs/V0-7-9.md part 3).
roads.json: { version, credit, cell, quant, simplifyM, classes, x0, y0, tiles: { "<i>_<j>": { file, bytes, lines,
  vertices, km: [per class] } }, totals }.
"""
import gzip
import io
import json
import math
import os
import struct
import subprocess
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from bake_common import DATA, EUROPE, RAW, REGION, lattice, to_map, outline_latlon

OSMIUM = '/opt/homebrew/bin/osmium'
WORK = os.environ.get('FS_ROADS_WORK') or os.path.join(RAW, 'osm-roads')   # the filtered extracts (reference/ is not in the repository)
OUT = os.environ.get('FS_ROADS_OUT') or ''
CELL = 64000.0
MAX_SEG_M = 30000.0   # a longer segment gets vertices added, so every delta fits an i16
SIMPLIFY_M = 12.0
URBAN_BUF_M = 2500.0
MASK_CELL = 1000.0
CLASSES = ['motorway', 'trunk', 'primary', 'motorway_link']
TAGS = 'w/highway=motorway,trunk,primary,motorway_link'
# Each region's extracts (reference/raw/osm/<name>-<date>.osm.pbf; South Korea's is reference/raw/south-korea-latest).
EAST_ASIA = ['south-korea', 'north-korea', 'china', 'kanto', 'kansai', 'chubu', 'kyushu', 'chugoku', 'tohoku',
             'hokkaido', 'far-eastern-fed-district']
EUROPE_SRC = ['greater-london', 'ile-de-france', 'hessen', 'surrey', 'west-sussex', 'england-east', 'england-south-west',
              'cheshire', 'greater-manchester', 'scotland', 'ireland-and-northern-ireland', 'belgium', 'noord-holland',
              'duesseldorf-regbez', 'koeln-regbez', 'rheinland-pfalz', 'oberbayern', 'hamburg', 'brandenburg',
              'switzerland', 'austria', 'czech-republic', 'denmark', 'nord-ovest', 'nord-est', 'centro', 'sud',
              'rhone-alpes', 'provence-alpes-cote-d-azur', 'midi-pyrenees', 'pays-de-la-loire', 'madrid', 'cataluna',
              'aragon', 'andalucia', 'galicia', 'portugal']
SOURCES = EUROPE_SRC if EUROPE else EAST_ASIA
if os.environ.get('FS_ROADS81_ONLY'):   # (v0.8.1: a quick trial on a few extracts)
    SOURCES = os.environ['FS_ROADS81_ONLY'].split(',')


def refuse_data(path):
    """The game's data/ is the lead's to install into: never write there."""
    p = os.path.realpath(path)
    d = os.path.realpath(DATA)
    if not path or p == d or p.startswith(d + os.sep):
        sys.exit(f"bake_region_roads: stopped, nothing written. FS_ROADS_OUT must be a staging folder outside the game's "
                 f"data/ (got {path!r}).")


def extract_path(name):
    if name == 'south-korea':
        return os.path.join(RAW, 'south-korea-latest.osm.pbf')
    d = os.path.join(RAW, 'osm')
    hits = sorted(f for f in os.listdir(d) if f.startswith(name + '-') and f.endswith('.osm.pbf')
                  and f[len(name) + 1:-8].isdigit())
    return os.path.join(d, hits[-1]) if hits else None


def filtered_path(name):
    return os.path.join(WORK, name + '-roads.osm.pbf')


def stage_filter(names, force=False):
    os.makedirs(WORK, exist_ok=True)
    for n in names:
        src, out = extract_path(n), filtered_path(n)
        if not src:
            print('no extract', n); continue
        if os.path.exists(out) and not force:
            print('have', out); continue
        subprocess.run([OSMIUM, 'tags-filter', '--overwrite', '-o', out + '.tmp.pbf', src, TAGS], check=True)
        os.replace(out + '.tmp.pbf', out)
        print('filtered', n, os.path.getsize(out))


def region_rect():
    """The map rectangle the roads are kept in: East Asia's 1 km extent, or Europe's outline's box."""
    if EUROPE:
        la, lo = outline_latlon()
        x, y = to_map(la, lo)
        return float(x.min()), float(y.min()), float(x.max()), float(y.max())
    return -1600000.0, -1338000.0, 2110000.0, 1284000.0


def read_ways(names):
    import osmium
    ways = {}

    class H(osmium.SimpleHandler):
        def way(self, w):
            if w.id in ways:
                return
            hw = w.tags.get('highway')
            if hw not in CLASSES:
                return
            try:
                pts = [(n.lat, n.lon) for n in w.nodes]
                ids = (w.nodes[0].ref, w.nodes[len(w.nodes) - 1].ref)
            except osmium.InvalidLocationError:
                return   # (a way cut by the extract's edge: another extract has it whole, or it is left out)
            if len(pts) < 2:
                return
            ow = w.tags.get('oneway', '')
            cls = CLASSES.index(hw)
            one = ow in ('yes', '1', 'true', '-1') or (cls in (0, 3) and ow != 'no')
            if ow == '-1':
                pts.reverse(); ids = ids[::-1]
            ways[w.id] = (cls, one, np.array(pts, dtype=np.float64), ids)

    for n in names:
        p = filtered_path(n)
        if not os.path.exists(p):
            print('missing filtered extract', n, '(run the filter stage)'); continue
        before = len(ways)
        H().apply_file(p, locations=True, idx='flex_mem')
        print('read', n, len(ways) - before, 'ways', flush=True)
    return ways


def merge_ways(ways):
    """Join ways of the same class and direction rule end to end where exactly two of them meet at a node (OSM
    splits a road at every bridge, junction and change of tag): fewer, longer lines, so fewer pieces in the game. A
    one-way line joins only head to tail; a two-way line may be turned round. Returns [(cls, one, latlon array)]."""
    groups = {}
    for wid in sorted(ways):
        cls, one, ll, ids = ways[wid]
        groups.setdefault((cls, one), []).append([ll, ids[0], ids[1]])
    out = []
    for (cls, one), lst in sorted(groups.items()):
        ends = {}
        for k, (ll, a, b) in enumerate(lst):
            ends.setdefault(a, []).append(k); ends.setdefault(b, []).append(k)
        used = [False] * len(lst)
        def other(node, k):
            e = ends.get(node, [])
            if len(e) != 2 or e[0] == e[1]:
                return None
            j = e[1] if e[0] == k else e[0]
            return None if used[j] else j
        for k in range(len(lst)):
            if used[k]:
                continue
            used[k] = True
            k0 = k
            ll, a, b = lst[k]
            chain = [ll]
            # forward from b
            node = b
            while True:
                j = other(node, k)
                if j is None:
                    break
                lj, aj, bj = lst[j]
                if aj == node:
                    chain.append(lj[1:]); node = bj
                elif not one and bj == node:
                    chain.append(lj[::-1][1:]); node = aj
                else:
                    break
                used[j] = True; k = j
            # backward from a (fk: the chain's first way)
            node, head, fk = a, [], k0
            while fk is not None:
                j = other(node, fk)
                if j is None:
                    break
                lj, aj, bj = lst[j]
                if bj == node:
                    head.insert(0, lj[:-1]); node = aj
                elif not one and aj == node:
                    head.insert(0, lj[::-1][:-1]); node = bj
                else:
                    break
                used[j] = True; fk = j
            out.append((cls, one, np.concatenate(head + chain)))
    return out


def dp(x, y, tol):
    """Douglas-Peucker on one polyline (numpy, iterative). Returns the kept indices' mask."""
    n = len(x)
    keep = np.zeros(n, bool); keep[0] = keep[-1] = True
    stack = [(0, n - 1)]
    while stack:
        a, b = stack.pop()
        if b <= a + 1:
            continue
        dx, dy = x[b] - x[a], y[b] - y[a]
        L = math.hypot(dx, dy)
        sx, sy = x[a + 1:b] - x[a], y[a + 1:b] - y[a]
        d = np.abs(sx * dy - sy * dx) / L if L > 1e-9 else np.hypot(sx, sy)
        k = int(np.argmax(d))
        if d[k] > tol:
            m = a + 1 + k
            keep[m] = True
            stack.append((a, m)); stack.append((m, b))
    return keep


def cut_cells(x, y, x0, y0):
    """Cut a polyline at the 64 km cells' edges: [(i, j, xs, ys)], each piece inside one cell, the cut points on the
    edge shared by both pieces."""
    pieces = []
    cur, ci = None, None
    for k in range(len(x) - 1):
        ax, ay, bx, by = x[k], y[k], x[k + 1], y[k + 1]
        ts = [0.0, 1.0]
        for (a, b, o) in ((ax, bx, x0), (ay, by, y0)):
            if a == b:
                continue
            lo, hi = sorted(((a - o) / CELL, (b - o) / CELL))
            for g in range(int(math.floor(lo)) + 1, int(math.ceil(hi))):
                t = ((o + g * CELL) - a) / (b - a)
                if 0 < t < 1:
                    ts.append(t)
        ts = sorted(set(ts))
        for t0, t1 in zip(ts[:-1], ts[1:]):
            px0, py0 = ax + (bx - ax) * t0, ay + (by - ay) * t0
            px1, py1 = ax + (bx - ax) * t1, ay + (by - ay) * t1
            tm = (t0 + t1) / 2
            mx, my = ax + (bx - ax) * tm, ay + (by - ay) * tm
            cell = (int(math.floor((mx - x0) / CELL)), int(math.floor((my - y0) / CELL)))
            if cell != ci:
                if cur and len(cur[0]) >= 2:
                    pieces.append((ci[0], ci[1], cur[0], cur[1]))
                cur, ci = ([px0], [py0]), cell
            cur[0].append(px1); cur[1].append(py1)
    if cur and len(cur[0]) >= 2:
        pieces.append((ci[0], ci[1], cur[0], cur[1]))
    return pieces


def runs_of(inside):
    """The runs [a, b) of a polyline's kept vertices, two or more long (a road leaving the kept area ends at its last
    vertex inside)."""
    runs, s = [], None
    for k, v in enumerate(inside):
        if v and s is None:
            s = k
        elif not v and s is not None:
            if k - s >= 2: runs.append((s, k))
            s = None
    if s is not None and len(inside) - s >= 2:
        runs.append((s, len(inside)))
    return runs


def urban_mask(rect):
    """A 1 km raster over rect: True where a grown Natural Earth urban area covers the cell's centre."""
    import shapely
    from shapely.geometry import Polygon
    x0, y0, x1, y1 = rect
    nx, ny = int(math.ceil((x1 - x0) / MASK_CELL)), int(math.ceil((y1 - y0) / MASK_CELL))
    mask = np.zeros((ny, nx), bool)
    with open(os.path.join(RAW, 'ne', 'ne_10m_urban_areas.geojson')) as f:
        feats = json.load(f)['features']
    n = 0
    for ft in feats:
        g = ft['geometry']
        polys = [g['coordinates']] if g['type'] == 'Polygon' else g['coordinates']
        for poly in polys:
            ring = np.array(poly[0], dtype=np.float64)
            if EUROPE and not (-12 < ring[:, 0].mean() < 21 and 34 < ring[:, 1].mean() < 60):
                continue
            if not EUROPE and not (110 < ring[:, 0].mean() < 150 and 25 < ring[:, 1].mean() < 50):
                continue
            mx, my = to_map(ring[:, 1], ring[:, 0])
            if mx.max() < x0 or mx.min() > x1 or my.max() < y0 or my.min() > y1:
                continue
            P = Polygon(np.column_stack([mx, my]))
            if not P.is_valid:
                P = P.buffer(0)
            P = P.buffer(URBAN_BUF_M, 8)
            bx0, by0, bx1, by1 = P.bounds
            i0, i1 = max(0, int((bx0 - x0) // MASK_CELL)), min(nx - 1, int((bx1 - x0) // MASK_CELL))
            j0, j1 = max(0, int((by0 - y0) // MASK_CELL)), min(ny - 1, int((by1 - y0) // MASK_CELL))
            if i1 < i0 or j1 < j0:
                continue
            cx = x0 + (np.arange(i0, i1 + 1) + 0.5) * MASK_CELL
            cy = y0 + (np.arange(j0, j1 + 1) + 0.5) * MASK_CELL
            X, Y = np.meshgrid(cx, cy)
            mask[j0:j1 + 1, i0:i1 + 1] |= shapely.contains_xy(P, X, Y)
            n += 1
    print('urban mask', n, 'areas', int(mask.sum()), 'km2 cells', flush=True)
    return mask


def stage_bake():
    refuse_data(OUT)
    L = lattice()
    X0, Y0 = L['x0'], L['y0']
    rect = region_rect()
    mask = urban_mask(rect)
    mny, mnx = mask.shape
    ways = read_ways(SOURCES)
    cells = {}
    km = np.zeros(4)
    merged = merge_ways(ways)
    print('merged', len(ways), 'ways into', len(merged), 'lines', flush=True)
    for cls, one, ll in merged:
        x, y = to_map(ll[:, 0], ll[:, 1])
        mi = np.clip(((x - rect[0]) // MASK_CELL).astype(np.int64), 0, mnx - 1)
        mj = np.clip(((y - rect[1]) // MASK_CELL).astype(np.int64), 0, mny - 1)
        ok = mask[mj, mi] & (x >= rect[0]) & (x <= rect[2]) & (y >= rect[1]) & (y <= rect[3])
        for a, b in runs_of(ok):
            xs, ys = x[a:b], y[a:b]
            m = dp(xs, ys, SIMPLIFY_M)
            xs, ys = xs[m], ys[m]
            km[cls] += float(np.sum(np.hypot(np.diff(xs), np.diff(ys)))) / 1000
            seg = np.hypot(np.diff(xs), np.diff(ys))
            if seg.size and seg.max() > MAX_SEG_M:
                nx_, ny_ = [xs[0]], [ys[0]]
                for k in range(len(seg)):
                    q = int(math.ceil(seg[k] / MAX_SEG_M))
                    for t in range(1, q + 1):
                        nx_.append(xs[k] + (xs[k + 1] - xs[k]) * t / q); ny_.append(ys[k] + (ys[k + 1] - ys[k]) * t / q)
                xs, ys = np.array(nx_), np.array(ny_)
            for (i, j, px, py) in cut_cells(xs, ys, X0, Y0):
                qx = np.clip(np.round(np.array(px) - (X0 + i * CELL)), 0, CELL).astype(np.uint16)
                qy = np.clip(np.round(np.array(py) - (Y0 + j * CELL)), 0, CELL).astype(np.uint16)
                # Drop repeated vertices after quantising.
                keep = np.ones(len(qx), bool)
                keep[1:] = (qx[1:] != qx[:-1]) | (qy[1:] != qy[:-1])
                qx, qy = qx[keep], qy[keep]
                if len(qx) < 2:
                    continue
                for s in range(0, len(qx) - 1, 65534):   # (never in practice: a line inside 64 km)
                    cells.setdefault((i, j), []).append((cls, 1 if one else 0, qx[s:s + 65535], qy[s:s + 65535]))
    os.makedirs(os.path.join(OUT, 'roads'), exist_ok=True)
    index = {'version': 1, 'credit': '© OpenStreetMap contributors (ODbL)', 'region': REGION, 'cell': CELL, 'quant': 1,
             'simplifyM': SIMPLIFY_M, 'urbanBufM': URBAN_BUF_M, 'classes': CLASSES, 'x0': X0, 'y0': Y0, 'tiles': {}}
    tot_b = tot_l = tot_v = 0
    for (i, j) in sorted(cells):
        lines = cells[(i, j)]
        nv = sum(len(l[2]) for l in lines)
        buf = io.BytesIO()
        buf.write(b'FSR1' + struct.pack('<II', len(lines), nv))
        for cls, fl, qx, qy in lines:
            buf.write(struct.pack('<BBH', cls, fl, len(qx)))
        tkm = [0.0] * 4
        for cls, fl, qx, qy in lines:
            buf.write(struct.pack('<HH', int(qx[0]), int(qy[0])))
            d = np.empty((len(qx) - 1) * 2, '<i2')
            d[0::2] = np.diff(qx.astype(np.int32)); d[1::2] = np.diff(qy.astype(np.int32))
            buf.write(d.tobytes())
            tkm[cls] += float(np.sum(np.hypot(np.diff(qx.astype(float)), np.diff(qy.astype(float))))) / 1000
        name = f'{i}_{j}.bin.gz'
        gz = io.BytesIO()
        with gzip.GzipFile(fileobj=gz, mode='wb', compresslevel=9, mtime=0) as g:
            g.write(buf.getvalue())
        data = gz.getvalue()
        with open(os.path.join(OUT, 'roads', name), 'wb') as f:
            f.write(data)
        index['tiles'][f'{i}_{j}'] = {'file': name, 'bytes': len(data), 'lines': len(lines), 'vertices': nv,
                                      'km': [round(k, 1) for k in tkm]}
        tot_b += len(data); tot_l += len(lines); tot_v += nv
    index['totals'] = {'tiles': len(cells), 'bytes': tot_b, 'lines': tot_l, 'vertices': tot_v,
                       'km': [round(k, 1) for k in km]}
    with open(os.path.join(OUT, 'roads', 'roads.json'), 'w') as f:
        json.dump(index, f, separators=(',', ':'))
    print('baked', REGION, json.dumps(index['totals']))


# ---------------------------------------------------------------------------------------------------------------
# v0.8.1 part 4 (briefs/V0-8-1.md, the `night` subagent): FSR2, into <out>/roads81/ (the v0.7.9 FSR1 files stay as
# they are, for ?bridges81=0&rural81=0&cars81=0):
#   - each segment carries its level: bits 0..2 the bridge's layer (1..7; 0 not a bridge; OSM bridge=* not "no",
#     layer=* defaulting to 1), bit 3 a tunnel (tunnel=yes/building_passage/covered: no lamps, no cars), bit 4 rural
#     (outside the grown urban mask);
#   - the motorways, trunks and motorway links everywhere in the region's rectangle (outside the urban mask with
#     the rural bit, simplified to RURAL_SIMPLIFY_M), the primary roads inside the mask only, as before;
#   - chains: each merged line continues into the best-aligned line that starts where it ends (a junction where
#     OSM's ways can't be merged), turned round if it is two-way, so a chain runs on through junctions; every line
#     piece in a cell carries its chain's id and the chain's arc at its first vertex (s0, metres), so the lamps' and
#     cars' patterns run on with no restart at a 64 km cell's edge or at a joined way's end.
#   The vertices are quantised to 1 m on the region's global grid (x0, y0) before the cells are cut, the cut points
#   inserted on the cell edges, and every arc measured on those final integer vertices: the game's sums of the
#   same segments give the same arcs.
#   Format, little-endian, roads81/<i>_<j>.bin.gz (gzip 9, mtime 0):
#     header  'FSR2', u32 lineCount, u32 vertexCount
#     lineCount records of 12 bytes: u8 class, u8 flags (bit 0 one way), u16 nVerts, u32 chain id, f32 s0
#     the vertices as FSR1 (first u16 x, y from the cell's SW corner, then i16 deltas)
#     then each line's nVerts - 1 segment levels, u8 each, in record order.
RURAL_SIMPLIFY_M = float(os.environ.get('FS_ROADS81_RURAL_SIMPLIFY', '20'))
RURAL_CLASSES = (0, 1, 3)


def level_of(tags):
    b = tags.get('bridge', 'no')
    t = tags.get('tunnel', 'no')
    try:
        layer = int(float(tags.get('layer', '0').split(';')[0]))
    except ValueError:
        layer = 0
    if t in ('yes', 'building_passage', 'covered', 'culvert') or (t not in ('no', '') and layer < 0):
        return 8
    if b not in ('no', ''):
        return max(1, min(layer if layer > 0 else 1, 7))
    return 0


def read_ways81(names):
    import osmium
    ways = {}

    class H(osmium.SimpleHandler):
        def way(self, w):
            if w.id in ways:
                return
            hw = w.tags.get('highway')
            if hw not in CLASSES:
                return
            try:
                pts = [(n.lat, n.lon) for n in w.nodes]
                ids = (w.nodes[0].ref, w.nodes[len(w.nodes) - 1].ref)
            except osmium.InvalidLocationError:
                return
            if len(pts) < 2:
                return
            ow = w.tags.get('oneway', '')
            cls = CLASSES.index(hw)
            one = ow in ('yes', '1', 'true', '-1') or (cls in (0, 3) and ow != 'no')
            if ow == '-1':
                pts.reverse(); ids = ids[::-1]
            tg = {k: w.tags.get(k) for k in ('bridge', 'tunnel', 'layer') if w.tags.get(k) is not None}
            ways[w.id] = (cls, one, np.array(pts, dtype=np.float64), ids, level_of(tg))

    for n in names:
        p = filtered_path(n)
        if not os.path.exists(p):
            print('missing filtered extract', n, '(run the filter stage)'); continue
        before = len(ways)
        H().apply_file(p, locations=True, idx='flex_mem')
        print('read', n, len(ways) - before, 'ways', flush=True)
    return ways


def merge_ways81(ways):
    """merge_ways() with each segment's level carried along. Returns [[cls, one, latlon, levels(u8, n-1), a, b]]."""
    groups = {}
    for wid in sorted(ways):
        cls, one, ll, ids, lev = ways[wid]
        groups.setdefault((cls, one), []).append((ll, ids[0], ids[1], np.full(len(ll) - 1, lev, np.uint8)))
    out = []
    for (cls, one), lst in sorted(groups.items()):
        ends = {}
        for k, (ll, a, b, lv) in enumerate(lst):
            ends.setdefault(a, []).append(k); ends.setdefault(b, []).append(k)
        used = [False] * len(lst)

        def other(node, k):
            e = ends.get(node, [])
            if len(e) != 2 or e[0] == e[1]:
                return None
            j = e[1] if e[0] == k else e[0]
            return None if used[j] else j
        for k in range(len(lst)):
            if used[k]:
                continue
            used[k] = True
            k0 = k
            ll, a, b, lv = lst[k]
            chain, clev = [ll], [lv]
            node = b
            while True:
                j = other(node, k)
                if j is None:
                    break
                lj, aj, bj, vj = lst[j]
                if aj == node:
                    chain.append(lj[1:]); clev.append(vj); node = bj
                elif not one and bj == node:
                    chain.append(lj[::-1][1:]); clev.append(vj[::-1]); node = aj
                else:
                    break
                used[j] = True; k = j
            end = node
            node, head, hlev, fk = a, [], [], k0
            while fk is not None:
                j = other(node, fk)
                if j is None:
                    break
                lj, aj, bj, vj = lst[j]
                if bj == node:
                    head.insert(0, lj[:-1]); hlev.insert(0, vj); node = aj
                elif not one and aj == node:
                    head.insert(0, lj[::-1][:-1]); hlev.insert(0, vj[::-1]); node = bj
                else:
                    break
                used[j] = True; fk = j
            out.append([cls, one, np.concatenate(head + chain), np.concatenate(hlev + clev), node, end])
    return out


def chain_lines(lines):
    """Link the merged lines into chains through junctions. lines: [[cls, one, x, y, lev, a, b]] (projected). Each
    line gets at most one predecessor and one successor: the line starting (or, two-way, ending: turned round) at its
    end node whose first segment turns least, under 50 degrees, the same class preferred. Returns the chains as lists
    of line indices, each line turned (in place) to run with its chain."""
    starts, endsat = {}, {}
    for k, L in enumerate(lines):
        starts.setdefault(L[5], []).append(k); endsat.setdefault(L[6], []).append(k)

    def heading(x, y, at_end):
        if at_end:
            i = len(x) - 1
            j = i - 1
            while j > 0 and math.hypot(x[i] - x[j], y[i] - y[j]) < 60:
                j -= 1
            return math.atan2(y[i] - y[j], x[i] - x[j])
        j = 1
        while j < len(x) - 1 and math.hypot(x[j] - x[0], y[j] - y[0]) < 60:
            j += 1
        return math.atan2(y[j] - y[0], x[j] - x[0])

    def turn(a, b):
        d = abs(a - b) % (2 * math.pi)
        return min(d, 2 * math.pi - d)

    def flip(L):
        L[2] = L[2][::-1].copy(); L[3] = L[3][::-1].copy(); L[4] = L[4][::-1].copy(); L[5], L[6] = L[6], L[5]

    used = [False] * len(lines)

    def best_next(k):
        L = lines[k]
        h = heading(L[2], L[3], True)
        best, bs = None, None
        for j in starts.get(L[6], []) + endsat.get(L[6], []):
            if used[j] or j == k:
                continue
            M = lines[j]
            rev = M[5] != L[6]
            if rev and M[1]:
                continue
            hj = heading(M[2][::-1], M[3][::-1], False) if rev else heading(M[2], M[3], False)
            t = turn(h, hj)
            if t > math.radians(50):
                continue
            sc = t + (0 if M[0] == L[0] else 0.5)
            if bs is None or sc < bs:
                best, bs = (j, rev), sc
        return best

    def best_prev(k):
        L = lines[k]
        h = heading(L[2], L[3], False)
        best, bs = None, None
        for j in endsat.get(L[5], []) + starts.get(L[5], []):
            if used[j] or j == k:
                continue
            M = lines[j]
            rev = M[6] != L[5]
            if rev and M[1]:
                continue
            hj = heading(M[2][::-1], M[3][::-1], True) if rev else heading(M[2], M[3], True)
            t = turn(h, hj)
            if t > math.radians(50):
                continue
            sc = t + (0 if M[0] == L[0] else 0.5)
            if bs is None or sc < bs:
                best, bs = (j, rev), sc
        return best

    order = sorted(range(len(lines)), key=lambda k: (lines[k][0], -len(lines[k][2])))
    chains = []
    for k in order:
        if used[k]:
            continue
        used[k] = True
        ch = [k]
        while True:
            nx = best_next(ch[-1])
            if nx is None:
                break
            j, rev = nx
            if rev:
                flip(lines[j])
            used[j] = True; ch.append(j)
        while True:
            pv = best_prev(ch[0])
            if pv is None:
                break
            j, rev = pv
            if rev:
                flip(lines[j])
            used[j] = True; ch.insert(0, j)
        chains.append(ch)
    return chains


def dp_runs(x, y, lev, tol_of):
    """Douglas-Peucker within each run of equal level (a level's change keeps its vertex). tol_of(level) → m."""
    keep = np.zeros(len(x), bool)
    keep[0] = keep[-1] = True
    s = 0
    n = len(lev)
    for k in range(1, n + 1):
        if k == n or lev[k] != lev[s]:
            a, b = s, k   # segments s..k-1, vertices s..k
            m = dp(x[a:b + 1], y[a:b + 1], tol_of(int(lev[s])))
            keep[a:b + 1] |= m
            s = k
    return keep


def cut_global(qx, qy, lev):
    """Insert the 64 km cell edges' crossings (rounded to the 1 m grid) into an integer polyline (global grid, cells
    at multiples of CELL). Returns (xs, ys, levels, cell (i, j) per segment)."""
    C = int(CELL)
    xs, ys, lv, cs = [int(qx[0])], [int(qy[0])], [], []
    for k in range(len(qx) - 1):
        ax, ay, bx, by = int(qx[k]), int(qy[k]), int(qx[k + 1]), int(qy[k + 1])
        ts = []
        for (a, b) in ((ax, bx), (ay, by)):
            if a == b:
                continue
            lo, hi = sorted((a / C, b / C))
            for g in range(int(math.floor(lo)) + 1, int(math.ceil(hi))):
                t = (g * C - a) / (b - a)
                if 0 < t < 1:
                    ts.append(t)
        pts = []
        for t in sorted(set(ts)):
            px, py = int(round(ax + (bx - ax) * t)), int(round(ay + (by - ay) * t))
            pts.append((px, py))
        pts.append((bx, by))
        for (px, py) in pts:
            if px == xs[-1] and py == ys[-1]:
                continue
            mx, my = (px + xs[-1]) / 2, (py + ys[-1]) / 2
            cs.append((int(math.floor(mx / C)), int(math.floor(my / C))))
            lv.append(int(lev[k]))
            xs.append(px); ys.append(py)
    return xs, ys, lv, cs


def stage_bake81():
    refuse_data(OUT)
    L = lattice()
    X0, Y0 = L['x0'], L['y0']
    rect = region_rect()
    mask = urban_mask(rect)
    mny, mnx = mask.shape
    ways = read_ways81(SOURCES)
    merged = merge_ways81(ways)
    print('merged', len(ways), 'ways into', len(merged), 'lines', flush=True)
    del ways
    # Project; keep a line only if some vertex is in the rectangle (and, for a primary, in the mask).
    lines = []
    for cls, one, ll, lev, a, b in merged:
        x, y = to_map(ll[:, 0], ll[:, 1])
        inr = (x >= rect[0]) & (x <= rect[2]) & (y >= rect[1]) & (y <= rect[3])
        if not inr.any():
            continue
        lines.append([cls, one, x, y, lev, a, b])
    del merged
    chains = chain_lines(lines)
    print('chains', len(chains), 'from', len(lines), 'lines', flush=True)
    cells = {}
    km = np.zeros(4)
    km_rural = np.zeros(4)
    for cid, ch in enumerate(chains):
        s_chain = 0.0
        last = None   # the chain's last integer vertex (a line continues from it exactly)
        for k in ch:
            cls, one, x, y, lev = lines[k][:5]
            mi = np.clip(((x - rect[0]) // MASK_CELL).astype(np.int64), 0, mnx - 1)
            mj = np.clip(((y - rect[1]) // MASK_CELL).astype(np.int64), 0, mny - 1)
            inr = (x >= rect[0]) & (x <= rect[2]) & (y >= rect[1]) & (y <= rect[3])
            urb = mask[mj, mi]
            # The rural bit per segment (both ends outside the mask), folded into the level for the simplification.
            rur = (~urb[:-1]) & (~urb[1:])
            lv = lev.astype(np.int64) | np.where(rur, 16, 0)
            keep = dp_runs(x, y, lv, lambda l: RURAL_SIMPLIFY_M if l & 16 else SIMPLIFY_M)
            idx = np.nonzero(keep)[0]
            # Each kept segment's level: the first original segment's in its span (the runs keep their ends).
            slev = lv[idx[:-1]]
            ok_v = inr[idx] & (urb[idx] if cls not in RURAL_CLASSES else True)
            qx = np.round(x[idx] - X0).astype(np.int64)
            qy = np.round(y[idx] - Y0).astype(np.int64)
            if last is not None and abs(qx[0] - last[0]) <= 1 and abs(qy[0] - last[1]) <= 1:
                qx[0], qy[0] = last
            # Long segments split (every delta fits an i16).
            XS, YS, LV, OK = [int(qx[0])], [int(qy[0])], [], [bool(ok_v[0])]
            for v in range(1, len(qx)):
                d = math.hypot(qx[v] - qx[v - 1], qy[v] - qy[v - 1])
                q = max(1, int(math.ceil(d / MAX_SEG_M)))
                for t in range(1, q + 1):
                    XS.append(int(round(qx[v - 1] + (qx[v] - qx[v - 1]) * t / q)))
                    YS.append(int(round(qy[v - 1] + (qy[v] - qy[v - 1]) * t / q)))
                    LV.append(int(slev[v - 1])); OK.append(bool(ok_v[v]) if t == q else bool(ok_v[v - 1] and ok_v[v]))
            # Drop repeats.
            xs2, ys2, lv2, ok2 = [XS[0]], [YS[0]], [], [OK[0]]
            for v in range(1, len(XS)):
                if XS[v] == xs2[-1] and YS[v] == ys2[-1]:
                    ok2[-1] = ok2[-1] or OK[v]
                    continue
                xs2.append(XS[v]); ys2.append(YS[v]); lv2.append(LV[v - 1]); ok2.append(OK[v])
            if len(xs2) < 2:
                continue
            # A segment is drawn when both its ends are kept.
            segok = [ok2[v] and ok2[v + 1] for v in range(len(xs2) - 1)]
            # Cut at the cells; carry the segment's ok flag through the cut (cut_global splits segment k into parts).
            C = int(CELL)
            px, py = [xs2[0]], [ys2[0]]
            plv, pcell, pok = [], [], []
            for v in range(len(xs2) - 1):
                sx, sy, sl, sc = cut_global([xs2[v], xs2[v + 1]], [ys2[v], ys2[v + 1]], [lv2[v]])
                for u in range(1, len(sx)):
                    px.append(sx[u]); py.append(sy[u]); plv.append(sl[u - 1]); pcell.append(sc[u - 1]); pok.append(segok[v])
            arcs = [s_chain]
            for v in range(1, len(px)):
                arcs.append(arcs[-1] + math.hypot(px[v] - px[v - 1], py[v] - py[v - 1]))
            s_chain = arcs[-1]
            last = (px[-1], py[-1])
            # The runs of one cell and kept segments → the cells' line records.
            v = 0
            nseg = len(plv)
            while v < nseg:
                if not pok[v]:
                    v += 1; continue
                c = pcell[v]
                w = v
                while w < nseg and pok[w] and pcell[w] == c:
                    w += 1
                i, j = c
                ox, oy = i * C, j * C
                lx = [px[u] - ox for u in range(v, w + 1)]
                ly = [py[u] - oy for u in range(v, w + 1)]
                if min(lx) < 0 or max(lx) > C or min(ly) < 0 or max(ly) > C:
                    lx = [min(max(t, 0), C) for t in lx]; ly = [min(max(t, 0), C) for t in ly]
                for u in range(v, w):
                    dl = math.hypot(px[u + 1] - px[u], py[u + 1] - py[u]) / 1000
                    km[cls] += dl
                    if plv[u] & 16:
                        km_rural[cls] += dl
                cells.setdefault((i, j), []).append((cls, 1 if one else 0, cid, arcs[v], lx, ly, plv[v:w]))
                v = w
    out = os.path.join(OUT, 'roads81')
    os.makedirs(out, exist_ok=True)
    index = {'version': 2, 'format': 'FSR2', 'credit': '© OpenStreetMap contributors (ODbL)', 'region': REGION,
             'cell': CELL, 'quant': 1, 'simplifyM': SIMPLIFY_M, 'ruralSimplifyM': RURAL_SIMPLIFY_M,
             'urbanBufM': URBAN_BUF_M, 'classes': CLASSES, 'x0': X0, 'y0': Y0, 'tiles': {}}
    tot_b = tot_l = tot_v = 0
    for (i, j) in sorted(cells):
        recs = cells[(i, j)]
        # (a record holds at most 65535 vertices: never in practice inside 64 km, but split if so)
        lines_out = []
        for cls, fl, cid, s0, lx, ly, lv in recs:
            a = 0
            while a < len(lx) - 1:
                b = min(len(lx) - 1, a + 65534)
                s_a = s0 + sum(math.hypot(lx[u + 1] - lx[u], ly[u + 1] - ly[u]) for u in range(0, a)) if a else s0
                lines_out.append((cls, fl, cid, s_a, lx[a:b + 1], ly[a:b + 1], lv[a:b]))
                a = b
        nv = sum(len(l[4]) for l in lines_out)
        buf = io.BytesIO()
        buf.write(b'FSR2' + struct.pack('<II', len(lines_out), nv))
        for cls, fl, cid, s0, lx, ly, lv in lines_out:
            buf.write(struct.pack('<BBHIf', cls, fl, len(lx), cid & 0xffffffff, s0))
        tkm = [0.0] * 4
        for cls, fl, cid, s0, lx, ly, lv in lines_out:
            ax, ay = np.array(lx, np.int32), np.array(ly, np.int32)
            buf.write(struct.pack('<HH', int(ax[0]), int(ay[0])))
            d = np.empty((len(ax) - 1) * 2, '<i2')
            d[0::2] = np.diff(ax); d[1::2] = np.diff(ay)
            buf.write(d.tobytes())
            tkm[cls] += float(np.sum(np.hypot(np.diff(ax), np.diff(ay)))) / 1000
        for cls, fl, cid, s0, lx, ly, lv in lines_out:
            buf.write(np.array(lv, np.uint8).tobytes())
        name = f'{i}_{j}.bin.gz'
        gz = io.BytesIO()
        with gzip.GzipFile(fileobj=gz, mode='wb', compresslevel=9, mtime=0) as g:
            g.write(buf.getvalue())
        data = gz.getvalue()
        with open(os.path.join(out, name), 'wb') as f:
            f.write(data)
        index['tiles'][f'{i}_{j}'] = {'file': name, 'bytes': len(data), 'lines': len(lines_out), 'vertices': nv,
                                      'km': [round(k, 1) for k in tkm]}
        tot_b += len(data); tot_l += len(lines_out); tot_v += nv
    index['totals'] = {'tiles': len(cells), 'bytes': tot_b, 'lines': tot_l, 'vertices': tot_v, 'chains': len(chains),
                       'km': [round(k, 1) for k in km], 'kmRural': [round(k, 1) for k in km_rural]}
    with open(os.path.join(out, 'roads.json'), 'w') as f:
        json.dump(index, f, separators=(',', ':'))
    print('baked81', REGION, json.dumps(index['totals']))


if __name__ == '__main__':
    a = sys.argv[1:]
    if not a or a[0] not in ('filter', 'bake', 'bake81'):
        sys.exit(__doc__)
    if a[0] == 'filter':
        stage_filter([n for n in a[1:] if not n.startswith('--')] or SOURCES, force='--force' in a)
    elif a[0] == 'bake81':
        stage_bake81()
    else:
        stage_bake()
