// GBTI brand mark 2.0: the chalice, drawn as line art.
//
// One definition of the art, shared by the asset generator and the site, so the header, the
// favicons, the avatars and the social banners can never drift apart.
//
// The cup is parametric: every proportion is a number, and the bands are evaluated on the real bowl
// bezier so a band always lands on the silhouette. The ray gap is measured from that silhouette
// along each ray direction rather than from a circle, because the cup is not round: it sits about
// 27.5 units from centre at the rim and 13.5 at the foot, so any single radius is either inside the
// bowl or stranded off the stem.
//
// Everything is authored in a 100 by 100 box. Colour is passed in, never baked: the mark has three
// states, ink line on paper, white line on ink, and a solid white knockout on green.

const N = (v) => Number(v).toFixed(2);

/** A point on a cubic bezier. */
export function bezier(p0, p1, p2, p3, t) {
  const m = 1 - t;
  return [
    m * m * m * p0[0] + 3 * m * m * t * p1[0] + 3 * m * t * t * p2[0] + t * t * t * p3[0],
    m * m * m * p0[1] + 3 * m * m * t * p1[1] + 3 * m * t * t * p2[1] + t * t * t * p3[1],
  ];
}

/** The proportions the design round settled on. */
export const CUP_DEFAULTS = {
  rw: 19.6,      // rim half width
  ry: 27.0,      // rim height
  rise: 2.6,     // how far the rim's centre sits above its edge
  rimDip: 4.6,   // how far the inside of the rim dips below its edge
  bw: 4.8,       // bowl base half width
  by: 61.5,      // bowl base height
  k1: 1.0,       // upper bowl profile
  k2: 0.8,       // lower bowl profile
  sw: 3.9,       // stem half width
  sy: 66.0,      // stem top
  knop: true,
  ky: 69.5,      // knop centre
  knopW: 2.9,    // knop projection
  fw: 18.2,      // foot half width
  fy: 77.5,      // where the foot starts to flare
  hy: 90.0,      // hem
  bands: [0.44], // band positions along the bowl, 0 at the rim and 1 at the base
  bandDip: 3.0,
  facets: 0,
};

/**
 * The left half of the cup: the outline (open, so it can be mirrored without drawing a seam down
 * the middle) and its interior lines.
 */
