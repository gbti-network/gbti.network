// SOW-062 Phase 5d: renders the body ```callout <variant> and ```embed blocks on the STATIC site, mirroring the
// in-extension reader (client/src/markdown.mjs). A REMARK pass (not rehype): it runs on the mdast, where a fenced
// block is a `code` node with reliable `lang` + `meta` (the hast conversion drops `meta`), and replaces the callout
// / embed code node with a raw-HTML node BEFORE Shiki highlights it. Same hand-written style as rehypeDemoteBodyH1,
// no new dependency. Only a NORMALIZED provider URL (via the one shared embedUrl) becomes an iframe src -- never
// author-supplied HTML -- and callout bodies are HTML-escaped, so no author script executes.
import { embedUrl, bareVideoLine, embedPoster } from '../../client/src/video-embed.mjs';
import { bareTweetLine } from '../../client/src/tweet-embed.mjs'; // sow-261: a comment's bare tweet line
import { splitImageSuffix, imageLayoutClasses } from '../../client/src/image-attrs.mjs'; // ![a](b){full} -> class="img-full"
import { splitListSuffix, listStyleClass } from '../../client/src/list-attrs.mjs';
import { DATA_BLOCKS, renderDataBlock, sortListPlaceholder, audioBaseFor, parseFaq, faqItemOpen, FAQ_OPEN, FAQ_ITEM_CLOSE, FAQ_CLOSE } from '../../client/src/content-blocks.mjs';
import { parseCards, cardsOpen, cardOpen, cardClose, cardBodyHtml, CARD_MEDIA_OPEN, CARD_MEDIA_CLOSE, CARDS_CLOSE } from '../../client/src/content-cards.mjs';
import { isContentsName, parseContents, contentsOpen, tileOpen, tileText, TILE_CLOSE, CONTENTS_MEDIA_OPEN, CONTENTS_MEDIA_CLOSE, CONTENTS_CLOSE } from '../../client/src/content-contents.mjs'; // sow-516 // sow-497 // sow-453: tags, bar, facts, button      // - a {square} -> <ul class="list-square"> (sow-322)
import { parseRow, ROW_MAX, ROW_OPEN, ROW_ITEM_OPEN, ROW_ITEM_CLOSE, rowClose } from '../../client/src/content-row.mjs'; // sow-506: ```row

const CALLOUT_VARIANTS = ['info', 'note', 'warning', 'tip'];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Inline formatting on ALREADY-escaped text, identical to the reader's inline() so callouts match across renderers.
const inline = (escaped) => escaped
  .replace(/`([^`]+)`/g, (_m, c) => `<code>${c}</code>`)
  .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, t, u) => `<a href="${u}" target="_blank" rel="noopener">${t}</a>`)
  .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');

function renderBlock(node) {
  if (node.lang === 'callout') {
    // ```callout <variant> [small]: `small` sets the note in smaller type (2026-11-05), e.g. a calculation beside a chart.
    const [variant, ...flags] = String(node.meta || '').trim().split(/\s+/);
    const v = CALLOUT_VARIANTS.includes(variant) ? variant : 'note';
    const small = flags.includes('small') ? ' callout-small' : '';
    const body = String(node.value || '').split('\n').map((l) => inline(esc(l))).join('<br/>');
    return `<div class="callout callout-${v}${small}" role="note"><div class="callout-body">${body}</div></div>`;
  }
  // embed
  const url = String(node.value || '').trim();
  const src = embedUrl(url);
  // ```embed lightbox (owner, 2026-10-13): no player in the page. The built markup is the video's thumbnail linking
  // to it, so it reads without a script; Prose.astro swaps it for the poster the comment renderers draw, which opens
  // the page lightbox, and the player loads only then.
  const poster = String(node.meta || '').trim() === 'lightbox' && src ? embedPoster(url) : null;
  if (poster) {
    const face = poster.thumb ? `<img src="${esc(poster.thumb)}" alt="Play video" loading="lazy" decoding="async">` : esc(url);
    return `<div class="embed-wrap embed-lightbox"><a href="${esc(url)}">${face}</a></div>`;
  }
  // sow-158: sandbox matches the in-extension reader (client/src/markdown.mjs) so both renderers cage the frame.
  // 2026-09-12: allow-popups-to-escape-sandbox. The sandbox propagates into any tab the player opens (channel,
  // "Watch on YouTube"), and Chrome refuses to navigate a sandboxed context to a COOP page such as a youtube.com
  // watch page: ERR_BLOCKED_BY_RESPONSE. The flag frees the NEW tab only, never the framed player.
  if (src) return `<div class="embed-wrap"><iframe src="${esc(src)}" loading="lazy" allowfullscreen title="Embedded video" sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"></iframe></div>`;
  return `<p><a href="${esc(url)}" target="_blank" rel="noopener">${esc(url)}</a></p>`;
}

