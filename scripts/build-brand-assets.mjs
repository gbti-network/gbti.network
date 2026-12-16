#!/usr/bin/env node
/**
 * Build the GBTI 2.0 brand assets from the one definition of the mark.
 *
 * Everything here is derived from `scripts/lib/brand-mark.mjs`, so the chalice has exactly one
 * source and a change to it reaches every surface on the next run. Nothing is hand-drawn and
 * nothing is traced from a PNG.
 *
 * The colour pairs come from STATES, which is the owner's call per ground: a solid cup whose
 * outline matches its own fill, so the interior detail disappears, with the rays carrying the
 * second colour. See the comment on STATES for which pair belongs to which ground.
 *
 * Assets that carry TYPE (the social covers, which set the tagline) are NOT built here. They need
 * real typefaces, and fontconfig is read once per process, so a static sharp import in this file
 * would cache a configuration without them. `scripts/build-brand-covers.mjs` runs as a SEPARATE
 * process for that reason, and `npm run build:brand` chains the two.
 *
 * Order matters and is not interchangeable: this script wipes the package directory before writing,
 * so running it after the covers would delete them. Covers always run second.
 *
 *   npm run build:brand     both, in the right order
 *   npm run build:covers    just the covers, when iterating on a banner
 */
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { markGroup, markBoxes, STATES, BRAND, treatmentForSize } from './lib/brand-mark.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PKG = path.join(ROOT, '.product/brand/2.0');

const out = (...p) => path.join(PKG, ...p);
const ensure = (d) => mkdirSync(d, { recursive: true });

/**
 * The mark as a standalone SVG, cropped to the ink rather than to the 0..100 box.
 *
 * `fit()` scales the art into 4..96, so an un-cropped mark carries about 8 percent dead padding on
 * every side. That is invisible on a poster and very visible in a 16 pixel favicon, where it throws
 * away a pixel and a half of an already tiny drawing.
 */
function markSvgTight({ size = 512, colours, treatment = 'rays', pad = true, title = 'GBTI' }) {
  const { art } = markBoxes({ treatment });
  // A little breathing room on an avatar or a tile, none on a bare mark meant to sit against type.
  const m = pad ? Math.max(art.w, art.h) * 0.06 : 0;
  const side = Math.max(art.w, art.h) + m * 2;
  const vx = art.x - m - (side - art.w - m * 2) / 2;
  const vy = art.y - m - (side - art.h - m * 2) / 2;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vx.toFixed(3)} ${vy.toFixed(3)} ` +
    `${side.toFixed(3)} ${side.toFixed(3)}" width="${size}" height="${size}" role="img" ` +
    `aria-label="${title}">${markGroup({ treatment, ...colours })}</svg>`
  );
}

const png = async (svg, file, size) => {
  ensure(path.dirname(file));
  await sharp(Buffer.from(svg), { density: 384 }).resize(size, size).png({ compressionLevel: 9 }).toFile(file);
};

const svgFile = (svg, file) => {
  ensure(path.dirname(file));
  writeFileSync(file, svg + '\n');
};

// ------------------------------------------------------------------ the grounds
const GROUNDS = {
  'on-ink': { colours: STATES.onInk, bg: BRAND.inkDeep, note: 'dark grounds' },
  'on-paper': { colours: STATES.onPaper, bg: BRAND.paper, note: 'light grounds' },
  'on-green': { colours: STATES.onGreen, bg: BRAND.green, note: 'the brand green ground' },
};

async function buildLogos() {
  for (const [name, g] of Object.entries(GROUNDS)) {
    const svg = markSvgTight({ size: 512, colours: g.colours, pad: false });
    svgFile(svg, out('logo', `mark-${name}.svg`));
    await png(svg, out('logo', `mark-${name}.png`), 512);
    // A bare copy with no rays, for the places where the mark is furniture rather than the picture:
    // an email header, an invite lander, a news banner corner.
    const bare = markSvgTight({ size: 512, colours: g.colours, treatment: 'bare', pad: false });
    svgFile(bare, out('logo', `mark-${name}-bare.svg`));
    await png(bare, out('logo', `mark-${name}-bare.png`), 512);
    // A 96 for the digest email. An email client will not render an SVG and cannot resize reliably,
    // so the template points at a fixed raster and displays it at 30, which leaves it crisp on a
    // retina screen. membership/mail-render.mjs picks the ground from the issue's theme.
    await png(svg, out('logo', `mark-${name}-96.png`), 96);
    // A 48 of the bare cup for the digest email's masthead since 2026-12-16 (owner, option C on the brand canvas):
    // a 16px cup with no rays before the week. 48 is three times the slot, so it stays sharp on a dense screen
    // without sending the 512 bare file to every inbox. The 96 above stays for anything still pointing at it.
    await png(bare, out('logo', `mark-${name}-bare-48.png`), 48);
  }
  return Object.keys(GROUNDS).length * 6;
}