export function cup(opts = {}) {
  const o = { ...CUP_DEFAULTS, ...opts };
  const L = (x) => 50 - x;
  const { rw, ry, rise, rimDip, bw, by, k1, k2, sw, sy, knop, ky, knopW, fw, fy, hy } = o;

  const P0 = [L(rw), ry];
  const P1 = [L(rw * k1), ry + (by - ry) * 0.45];
  const P2 = [L(rw * k2), ry + (by - ry) * 0.82];
  const P3 = [L(bw), by];
  const C = (a, b, c, d, e, f) => `C${N(a)} ${N(b)} ${N(c)} ${N(d)} ${N(e)} ${N(f)} `;

  let d = `M50 ${N(ry - rise)} `;
  d += C(L(rw * 0.3), ry - rise * 0.96, L(rw * 0.74), ry - rise * 0.46, L(rw), ry);
  d += C(P1[0], P1[1], P2[0], P2[1], P3[0], P3[1]);
  d += C(L(bw * 0.7), by + 1.8, L(sw + 0.7), by + 3.2, L(sw), sy);
  if (knop) {
    d += C(L(sw + knopW), ky - 1.2, L(sw + knopW * 1.1), ky + 1.6, L(sw + 0.8), ky + 3.0);
    d += C(L(sw - 0.1), ky + 4.2, L(sw), ky + 5.4, L(sw), fy);
  } else {
    d += C(L(sw), sy + 4, L(sw), fy - 5, L(sw), fy);
  }
  d += C(L(sw + (fw - sw) * 0.3), fy + (hy - fy) * 0.3, L(fw * 0.88), fy + (hy - fy) * 0.68, L(fw), hy - 4);
  d += C(L(fw + 0.9), hy - 2.4, L(fw - 1.4), hy - 0.2, L(fw - 3.4), hy + 0.2);
  d += `C${N(L(fw * 0.52))} ${N(hy + 0.9)} ${N(L(fw * 0.22))} ${N(hy + 1.1)} 50 ${N(hy + 1.15)}`;

  // An interior line runs from the silhouette across to the centre, dipping as it goes, so it reads
  // as the near edge of an ellipse seen slightly from above.
  // k is the second control point's pull toward centre. The rim sits at 0.26 and the bands at 0.24:
  // the rim's line is the mouth of the cup and wants a fractionally flatter approach than a band on
  // the bowl below it.
  const across = (x, y, dip, k = 0.24) =>
    `M${N(x)} ${N(y)} C${N(50 - (50 - x) * 0.62)} ${N(y + dip * 0.62)} ` +
    `${N(50 - (50 - x) * k)} ${N(y + dip)} 50 ${N(y + dip)}`;

  const inner = [across(L(rw), ry, rimDip, 0.26)];
  for (const t of o.bands) {
    const [x, y] = bezier(P0, P1, P2, P3, t);
    inner.push(across(x, y, o.bandDip));
  }
  if (knop) {
    inner.push(
      `M${N(L(sw + knopW * 0.92))} ${N(ky + 1.4)} C${N(L(sw * 0.6))} ${N(ky + 2.0)} ` +
      `${N(L(sw * 0.25))} ${N(ky + 2.2)} 50 ${N(ky + 2.25)}`
    );
  }
  for (let i = 0; i < o.facets; i += 1) {
    const u = (i + 1) / (o.facets + 1);
    const x0 = L(rw * u);
    const y0 = ry + rimDip * (1 - u * u);
    const [x1] = bezier(P0, P1, P2, P3, 0.9);
    inner.push(
      `M${N(x0)} ${N(y0)} C${N(x0 - 0.4)} ${N(y0 + (by - y0) * 0.42)} ` +
      `${N(50 - (50 - x1) * u * 1.1)} ${N(y0 + (by - y0) * 0.78)} ` +
      `${N(50 - (50 - x1) * u * 0.95)} ${N(by - 1.2)}`
    );
  }
  return { d, inner };
}

const mirror = (svg) => `<g transform="translate(100,0) scale(-1,1)">${svg}</g>`;

/**
 * A symmetric object. The fill comes from the half path closed with Z; the outline comes from the
 * same path left open. That keeps the silhouette whole without drawing a line down the centre.
 */
export function symmetric(d, inner = [], fill = '#1f9e5f') {
  // The fill is TWO mirrored halves meeting on the centre line, so each one antialiases its own
  // closing edge against the background and the two half-covered pixel columns composite to less
  // than full opacity. The result is a hairline seam down the middle of the cup. It was invisible
  // while the outline was a contrasting colour, because the outline stroke sat over it, and it
  // appeared the moment the outline was set to the fill colour to strip the interior detail.
  //
  // Stroking the CLOSED half in its own fill colour covers that closing edge. The open `edge` path
  // below is the same geometry at the same width in the outline colour, so when the two colours
  // differ it draws straight over this stroke and nothing changes; only the centre seam, which the
  // open path does not cover, is filled in.
  const body = `<path d="${d} Z" fill="${fill}" stroke="${fill}"></path>`;
  const edge = `<path d="${d}" fill="none"></path>`;
  const ins = inner.map((p) => `<path d="${p}" fill="none"></path>`).join('');
  return body + mirror(body) + edge + mirror(edge) + ins + mirror(ins);
}