// ---- Comments: a bare video URL on its own line frames the player (owner, 2026-09-11) ----
//
// Only COMMENT files get this. A comment is recognised by its source path (Astro hands the vfile the file URL)
// or by its frontmatter (a comment carries targetType + targetSlug; no article does). An article body keeps
// rendering exactly as written: authors there have the ```embed fence and the video: field.
function isCommentSource(file) {
  const p = String(file?.path || (Array.isArray(file?.history) ? file.history[0] : '') || '');
  if (/(^|[\\/])comments[\\/]/.test(p)) return true;
  const fm = file?.data?.astro?.frontmatter;
  return !!(fm && typeof fm === 'object' && fm.targetType && fm.targetSlug);
}

// A paragraph as its source LINES (soft breaks split text nodes; a hard break node splits too), each line the
// inline nodes it carries, so a split keeps every other line's formatting intact.
function paragraphLines(p) {
  const lines = [[]];
  for (const ch of p.children || []) {
    if (ch.type === 'break') { lines.push([]); continue; }
    if (ch.type === 'text' && ch.value.includes('\n')) {
      ch.value.split('\n').forEach((part, k) => { if (k > 0) lines.push([]); if (part !== '') lines[lines.length - 1].push({ type: 'text', value: part }); });
      continue;
    }
    lines[lines.length - 1].push(ch);
  }
  return lines;
}

// The URL when a line is nothing but one that `accepts` (bareVideoLine, bareTweetLine): a plain text line, or
// (remark-gfm autolink literal) a link whose label IS its URL. A titled link ([watch](url)) stays a link.
function bareUrlOfLine(line, accepts) {
  const nodes = line.filter((n) => !(n.type === 'text' && !n.value.trim()));
  if (nodes.length !== 1) return null;
  const n = nodes[0];
  if (n.type === 'text') return accepts(n.value);
  if (n.type === 'link') {
    const label = (n.children || []).map((c) => (typeof c.value === 'string' ? c.value : '')).join('');
    if (label.trim() !== String(n.url || '').trim()) return null;
    return accepts(n.url);
  }
  return null;
}
const bareVideoOfLine = (line) => bareUrlOfLine(line, bareVideoLine);
const bareTweetOfLine = (line) => bareUrlOfLine(line, bareTweetLine); // sow-261

/**
 * sow-261: the tweet block a built comment carries for a bare tweet line. Only a class and the link, so the sanitizer
 * needs nothing beyond admitting the class; the page's script (Comments.astro, client-ui/src/tweet-frames.mjs) adds
 * X's frame and hides the link once the tweet shows. With no script, or a tweet X cannot show, the link remains.
 */
export const tweetBlockBuildHtml = (url) => `<div class="md-tweet"><a href="${esc(url)}">${esc(url)}</a></div>`;

/** Replace a paragraph holding bare video or tweet lines with [paragraph, embed, paragraph...]; null when it holds none. */
export function splitParagraphEmbeds(p) {
  const lines = paragraphLines(p);
  if (!lines.some((l) => bareVideoOfLine(l) || bareTweetOfLine(l))) return null;
  const out = [];
  let buf = [];
  const flush = () => {
    if (!buf.length) return;
    const children = [];
    buf.forEach((l, k) => { if (k > 0) children.push({ type: 'text', value: '\n' }); children.push(...l); });
    if (children.some((c) => c.type !== 'text' || c.value.trim())) out.push({ type: 'paragraph', children });
    buf = [];
  };
  for (const l of lines) {
    const url = bareVideoOfLine(l);
    const tweet = url ? null : bareTweetOfLine(l);
    if (url) { flush(); out.push({ type: 'html', value: renderBlock({ lang: 'embed', value: url }) }); }
    else if (tweet) { flush(); out.push({ type: 'html', value: tweetBlockBuildHtml(tweet) }); }
    else buf.push(l);
  }
  flush();
  return out;
}

