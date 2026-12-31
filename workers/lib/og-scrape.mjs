// Shared OpenGraph scraper (SOW-050 news + SOW-057 share OG preview). Regex-only, NO DOM, so it is sub-millisecond
// CPU and fits the Worker Free budget. Pure: every function takes HTML + a base URL and never throws. The news
// worker (workers/news/src/og-image.mjs) re-exports scrapeOgImage from here; the signup Worker's OG-preview
// endpoint (workers/signup/membership-og.mjs) uses scrapeOgPreview.

import { decodeHtmlEntities } from '../../membership/html-entities.mjs';
import { sourceDisplayName } from '../../membership/mail-compile-core.mjs';

const HEAD_SCAN = 200000; // these tags live in <head>; bound the scan for CPU

/** Read one attribute's value from a single tag string (quotes required). '' when absent. */
export function attr(tag, name) {
  const m = tag.match(new RegExp(`${name}\\s*=\\s*["']([^"']*)["']`, 'i'));
  return m ? m[1].trim() : '';
}

/**
 * Every `<name ...>` tag of a page, up to its `>`, with where each one ends. ONE PASS, whatever the page holds: the pattern
 * this replaced (`<meta\b[^>]*>`) went back to the start of every unclosed tag, so 200 KB of "<meta " took over a second,
 * and since /submission/preview a visitor nobody knows chooses the page.
 */
export function tagsOf(html, name) {
  const re = new RegExp(`<${name}\\b`, 'gi');
  const out = [];
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const close = html.indexOf('>', re.lastIndex);
    if (close < 0) break; // nothing after this can be closed either
    out.push({ tag: html.slice(m.index, close + 1), end: close + 1 });
    re.lastIndex = close + 1;
  }
  return out;
}

/** Resolve a candidate image URL to an absolute https URL against the page URL; '' when unusable (svg/data/relative
 *  with no base). */