/** Sample an M/C path into points. */
export function pathPoints(d, steps = 14) {
  const toks = d.match(/[MC]|-?\d*\.?\d+/g) || [];
  const pts = [];
  let cur = [0, 0];
  let i = 0;
  while (i < toks.length) {
    if (toks[i] === 'M') {
      cur = [parseFloat(toks[i + 1]), parseFloat(toks[i + 2])];
      pts.push(cur);
      i += 3;
    } else if (toks[i] === 'C') {
      const p1 = [parseFloat(toks[i + 1]), parseFloat(toks[i + 2])];
      const p2 = [parseFloat(toks[i + 3]), parseFloat(toks[i + 4])];
      const p3 = [parseFloat(toks[i + 5]), parseFloat(toks[i + 6])];
      for (let k = 1; k <= steps; k += 1) pts.push(bezier(cur, p1, p2, p3, k / steps));
      cur = p3;
      i += 7;
    } else {
      i += 1;
    }
  }
  return pts;
}

/** The closed silhouette of the whole cup. */
export function cupPolygon(opts = {}) {
  const half = pathPoints(cup(opts).d);
  return half.concat(half.slice().reverse().map(([x, y]) => [100 - x, y]));
}

function inside(poly, x, y) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[j];
    if ((y1 > y) !== (y2 > y) && x < ((x2 - x1) * (y - y1)) / (y2 - y1 + 1e-12) + x1) c = !c;
  }
  return c;
}

/** How far from (cx, cy) the silhouette reaches along a direction. */
export function boundaryDist(poly, cx, cy, angDeg, hi = 70, step = 0.25) {
  const t = (angDeg * Math.PI) / 180;
  const ux = Math.cos(t);
  const uy = -Math.sin(t);
  let last = 0;
  for (let r = 0; r <= hi; r += step) {
    if (inside(poly, cx + r * ux, cy + r * uy)) last = r;
  }
  return last;
}

/** Rays that start a measured gap outside the silhouette, so the gap is even all the way round. */
export function paddedRays(poly, angles, lens, { cx = 50, cy = 49, pad = 6.5, w = 1.6 } = {}) {
  let segs = '';
  const pts = [];
  angles.forEach((a, i) => {
    const t = (a * Math.PI) / 180;
    const ux = Math.cos(t);
    const uy = -Math.sin(t);
    const r0 = boundaryDist(poly, cx, cy, a) + pad;
    const L = lens[i];
    const x1 = cx + r0 * ux;
    const y1 = cy + r0 * uy;
    const x2 = cx + (r0 + L) * ux;
    const y2 = cy + (r0 + L) * uy;
    segs += `<path d="M${N(x1)} ${N(y1)} L${N(x2)} ${N(y2)}" fill="none" stroke-width="${w}" stroke-linecap="round"></path>`;
    pts.push([x1, y1], [x2, y2], [100 - x1, y1], [100 - x2, y2]);
  });
  return { svg: segs + mirror(segs), pts };
}

/** Scale a group so its point cloud fills the box, so every treatment has the same optical size. */
export function fit(group, pts, lo = 4, hi = 96) {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const w = Math.max(...xs) - Math.min(...xs);
  const h = Math.max(...ys) - Math.min(...ys);
  const s = Math.min((hi - lo) / w, (hi - lo) / h);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  return {
    svg: `<g transform="translate(50,50) scale(${s.toFixed(4)}) translate(${(-cx).toFixed(3)},${(-cy).toFixed(3)})">${group}</g>`,
    scale: s,
  };
}

export const RAY_ANGLES = [124, 138, 152, 166, 180, 194, 208];
export const RAY_LENGTHS = [10.5, 13.5, 10.0, 13.5, 10.5, 13.0, 9.0];
export const LIGHT_ANGLES = [102, 120, 138, 156];
export const LIGHT_LENGTHS = [11.5, 14.0, 10.5, 13.0];

// The small-size ray set: three per side instead of seven, each roughly twice as wide and set a
// little further out. Measured on 2026-12-15 by rendering real rasters and magnifying them.
export const SMALL_RAY_ANGLES = [138, 166, 194];
export const SMALL_RAY_LENGTHS = [12.0, 14.0, 12.0];
export const SMALL_RAY_WIDTH = 3.4;
export const SMALL_RAY_PAD = 7.0;

