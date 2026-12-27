// sow-516: the picture contents block (owner, 2026-12-24: "A with a new image grid based table of contents element
// added to our system", then "B but we want these styles to be component variant options"). A grid of tiles at the
// top of an article, one per section, each a picture and the section's name, linking to that section's heading.
// Every renderer goes through this module (the site's remark pass, the WorkBench preview and the extension reader
// through content-blocks.mjs and markdown.mjs, the dev.to and Hashnode bodies), so a tile cannot look one way on the
// site and another in the reader. Design record: .data/design/article-contents-grid-2026-12-24/.
//
//   ```contents
//   label: The eight episodes
//   ![The Osiris crew in close-up](./images/osiris.webp)
//   Final Flight of the Osiris: photoreal CG from the Final Fantasy team
//   ---
//   ![A figure on a tiled roof before a full moon and a red sky](./images/program.webp)
//   Program: red sky, black grass and samurai armor
//   crop: right
//   ```
//
// Each tile is a picture line, then the text of the heading it links to, written as it is in the article. The link
// is the id the site gives that heading (heading-slug.mjs), so the author never types an anchor. The text splits at
// its first colon: the name shows on every look, the rest as a second line on stills and list. A line holding only
// --- starts the next tile. The owner asked for many natural names (2026-12-24), so the block opens with any of
// CONTENTS_NAMES and the look word after it takes synonyms (LOOK_WORDS). label: renames the "Contents" label once;
// crop: left or right picks the slice a poster shows. The image is an ordinary markdown image line, so every scanner
// that looks for a body's ./images/ files already finds it, and the site hands it to Astro as a real image node.
//
// This module imports nothing from content-blocks.mjs, which imports it, so the two never load each other in a ring.

import { headingSlug, headingPlainText, bodyHeadings } from './heading-slug.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Every name that opens the block. One word, or words joined by hyphens. */
export const CONTENTS_NAMES = Object.freeze(['contents', 'toc', 'sections', 'chapters', 'jump', 'table-of-contents', 'in-this-article', 'on-this-page', 'jump-to']);
/** The three looks and the words that pick each. The first word of each list is the look's own name. */
export const LOOK_WORDS = Object.freeze({
  posters: Object.freeze(['posters', 'poster', 'tall']),
  stills: Object.freeze(['stills', 'grid', 'wide', 'frames']),
  list: Object.freeze(['list', 'menu', 'rows']),
});
export const DEFAULT_LOOK = 'posters';
export const DEFAULT_LABEL = 'Contents';
const CROPS = ['left', 'center', 'right'];
const IMAGE_LINE = /^!\[([^\]]*)\]\(\s*([^\s)]+)\s*\)$/;
/** An https address, a site path (/media/x.webp, never //host), or a file beside the item (./images/x.webp). */
const imageSrcOk = (src) => /^https:\/\/[^\s<>"']+$/i.test(src) || /^\/(?!\/)[^\s<>"']*$/.test(src) || /^\.\/[^\s<>"']+$/.test(src);

export const isContentsName = (name) => CONTENTS_NAMES.includes(String(name ?? ''));

/** The look a fence option names, or null when the word is not one of LOOK_WORDS. */
export function lookFor(word) {
  const w = String(word ?? '').trim().toLowerCase();
  if (!w) return DEFAULT_LOOK;
  for (const [look, words] of Object.entries(LOOK_WORDS)) if (words.includes(w)) return look;
  return null;
}

/** "Name: the look" -> { name, look }; a heading with no colon is all name. */
export function splitTileText(text) {
  const t = String(text ?? '').trim();
  const i = t.indexOf(':');
  if (i <= 0) return { name: t, look: '' };
  const name = t.slice(0, i).trim();
  const look = t.slice(i + 1).trim();
  return name ? { name, look } : { name: t, look: '' };
}