/**
 * Image layout words. `![alt](url){full}` parses as an image node followed by a text node beginning "{full}"; the
 * words become the image's classes (img-full, img-left, img-center, img-right, img-wrap, img-desktop: image-attrs.mjs)
 * and the braces leave the text. Braces carrying anything else are not layout and stay exactly as written. Astro
 * keeps className through its image optimiser, so the built <img> carries the class; the sanitizer admits these
 * six classes on an image and nothing else. Applies to EVERY source, not only comments: it is how an author's
 * Preview choice (full width, align left, wrap) reaches the published article.
 */
export function applyImageLayouts(paragraph) {
  const kids = paragraph?.children;
  if (!Array.isArray(kids)) return;
  for (let j = 0; j + 1 < kids.length; j++) {
    const im = kids[j];
    const tx = kids[j + 1];
    if (!im || im.type !== 'image' || !tx || tx.type !== 'text') continue;
    const split = splitImageSuffix(tx.value);
    if (!split) continue;
    const cls = imageLayoutClasses(split.layout);
    if (cls.length) {
      im.data = im.data || {};
      im.data.hProperties = { ...(im.data.hProperties || {}), className: cls };
    }
    if (split.rest.trim() === '') kids.splice(j + 1, 1); else tx.value = split.rest;
  }
}

/**
 * A lone image WITH a title (`![alt](url "caption")`) becomes a figure: the image, then a figcaption holding the
 * title, with the layout classes on the FIGURE so a float or full width carries the caption along. Returns the
 * figure node to put in the paragraph's place, or null when the paragraph is not exactly one titled image (an
 * inline titled image keeps its title= tooltip). The image node itself is kept, so Astro's image optimiser still
 * sees it; its title moves to the caption and its classes to the figure.
 */
export function figureForCaptionedImage(paragraph) {
  const kids = paragraph?.children;
  if (!Array.isArray(kids) || kids.length !== 1) return null;
  const im = kids[0];
  if (!im || im.type !== 'image' || !String(im.title || '').trim()) return null;
  const caption = String(im.title).replace(/\s+/g, ' ').trim();
  const cls = im.data?.hProperties?.className || [];
  im.title = null;
  if (im.data?.hProperties) delete im.data.hProperties.className;
  return {
    type: 'figure',
    data: { hName: 'figure', ...(cls.length ? { hProperties: { className: cls } } : {}) },
    children: [im, { type: 'figcaption', data: { hName: 'figcaption' }, children: [{ type: 'text', value: caption }] }],
  };
}

/**
 * sow-322: list marker styles. `- a {square}` parses as a list whose first item's paragraph ENDS in a text node
 * carrying the braces; the word becomes the list's class (list-circle, list-square, list-lower-alpha, ...:
 * client/src/list-attrs.mjs) and the braces leave the text. Only the first item of a list can carry it (that is
 * the item that opens the run), only a word of the list's own kind counts, and a group with nothing before it
 * in the item is the author's text (the sow-319 rule). The class REPLACES the class mdast-util-to-hast would
 * compute (measured: hProperties.className is not merged), so a GFM task list keeps its contains-task-list
 * class by being named here too. The default words (disc, decimal) are stripped and set no class at all.
 */