export function absolutize(u, baseUrl) {
  let url = String(u || '').trim();
  if (!url) return '';
  if (/^\/\//.test(url)) url = `https:${url}`; // protocol-relative
  if (!/^https?:\/\//i.test(url)) {
    if (!baseUrl) return '';
    try { url = new URL(url, baseUrl).toString(); } catch { return ''; }
  }
  if (/^data:/i.test(url) || /\.svg(\?|#|$)/i.test(url)) return ''; // not a real raster lead image
  return url;
}

/** sow-277: decode entities in og:title/description content with the shared decoder, then trim. It used to decode
 *  only &amp; &lt; &gt; &quot; and the apostrophe, and &amp; FIRST, so numeric codes (&#8211;, &#8217;) reached the
 *  composer raw and "&amp;lt;" was decoded twice into "<". */
function decodeEntities(s) {
  return decodeHtmlEntities(s || '').trim();
}

/** Collect the og:/twitter: meta values (and the og:title / <title>, og:description / meta description) from HTML. */
function metaMap(html) {
  const head = String(html || '').slice(0, HEAD_SCAN);
  const keys = [
    'og:image', 'og:image:secure_url', 'twitter:image', 'twitter:image:src',
    'og:title', 'twitter:title', 'og:description', 'twitter:description', 'description',
    'keywords', 'news_keywords', // SOW-087: declared keyword hints feed the share category suggestion
    'og:site_name', 'application-name', // sow-445: the name the site gives itself, for a share's link card
  ];
  const out = {};
  for (const k of keys) out[k] = '';
  out._articleTags = []; // SOW-087: article:tag repeats once per tag; collect them all
  for (const { tag } of tagsOf(head, 'meta')) {
    const key = (attr(tag, 'property') || attr(tag, 'name')).toLowerCase();
    if (key === 'article:tag') {
      const c = attr(tag, 'content');
      if (c) out._articleTags.push(c);
      continue;
    }
    if (key in out && !out[key]) {
      const c = attr(tag, 'content');
      if (c) out[key] = c;
    }
  }
  const lm = tagsOf(head, 'link').find(({ tag }) => /\srel\s*=\s*["']image_src["']/i.test(tag));
  out._linkImg = lm ? attr(lm.tag, 'href') : '';
  // <title> fallback for the title.
  out._docTitle = '';
  for (const { end } of tagsOf(head, 'title')) {
    const stop = head.indexOf('<', end);
    if (stop < 0) break;
    if (/^<\/title>/i.test(head.slice(stop, stop + 8))) { out._docTitle = head.slice(end, stop).trim(); break; }
  }
  return out;
}

/** Pull the best lead-image URL from a page's HTML (og:image preferred). Returns '' when none. Pure. */
export function scrapeOgImage(html, baseUrl = '') {
  const m = metaMap(html);
  const raw = m['og:image'] || m['og:image:secure_url'] || m['twitter:image'] || m['twitter:image:src'] || m._linkImg;
  // The attribute is HTML, so `&amp;` in it is an escaped `&`. Kept raw, a query string such as ClickHouse's
  // `_next/image?url=...&amp;w=1200` reached the reader as a parameter named `amp;w`, and the image answered 400
  // (owner report, 2026-09-30: news cards without a picture).
  return absolutize(decodeHtmlEntities(raw || ''), baseUrl);
}

// SOW-087: bound the declared-tag hints (a page can claim anything; these only feed a SUGGESTION the member confirms).
const MAX_TAGS = 12;
const MAX_TAG_LEN = 48;

/** Collect the page's declared keyword/tag hints: every article:tag plus the comma-split keywords/news_keywords.
 *  Deduped case-insensitively, length- and count-capped. Pure. */
function collectTags(m) {
  const out = [];
  const seen = new Set();
  const push = (raw) => {
    const t = decodeEntities(raw).replace(/\s+/g, ' ').trim();
    if (!t || t.length > MAX_TAG_LEN || out.length >= MAX_TAGS) return;
    const k = t.toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    out.push(t);
  };
  for (const t of m._articleTags) push(t);
  for (const src of [m['keywords'], m['news_keywords']]) for (const part of String(src || '').split(',')) push(part);
  return out;
}

/** sow-445: the publication's name as the page states it (og:site_name, then application-name), cut to the brand
 *  by sourceDisplayName ("Name | tagline" keeps "Name") and capped there at 40 characters. NEVER the <title>: on an
 *  article that is the headline, and a card reading "Headline | Headline" is worse than the domain it replaces.
 *  '' when the page names nothing. Pure. */
export function siteNameOf(html) {
  return siteNameFromMeta(metaMap(html));
}
// Words a site uses for a SECTION of itself ("Docs" on docs.astro.build). Alone they name nobody, so the domain is better.
const GENERIC_NAMES = new Set(['docs', 'documentation', 'blog', 'home', 'homepage', 'news', 'website', 'site', 'web']);
function siteNameFromMeta(m) {
  const raw = decodeEntities(m['og:site_name'] || m['application-name']).slice(0, 300).replace(/\s*\([^()]*\)$/, ''); // "X (formerly Twitter)"
  const name = sourceDisplayName(raw) || '';
  if (GENERIC_NAMES.has(name.toLowerCase())) return '';
  // A site that states only its own domain in capitals ("TECHCOMMUNITY.MICROSOFT.COM") reads better as the domain.
  // Only all-capitals: "Unite.AI" and "Rivale.io" are how those brands write themselves.
  return /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(name) && name === name.toUpperCase() ? name.toLowerCase() : name;
}

/**
 * Pull a full link preview from a page's HTML: { image, title, description, tags, siteName }. image is an absolute URL or ''.
 * title falls back og:title -> twitter:title -> <title>; description falls back og:description -> twitter:description
 * -> meta description; tags (SOW-087) are the page's declared article:tag/keywords hints. Pure; never throws.
 */
export function scrapeOgPreview(html, baseUrl = '') {
  const m = metaMap(html);
  const image = absolutize(decodeHtmlEntities(m['og:image'] || m['og:image:secure_url'] || m['twitter:image'] || m['twitter:image:src'] || m._linkImg || ''), baseUrl); // decoded, as in scrapeOgImage
  const title = decodeEntities(m['og:title'] || m['twitter:title'] || m._docTitle);
  const description = decodeEntities(m['og:description'] || m['twitter:description'] || m['description']);
  return { image, title, description, tags: collectTags(m), siteName: siteNameFromMeta(m) };
}
