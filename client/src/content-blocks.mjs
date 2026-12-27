// sow-453: the article component library's data blocks: ```tags, ```bar, ```facts and ```button. Owner, 2026-10-13,
// picking option B (chips and share bar) and liking D (fact table) on the design canvas. Every renderer goes through
// this one module (the site's remark pass, the WorkBench preview and the extension reader through markdown.mjs, the
// dev.to and Hashnode bodies), so a block cannot look one way on the site and another in the reader.
//
// A block body is plain lines, so a writer, the doc editor and an agent through the MCP server all write the same
// thing. Output HTML uses only the classes the site sanitizer admits (src/lib/markdown-sanitize.mjs); a bar's length
// is a class (gbti-bar-w-<0..100>) because the sanitizer does not admit an inline width.

import { AUDIO_PROVIDERS, PROVIDER_NAMES, DEFAULT_LINK_LABELS, audioEmbed, embedProblem } from './audio-embed.mjs';
import { renderCards, cardsToMarkdown, cardsWarnings, cardsCss } from './content-cards.mjs'; // sow-497: ```cards
import { renderRow, rowToMarkdown, rowWarnings, rowCss } from './content-row.mjs'; // sow-506: ```row
import { renderBars, barsToMarkdown, barsWarnings, barsCss } from './content-bars.mjs'; // sow-504: ```bars
import { renderFootnotes, footnotesToMarkdown, footnotesWarnings } from './content-footnotes.mjs'; // sow-513: ```footnotes
import { renderDialog, dialogToMarkdown, dialogWarnings } from './content-dialog.mjs'; // sow-514: ```dialog
import { CONTENTS_NAMES, isContentsName, renderContents, contentsToMarkdown, contentsWarnings, contentsCss } from './content-contents.mjs'; // sow-516: the picture contents block

export const DATA_BLOCKS = ['tags', 'bar', 'facts', 'button', 'stats', 'reveal', 'audio', 'faq', 'cards', 'bars', 'row', 'footnotes', 'dialog', ...CONTENTS_NAMES]; // stats: option A, picked 2026-10-13; reveal: sow-455; audio: 2026-10-26; faq: sow-495; cards: sow-497; bars: sow-504; row: sow-506; footnotes: sow-513; dialog: sow-514

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const lines = (body) => String(body ?? '').split('\n').map((l) => l.trim()).filter(Boolean);

/** "60%" -> 60, "7 %" -> 7; anything else (or outside 0..100) -> null. */
export function parsePercent(v) {
  const m = String(v ?? '').trim().match(/^(\d{1,3})\s*%$/);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 0 && n <= 100 ? n : null;
}

