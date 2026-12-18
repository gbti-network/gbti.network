#!/usr/bin/env node
/**
 * Build the GBTI 2.0 social covers: the only assets in the package that carry type.
 *
 * Separate from `build-brand-assets.mjs` for one mechanical reason. These need real typefaces, and
 * fontconfig is read once per process on first use, so the font path has to be in place BEFORE
 * anything imports sharp. A static sharp import at the top of a shared script wins that race and
 * caches a configuration without the brand faces, after which every render silently falls back to
 * DejaVu Sans and looks fine. Hence `ensureFonts()` first, then a dynamic import.
 *
 * The layout is the one the owner picked in the 2026-12-16 round: the cup centred, the tagline in
 * the bottom right, and NO wordmark anywhere, because the account name already says GBTI on every
 * property these go to. The ground is a generated concrete texture under a heavy ink veil, which is
 * what came out of "we like the texture, not the photograph".
 *
 * A second set, `covers/cover-<platform>-tagline.png`, is the same covers with the tagline alone and no chalice
 * (owner, 2026-12-18).
 *
 *   npm run build:covers
 */
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ensureFonts, verifyFaces } from './lib/brand-fonts.mjs';
import { markGroup, markBoxes, STATES } from './lib/brand-mark.mjs';
import { texture } from './lib/brand-texture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, '.product/brand/2.0/covers');
// The same covers with the tagline alone, no chalice (owner, 2026-12-18: "covers with the tagline at the bottom right
// but no chalice"), written beside the chalice set in covers/ as cover-<platform>-tagline.png, which is where the
// owner looks for them. Same grounds and the same tagline position, so either set can go on any property.
const OUT_TAGLINE = OUT;
const STORE = path.join(ROOT, '.product/brand/2.0/chrome-store');

/**
 * Every live property at the size it actually serves.
 *
 * `safe` is a region that must survive cropping; where one exists the whole lockup is laid out
 * inside it rather than inside the image, so a TV crop cannot take the tagline off the bottom.
 * LinkedIn is 4200 x 700 on LinkedIn's own published figure, which is exactly 6:1. The smaller
 * numbers in circulation (1512 x 256, 1128 x 191) share that ratio, so this one file downscales to
 * whichever LinkedIn is really serving. The old 1584 x 396 that shipped with the 1.0 package was a
 * PERSONAL profile cover and never applied to a company page at all.
 *
 * X stores the header at 3:1 (1500 x 500), but its web profile shows only the MIDDLE 5:2 of it, about the centre
 * 1250 x 500, so anything in the outer 125 pixels a side is cut (owner, 2026-12-18, from X's Edit media dialog: the
 * tagline in the bottom right lost "TERNET"). A 1500 x 600 file was tried first on the guess that X wanted 5:2 and
 * failed the same way: X fits the image's WIDTH to its 3:1 frame, so extra height only becomes room to drag, and the
 * sides are still cut. So the file stays 3:1 and the lockup is laid out inside the 1250 x 500 middle (`safe`).
 * `corner` keeps the tagline in the bottom right of that middle rather than under the cup, because on the web that
 * middle IS the frame a reader sees.
 */
export const PLATFORMS = [
  { key: 'x', w: 1500, h: 500, safe: [1250, 500], corner: true },
  { key: 'bluesky', w: 3000, h: 1000 },
  { key: 'reddit', w: 1920, h: 384 },
  { key: 'linkedin', w: 4200, h: 700 },
  { key: 'devto', w: 1500, h: 500 },
  { key: 'dailydev', w: 1500, h: 300 },
  { key: 'substack', w: 1456, h: 816 },
  { key: 'youtube', w: 2560, h: 1440, safe: [1546, 423] },
];

/** The Chrome Web Store promo tiles. Mark and tagline, no name: the listing shows the name itself. */
export const STORE_TILES = [
  { key: 'promo-small', w: 440, h: 280 },
  { key: 'marquee', w: 1400, h: 560 },
];

// The concrete ground, carried over from the design round unchanged.
const VEIL = '28,26,33';
const VEIL_ALPHA = 0.88;
const TAGLINE = 'God bless the internet';

/**
 * The lockup as an SVG overlay sized to the whole image.
 *
 * `stage` is the region the lockup is composed inside: the safe area where one exists, the image
 * otherwise. Proportions are the round's: the CUP is 0.32 of the stage height (the cup, not the art
 * box, so the rays do not shrink the vessel), the tagline is 0.038, and both sit 0.072 in from the
 * stage edge.
 */