/** The block's parts: its look, its label and one tile per run of lines between --- lines. */
export function parseContents(body, meta = '') {
  const opt = String(meta ?? '').trim();
  const words = opt ? opt.split(/\s+/) : [];
  const look = lookFor(words[0] ?? '') ?? DEFAULT_LOOK;
  const lookBad = words.length && !lookFor(words[0]) ? words[0] : null;
  const extraWords = words.slice(1);
  const labels = [];
  const groups = [[]];
  for (const raw of String(body ?? '').split('\n')) {
    const l = raw.trim();
    if (l === '---') { groups.push([]); continue; }
    if (!l) continue;
    const lab = l.match(/^label:\s*(.*)$/i);
    if (lab) { labels.push(lab[1].trim()); continue; }
    groups[groups.length - 1].push(l);
  }
  const tiles = groups.filter((g) => g.length).map((g) => {
    const t = { text: '', name: '', look: '', href: '', image: null, imageBad: [], extraImages: 0, extraText: [], crop: 'center', cropBad: null, cropAsked: false };
    for (const l of g) {
      if (l.startsWith('![')) {
        const m = l.match(IMAGE_LINE);
        if (!m) { t.imageBad.push({ line: l, why: 'form' }); continue; }
        if (!imageSrcOk(m[2])) { t.imageBad.push({ line: m[2], why: 'src' }); continue; }
        if (t.image) { t.extraImages++; continue; }
        t.image = { alt: m[1].trim(), src: m[2] };
        continue;
      }
      const c = l.match(/^crop:\s*(.*)$/i);
      if (c) {
        t.cropAsked = true;
        const v = c[1].trim().toLowerCase();
        if (CROPS.includes(v)) t.crop = v; else t.cropBad = c[1].trim();
        continue;
      }
      if (t.text) { t.extraText.push(l); continue; }
      t.text = headingPlainText(l);
    }
    if (t.text) {
      Object.assign(t, splitTileText(t.text));
      t.href = `#${headingSlug(t.text)}`;
    }
    return t;
  });
  return { look, lookBad, extraWords, label: labels.length ? labels[0] : DEFAULT_LABEL, labels, tiles };
}

// The markup in pieces, so the site's remark pass can put a REAL image node between them and still build exactly
// what the preview builds in one string. Classes only: the sanitizer admits no inline style on these elements.
export const CONTENTS_MEDIA_OPEN = '<span class="gbti-contents-media">';
export const CONTENTS_MEDIA_CLOSE = '</span>';
export const CONTENTS_CLOSE = '</ul></nav>';
export const contentsOpen = (p) => `<nav class="gbti-contents gbti-contents-${p.look}" aria-label="${esc(p.label)}"><span class="gbti-contents-label">${esc(p.label)}</span><ul>`;
export const tileOpen = (t) => `<li><a class="gbti-contents-tile${t.crop !== 'center' ? ` gbti-contents-at-${t.crop}` : ''}" href="${esc(t.href)}">`;
export const tileText = (t) => `<span class="gbti-contents-text"><span class="gbti-contents-name">${esc(t.name)}</span>${t.look ? `<span class="gbti-contents-look">${esc(t.look)}</span>` : ''}</span>`;
export const TILE_CLOSE = '</a></li>';

/** The whole block as one string (the preview and the reader), or null when no tile has heading text. */
export function renderContents(body, meta = '') {
  const p = parseContents(body, meta);
  const tiles = p.tiles.filter((t) => t.text);
  if (!tiles.length) return null;
  const img = (im) => `${CONTENTS_MEDIA_OPEN}<img src="${esc(im.src)}" alt="${esc(im.alt)}" loading="lazy">${CONTENTS_MEDIA_CLOSE}`;
  return contentsOpen(p) + tiles.map((t) => tileOpen(t) + (t.image ? img(t.image) : '') + tileText(t) + TILE_CLOSE).join('') + CONTENTS_CLOSE;
}

/** Cross-posts (owner, 2026-12-24): the label in bold, then each section's name linking to that section on the
 *  gbti.network article (opts.articleUrl), with its look after it. Without an address, the names alone. */