/**
 * The density ladder, and the seven rays run as far down it as they honestly can.
 *
 * The seven-ray boundary is 32, set by the owner on 2026-12-15 ("7 rays 32 and up"). Measurement
 * had it at 40, where the rays resolve into cleanly separate strokes, with 36 borderline; 32 is
 * softer still. The owner's instruction is to carry the full treatment as far down as it goes, so
 * 32 it is, and the middle tier narrows to 24 through 31.
 *
 * An earlier pass put the boundary at 48 from a sample of 24, 28, 34 and 48. That was wrong for a
 * reason worth remembering: nothing in the sample sat between 34 and 48, so the boundary landed on
 * the first size that was tested and passed rather than on the first size that works.
 *
 * Below 24 the rays cost the cup more size than the light is worth, because the whole composition
 * is fitted to the box: the cup alone is both larger and cleaner at 16 and 20.
 */
export function treatmentForSize(px) {
  if (px < 24) return 'bare';
  if (px < 32) return 'raysSmall';
  return 'rays';
}

/**
 * The mark as an SVG group, ready to drop inside an <svg viewBox="0 0 100 100">.
 *
 * treatment: 'rays' (the approved default) | 'bare' | 'light'
 * fill:      the cup's body
 * line:      the outline AND the rays. Named once on purpose: when these were allowed to differ by
 *            accident the rays inherited the ink outline on an ink ground and vanished, while the
 *            light version looked perfect.
 */
/**
 * The art and its two point sets, kept apart because they carry DIFFERENT stroke widths and so
 * reach different distances past their own geometry. The body's stroke is set on the outer group
 * and divided by the scale, so it renders at `strokeWidth` in viewBox units. Each ray sets its own
 * stroke-width INSIDE the scaled group, so it renders at `rayWidth * scale`. Anything measuring the
 * mark's true extent needs both numbers, not one.
 */
function artParts({
  treatment = 'rays',
  fill = '#1f9e5f',
  pad = 6.5,
  rayWidth = 1.6,
  ...cupOpts
} = {}) {
  const poly = cupPolygon(cupOpts);
  const c = cup(cupOpts);
  const body = symmetric(c.d, c.inner, fill);
  let rays = '';
  let rayPts = [];
  let rayStroke = rayWidth;
  if (treatment === 'rays') {
    const r = paddedRays(poly, RAY_ANGLES, RAY_LENGTHS, { cy: 49, pad, w: rayWidth });
    rays = r.svg;
    rayPts = r.pts;
  } else if (treatment === 'raysSmall') {
    const r = paddedRays(poly, SMALL_RAY_ANGLES, SMALL_RAY_LENGTHS, {
      cy: 49,
      pad: SMALL_RAY_PAD,
      w: SMALL_RAY_WIDTH,
    });
    rays = r.svg;
    rayPts = r.pts;
    rayStroke = SMALL_RAY_WIDTH;
  } else if (treatment === 'light') {
    const r = paddedRays(poly, LIGHT_ANGLES, LIGHT_LENGTHS, { cy: 44, pad, w: rayWidth });
    rays = r.svg;
    rayPts = r.pts;
  }
  return { art: rays + body, rays, body, polyPts: poly, rayPts, rayStroke };
}

export function markGroup({
  treatment = 'rays',
  fill = '#1f9e5f',
  line = '#25232b',
  ray = null,
  pad = 6.5,
  strokeWidth = 1.8,
  rayWidth = 1.6,
  ...cupOpts
} = {}) {
  const { rays, body, polyPts, rayPts } = artParts({ treatment, fill, pad, rayWidth, ...cupOpts });
  // `ray` defaults to `line`, so the outline and the rays are ONE colour unless a caller says
  // otherwise. That default is deliberate and has been wrong once: passing the ink outline colour
  // on an ink ground made every ray vanish, and the light version looked perfect while it happened.
  //
  // Setting `fill` and `line` to the same colour strips the mark to a silhouette: the rim line and
  // the bowl bands are drawn ON TOP of the fill, so they disappear into it. That is what the green
  // ground has always done, since a white cup with a white outline has nothing to show.
  //
  // The recolour happens HERE, before fit() wraps everything in its transform. Doing it afterwards
  // by splitting the finished string closed the transform group early and left the body outside it.
  const art = ray && ray !== line && rays ? `<g stroke="${ray}">${rays}</g>${body}` : rays + body;
  const { svg, scale } = fit(art, polyPts.concat(rayPts));
  return (
    `<g stroke="${line}" stroke-width="${(strokeWidth / scale).toFixed(3)}" ` +
    `stroke-linejoin="round" stroke-linecap="round">${svg}</g>`
  );
}