export function applyListStyle(list) {
  if (!list || list.type !== 'list' || !Array.isArray(list.children) || !list.children.length) return;
  const para = list.children[0]?.children?.[0];
  if (!para || para.type !== 'paragraph' || !Array.isArray(para.children) || !para.children.length) return;
  const k = para.children.length - 1;
  const tx = para.children[k];
  if (!tx || tx.type !== 'text') return;
  const split = splitListSuffix(tx.value, !!list.ordered, { bare: k > 0 });
  if (!split) return;
  if (split.rest === '') para.children.splice(k, 1); else tx.value = split.rest;
  const cls = listStyleClass(split.style);
  if (!cls) return;
  const task = list.children.some((li) => typeof li?.checked === 'boolean');
  list.data = list.data || {};
  list.data.hProperties = { ...(list.data.hProperties || {}), className: task ? [cls, 'contains-task-list'] : [cls] };
}

// sow-495: an ```faq block becomes raw HTML around REAL markdown nodes. Each answer is parsed by this same processor
// (so with GFM), and the nodes are spliced in between the question's opening and closing tags, which rehype-raw joins
// back together. That is what makes a footnote marker in an answer a real footnote: as a code block's text it was
// never a reference, so the site printed "[^2]" and dropped its note (measured 2026-11-08 on a callout). micromark
// only reads [^x] as a reference when the definition is in the same parse, so each label that the PAGE defines gets a
// stand-in definition for the parse, which is then thrown away; remark-rehype numbers the reference against the page's
// own definition. A label the page does not define stays text, as it would anywhere else.
function footnoteIds(tree) {
  const ids = new Set();
  const visit = (n) => {
    if (!n) return;
    if (n.type === 'footnoteDefinition' && n.identifier) ids.add(String(n.identifier).toLowerCase());
    if (Array.isArray(n.children)) n.children.forEach(visit);
  };
  visit(tree);
  return ids;
}
function faqNodes(value, proc, ids) {
  const items = parseFaq(value).items.filter((it) => it.q);
  if (!items.length) return null;
  const answer = (md) => {
    const labels = [...new Set([...md.matchAll(/\[\^([^\]\s]+)\]/g)].map((m) => m[1]))].filter((l) => ids.has(l.toLowerCase()));
    const parsed = proc.parse(md + labels.map((l) => `\n\n[^${l}]: -`).join(''));
    return parsed.children.filter((c) => c.type !== 'footnoteDefinition');
  };
  const out = [{ type: 'html', value: FAQ_OPEN }];
  for (const it of items) out.push({ type: 'html', value: faqItemOpen(it.q) }, ...answer(it.answer), { type: 'html', value: FAQ_ITEM_CLOSE });
  out.push({ type: 'html', value: FAQ_CLOSE });
  return out;
}

// sow-497: a ```cards block becomes raw HTML around a REAL image node per card. Astro collects the images to optimize
// from the mdast tree AFTER this plugin runs (remarkCollectImages follows the user remark plugins in
// @astrojs/markdown-remark), so a card's picture is resized and served from /_astro/ like any body image. Written as
// an <img> inside the HTML string it would ship as the raw ./images/ path, which 404s on the built page.
function cardsNodes(value, meta) {
  const p = parseCards(value, meta);
  const cards = p.cards.filter((c) => c.title);
  if (!cards.length) return null;
  const out = [];
  let html = cardsOpen(p.cols);
  for (const c of cards) {
    html += cardOpen(c);
    if (c.image) {
      out.push({ type: 'html', value: html + CARD_MEDIA_OPEN });
      out.push({ type: 'image', url: c.image.src, alt: c.image.alt, title: null });
      html = CARD_MEDIA_CLOSE;
    }
    html += cardBodyHtml(c) + cardClose(c);
  }
  out.push({ type: 'html', value: html + CARDS_CLOSE });
  return out;
}

// sow-516: the picture contents block, built like cards: raw HTML around a REAL image node per tile, so each picture is
// resized and served from /_astro/ like any body image. The tiles link to the ids Astro gives the headings afterwards.
function contentsNodes(value, meta) {
  const p = parseContents(value, meta);
  const tiles = p.tiles.filter((t) => t.text);
  if (!tiles.length) return null;
  const out = [];
  let html = contentsOpen(p);
  for (const t of tiles) {
    html += tileOpen(t);
    if (t.image) {
      out.push({ type: 'html', value: html + CONTENTS_MEDIA_OPEN });
      out.push({ type: 'image', url: t.image.src, alt: t.image.alt, title: null });
      html = CONTENTS_MEDIA_CLOSE;
    }
    html += tileText(t) + TILE_CLOSE;
  }
  out.push({ type: 'html', value: html + CONTENTS_CLOSE });
  return out;
}

