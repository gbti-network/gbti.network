// sow-506: the ```row block (owner, 2026-12-09, on the fonts article: "On desktop make the two images one row"). Two or
// three images side by side at ONE height, filling the article column, and stacked full width on a phone. The look is
// round 1's placement boards on the font cards canvas (2: the pair at one height under the text; 1: the phone stack).
// Every renderer goes through this module (the site's remark pass, the WorkBench preview and the extension reader
// through content-blocks.mjs and markdown.mjs, the dev.to and Hashnode bodies).
//
//   ```row
//   ![Tall story card for Roboto ...](./images/roboto-9x16.webp)
//   ![Wide post card for Roboto ...](./images/roboto-16x9.webp)
//   caption: Roboto on a 9:16 story card and a 16:9 post card.
//   ```
//
// The images are ordinary markdown image lines, so every scanner that looks for a body's ./images/ files (the content
// check, the WorkBench publish, the staged images, the reader) already finds them, and the site hands each to Astro as
// a real image node, so it is resized and served like any other picture (src/lib/remark-content-blocks.mjs).
//
// One height needs each item to grow in proportion to its picture's width over its height. CSS cannot read that from
// the picture, and the site sanitizer strips flex-grow from a style attribute, so balanceImageRows() sets it at runtime
// (the CSSOM, which the CSP allows): from the width and height Astro writes on a site image, or from the loaded
// picture in the preview and the reader. Without it the items share the width equally, top-aligned.
//
// This module imports nothing from content-blocks.mjs, which imports it, so the two never load each other in a ring.
import { cardImageSrcOk } from './content-cards.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const ROW_MAX = 3;
const ROW_IMAGE_LINE = /^!\[([^\]]*)\]\(\s*([^\s)]+)\s*\)$/;

/** The images (in order), the caption, and anything that could not be read. */
export function parseRow(body) {
  const r = { images: [], caption: '', bad: [], unknown: [] };
  for (const raw of String(body ?? '').split('\n')) {
    const l = raw.trim();
    if (!l) continue;
    if (l.startsWith('![')) {
      const m = l.match(ROW_IMAGE_LINE);
      if (!m) { r.bad.push({ line: l, why: 'form' }); continue; }
      if (!cardImageSrcOk(m[2])) { r.bad.push({ line: m[2], why: 'src' }); continue; }
      r.images.push({ alt: m[1].trim(), src: m[2] });
      continue;
    }
    const i = l.indexOf(':');
    if (i > 0 && l.slice(0, i).trim().toLowerCase() === 'caption') { r.caption = l.slice(i + 1).trim(); continue; }
    r.unknown.push(l);
  }
  return r;
}

// The markup in pieces, so the site's remark pass can put a REAL image node in each item and still build exactly what
// the preview builds in one string. A div, never a paragraph or figure holding only an image, so the WorkBench
// preview's edit mode keeps the row as one fixed block (client-ui/src/block-commit.mjs isImageBlockEl).
export const ROW_OPEN = '<div class="gbti-row"><div class="gbti-row-items">';
export const ROW_ITEM_OPEN = '<span class="gbti-row-item">';
export const ROW_ITEM_CLOSE = '</span>';
export const rowClose = (caption) => '</div>' + (caption ? `<div class="gbti-row-caption">${esc(caption)}</div>` : '') + '</div>';

/** The whole row as one string (the preview and the reader), or null when it holds no usable image. */
export function renderRow(body) {
  const p = parseRow(body);
  const imgs = p.images.slice(0, ROW_MAX);
  if (!imgs.length) return null;
  return ROW_OPEN + imgs.map((im) => `${ROW_ITEM_OPEN}<img src="${esc(im.src)}" alt="${esc(im.alt)}" loading="lazy">${ROW_ITEM_CLOSE}`).join('') + rowClose(p.caption);
}

/** Cross-posts: each picture on its own, then the caption in italics. */
export function rowToMarkdown(body) {
  const p = parseRow(body);
  const imgs = p.images.slice(0, ROW_MAX);
  if (!imgs.length) return null;
  return [...imgs.map((im) => `![${im.alt}](${im.src})`), p.caption ? `*${p.caption}*` : ''].filter(Boolean).join('\n\n');
}

/** The component checker's messages for one ```row block (never errors). */
export function rowWarnings(text) {
  const out = [];
  const p = parseRow(text);
  if (p.images.length < 2) out.push('row needs two or three image lines, each ![alt text](./images/<file>)');
  if (p.images.length > ROW_MAX) out.push(`row has ${p.images.length} images; only the first ${ROW_MAX} show`);
  for (const b of p.bad) {
    out.push(b.why === 'form'
      ? `row line "${b.line}" starts like an image but is not ![alt text](path); it is left out`
      : `row image "${b.line}" is not an https address, a site path or a ./images/ file; it is left out`);
  }
  for (const u of p.unknown) out.push(`row line "${u}" is not an image line or caption:; it is left out`);
  p.images.forEach((im, i) => { if (!im.alt) out.push(`row image ${i + 1} has no alt text; describe the picture between the [ ]`); });
  if (/\[[^\]]*\]\([^)]*\)/.test(p.caption)) out.push('row caption has a markdown link, which shows as text; the caption is plain text');
  if (/\[\^[^\]]+\]/.test(p.caption)) out.push('row caption has a footnote marker, which shows as text; put it in the paragraph above');
  return out;
}

/**
 * Desktop: one flex line, 12px apart, each item growing by its picture's width over its height (set by
 * balanceImageRows), so every picture ends at the same height and the row fills the column. At 640px and under (the
 * breakpoint the image layout words use) the items stack, each full width. The picture rules beat the host's own
 * `img` margin (the site's `.prose-gbti img` centres every image with a 1.5em margin).
 */
export function rowCss(s, t) {
  return `${s} .gbti-row{margin:1.5em 0}
${s} .gbti-row-items{display:flex;gap:12px;align-items:flex-start}
${s} .gbti-row-item{display:block;flex:1 1 0;min-width:0}
${s} .gbti-row-item img{display:block;width:100%;max-width:none;height:auto;margin:0}
${s} .gbti-row-caption{margin-top:8px;padding:4px 8px;font-family:${t.mono};font-size:.85em;line-height:1.5;color:${t.mute};background:${t.tint || 'transparent'};text-align:left}
@media (max-width: 640px){${s} .gbti-row-items{display:block}${s} .gbti-row-item + .gbti-row-item{margin-top:12px}}`;
}

/**
 * Give every row item in `root` a flex-grow of its picture's width over its height, so the pictures in a row share one
 * height. Reads the width and height attributes when the image has them (Astro writes them on the site), otherwise the
 * loaded picture, waiting for it to load if it has not. Safe to call again after a re-render. Returns how many items
 * were sized at once.
 */
export function balanceImageRows(root) {
  if (!root || typeof root.querySelectorAll !== 'function') return 0;
  let sized = 0;
  for (const item of root.querySelectorAll('.gbti-row-item')) {
    const img = item.querySelector('img');
    if (!img) continue;
    const apply = () => {
      const w = Number(img.getAttribute('width')) || Number(img.naturalWidth) || 0;
      const h = Number(img.getAttribute('height')) || Number(img.naturalHeight) || 0;
      if (!(w > 0 && h > 0)) return false;
      item.style.flexGrow = String(w / h);
      return true;
    };
    if (apply()) sized++;
    else img.addEventListener('load', apply, { once: true });
  }
  return sized;
}