const safeUrl = (u) => (/^https?:\/\/[^\s<>"']+$/i.test(String(u ?? '').trim()) ? String(u).trim() : null);

/** Split "Key: value" on the FIRST colon; a line with no colon has key null. */
function keyValue(line) {
  const i = line.indexOf(':');
  if (i <= 0) return { k: null, v: line };
  return { k: line.slice(0, i).trim(), v: line.slice(i + 1).trim() };
}

export function parseTags(body) {
  return { tags: lines(body) };
}

export function parseBar(body) {
  const out = { label: '', value: null, raw: '', note: '', unknown: [] };
  for (const l of lines(body)) {
    const { k, v } = keyValue(l);
    const key = (k || '').toLowerCase();
    if (key === 'label') out.label = v;
    else if (key === 'value') { out.raw = v; out.value = parsePercent(v); }
    else if (key === 'note') out.note = v;
    else out.unknown.push(l);
  }
  return out;
}

export function parseFacts(body) {
  const rows = [];
  const bad = [];
  for (const l of lines(body)) {
    const { k, v } = keyValue(l);
    if (!k) { bad.push(l); continue; }
    const m = v.match(/^(.*?)\s*\{bar\}\s*$/);
    const value = m ? m[1].trim() : v;
    rows.push({ k, v: value, bar: m ? parsePercent(value) : null, barAsked: !!m });
  }
  return { rows, bad };
}

/** Option A's stat strip: an optional "caption:" line, then "value: label" lines (118K: subscribers). */
export function parseStats(body) {
  let caption = '';
  const stats = [];
  const bad = [];
  for (const l of lines(body)) {
    const { k, v } = keyValue(l);
    if (k && k.toLowerCase() === 'caption') { caption = v; continue; }
    if (!k || !v) { bad.push(l); continue; }
    stats.push({ value: k, label: v });
  }
  return { caption, stats, bad };
}

/** Line 1 the label, line 2 the URL; also accepts "label | url" on one line. */
export function parseButton(body) {
  const ls = lines(body);
  let label = ls[0] ?? '';
  let url = ls[1] ?? '';
  if (ls.length === 1 && label.includes('|')) [label, url] = label.split('|').map((s) => s.trim());
  return { label, url: safeUrl(url), rawUrl: url };
}

// sow-455 (owner, 2026-10-13, option C on the formula reveal canvas, closed by default): a summary that always shows
// (an optional weight bar and a note) and a body that opens on request. The body is a small markdown subset
// (paragraphs, "- " lists, **bold**, *italic*, `code`, [links](https://...)), rendered here so every surface matches.
//   ```reveal Show the full formula
//   weights: Focus 40, Volume 20, Reach 20, Engagement 20
//   note: Then **× 0.75** for channels run by plugin or theme companies.
//   ---
//   <body>
//   ```
export const REVEAL_MAX_PARTS = 6;
const REVEAL_DEFAULT_LABEL = 'Show more';

/** "Focus 40, Volume 20" or "Focus: 40%, Volume: 20%" -> [{ name, n }]; null when any part does not parse. */
export function parseWeights(v) {
  const parts = String(v ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  if (!parts.length) return null;
  const out = [];
  for (const p of parts) {
    const m = p.match(/^(.+?)[:\s]\s*(\d{1,3})\s*%?$/);
    if (!m || !m[1].trim()) return null;
    out.push({ name: m[1].trim().replace(/:$/, ''), n: Number(m[2]) });
  }
  return out;
}

export function parseReveal(body, meta = '') {
  const src = String(body ?? '').split('\n');
  const cut = src.findIndex((l) => /^\s*---\s*$/.test(l));
  const head = cut < 0 ? [] : src.slice(0, cut);
  const rest = cut < 0 ? src : src.slice(cut + 1);
  const out = { label: String(meta ?? '').trim() || REVEAL_DEFAULT_LABEL, weights: null, weightsRaw: '', note: '', body: rest.join('\n').trim(), unknown: [], hasCut: cut >= 0 };
  for (const l of head.map((x) => x.trim()).filter(Boolean)) {
    const { k, v } = keyValue(l);
    const key = (k || '').toLowerCase();
    if (key === 'weights') { out.weightsRaw = v; out.weights = parseWeights(v); }
    else if (key === 'note') out.note = v;
    else out.unknown.push(l);
  }
  return out;
}

// Inline formatting on ALREADY-escaped text (the reveal note and body). Links are http or https only.
const inlineMd = (escaped) => escaped
  .replace(/`([^`]+)`/g, (_m, c) => `<code>${c}</code>`)
  .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, t, u) => `<a href="${u}" target="_blank" rel="noopener">${t}</a>`)
  .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');

/** The reveal body: blank lines split paragraphs, "- " or "* " lines make a list. Lines indented under a list item
 *  (owner, 2026-10-14: the Volume factor's own list of what is cut from a description) belong to that item and are
 *  rendered the same way inside it, so an item can hold its own paragraphs and a nested list. */
function revealBodyHtml(md) {
  const out = [];
  let para = [];
  let list = []; // [{ text, sub: the item's indented lines, dedented }]
  let blank = false;
  const flush = () => {
    if (para.length) out.push(`<p>${para.map((l) => inlineMd(esc(l))).join(' ')}</p>`);
    if (list.length) out.push(`<ul>${list.map((it) => `<li>${inlineMd(esc(it.text))}${it.sub.some((s) => s.trim()) ? revealBodyHtml(it.sub.join('\n')) : ''}</li>`).join('')}</ul>`);
    para = []; list = [];
  };
  for (const raw of String(md).split('\n')) {
    const l = raw.trim();
    if (!l) { if (list.length) blank = true; else flush(); continue; }
    if (list.length && /^\s{2,}\S/.test(raw)) { // under the last item
      const it = list[list.length - 1];
      if (blank) it.sub.push('');
      it.sub.push(raw.replace(/^\s{2,4}/, ''));
      blank = false;
      continue;
    }
    if (blank) { flush(); blank = false; }
    const item = l.match(/^[-*]\s+(.*)$/);
    if (item) { if (para.length) flush(); list.push({ text: item[1], sub: [] }); continue; }
    if (list.length) flush();
    para.push(l);
  }
  flush();
  return out.join('');
}

// sow-495: an FAQ accordion (owner, 2026-11-08, option A "ruled rows" on the FAQ accordion canvas). The question stays
// visible when its answer opens, which a reveal cannot do (its label turns into "Hide"). Every answer starts closed.
//   ```faq
//   Q: What is the latest version of Minecraft Java?
//   The latest release is 26.3.
//
//   Q: Why do some servers still run 1.8?
//   The sources do not state a reason.
//   ```
// A question is a line starting with "Q:"; its answer is every line after it, up to the next "Q:". Lines before the
// first question belong to none (the checker warns). An answer is markdown: the site parses it with the rest of the
// page, so a footnote marker in it is a real footnote (src/lib/remark-content-blocks.mjs), and the preview renders it
// as a nested document for the same reason (client/src/markdown.mjs). Everywhere else it goes through the reveal
// body's renderer (paragraphs, lists, inline formatting).
const FAQ_Q = /^\s*Q:\s*(.*)$/;
export function parseFaq(body) {
  const items = [];
  const lead = [];
  for (const raw of String(body ?? '').split('\n')) {
    const q = raw.match(FAQ_Q);
    if (q) { items.push({ q: q[1].trim(), lines: [] }); continue; }
    if (items.length) items[items.length - 1].lines.push(raw);
    else if (raw.trim()) lead.push(raw.trim());
  }
  return { items: items.map((it) => ({ q: it.q, answer: it.lines.join('\n').trim() })), lead };
}
export const FAQ_OPEN = '<div class="gbti-faq">';
export const FAQ_ITEM_CLOSE = '</div></details>';
export const FAQ_CLOSE = '</div>';
/** The opening of one question: the summary row (the question and its plus sign), then the answer's container. */
export const faqItemOpen = (q) => '<details class="gbti-faq-item"><summary class="gbti-faq-q">'
  + `<span class="gbti-faq-q-text">${inlineMd(esc(q))}</span><span class="gbti-faq-icon"></span></summary><div class="gbti-faq-a">`;
function renderFaq(body, answerHtml) {
  const items = parseFaq(body).items.filter((it) => it.q);
  if (!items.length) return null;
  const answer = typeof answerHtml === 'function' ? answerHtml : revealBodyHtml;
  return FAQ_OPEN + items.map((it) => faqItemOpen(it.q) + answer(it.answer) + FAQ_ITEM_CLOSE).join('') + FAQ_CLOSE;
}

// The podcast player (owner, 2026-10-26, option A on the article podcast canvas: the browser's own player under a
// one-line label and its length). The files are served by gbti.network itself, so a source must be a
// /media/podcasts/ file; anything else is left out. preload="none": nothing downloads until the reader presses play.
//   ```audio Listen to the podcast version
//   length: 22 minutes
//   src: /media/podcasts/how-ai-agents-replace-web-dashboards.ogg
//   src: /media/podcasts/how-ai-agents-replace-web-dashboards.mp3
//   ```
// Sources are tried in order, so Opus (the smaller file, in an .ogg) goes first and MP3 covers the browsers that cannot
// play it. Only .ogg and .mp3, because Cloudflare caches by file extension and those two are on its list: the first
// upload was .opus and .m4a, which it served uncached and WITHOUT byte ranges (200 to a Range request, measured
// 2026-10-26), so Chrome could not read the recording's length and a reader could not skip ahead.
export const AUDIO_SRC_RE = /^(?:\/media\/podcasts\/|\.\/audio\/)[a-z0-9][a-z0-9_-]*\.(ogg|mp3)$/;
// sow-483 Phase 3: a member's uploaded recording sits in the audio/ folder beside its item, and the block names it
// `./audio/<file>`. Every renderer resolves that against the item (audioBaseFor) to the route that serves it,
// /media/audio/<author>/<dir>/<slug>/<file> (src/pages/media/audio/), so the page never carries a relative source.
// AUDIO_SERVED_RE is that resolved shape, and it is all the site's sanitizer admits for a <source>.
export const AUDIO_SERVED_RE = /^\/media\/(?:podcasts\/[a-z0-9][a-z0-9_-]*|audio\/[a-z0-9][a-z0-9-]{0,63}\/(?:posts|projects|products|prompts)\/[a-z0-9][a-z0-9-]{0,63}\/[a-z0-9][a-z0-9_-]*)\.(ogg|mp3)$/;
const ITEM_FILE_RE = /(?:^|[\\/])members[\\/]([a-z0-9][a-z0-9-]{0,63})[\\/](posts|projects|products|prompts)[\\/]([a-z0-9][a-z0-9-]{0,63})[\\/]index\.mdx?$/;
/** Where an item's uploaded recordings are served, from its index.md path (repo-relative or absolute), or null. */
export function audioBaseFor(itemPath) {
  const m = ITEM_FILE_RE.exec(String(itemPath ?? ''));
  return m ? `/media/audio/${m[1]}/${m[2]}/${m[3]}` : null;
}
/** A source's served path: a /media/podcasts/ path as written, a ./audio/ one under the item's base, else null. */
export function audioServedPath(src, audioBase) {
  const s = String(src ?? '');
  if (!s.startsWith('./audio/')) return s;
  return audioBase ? `${audioBase}/${s.slice('./audio/'.length)}` : null;
}

/** The uploaded recordings (`./audio/<file>`) the ```audio blocks in a body name, as file names, deduped, in order. */
export function audioUploadNames(markdown) {
  const out = [];
  const src = String(markdown ?? '').split('\n');
  for (let i = 0; i < src.length; i++) {
    const open = /^```audio(?:[ \t]+(.*))?$/.exec(src[i]);
    if (!open) continue;
    const body = [];
    let j = i + 1;
    while (j < src.length && !/^```\s*$/.test(src[j])) body.push(src[j++]);
    for (const s of parseAudio(body.join('\n'), open[1] || '').sources) {
      const name = s.src.startsWith('./audio/') ? s.src.slice('./audio/'.length) : null;
      if (name && !out.includes(name)) out.push(name);
    }
    i = j;
  }
  return out;
}
export const AUDIO_TYPES = { ogg: 'audio/ogg; codecs=opus', mp3: 'audio/mpeg' };
// The two looks (owner, 2026-10-26): bar (option A, the default) and card (option B: a green play button beside the
// label, then a progress line once it plays; client/src/audio-card.mjs draws it). A `style: card` line picks the card.
export const AUDIO_STYLES = ['bar', 'card'];
const AUDIO_DEFAULT_LABEL = 'Listen';
const SITE_ORIGIN = 'https://gbti.network';

// sow-483 (owner, 2026-10-27): the source can instead be a SoundCloud, Spotify or Apple Podcasts page link, played in
// the provider's own player (client/src/audio-embed.mjs), and any block can carry a link out to the recording's page:
//   soundcloud: https://soundcloud.com/<account>/<track>
//   link: https://open.spotify.com/episode/<id>
//   link-label: Listen on Spotify
export function parseAudio(body, meta = '') {
  const out = { label: String(meta ?? '').trim() || AUDIO_DEFAULT_LABEL, length: '', style: 'bar', badStyle: '', sources: [], bad: [], unknown: [],
    providers: [], embed: null, embedBad: null, link: '', linkBad: '', linkLabel: '' };
  for (const l of lines(body)) {
    const { k, v } = keyValue(l);
    const key = (k || '').toLowerCase();
    if (key === 'length') out.length = v;
    else if (AUDIO_PROVIDERS.includes(key)) {
      out.providers.push(key);
      const e = audioEmbed(key, v);
      if (e && !out.embed) out.embed = e;
      else if (!e && !out.embedBad) out.embedBad = { provider: key, raw: v };
    }
    else if (key === 'link') { if (safeUrl(v)) out.link = safeUrl(v); else out.linkBad = v; }
    else if (key === 'link-label') out.linkLabel = v;
    else if (key === 'style') {
      if (AUDIO_STYLES.includes(v.toLowerCase())) out.style = v.toLowerCase(); else out.badStyle = v;
    }
    else if (key === 'src') {
      const m = v.match(AUDIO_SRC_RE);
      if (m) out.sources.push({ src: v, type: AUDIO_TYPES[m[1]] }); else out.bad.push(v);
    } else out.unknown.push(l);
  }
  return out;
}

/** The block body with its style set (the WorkBench's Player style buttons). The bar is the default, so choosing it
 *  removes the line rather than writing one; the card's line goes first. */
export function setAudioStyle(body, style) {
  const kept = String(body ?? '').split('\n').filter((l) => !/^\s*style\s*:/i.test(l));
  return style === 'card' ? ['style: card', ...kept].join('\n') : kept.join('\n');
}

/** The words of a link out: the author's own, else the provider's ("Listen on Spotify"), else the site's name. */
export function audioLinkLabel(link, label = '') {
  if (String(label ?? '').trim()) return String(label).trim();
  let host = '';
  try { host = new URL(String(link)).hostname.toLowerCase().replace(/^(www|m)\./, ''); } catch { return 'Listen elsewhere'; }
  if (host === 'soundcloud.com') return DEFAULT_LINK_LABELS.soundcloud;
  if (host === 'open.spotify.com' || host === 'spotify.com') return DEFAULT_LINK_LABELS.spotify;
  if (host === 'podcasts.apple.com') return DEFAULT_LINK_LABELS.apple;
  return `Listen on ${host}`;
}

// What each provider's frame may do, as the providers' own embed snippets ask for it.
const EMBED_ALLOW = {
  soundcloud: 'autoplay',
  spotify: 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture',
  apple: 'autoplay *; encrypted-media *; fullscreen *; clipboard-write',
};
const APPLE_SANDBOX = 'allow-forms allow-popups allow-same-origin allow-scripts allow-storage-access-by-user-activation allow-top-navigation-by-user-activation';

// origin: '' on the site, where a /media/ path is the page's own; the extension reader runs on chrome-extension://,
// so markdown.mjs passes the site origin and the files still come from gbti.network. A provider's player addresses
// are absolute already. The link out comes last: the label row holds it on a wide screen and it drops under the
// player on a phone (the stylesheet's grid), and the card moves it into its own row (client/src/audio-card.mjs).
function renderAudio(body, meta, { origin = '', audioBase = null, relativeAudio = false } = {}) {
  const a = parseAudio(body, meta);
  const head = `<div class="gbti-audio-head"><span class="gbti-audio-label">${esc(a.label)}</span>`
    + (a.length ? ` <span class="gbti-audio-length">${esc(a.length)}</span>` : '') + '</div>';
  const link = a.link ? `<a class="gbti-audio-link" href="${esc(a.link)}" target="_blank" rel="noopener nofollow">${esc(audioLinkLabel(a.link, a.linkLabel))}</a>` : '';
  if (a.embed) {
    const e = a.embed;
    const size = e.height > 200 ? `gbti-audio-embed-${e.provider}-tall` : `gbti-audio-embed-${e.provider}`;
    return `<div class="gbti-audio">${head}<div class="gbti-audio-embed ${size}">`
      + `<iframe src="${esc(e.src)}" title="${esc(`${PROVIDER_NAMES[e.provider]} player: ${a.label}`)}" loading="lazy" allow="${EMBED_ALLOW[e.provider]}"`
      + (e.provider === 'apple' ? ` sandbox="${APPLE_SANDBOX}"` : '') + `></iframe></div>${link}</div>`;
  }
  if (!a.sources.length) return null;
  // An uploaded recording needs the item to resolve against. A renderer that has none (an agent's preview of a bare
  // body) shows the label and the link out rather than a player with nothing in it. relativeAudio keeps `./audio/x`
  // as written instead, for the WorkBench preview, which resolves it itself (a staged copy first, then the repo).
  const served = a.sources.map((x) => {
    const path = audioServedPath(x.src, audioBase);
    return { ...x, url: path ? origin + path : (relativeAudio ? x.src : null) };
  }).filter((x) => x.url);
  if (!served.length) return `<div class="gbti-audio">${head}${link}</div>`;
  return `<div class="gbti-audio${a.style === 'card' ? ' gbti-audio-card' : ''}">${head}`
    + `<audio class="gbti-audio-player" controls preload="none" aria-label="${esc(a.label)}">`
    + served.map((x) => `<source src="${esc(x.url)}" type="${esc(x.type)}">`).join('') + `</audio>${link}</div>`;
}

/** Whole-percent widths that sum to exactly 100, in proportion to the weights. */
function weightWidths(weights) {
  const total = weights.reduce((a, w) => a + w.n, 0) || 1;
  const ws = weights.map((w) => Math.round((100 * w.n) / total));
  ws[ws.length - 1] = Math.max(0, 100 - ws.slice(0, -1).reduce((a, b) => a + b, 0));
  return ws;
}

function renderReveal(body, meta) {
  const r = parseReveal(body, meta);
  if (!r.body && !r.weights && !r.note) return null;
  const hide = r.label === REVEAL_DEFAULT_LABEL ? 'Show less' : (/^show\s+/i.test(r.label) ? r.label.replace(/^show(\s+)/i, 'Hide$1') : 'Hide');
  let top = '';
  if (r.weights && r.weights.length <= REVEAL_MAX_PARTS) {
    const ws = weightWidths(r.weights);
    top += '<div class="gbti-reveal-weights">' // the legend below names every part, so the bar needs no label
      + r.weights.map((w, i) => `<span class="gbti-reveal-seg gbti-reveal-seg-${i + 1} gbti-bar-w-${ws[i]}"></span>`).join('') + '</div>'
      + '<div class="gbti-reveal-legend">' + r.weights.map((w, i) => `<span class="gbti-reveal-key"><span class="gbti-reveal-swatch gbti-reveal-seg-${i + 1}"></span>`
        + `<span class="gbti-reveal-name">${esc(w.name)}</span> <span class="gbti-reveal-pct">${w.n}%</span></span>`).join(' ') + '</div>';
  } else if (r.weightsRaw) top += `<p>${esc(r.weightsRaw)}</p>`;
  if (r.note) top += `<div class="gbti-reveal-note">${inlineMd(esc(r.note))}</div>`;
  if (!r.body) return `<div class="gbti-reveal">${top}</div>`;
  return `<div class="gbti-reveal">${top}<details class="gbti-reveal-more"><summary class="gbti-reveal-toggle">`
    + `<span class="gbti-reveal-chev"></span><span class="gbti-reveal-show">${esc(r.label)}</span><span class="gbti-reveal-hide">${esc(hide)}</span></summary>`
    + `<div class="gbti-reveal-body">${revealBodyHtml(r.body)}</div></details></div>`;
}

/** The HTML for a data block, or null when the fence is not one of them (or the block is empty). opts.origin: the
 *  site origin, for renderers that do not run on gbti.network (the audio block's sources); opts.audioBase: where the
 *  item's own recordings are served (audioBaseFor), for a `./audio/` source. */
export function renderDataBlock(name, body, meta = '', opts = {}) {
  if (name === 'reveal') return renderReveal(body, meta);
  if (name === 'faq') return renderFaq(body, opts.answerHtml); // opts.answerHtml: the preview's nested renderer
  if (name === 'audio') return renderAudio(body, meta, opts);
  if (name === 'cards') return renderCards(body, meta);
  if (name === 'row') return renderRow(body);
  if (name === 'bars') return renderBars(body);
  if (name === 'footnotes') return renderFootnotes(body);
  if (name === 'dialog') return renderDialog(body, meta);
  if (isContentsName(name)) return renderContents(body, meta); // sow-516: every name the block answers to
  if (name === 'tags') {
    const { tags } = parseTags(body);
    if (!tags.length) return null;
    return `<div class="gbti-tags">${tags.map((t, i) => `<span class="gbti-tag${i === 0 ? ' gbti-tag-primary' : ''}">${esc(t)}</span>`).join('')}</div>`;
  }
  if (name === 'bar') {
    const b = parseBar(body);
    if (b.value == null) return b.label || b.note ? `<p>${esc([b.label, b.raw, b.note].filter(Boolean).join(' · '))}</p>` : null;
    return `<div class="gbti-bar"><div class="gbti-bar-head"><span class="gbti-bar-label">${esc(b.label)}</span><span class="gbti-bar-value">${b.value}%</span></div>`
      + `<span class="gbti-bar-track"><span class="gbti-bar-fill gbti-bar-w-${b.value}"></span></span>`
      + (b.note ? `<div class="gbti-bar-note">${esc(b.note)}</div>` : '') + '</div>';
  }
  if (name === 'facts') {
    const { rows } = parseFacts(body);
    if (!rows.length) return null;
    return `<dl class="gbti-facts">${rows.map((r) => `<div class="gbti-fact"><dt>${esc(r.k)}</dt><dd><span>${esc(r.v)}</span>`
      + (r.bar != null ? `<span class="gbti-bar-track gbti-bar-mini"><span class="gbti-bar-fill gbti-bar-w-${r.bar}"></span></span>` : '')
      + '</dd></div>').join('')}</dl>`;
  }
  if (name === 'button') {
    const b = parseButton(body);
    if (!b.label) return null;
    const cls = String(meta).trim() === 'primary' ? 'gbti-button gbti-button-primary' : 'gbti-button';
    return b.url ? `<div class="gbti-button-row"><a class="${cls}" href="${esc(b.url)}">${esc(b.label)}</a></div>` : `<p>${esc(b.label)}</p>`;
  }
  if (name === 'stats') {
    const s = parseStats(body);
    if (!s.stats.length) return null;
    return '<div class="gbti-stats">' + (s.caption ? `<div class="gbti-stats-caption">${esc(s.caption)}</div>` : '')
      + `<div class="gbti-stats-row">${s.stats.map((x) => `<div class="gbti-stat"><span class="gbti-stat-value">${esc(x.value)}</span> <span class="gbti-stat-label">${esc(x.label)}</span></div>`).join(' ')}</div></div>`; // ' ' keeps each cell's text apart for readers and the sort
  }
  return null;
}

/** Plain markdown for places that cannot run the site's blocks (dev.to, Hashnode). */
export function dataBlockToMarkdown(name, body, meta = '', opts = {}) {
  if (name === 'reveal') { // everything written out open: a cross-post cannot fold it
    const r = parseReveal(body, meta);
    return [r.weights ? r.weights.map((w) => `**${w.name}** ${w.n}%`).join(' · ') : r.weightsRaw, r.note, r.body].filter(Boolean).join('\n\n');
  }
  if (name === 'faq') { // every answer written out under its question in bold: a cross-post cannot fold it
    return parseFaq(body).items.filter((it) => it.q).map((it) => [`**${it.q}**`, it.answer].filter(Boolean).join('\n\n')).join('\n\n');
  }
  if (name === 'audio') { // a cross-post cannot play it: a link to the provider's page, or to the MP3 every browser plays
    const a = parseAudio(body, meta);
    const file = a.sources.find((x) => x.src.endsWith('.mp3')) || a.sources[0];
    const served = file ? audioServedPath(file.src, opts.audioBase) : null;
    const target = a.embed ? a.embed.page : (served ? `${SITE_ORIGIN}${served}` : a.link);
    if (!target) return '';
    const out = `[${a.label}](${target})${a.length ? ` (${a.length})` : ''}`;
    return a.link && a.link !== target ? `${out} · [${audioLinkLabel(a.link, a.linkLabel)}](${a.link})` : out;
  }
  if (name === 'cards') return cardsToMarkdown(body, meta); // each card's picture, its linked name in bold, its meta
  if (name === 'row') return rowToMarkdown(body); // each picture on its own, then the caption in italics
  if (name === 'bars') return barsToMarkdown(body); // the caption, every row with its number, the note
  if (name === 'footnotes') return footnotesToMarkdown(body); // the heading in bold, then each note
  if (name === 'dialog') return dialogToMarkdown(body); // each spoken line as a plain paragraph
  if (isContentsName(name)) return contentsToMarkdown(body, meta, opts); // each section linking back to it on opts.articleUrl
  if (name === 'tags') return parseTags(body).tags.map((t) => `_${t}_`).join(' · ');
  if (name === 'bar') {
    const b = parseBar(body);
    return [`**${b.value != null ? `${b.value}%` : b.raw}** ${b.label}`.trim(), b.note ? `(${b.note})` : ''].filter(Boolean).join(' ');
  }
  if (name === 'facts') return parseFacts(body).rows.map((r) => `- **${r.k}:** ${r.v}`).join('\n');
  if (name === 'button') {
    const b = parseButton(body);
    return b.url ? `[${b.label}](${b.url})` : b.label;
  }
  if (name === 'stats') {
    const s = parseStats(body);
    return [s.caption ? `_${s.caption}_` : '', s.stats.map((x) => `**${x.value}** ${x.label}`).join(' · ')].filter(Boolean).join('\n\n');
  }
  return null;
}

/** The 101 width classes, for a stylesheet (the site's Prose CSS and the reader's shadow CSS). */
export function barWidthCss(scope = '') {
  let css = '';
  for (let i = 0; i <= 100; i++) css += `${scope} .gbti-bar-w-${i}{width:${i}%}`;
  return css;
}

/** Looks a ```directory sort bar can take (owner, 2026-10-13: option B of the YouTube sort bar round). */
export const DIRECTORY_STYLES = ['youtube'];

/** The placeholder a ```directory fence renders to; ```directory youtube adds the YouTube look. */
export function sortListPlaceholder(meta = '') {
  const style = String(meta ?? '').trim();
  return DIRECTORY_STYLES.includes(style) ? `<div class="sortlist sortlist-${style}"></div>` : '<div class="sortlist"></div>';
}

/** Fence names the renderers know. The catalogue (components-catalog.mjs) must describe each one. */
export const KNOWN_FENCES = ['callout', 'embed', 'directory', ...DATA_BLOCKS];

/**
 * Warnings for component blocks in a markdown body (validate_content). Never errors: an existing article stays
 * valid. Each warning: { line, block, message }. A plain code fence (```js, ```bash, none) is not a component and is
 * never warned about; only the component names are checked.
 */
export function checkComponentBlocks(md) {
  const out = [];
  const src = String(md ?? '').split('\n');
  for (let i = 0; i < src.length; i++) {
    const open = src[i].match(/^```([\w-]+)(?:[ \t]+(.*))?$/); // sow-516: a block name may be hyphenated (table-of-contents)
    if (!open) continue;
    const name = open[1];
    const meta = (open[2] || '').trim();
    let j = i + 1;
    const body = [];
    while (j < src.length && !/^```\s*$/.test(src[j])) body.push(src[j++]);
    const at = i + 1;
    const warn = (message) => out.push({ line: at, block: name, message });
    if (j >= src.length) { if (KNOWN_FENCES.includes(name)) warn('the block is never closed with ```'); break; }
    const text = body.join('\n');
    if (name === 'callout' && meta) {
      const [variant, ...flags] = meta.split(/\s+/); // ```callout <variant> [small] (small: 2026-11-05)
      if (!['info', 'note', 'warning', 'tip'].includes(variant)) warn(`callout variant "${variant}" is not one of info, note, warning, tip; it shows as note`);
      for (const f of flags) if (f !== 'small') warn(`callout option "${f}" is not known; only "small" is`);
    }
    if (name === 'embed') {
      if (meta && meta !== 'lightbox') warn(`embed option "${meta}" is not known; only "lightbox" is`);
      if (!/^https?:\/\//.test(text.trim())) warn('embed needs one video URL on its own line');
    }
    if (name === 'tags' && !lines(text).length) warn('tags is empty; put one tag per line');
    if (name === 'bar') {
      const b = parseBar(text);
      if (b.value == null) warn(`bar needs "value:" as a whole percentage from 0% to 100% (got "${b.raw}")`);
      if (!b.label) warn('bar needs a "label:" line');
      for (const u of b.unknown) warn(`bar line "${u}" is not label:, value: or note:`);
    }
    if (name === 'facts') {
      const f = parseFacts(text);
      if (!f.rows.length) warn('facts is empty; write one "Label: value" per line');
      for (const l of f.bad) warn(`facts line "${l}" has no "Label:" before its value`);
      for (const r of f.rows) if (r.barAsked && r.bar == null) warn(`facts row "${r.k}" asks for {bar} but "${r.v}" is not a percentage`);
    }
    if (name === 'stats') {
      const st = parseStats(text);
      if (!st.stats.length) warn('stats needs at least one "value: label" line, such as "118K: subscribers"');
      for (const l of st.bad) warn(`stats line "${l}" is not "value: label"`);
    }
    if (name === 'button' && meta && meta !== 'primary') warn(`button option "${meta}" is not known; only "primary" is`);
    if (name === 'directory' && meta && !DIRECTORY_STYLES.includes(meta)) warn(`directory option "${meta}" is not known; only ${DIRECTORY_STYLES.map((x) => `"${x}"`).join(', ')} is`);
    if (name === 'button') {
      const b = parseButton(text);
      if (!b.label) warn('button needs its label on the first line');
      if (!b.url) warn(`button needs an http or https URL on the second line (got "${b.rawUrl}")`);
    }
    if (name === 'audio') {
      const a = parseAudio(text, meta);
      if (!meta) warn('audio needs its label after the block name, such as ```audio Listen to the podcast version');
      if (!a.length) warn('audio needs a "length:" line, such as "length: 22 minutes"');
      const sourceCount = (a.sources.length || a.bad.length ? 1 : 0) + a.providers.length;
      if (sourceCount > 1) warn('audio has more than one source; keep the src: lines of a file, or one soundcloud:, spotify: or apple: line');
      if (a.embedBad) warn(`audio ${a.embedBad.provider}: ${embedProblem(a.embedBad.provider, a.embedBad.raw)}`);
      for (const b of a.bad) warn(`audio source "${b}" is not a /media/podcasts/ file ending in .ogg or .mp3; it is left out`);
      if (!sourceCount) warn('audio needs a source: "src:" lines naming a /media/podcasts/ file, or one soundcloud:, spotify: or apple: link');
      if (a.badStyle) warn(`audio style "${a.badStyle}" is not known; use bar or card (it shows as bar)`);
      if (a.style === 'card' && a.providers.length) warn('audio style: card applies to a file only; a provider plays in its own player');
      if (a.linkBad) warn(`audio link: "${a.linkBad}" is not an http or https address`);
      if (a.linkLabel && !a.link && !a.linkBad) warn('audio link-label: has no link: line to go with it');
      for (const u of a.unknown) warn(`audio line "${u}" is not src:, soundcloud:, spotify:, apple:, length:, style:, link: or link-label:`);
    }
    if (name === 'reveal') {
      const r = parseReveal(text, meta);
      if (r.weightsRaw && !r.weights) warn(`reveal weights "${r.weightsRaw}" do not parse; write "Name 40, Name 60"`);
      if (r.weights && r.weights.length > REVEAL_MAX_PARTS) warn(`reveal draws at most ${REVEAL_MAX_PARTS} weights (got ${r.weights.length})`);
      if (r.weights && r.weights.reduce((a, w) => a + w.n, 0) !== 100) warn(`reveal weights add up to ${r.weights.reduce((a, w) => a + w.n, 0)}, not 100`);
      for (const u of r.unknown) warn(`reveal line "${u}" is not weights: or note:`);
      if (!r.hasCut) warn('reveal needs a line with --- before the part that opens on request');
      else if (!r.body) warn('reveal has nothing after ---, so there is nothing to open');
    }
    if (name === 'faq') {
      const f = parseFaq(text);
      if (meta) warn(`faq takes no options after its name (got "${meta}")`);
      if (!f.items.length) warn('faq needs at least one question: a line starting with "Q:", with its answer on the lines below');
      if (f.lead.length) warn(`faq line "${f.lead[0]}" comes before the first "Q:" and belongs to no question; it is left out`);
      for (const it of f.items) {
        if (!it.q) warn('faq has a "Q:" line with no question after it; it is left out');
        else if (!it.answer) warn(`faq question "${it.q}" has no answer under it`);
        if (/\[\^[^\]]+\]/.test(it.q)) warn(`faq question "${it.q}" has a footnote marker, which shows as text in a question; put it in the answer`);
      }
    }
    if (name === 'cards') for (const m of cardsWarnings(text, meta)) warn(m);
    if (name === 'row') for (const m of rowWarnings(text)) warn(m);
    if (name === 'bars') for (const m of barsWarnings(text, meta)) warn(m);
    if (name === 'footnotes') for (const m of footnotesWarnings(text, meta, { rest: src.slice(j + 1).join('\n'), whole: md })) warn(m);
    if (name === 'dialog') for (const m of dialogWarnings(text, meta)) warn(m);
    if (isContentsName(name)) for (const m of contentsWarnings(text, meta, { whole: md })) warn(m);
    i = j;
  }
  return out;
}

/**
 * The blocks' stylesheet, one source for the site (Prose.astro, V3 tokens) and the extension reader (its own
 * variables). Option B on the sow-453 canvas: chips, a labelled bar with a note, an outlined button; option D: the
 * fact table. `t` names the colour for each role in the host's own variables.
 */
export function dataBlocksCss(scope, t) {
  const s = scope;
  return `${s} .gbti-tags{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 .9em}
${s} .gbti-tag{display:inline-flex;align-items:center;min-height:26px;padding:0 10px;border-radius:999px;border:1px solid ${t.line2};color:${t.soft};font-family:${t.mono};font-size:12px;font-weight:500;line-height:1.2}
${s} .gbti-tag-primary{background:${t.greenTint};color:${t.green700};border-color:${t.greenBorder}}
${s} .gbti-bar{margin:1.1em 0 .9em}
${s} .gbti-bar-head{display:flex;justify-content:space-between;align-items:baseline;gap:12px}
${s} .gbti-bar-label{font-size:14px;color:${t.soft}}
${s} .gbti-bar-value{font-family:${t.mono};font-weight:600;font-size:16px;color:${t.fg}}
${s} .gbti-bar-track{display:block;height:10px;margin-top:6px;border-radius:4px;overflow:hidden;background:${t.rest}}
${s} .gbti-bar-fill{display:block;height:100%;background:${t.green};box-shadow:2px 0 0 ${t.surface}}
${s} .gbti-bar-note{margin-top:10px;font-family:${t.mono};font-size:13px;line-height:1.5;color:${t.mute}}
${s} .gbti-facts{margin:1em 0;border-top:1px solid ${t.line}}
${s} .gbti-fact{display:grid;grid-template-columns:minmax(90px,30%) minmax(0,1fr);gap:12px;align-items:center;padding:9px 0;border-bottom:1px solid ${t.line}}
${s} .gbti-fact dt{font-family:${t.mono};font-size:12px;letter-spacing:.04em;text-transform:uppercase;color:${t.mute};margin:0}
${s} .gbti-fact dd{margin:0;display:flex;align-items:center;gap:10px;font-size:15px;color:${t.fg}}
${s} .gbti-bar-mini{flex:1;max-width:220px;height:8px;margin:0}
${s} .gbti-button-row{margin:1em 0}
${s} a.gbti-button{display:inline-flex;align-items:center;min-height:44px;padding:0 16px;border-radius:8px;border:1.5px solid ${t.green700};color:${t.green700};text-decoration:none;font-weight:600;font-size:15px;line-height:1.2}
${s} a.gbti-button:hover{background:${t.greenTint}}
${s} a.gbti-button-primary{gap:8px;background:${t.green700Solid};border-color:${t.green700Solid};color:#fff}
${s} a.gbti-button-primary::before{content:"";width:0;height:0;border-style:solid;border-width:6px 0 6px 10px;border-color:transparent transparent transparent currentColor}
${s} a.gbti-button-primary:hover{background:#0b5a34;border-color:#0b5a34;color:#fff}
${s} .gbti-stats{margin:1em 0}
${s} .gbti-stats-caption{font-family:${t.mono};font-size:12px;letter-spacing:.04em;text-transform:uppercase;color:${t.mute}}
${s} .gbti-stats-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(72px,1fr));margin-top:10px;border-top:1px solid ${t.line};border-bottom:1px solid ${t.line}}
${s} .gbti-stat{display:flex;flex-direction:column;gap:2px;padding:12px 12px 12px 0}
${s} .gbti-stat-value{font-family:${t.mono};font-weight:600;font-size:clamp(20px,4.5vw,24px);line-height:1.1;color:${t.fg}}
${s} .gbti-stat-label{font-size:13px;line-height:1.35;color:${t.mute}}
${s} a.gbti-button:focus-visible{outline:2px solid ${t.green};outline-offset:2px}
${s} .gbti-reveal{margin:1.2em 0;padding:16px;border:1px solid ${t.line};border-radius:10px}
${s} .gbti-reveal-weights{display:flex;gap:2px;height:14px;margin:0 0 12px}
${s} .gbti-reveal-seg{display:block;flex:0 1 auto;min-width:4px}
${s} .gbti-reveal-weights .gbti-reveal-seg:first-child{border-radius:4px 0 0 4px}
${s} .gbti-reveal-weights .gbti-reveal-seg:last-child{border-radius:0 4px 4px 0}
${s} .gbti-reveal-seg-1{background:#0f6f40}
${s} .gbti-reveal-seg-2{background:#1f9e5f}
${s} .gbti-reveal-seg-3{background:#4fbf86}
${s} .gbti-reveal-seg-4{background:#93d9b4}
${s} .gbti-reveal-seg-5{background:#c4ebd5}
${s} .gbti-reveal-seg-6{background:#0b4f2e}
${s} .gbti-reveal-legend{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px 16px;margin:0 0 12px;font-size:.9em}
${s} .gbti-reveal-key{display:flex;align-items:center;gap:8px;min-width:0;white-space:nowrap;overflow-wrap:normal}
${s} .gbti-reveal-swatch{flex:none;width:10px;height:10px;border-radius:3px}
${s} .gbti-reveal-name{font-weight:700;color:${t.fg}}
${s} .gbti-reveal-pct{font-family:${t.mono};font-size:.85em;color:${t.soft}}
${s} .gbti-reveal-note{margin:0 0 4px;font-size:.9em;color:${t.soft}}
${s} .gbti-reveal-note strong{color:${t.fg}}
${s} .gbti-reveal-more{margin:0}
${s} .gbti-reveal-toggle{display:inline-flex;align-items:center;gap:10px;min-height:44px;cursor:pointer;list-style:none;font-size:.9em;font-weight:700;color:${t.green700}}
${s} .gbti-reveal-toggle::-webkit-details-marker{display:none}
${s} .gbti-reveal-toggle:focus-visible{outline:2px solid ${t.green};outline-offset:2px;border-radius:4px}
${s} .gbti-reveal-chev{flex:none;width:7px;height:7px;margin-top:-4px;border-right:2px solid currentColor;border-bottom:2px solid currentColor;transform:rotate(45deg);transition:transform .15s}
${s} .gbti-reveal-more[open] .gbti-reveal-chev{margin-top:4px;transform:rotate(-135deg)}
${s} .gbti-reveal-more[open] .gbti-reveal-show,${s} .gbti-reveal-more:not([open]) .gbti-reveal-hide{display:none}
${s} .gbti-reveal-body{padding-top:8px;border-top:1px solid ${t.line};font-size:.9em}
${s} .gbti-reveal-body p{margin:8px 0 12px}
${s} .gbti-reveal-body p:last-child,${s} .gbti-reveal-body ul:last-child{margin-bottom:0}
${s} .gbti-reveal-body ul{margin:0 0 12px}
${s} .gbti-faq{margin:1.2em 0;border-top:1px solid ${t.line2}}
${s} .gbti-faq-item{border-bottom:1px solid ${t.line2}}
${s} .gbti-faq-q{display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:56px;padding:14px 0;box-sizing:border-box;cursor:pointer;list-style:none;font-weight:700;font-size:.98em;line-height:1.4;color:${t.fg}}
${s} .gbti-faq-q::-webkit-details-marker{display:none}
${s} .gbti-faq-q::marker{content:''}
${s} .gbti-faq-q:focus-visible{outline:2px solid ${t.green};outline-offset:2px;border-radius:4px}
${s} .gbti-faq-icon{position:relative;flex:none;width:20px;height:20px}
${s} .gbti-faq-icon::before,${s} .gbti-faq-icon::after{content:'';position:absolute;top:9px;left:4px;width:12px;height:2px;border-radius:1px;background:${t.green700}}
${s} .gbti-faq-icon::after{transform:rotate(90deg);transition:transform .15s}
${s} .gbti-faq-item[open] .gbti-faq-icon::after{transform:rotate(0deg)}
${s} .gbti-faq-a{padding:0 44px 18px 0;font-size:.93em;line-height:1.7;color:${t.soft}}
${s} .gbti-faq-a p{margin:0 0 10px}
${s} .gbti-faq-a ul{margin:0 0 10px}
${s} .gbti-faq-a > :last-child{margin-bottom:0}
${cardsCss(s, t)}
${rowCss(s, t)}
${barsCss(s, t)}
${s} .gbti-audio{margin:1.2em 0}
${s} > .gbti-audio:first-child{margin-top:14px}
${s} .gbti-audio-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 10px}
${s} .gbti-audio-label{font-weight:600;font-size:15.5px;line-height:1.3;color:${t.fg}}
${s} .gbti-audio-length{font-family:${t.mono};font-size:12.5px;color:${t.mute}}
${s} .gbti-audio-player{display:block;width:100%;margin-top:10px}
${s} .gbti-audio-card{display:flex;flex-direction:column;gap:12px;padding:14px 18px;border:1px solid ${t.line};border-radius:12px;background:${t.card};box-shadow:0 1px 2px rgba(37,35,43,.06),0 1px 1px rgba(37,35,43,.04)}
${s} .gbti-audio-card .gbti-audio-head{flex-direction:column;align-items:flex-start;gap:3px;min-width:0}
${s} .gbti-audio-card .gbti-audio-label{font-size:16px}
${s} .gbti-audio-card .gbti-audio-player{margin-top:0}
${s} .gbti-audio-card[data-enhanced] .gbti-audio-player{display:none}
${s} .gbti-audio-row{display:flex;align-items:center;gap:16px;min-width:0}
${s} button.gbti-audio-play{flex:none;display:flex;align-items:center;justify-content:center;width:46px;height:46px;margin:0;padding:0;border:0;border-radius:999px;background:#1f9e5f;color:#fff;box-shadow:0 6px 16px rgba(31,158,95,.28);cursor:pointer}
${s} button.gbti-audio-play:hover{background:#178a51;color:#fff}
${s} button.gbti-audio-play:focus-visible{outline:2px solid ${t.green};outline-offset:3px}
${s} .gbti-audio-play svg{display:block;width:22px;height:22px}
${s} .gbti-audio-progress{display:flex;align-items:center;gap:10px}
${s} .gbti-audio-progress[hidden]{display:none}
${s} input.gbti-audio-seek{flex:1;min-width:0;width:auto;height:20px;margin:0;padding:0;border:0;background:transparent;-webkit-appearance:none;appearance:none;cursor:pointer}
${s} input.gbti-audio-seek::-webkit-slider-runnable-track{height:4px;border-radius:2px;background:linear-gradient(to right,${t.green700} var(--p,0%),${t.line2} var(--p,0%))}
${s} input.gbti-audio-seek::-moz-range-track{height:4px;border-radius:2px;background:${t.line2}}
${s} input.gbti-audio-seek::-moz-range-progress{height:4px;border-radius:2px;background:${t.green700}}
${s} input.gbti-audio-seek::-webkit-slider-thumb{-webkit-appearance:none;width:12px;height:12px;margin-top:-4px;border:0;border-radius:50%;background:${t.green700};opacity:0}
${s} input.gbti-audio-seek::-moz-range-thumb{width:12px;height:12px;border:0;border-radius:50%;background:${t.green700};opacity:0}
${s} input.gbti-audio-seek:hover::-webkit-slider-thumb{opacity:1}
${s} input.gbti-audio-seek:focus-visible::-webkit-slider-thumb{opacity:1}
${s} input.gbti-audio-seek:hover::-moz-range-thumb{opacity:1}
${s} input.gbti-audio-seek:focus-visible::-moz-range-thumb{opacity:1}
${s} input.gbti-audio-seek:focus-visible{outline:2px solid ${t.green};outline-offset:2px;border-radius:4px}
${s} .gbti-audio-time{font-family:${t.mono};font-size:12px;color:${t.soft};white-space:nowrap}
${s} .gbti-audio:not(.gbti-audio-card){display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:16px}
${s} .gbti-audio:not(.gbti-audio-card)>*{grid-column:1/-1}
${s} .gbti-audio:not(.gbti-audio-card)>.gbti-audio-head{grid-column:1;grid-row:1;align-self:baseline}
${s} .gbti-audio:not(.gbti-audio-card)>.gbti-audio-link{grid-column:2;grid-row:1;align-self:baseline}
${s} a.gbti-audio-link{display:inline-flex;align-items:center;gap:5px;font-size:13.5px;font-weight:600;line-height:1.2;color:${t.green700};text-decoration:none;white-space:nowrap}
${s} a.gbti-audio-link::after{content:"\\2197";font-size:.95em}
${s} a.gbti-audio-link:hover{text-decoration:underline;text-underline-offset:3px}
${s} a.gbti-audio-link:focus-visible{outline:2px solid ${t.green};outline-offset:2px;border-radius:4px}
${s} .gbti-audio-row .gbti-audio-link{margin-left:auto}
${s} .gbti-audio-row{flex-wrap:wrap}
${s} .gbti-audio-row .gbti-audio-head{flex:1 1 0;min-width:0}
${s} .gbti-audio-embed{margin-top:10px}
${s} .gbti-audio-embed iframe{display:block;width:100%;max-width:100%;margin:0;border:0;aspect-ratio:auto}
${s} .gbti-audio-embed-soundcloud iframe{height:166px;border-radius:0}
${s} .gbti-audio-embed-soundcloud-tall iframe{height:300px;border-radius:0}
${s} .gbti-audio-embed-spotify iframe{height:152px;border-radius:12px}
${s} .gbti-audio-embed-apple iframe{height:175px;border-radius:10px}
${s} .gbti-audio-embed-apple-tall iframe{height:450px;border-radius:10px}
${s} .gbti-dialog{margin:4px 0 24px}
${s} .gbti-dialog p{margin:0 0 12px;padding-left:30px;font-family:'Newsreader',Georgia,'Times New Roman',serif;font-size:19.5px;line-height:1.6;font-weight:400;color:${t.fg}}
${s} .gbti-dialog p:last-child{margin-bottom:0}
${s} .gbti-dialog-large p{font-size:23px;font-weight:500}
@media (max-width:560px){
${s} .gbti-audio:not(.gbti-audio-card)>.gbti-audio-link{grid-column:1/-1;grid-row:auto;justify-self:start;margin-top:6px}
${s} a.gbti-audio-link{min-height:32px}
${s} .gbti-audio-row .gbti-audio-link{flex-basis:100%;margin-left:0}
${s} .gbti-dialog p{padding-left:22px;font-size:18px}
${s} .gbti-dialog-large p{font-size:21px}
}
${barWidthCss(s)}
${contentsCss(s, t)}`; // sow-516: last, with its own phone block, so no earlier rule moves
}
