// v0.8.1 part 6 (briefs/V0-8-1.md, "the looks"; the `looks` subagent): two look switches, each on by default and read
// once, at import, from the page's query or in node from the environment, as apron.js's lookSwitch(). Off, each gives
// exactly what the pushed v0.8.0 drew: the same shader text (tests/v081-looks.test.mjs).
//
// ?harbour81=0 (FS_HARBOUR81=0): Barcelona's harbour basin and river mouth ("Found while building v0.7.0" and v0.7.9).
//   The cause (found with a false-colour pass of terrain.js's water terms, 2 Dec 2026, since removed): round the port
//   and the Llobregat's mouth a broad strip lies just on the land side of the coastline (the sea distance 0 to +220 m in
//   the 10 m coast patch and the national field alike), and the 31 m cover's water (fineWater()) and the 250 m inland
//   field call it water. terrain.js drew it as inland water: waterShade()'s inland colours (greener, darker, calmer, no
//   glint) right beside the sea. Where the fine cover's water stops (a straight line along its tile's or the patch's
//   edge) the sea's own soft antialiased edge drew the rest as sea: the dark basin with a straight side. The mend
//   (terrain.js): inland water within 250 m of the coastline on the land side (fading out by 400 m) is shaded as the sea,
//   shallow, so the basin and the mouth take the sea's colour. Rivers and lakes further inland are untouched.
// ?far81=0 (FS_FAR81=0): the far towns from 3,000 ft (v0.7.9 part 7's "better, weakly"; fartowns.js and terrain.js).
//   The uniform hatch: each 400 m block's lots were box-filtered along each of the block's axes on its own, so far off,
//   where a pixel's footprint runs 10 m across and 100 m and more along the view, the lots' rows running away from the
//   eye stayed as lines while the others averaged: every block a patch of short parallel strokes, turned by its hash,
//   one hatch over the whole far town. The grain: noise finer than a pixel's footprint there (the cover's 20 m and 80 m
//   wobble deciding built-up or not, the city's 50 m park blotches), sampled once per pixel, came out as salt and pepper
//   under the haze. The mend: the lots' pulses filtered by the footprint's longer side on both axes once a lot is under
//   about a pixel (to the block's own mean coverage, as near the eye they are now), and those noises taken to their
//   means by the footprint (the town's edges and parks then fade to soft tone instead of grain). Near the eye (a
//   footprint of a few metres) nothing changes. All of it low down only (full to 1,500 m over the ground, none from
//   2,800 m): from FL100 the same mend smoothed away the far town's block texture that v0.7.9 had won there (the far
//   band's local spread 10.4 -> 7.8 grey levels in tw79-paris-fl100), with no hatch to take out.

function lookSwitch81(q, env) {
  try {
    const s = (typeof location !== 'undefined' && location && location.search) || '';
    const m = new RegExp(`[?&]${q}=([01])\\b`).exec(s);
    if (m) return m[1] === '1';
  } catch (e) { /* no location */ }
  try { if (typeof process !== 'undefined' && process.env && process.env[env] === '0') return false; } catch (e) { /* no process */ }
  return true;
}
export const HARBOUR81 = lookSwitch81('harbour81', 'FS_HARBOUR81');
export const FAR81 = lookSwitch81('far81', 'FS_FAR81');