/**
 * The mark's REAL extent inside the 0..100 viewBox, stroke included, per edge.
 *
 * `fit()` leaves roughly eight percent of the box as padding, so the SVG's own edges are not the
 * ink's edges. Anything that has to sit flush against the mark (a lockup aligning it to a block of
 * type) needs this box rather than the square one, or the art floats inside its container and no
 * amount of centring makes the edges meet.
 *
 * Each edge is resolved against whichever element actually reaches it, because a ray tip and the
 * foot of the cup are drawn with different stroke widths.
 */
export function markBoxes({
  treatment = 'rays',
  pad = 6.5,
  strokeWidth = 1.8,
  rayWidth = 1.6,
  ...cupOpts
} = {}) {
  const { polyPts, rayPts, rayStroke } = artParts({ treatment, pad, rayWidth, ...cupOpts });
  const all = polyPts.concat(rayPts);
  const xs = all.map((p) => p[0]);
  const ys = all.map((p) => p[1]);
  const w = Math.max(...xs) - Math.min(...xs);
  const h = Math.max(...ys) - Math.min(...ys);
  // Must mirror fit()'s defaults exactly, or the box describes a different drawing than the one
  // markGroup emits.
  const scale = Math.min(92 / w, 92 / h);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const toX = (x) => 50 + (x - cx) * scale;
  const toY = (y) => 50 + (y - cy) * scale;
  const halfBody = strokeWidth / 2;
  const halfRay = (rayStroke * scale) / 2;
  const box = (pts, half) => {
    if (!pts.length) return null;
    const X = pts.map((p) => toX(p[0]));
    const Y = pts.map((p) => toY(p[1]));
    return {
      x: Math.min(...X) - half,
      y: Math.min(...Y) - half,
      w: Math.max(...X) - Math.min(...X) + half * 2,
      h: Math.max(...Y) - Math.min(...Y) + half * 2,
    };
  };
  const cupBox = box(polyPts, halfBody);
  const rayBox = box(rayPts, halfRay);
  const merge = (a, b) => {
    if (!b) return a;
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
  };
  return { art: { ...merge(cupBox, rayBox), scale }, cup: cupBox, rays: rayBox, scale };
}

/**
 * The mark's REAL extent inside the 0..100 viewBox, stroke included, per edge.
 *
 * `fit()` leaves roughly eight percent of the box as padding, so the SVG's own edges are not the
 * ink's edges. Anything that has to sit flush against the mark (a lockup aligning it to a block of
 * type) needs this box rather than the square one, or the art floats inside its container and no
 * amount of centring makes the edges meet.
 *
 * Each edge is resolved against whichever element actually reaches it, because a ray tip and the
 * foot of the cup are drawn with different stroke widths. For the CUP alone, without its rays, use
 * `markBoxes().cup`: the owner aligns type to the vessel, not to the light coming off it.
 */
export function markTightBox(opts = {}) {
  return markBoxes(opts).art;
}

/**
 * The mark for a lockup beside type, boxed on the CUP: the viewBox runs from the top of the cup to its foot, and
 * across the full width of the art, so the rays overhang the box (`overflow="visible"`) instead of setting its
 * height. Size the element to the word's cap height and sit its bottom on the baseline, and the cup's top meets the
 * top of the letters while its foot meets their baseline (owner, 2026-12-17, the site header and the extension top
 * bar: "the top of the chalice should match the top of the font and the bottom should match the bottom").
 *
 * The SVG carries no width or height, so CSS sizes it; `aspect` is width over height, for that CSS.
 *
 * @returns {{ svg: string, aspect: number }}
 */