async function buildAvatars() {
  let n = 0;
  for (const [name, g] of Object.entries(GROUNDS)) {
    const art = markSvgTight({ size: 1024, colours: g.colours });
    for (const shape of ['square', 'round']) {
      const r = shape === 'round' ? 512 : 180;
      const mask = Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024">` +
          `<rect width="1024" height="1024" rx="${r}" ry="${r}" fill="#fff"/></svg>`
      );
      const plate = await sharp({
        create: { width: 1024, height: 1024, channels: 4, background: g.bg },
      })
        .composite([
          { input: await sharp(Buffer.from(art), { density: 384 }).resize(640, 640).png().toBuffer() },
        ])
        .png()
        .toBuffer();
      const file = out('avatars', `avatar-${name}-${shape}.png`);
      ensure(path.dirname(file));
      await sharp(plate)
        .composite([{ input: mask, blend: 'dest-in' }])
        .png({ compressionLevel: 9 })
        .toFile(file);
      n++;
    }
  }
  return n;
}

/**
 * Favicons, which are the one asset that cannot know its own background.
 *
 * A browser tab strip is light or dark by the viewer's choice, so a single transparent mark is
 * wrong half the time. The SVG carries a prefers-color-scheme rule and is correct in both; the PNGs
 * ship as a light and a dark pair and BaseLayout picks between them with a media attribute.
 */
async function buildFavicons() {
  const SIZES = [16, 32, 48, 180, 192, 512];
  let n = 0;
  for (const [tone, colours] of [
    ['light', STATES.onPaper],
    ['dark', STATES.onInk],
  ]) {
    for (const size of SIZES) {
      const svg = markSvgTight({ size, colours, treatment: treatmentForSize(size), pad: false });
      await png(svg, out('favicons', `favicon-${tone}-${size}.png`), size);
      n++;
    }
  }

  // One file, correct on either tab strip. The two rules set the same custom properties the group
  // reads, so the geometry is emitted once rather than twice.
  const geom = markGroup({ treatment: 'rays', fill: 'var(--cup)', line: 'var(--cup)', ray: 'var(--ray)' });
  const { art } = markBoxes({ treatment: 'rays' });
  const side = Math.max(art.w, art.h);
  const vx = art.x - (side - art.w) / 2;
  const vy = art.y - (side - art.h) / 2;
  const adaptive =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vx.toFixed(3)} ${vy.toFixed(3)} ` +
    `${side.toFixed(3)} ${side.toFixed(3)}" role="img" aria-label="GBTI">` +
    `<style>:root{--cup:${STATES.onPaper.fill};--ray:${STATES.onPaper.ray}}` +
    `@media (prefers-color-scheme:dark){:root{--cup:${STATES.onInk.fill};--ray:${STATES.onInk.ray}}}</style>` +
    `${geom}</svg>`;
  svgFile(adaptive, out('favicons', 'favicon.svg'));
  n++;

  // apple-touch-icon is composited onto a solid tile, because iOS puts it on a home screen where a
  // transparent mark would sit on whatever wallpaper is behind it.
  const touch = out('favicons', 'apple-touch-icon.png');
  ensure(path.dirname(touch));
  await sharp({ create: { width: 180, height: 180, channels: 4, background: BRAND.inkDeep } })
    .composite([
      {
        input: await sharp(
          Buffer.from(markSvgTight({ size: 180, colours: STATES.onInk })),
          { density: 384 }
        )
          .resize(124, 124)
          .png()
          .toBuffer(),
      },
    ])
    .png({ compressionLevel: 9 })
    .toFile(touch);
  return n + 1;
}

async function buildExtensionIcons() {
  // The extension icon sits in the Chrome toolbar, which follows the OS theme, so it takes the
  // dark-ground treatment: a white cup reads on both a dark toolbar and a light one, where the
  // green rays give it an edge against white.
  let n = 0;
  for (const size of [16, 32, 48, 128]) {
    const svg = markSvgTight({
      size,
      colours: STATES.onInk,
      treatment: treatmentForSize(size),
      pad: false,
    });
    await png(svg, out('extension-icons', `icon-${size}.png`), size);
    n++;
  }
  return n;
}

async function main() {
  rmSync(PKG, { recursive: true, force: true });
  ensure(PKG);
  const logos = await buildLogos();
  const avatars = await buildAvatars();
  const favicons = await buildFavicons();
  const ext = await buildExtensionIcons();
  writeFileSync(
    out('README.md'),
    [
      '# GBTI brand 2.0',
      '',
      'Generated by `npm run build:brand` from `scripts/lib/brand-mark.mjs`. Do not edit these files',
      'by hand: edit the mark, then re-run the build.',
      '',
      '## The colour system',
      '',
      'The cup is one solid colour and its outline is that same colour, so the rim line and the bowl',
      'bands disappear into the fill and the mark reads as a silhouette carrying rays. The rays hold',
      'the second colour.',
      '',
      '| Ground | Cup | Rays |',
      '| --- | --- | --- |',
      `| Ink and other dark grounds | white | green \`${BRAND.green}\` |`,
      '| Paper and other light grounds | ink | ink |',
      '| Brand green | white | white |',
      '',
      '## What is here',
      '',
      '- `logo/` mark per ground, with and without rays, as SVG and a 512 PNG.',
      '- `avatars/` 1024 square and round, per ground.',
      '- `favicons/` a light and a dark PNG set, an adaptive `favicon.svg`, and `apple-touch-icon.png`.',
      '- `extension-icons/` 16, 32, 48 and 128 for the Chrome extension.',
      '',
      'The social covers carry type and are not built here.',
      '',
    ].join('\n')
  );
  console.log(
    `brand 2.0 built into .product/brand/2.0: ${logos} logo files, ${avatars} avatars, ` +
      `${favicons} favicon files, ${ext} extension icons`
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