export function contentsToMarkdown(body, meta = '', opts = {}) {
  const p = parseContents(body, meta);
  const tiles = p.tiles.filter((t) => t.text);
  if (!tiles.length) return '';
  const base = /^https:\/\/[^\s#<>"']+$/i.test(String(opts.articleUrl ?? '')) ? String(opts.articleUrl) : null;
  const items = tiles.map((t) => `- ${base ? `[${t.name}](${base}${t.href})` : t.name}${t.look ? `: ${t.look}` : ''}`);
  return `**${p.label}**\n\n${items.join('\n')}`;
}

/** The component checker's messages for one picture contents block (never errors). opts.whole: the whole body, so a
 *  tile can be checked against the headings it links to. */
export function contentsWarnings(text, meta = '', opts = {}) {
  const out = [];
  const p = parseContents(text, meta);
  const known = Object.values(LOOK_WORDS).flat().join(', ');
  if (p.lookBad) out.push(`contents look "${p.lookBad}" is not known; use ${known} (it shows as posters)`);
  for (const w of p.extraWords) out.push(`contents takes one look word after its name; "${w}" is left out`);
  if (p.labels.length > 1) out.push('contents has more than one label: line; only the first is used');
  if (p.labels.some((l) => !l)) out.push('contents label: is empty; write the words to show above the tiles, or leave the line out');
  if (!p.tiles.some((t) => t.text)) out.push('contents needs at least one tile: a picture line, then the text of the heading it links to; start each further tile with a line holding ---');
  const heads = opts.whole != null ? bodyHeadings(opts.whole) : null;
  p.tiles.forEach((t, i) => {
    const name = t.text ? `tile "${t.name}"` : `tile ${i + 1}`;
    if (!t.text) out.push(`contents: ${name} has no heading text; it is left out`);
    if (!t.image && !t.imageBad.length) out.push(`contents: ${name} has no picture line; add ![alt text](./images/<file>.webp) above its text`);
    for (const b of t.imageBad) {
      out.push(b.why === 'form'
        ? `contents line "${b.line}" starts like an image but is not ![alt text](path); it is left out`
        : `contents image "${b.line}" is not an https address, a site path or a ./images/ file; it is left out`);
    }
    if (t.image && !t.image.alt) out.push(`contents: ${name} has an image with no alt text; describe the picture between the [ ]`);
    if (t.extraImages) out.push(`contents: ${name} has more than one image line; only the first shows`);
    for (const x of t.extraText) out.push(`contents: ${name} has a second text line "${x}"; a tile takes one heading, and the line is left out`);
    if (t.cropBad != null) out.push(`contents: ${name} crop "${t.cropBad}" is not left, center or right; it shows centered`);
    else if (t.cropAsked && p.look !== 'posters') out.push(`contents: ${name} has crop:, which only the posters look uses; ${p.look} shows the whole picture`);
    if (t.text && heads) {
      const id = headingSlug(t.text);
      const matches = heads.filter((h) => headingSlug(h.text) === id);
      if (!matches.length) out.push(`contents: ${name} links to a heading "${t.text}" that is not in the article; write the heading's text exactly as it is`);
      else if (matches.length > 1) out.push(`contents: ${name} matches ${matches.length} headings with the same text; it links to the first`);
    }
  });
  return out;
}

/**
 * The three looks on the round 1 canvas (SOURCE.md beside sow-516 holds every measure). Posters, the default: four
 * across, tall tiles, the name on a dark plate. Stills: two across, the whole picture in a wide frame, the name and
 * the look below it, drawn like the cards block. List: a small picture beside the name and the look, two columns.
 * The phone sizes sit in a media block at the end, after every rule they override.
 */
export function contentsCss(s, t) {
  const N = `${s} .gbti-contents`;
  return `${N}{margin:30px 0 34px}
${N}-label{display:block;margin:0 0 10px;font-family:${t.mono};font-size:10.5px;font-weight:500;line-height:1.4;letter-spacing:.14em;text-transform:uppercase;color:${t.mute}}
${N} > ul{display:grid;list-style:none;margin:0;padding:0;gap:10px;grid-template-columns:repeat(4,minmax(0,1fr))}
${N} > ul > li{min-width:0;margin:0;padding:0;list-style:none}
${N} > ul > li::before{content:none}
${N} a.gbti-contents-tile{color:${t.fg};text-decoration:none}
${N} a.gbti-contents-tile:focus-visible{outline:2px solid ${t.green};outline-offset:2px}
${N} .gbti-contents-media{display:block}
${N} .gbti-contents-media img{display:block;max-width:none;margin:0;object-fit:cover}
${N} .gbti-contents-name{display:block;font-family:var(--f-display,inherit);font-weight:800;line-height:1.22}
${N} .gbti-contents-look{display:block;line-height:1.4;color:${t.soft}}
${N}-posters a.gbti-contents-tile{position:relative;display:block;aspect-ratio:4/5;border-radius:10px;overflow:hidden;background:#111;color:#fff}
${N}-posters .gbti-contents-media img{position:absolute;inset:0;width:100%;height:100%;border-radius:0;object-position:50% 50%;transition:transform .25s ease}
${N}-posters a.gbti-contents-at-left .gbti-contents-media img{object-position:0 50%}
${N}-posters a.gbti-contents-at-right .gbti-contents-media img{object-position:100% 50%}
${N}-posters .gbti-contents-text{position:absolute;left:0;right:0;bottom:0;padding:8px 10px 9px;background:rgba(20,18,24,.82)}
${N}-posters .gbti-contents-name{font-size:14px;line-height:1.2;color:#fff}
${N}-posters .gbti-contents-look{display:none}
${N}-posters a.gbti-contents-tile:hover .gbti-contents-text,${N}-posters a.gbti-contents-tile:focus-visible .gbti-contents-text{background:#1f9e5f}
${N}-posters a.gbti-contents-tile:hover .gbti-contents-media img{transform:scale(1.04)}
${N}-stills > ul{grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
${N}-stills a.gbti-contents-tile{display:flex;flex-direction:column;height:100%;box-sizing:border-box;border:1px solid ${t.line};border-radius:12px;overflow:hidden;background:${t.card}}
${N}-stills a.gbti-contents-tile:hover{border-color:${t.green}}
${N}-stills .gbti-contents-media img{width:100%;height:auto;aspect-ratio:720/290;border-radius:0}
${N}-stills .gbti-contents-text{display:flex;flex-direction:column;gap:3px;padding:11px 14px 13px}
${N}-stills .gbti-contents-name{font-size:17px;color:${t.fg}}
${N}-stills .gbti-contents-look{font-size:13.5px}
${N}-stills a.gbti-contents-tile:hover .gbti-contents-name{text-decoration:underline;text-decoration-color:${t.green};text-underline-offset:3px}
${N}-list .gbti-contents-label{margin-bottom:4px}
${N}-list > ul{grid-template-columns:repeat(2,minmax(0,1fr));gap:0 28px}
${N}-list > ul > li{border-bottom:1px solid ${t.line}}
${N}-list a.gbti-contents-tile{display:flex;align-items:center;gap:12px;padding:10px 0;border-radius:6px}
${N}-list .gbti-contents-media{flex:none;width:112px}
${N}-list .gbti-contents-media img{width:100%;height:auto;aspect-ratio:720/290;border-radius:6px}
${N}-list .gbti-contents-text{display:flex;flex-direction:column;gap:2px;min-width:0}
${N}-list .gbti-contents-name{font-size:15.5px;color:${t.fg}}
${N}-list .gbti-contents-look{font-size:12.5px}
${N}-list a.gbti-contents-tile:hover .gbti-contents-name{color:${t.green700};text-decoration:underline;text-underline-offset:3px}
@media (prefers-reduced-motion:reduce){
${N}-posters .gbti-contents-media img{transition:none}
${N}-posters a.gbti-contents-tile:hover .gbti-contents-media img{transform:none}
}
@media (max-width:560px){
${N}-posters > ul{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
${N}-posters .gbti-contents-text{padding:7px 9px 8px}
${N}-posters .gbti-contents-name{font-size:13.5px}
${N}-stills > ul{gap:10px}
${N}-stills .gbti-contents-text{padding:9px 10px 11px}
${N}-stills .gbti-contents-name{font-size:14.5px}
${N}-stills .gbti-contents-look{font-size:12px}
${N}-list > ul{grid-template-columns:minmax(0,1fr)}
${N}-list .gbti-contents-media{width:104px}
}`;
}
