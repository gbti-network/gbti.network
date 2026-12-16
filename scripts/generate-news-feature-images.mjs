// sow-149: one branded 1200x630 banner per NEWS category, the stand-in image for a news item with none.
//
// Brand 2.0 rewrite (2026-12-16). The previous version set the category NAME across the middle of the
// canvas at 44 to 76 pixels, with a line icon above it and a GBTI lockup top-left. A feed card crops
// that canvas, so the word was the first thing cut in half, which is the failure this file was
// written to fix in the first place and it simply moved rather than went away.
//
// The category is now a COLOUR, not a word: a per-category veil over a generated texture, with the
// chalice as the only object on the card. Nothing to crop in half, and the identity survives any
// crop a feed cares to take. Owner's direction, 2026-12-16: "we do not want the category names on
// the cards, the top right challace is sufficient".
//
// That removes all type, so this script no longer fetches a font or needs librsvg to find one, and
// it has no network dependency at all. The textures are generated from a seeded PRNG rather than
// sourced, so there is no licence, no credit line, and the output is identical on every machine.
//
//   node scripts/generate-news-feature-images.mjs
//
// Output: public/brand/feature/news/<slug>.png (committed). test/news-feature-image.test.mjs proves
// there is one per category.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

import { CATEGORIES } from '../workers/signup/news/config/categories.mjs';
import { newsCategorySlug } from '../client-ui/src/news-feature-image.mjs';
import { markGroup, markBoxes, STATES } from './lib/brand-mark.mjs';
import { texture } from './lib/brand-texture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public/brand/feature/news');

const W = 1200;
const H = 630;

/**
 * Veil colour and texture per category. The veil is what names the category now, so two categories
 * a reader is likely to see side by side must not share a hue. The alpha sits near 0.88: enough to
 * read as a flat brand colour at a glance, light enough that the texture still breaks up the slab.
 */
const LOOK = {
  'ai-ml': { veil: [16, 44, 32], tex: 'concrete' },
  'web-dev': { veil: [18, 34, 52], tex: 'cloud' },
  'frameworks-libraries': { veil: [20, 30, 46], tex: 'fibre' },
  'open-source': { veil: [20, 42, 40], tex: 'fibre' },
  security: { veil: [46, 22, 26], tex: 'concrete' },
  'devops-cloud': { veil: [24, 38, 50], tex: 'cloud' },
  'programming-languages': { veil: [30, 26, 48], tex: 'concrete' },
  hardware: { veil: [44, 34, 18], tex: 'fibre' },
  blockchain: { veil: [34, 22, 48], tex: 'cloud' },
  energy: { veil: [48, 38, 16], tex: 'concrete' },
  'business-funding': { veil: [22, 40, 36], tex: 'cloud' },
  other: { veil: [30, 29, 36], tex: 'grain' },
};

const CUP = 86; // the cup's own height; the drawing around it is larger because of the rays
const PAD_R = 58;
const PAD_T = 46;

/** The chalice as it appears here: bare, white, no rays, sized by its cup rather than its art box. */
function markPng() {
  const { art, cup } = markBoxes({ treatment: 'bare' });
  const k = CUP / cup.h;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${art.x.toFixed(3)} ${art.y.toFixed(3)} ` +
    `${art.w.toFixed(3)} ${art.h.toFixed(3)}" width="${(art.w * k).toFixed(0)}" ` +
    `height="${(art.h * k).toFixed(0)}">` +
    `${markGroup({ treatment: 'bare', fill: STATES.onInk.fill, line: STATES.onInk.line })}</svg>`;
  return { svg, width: Math.round(art.w * k), height: Math.round(art.h * k) };
}

/** A faint light behind the mark, so the corner it sits in is not the flattest part of the card. */
const glow = (w, h) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">` +
      `<defs><radialGradient id="g" cx="0.88" cy="0.10" r="0.55">` +
      `<stop offset="0" stop-color="#ffffff" stop-opacity="0.13"/>` +
      `<stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient></defs>` +
      `<rect width="${w}" height="${h}" fill="url(#g)"/></svg>`
  );

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const mark = markPng();
  const markBuf = await sharp(Buffer.from(mark.svg), { density: 384 })
    .resize(mark.width, mark.height)
    .png()
    .toBuffer();

  // One texture per kind, reused across every category that asks for it.
  const kinds = [...new Set(Object.values(LOOK).map((l) => l.tex))];
  const tex = {};
  for (const k of kinds) tex[k] = await sharp(await texture(k, W, H)).toColourspace('srgb').toBuffer();

  for (const c of CATEGORIES) {
    const slug = newsCategorySlug(c.name);
    const look = LOOK[slug];
    if (!look) throw new Error(`no look for ${c.name} (${slug}); add one to LOOK`);
    const [r, g, b] = look.veil;

    const veil = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">` +
        `<rect width="${W}" height="${H}" fill="rgb(${r},${g},${b})" fill-opacity="0.88"/></svg>`
    );

    const out = path.join(OUT, `${slug}.png`);
    await sharp(tex[look.tex])
      .composite([
        { input: veil },
        { input: glow(W, H) },
        { input: markBuf, left: W - PAD_R - mark.width, top: PAD_T },
      ])
      // Quantised, deliberately. A veiled texture is one hue with tonal variation, so 256 colours
      // lose nothing visible, and noise is nearly incompressible as truecolour PNG: the first run
      // of this file produced 3.6MB across twelve cards, against 370KB for the set it replaced,
      // and every one of them loads on a feed card.
      .png({ palette: true, quality: 90, effort: 10, compressionLevel: 9 })
      .toFile(out);
    console.log(`${slug}.png  ${fs.statSync(out).size} bytes  (${c.name})`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
