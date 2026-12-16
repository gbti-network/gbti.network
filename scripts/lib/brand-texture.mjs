// Procedural greyscale textures for the card and banner grounds.
//
// The owner liked the TEXTURE a photograph gave and not the photograph: a picture of someone's
// kitchen carries a subject, and a subject competes with the mark. These carry none. They are
// generated rather than sourced, so there is no licence, no credit line and no contributor to
// track, and the generator can remake them at any size without a download.
import sharp from 'sharp';

/** A small deterministic PRNG, so a texture is identical on every machine and every rebuild. */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

/** One octave of value noise: a coarse lattice of random values, bilinearly smoothed. */
function octave(w, h, cell, seed) {
  const r = rng(seed);
  const gw = Math.ceil(w / cell) + 2;
  const gh = Math.ceil(h / cell) + 2;
  const grid = new Float32Array(gw * gh);
  for (let i = 0; i < grid.length; i++) grid[i] = r();
  const out = new Float32Array(w * h);
  const smooth = (t) => t * t * (3 - 2 * t); // smoothstep, or the lattice shows as diamonds
  for (let y = 0; y < h; y++) {
    const gy = y / cell;
    const y0 = Math.floor(gy);
    const fy = smooth(gy - y0);
    for (let x = 0; x < w; x++) {
      const gx = x / cell;
      const x0 = Math.floor(gx);
      const fx = smooth(gx - x0);
      const a = grid[y0 * gw + x0];
      const b = grid[y0 * gw + x0 + 1];
      const c = grid[(y0 + 1) * gw + x0];
      const d = grid[(y0 + 1) * gw + x0 + 1];
      out[y * w + x] = (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
    }
  }
  return out;
}

/** Sums octaves at halving scale and doubling detail, which is what makes noise look like matter. */
function fractal(w, h, { cell, octaves, gain, seed }) {
  const acc = new Float32Array(w * h);
  let amp = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    const layer = octave(w, h, Math.max(2, cell / 2 ** o), seed + o * 7919);
    for (let i = 0; i < acc.length; i++) acc[i] += layer[i] * amp;
    norm += amp;
    amp *= gain;
  }
  for (let i = 0; i < acc.length; i++) acc[i] /= norm;
  return acc;
}

const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

/**
 * `kind`:
 *   grain    fine even film grain, barely there
 *   concrete broad mottling with a slow tonal drift, like a poured wall
 *   fibre    directional streaks, like brushed metal or coarse paper
 *   cloud    soft large-scale billows, the quietest of the four
 */
export async function texture(kind, w, h, file = null) {
  let f;
  if (kind === 'grain') f = fractal(w, h, { cell: 3, octaves: 2, gain: 0.5, seed: 11 });
  else if (kind === 'concrete') f = fractal(w, h, { cell: 110, octaves: 6, gain: 0.52, seed: 23 });
  else if (kind === 'cloud') f = fractal(w, h, { cell: 260, octaves: 4, gain: 0.5, seed: 41 });
  else f = fractal(w, h, { cell: 160, octaves: 5, gain: 0.55, seed: 59 });

  const px = Buffer.alloc(w * h);
  if (kind === 'fibre') {
    // Stretch the field hard along x so it reads as drawn streaks rather than blobs.
    const g = fractal(w, h, { cell: 7, octaves: 3, gain: 0.5, seed: 83 });
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const streak = f[y * w + ((x * 0.18) | 0) % w];
        px[i] = clamp(128 + (streak - 0.5) * 210 + (g[i] - 0.5) * 26);
      }
    }
  } else {
    const contrast = kind === 'grain' ? 60 : kind === 'cloud' ? 120 : 190;
    const grit = kind === 'grain' ? 0 : 18;
    const g = grit ? fractal(w, h, { cell: 2.5, octaves: 1, gain: 0.5, seed: 97 }) : null;
    for (let i = 0; i < px.length; i++) {
      px[i] = clamp(128 + (f[i] - 0.5) * contrast + (g ? (g[i] - 0.5) * grit : 0));
    }
  }

  // JPEG, deliberately: these sit under an ink veil at around 88 percent, so a compression
  // artefact is invisible, and a PNG of noise is nearly incompressible. The PNG set ran 1.6MB
  // into one board; this runs a fraction of it.
  const img = sharp(px, { raw: { width: w, height: h, channels: 1 } }).jpeg({
    quality: 44,
    chromaSubsampling: '4:4:4',
  });
  if (file) {
    await img.toFile(file);
    return file;
  }
  return img.toBuffer();
}