export function cupAlignedMark({ treatment = 'rays', title = '', ...opts } = {}) {
  const boxes = markBoxes({ treatment, ...opts });
  const { art, cup: body } = boxes;
  const n = (v) => Number(v.toFixed(3));
  const label = title ? ` role="img" aria-label="${title}"` : ' aria-hidden="true" focusable="false"';
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${n(art.x)} ${n(body.y)} ${n(art.w)} ${n(body.h)}" ` +
    `overflow="visible"${label}>${markGroup({ treatment, ...opts })}</svg>`;
  return { svg, aspect: n(art.w / body.h) };
}

/**
 * The mark for a lockup that sizes it by its WHOLE height, rays included: the viewBox is the art's own tight box, so
 * the element's box is exactly the mark and a CSS height of N pixels draws the full mark N pixels tall. Used by the
 * site header (owner, 2026-12-17, brand canvas round 3, pick 7: the mark 28px tall beside GBTI in Space Grotesk).
 *
 * The SVG carries no width or height, so CSS sizes it; `aspect` is width over height, for that CSS.
 *
 * @returns {{ svg: string, aspect: number }}
 */
export function artBoxedMark({ treatment = 'rays', title = '', ...opts } = {}) {
  const { art } = markBoxes({ treatment, ...opts });
  const n = (v) => Number(v.toFixed(3));
  const label = title ? ` role="img" aria-label="${title}"` : ' aria-hidden="true" focusable="false"';
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${n(art.x)} ${n(art.y)} ${n(art.w)} ${n(art.h)}"${label}>` +
    `${markGroup({ treatment, ...opts })}</svg>`;
  return { svg, aspect: n(art.w / art.h) };
}

/**
 * The mark as a complete standalone SVG document. The density follows the size unless a treatment
 * is named, so asking for a 16 pixel mark gives one that is legible at 16 pixels.
 */
export function markSvg({ size = 512, title = 'GBTI', ...opts } = {}) {
  const treatment = opts.treatment || treatmentForSize(size);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${size}" height="${size}" ` +
    `role="img" aria-label="${title}">${markGroup({ ...opts, treatment })}</svg>`
  );
}

/** The palette, matching src/styles/gbti-v3.css. */
export const BRAND = {
  ink: '#25232b',
  inkDeep: '#1c1a21',
  green: '#1f9e5f',
  mint: '#5fd49a',
  paper: '#ffffff',
  paperWarm: '#faf9f8',
  white: '#ffffff',
};

/** The three colour states the mark actually has. */
/**
 * The colour pair per ground. Owner's call, 2026-12-16: a SOLID cup with GREEN RAYS.
 *
 * `line` always equals `fill`, deliberately. The rim line and the bowl bands are drawn on top of
 * the fill, so giving the outline the fill's colour makes them disappear and leaves a silhouette
 * carrying rays. That is what the green banner had always done by accident, and it is now the rule.
 *
 * The cup takes whichever of white or ink the ground is not, because a white cup on paper is
 * invisible. The green lives in the rays, which is the one element present on all three grounds.
 * On green itself the rays go to ink, since green rays on green would vanish.
 */
export const STATES = {
  // Settled by the owner, 2026-12-16: a GREEN cup with INK rays. It is the mirror of the dark
  // pairing rather than a different idea, and it was the only unrejected option that keeps two
  // colours. Ink cup with green rays was rejected the same day, and a white cup is invisible here.
  onPaper: { fill: BRAND.green, line: BRAND.green, ray: BRAND.ink },
  onInk: { fill: BRAND.white, line: BRAND.white, ray: BRAND.green },
  // No ink rays on the green ground. Owner, 2026-12-16: the white cup keeps white rays here, which
  // is what the green banner did before any of this, and is the thing that started the direction.
  onGreen: { fill: BRAND.white, line: BRAND.white, ray: BRAND.white },
};