// sow-506: a ```row block, built like cards: raw HTML around a REAL image node per item, so each picture is resized and
// served from /_astro/ with its width and height (which balanceImageRows reads to give the pictures one height).
function rowNodes(value) {
  const p = parseRow(value);
  const imgs = p.images.slice(0, ROW_MAX);
  if (!imgs.length) return null;
  const out = [];
  let html = ROW_OPEN;
  for (const im of imgs) {
    out.push({ type: 'html', value: html + ROW_ITEM_OPEN });
    out.push({ type: 'image', url: im.src, alt: im.alt, title: null });
    html = ROW_ITEM_CLOSE;
  }
  out.push({ type: 'html', value: html + rowClose(p.caption) });
  return out;
}

export function remarkContentBlocks() {
  const proc = this; // the processor (unified binds it), for parsing an faq answer with the page's own parser
  return (tree, file) => {
    const fnIds = footnoteIds(tree);
    const autoEmbed = isCommentSource(file);
    // sow-483: an ```audio block's uploaded recording (`./audio/<file>`) plays from the route serving this item's
    // recordings, worked out from the file Astro is rendering (members/<author>/<dir>/<slug>/index.md).
    const blockOpts = { audioBase: audioBaseFor(file?.path || (Array.isArray(file?.history) ? file.history[0] : '')) };
    const walk = (node) => {
      if (!node || !Array.isArray(node.children)) return;
      for (let i = 0; i < node.children.length; i++) {
        const n = node.children[i];
        // A list's style is read BEFORE the walk descends into it, so nested lists are reached through the same
        // loop and the suffix is gone before a captioned image could replace the item's paragraph.
        if (n && n.type === 'list') applyListStyle(n);
        if (n && n.type === 'paragraph') {
          applyImageLayouts(n);
          const fig = figureForCaptionedImage(n);
          if (fig) { node.children[i] = fig; continue; }
        }
        if (n && n.type === 'code' && n.lang === 'faq' && proc && typeof proc.parse === 'function') {
          const rep = faqNodes(n.value, proc, fnIds);
          if (rep) { node.children.splice(i, 1, ...rep); i += rep.length - 1; continue; }
        }
        if (n && n.type === 'code' && n.lang === 'cards') {
          const rep = cardsNodes(n.value, n.meta);
          if (rep) { node.children.splice(i, 1, ...rep); i += rep.length - 1; continue; }
        }
        if (n && n.type === 'code' && isContentsName(n.lang)) {
          const rep = contentsNodes(n.value, n.meta);
          if (rep) { node.children.splice(i, 1, ...rep); i += rep.length - 1; continue; }
        }
        if (n && n.type === 'code' && n.lang === 'row') {
          const rep = rowNodes(n.value);
          if (rep) { node.children.splice(i, 1, ...rep); i += rep.length - 1; continue; }
        }
        if (n && n.type === 'code' && (n.lang === 'callout' || n.lang === 'embed')) {
          node.children[i] = { type: 'html', value: renderBlock(n) };
        } else if (n && n.type === 'code' && DATA_BLOCKS.includes(n.lang) && renderDataBlock(n.lang, n.value, n.meta, blockOpts) != null) {
          node.children[i] = { type: 'html', value: renderDataBlock(n.lang, n.value, n.meta, blockOpts) };
        } else if (n && n.type === 'code' && n.lang === 'directory') {
          // sow-452: a sortable list. The placeholder only; src/lib/sort-list.mjs reads the h3 entries after it.
          node.children[i] = { type: 'html', value: sortListPlaceholder(n.meta) };
        } else if (autoEmbed && n && n.type === 'paragraph') {
          const rep = splitParagraphEmbeds(n);
          if (rep) { node.children.splice(i, 1, ...rep); i += rep.length - 1; }
        } else {
          walk(n);
        }
      }
    };
    walk(tree);
  };
}