export function lockupSvg({ w, h, safe = null, corner = false, mark = true }) {
  const [sw, sh] = safe || [w, h];
  const sx = (w - sw) / 2;
  const sy = (h - sh) / 2;

  const colours = STATES.onInk;
  const { art, cup } = markBoxes({ treatment: 'rays' });
  const k = (sh * 0.32) / cup.h;
  const mw = art.w * k;
  const mh = art.h * k;
  // Centre the ART box, which is what the approved board did. The cup then sits a little below the
  // true centre because the rays occupy the top of the box, and that is the look that was picked.
  const mx = (w - mw) / 2;
  const my = (h - mh) / 2;

  const inset = Math.round(Math.min(sw, sh) * 0.072);
  const fs = Math.max(9, sh * 0.038);
  // Bottom right of the stage, except where the stage is a SAFE AREA rather than the image. The
  // corner of an invisible rectangle reads as arbitrary placement in every crop that is wider than
  // the safe box, which on YouTube is every crop a person actually sees. There the tagline goes
  // directly under the cup instead, so the two read as one lockup wherever the frame lands.
  // With no chalice there is nothing to sit under, so the tagline takes the bottom right of the stage everywhere: on
  // YouTube that is the corner of the TV-safe area, the one corner every device shows.
  const underCup = mark && Boolean(safe) && !corner;
  const tx = underCup ? w / 2 : sx + sw - inset;
  const ty = underCup ? my + mh + fs * 1.9 : sy + sh - inset;
  const anchor = underCup ? 'middle' : 'end';

  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
      (mark
        ? `<g transform="translate(${mx.toFixed(2)} ${my.toFixed(2)}) scale(${k.toFixed(5)}) ` +
          `translate(${(-art.x).toFixed(3)} ${(-art.y).toFixed(3)})">` +
          `${markGroup({ treatment: 'rays', fill: colours.fill, line: colours.line, ray: colours.ray })}` +
          `</g>`
        : '') +
      `<text x="${tx.toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="${anchor}" ` +
      `font-family="JetBrains Mono" font-weight="500" font-size="${fs.toFixed(1)}" ` +
      `letter-spacing="${(fs * 0.22).toFixed(2)}" fill="rgba(255,255,255,0.66)" ` +
      `style="text-transform:uppercase">${TAGLINE.toUpperCase()}</text>` +
      `</svg>`
  );
}

/**
 * The width the texture is GENERATED at before being scaled to the canvas.
 *
 * The noise has an absolute feature size, so generating it at the output width makes the grain read
 * differently on every platform: coarse on a 440px tile, invisibly fine on a 2560px banner. Worse,
 * that fine grain is never seen. A YouTube banner is served around 1060px wide, so the pixels are
 * averaged away before anyone looks. Generating at a common reference width and scaling up keeps
 * the grain proportional at DISPLAY size, which is the only size that exists for a reader, and it
 * roughly halves the file because an upscaled field compresses where fine noise does not.
 */
const TEX_REF_W = 1500;

async function buildOne(sharp, { key, w, h, safe, corner }, dir, { mark = true, suffix = '' } = {}) {
  const tw = Math.min(w, TEX_REF_W);
  const tex = await texture('concrete', tw, Math.max(1, Math.round((tw * h) / w)));
  const veil = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">` +
      `<rect width="${w}" height="${h}" fill="rgb(${VEIL})" fill-opacity="${VEIL_ALPHA}"/></svg>`
  );
  const file = path.join(dir, `cover-${key}${suffix}.png`);
  mkdirSync(dir, { recursive: true });
  await sharp(tex)
    .resize(w, h, { fit: 'cover' })
    .toColourspace('srgb')
    .composite([{ input: veil }, { input: lockupSvg({ w, h, safe, corner, mark }) }])
    // Quantised, but WITHOUT the `quality` setting the news images use. That setting, not the
    // palette, is what wrecked the brand green: at quality 90 the quantiser traded colour accuracy
    // and cover-youtube's nearest green came out rgb(98,151,125), a distance of 74 from #1f9e5f,
    // while the smaller covers landed within 8. Dropping it alone restores an exact match, measured
    // 2026-12-16 at distance 0 on every cover. Dithering is off: there is nothing to dither here
    // but a smooth field, and the noise it adds is pure file size.
    .png({ palette: true, dither: 0, effort: 10, compressionLevel: 9 })
    .toFile(file);
  return file;
}

export async function buildCovers() {
  await ensureFonts();
  const sharp = (await import('sharp')).default;

  const faces = await verifyFaces();
  const unresolved = faces.filter((f) => f.resolved === false);
  const control = faces.find((f) => f.controlUnchanged !== undefined);
  if (unresolved.length) {
    throw new Error(`typefaces did not resolve: ${unresolved.map((f) => f.family).join(', ')}`);
  }
  if (control && !control.controlUnchanged) {
    throw new Error('font check is unsound: the system control moved when the brand path was added');
  }

  const made = [];
  for (const p of PLATFORMS) made.push(await buildOne(sharp, p, OUT));
  for (const p of PLATFORMS) made.push(await buildOne(sharp, p, OUT_TAGLINE, { mark: false, suffix: '-tagline' }));
  for (const t of STORE_TILES) made.push(await buildOne(sharp, t, STORE));
  return made;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const made = await buildCovers();
  console.log(`built ${made.length} covers into .product/brand/2.0/{covers,chrome-store}`);
}
