// sow-506, 2026-12-09: the ```row block (owner, on the fonts article: "On desktop make the two images one row"). Two or
// three pictures side by side at one height, stacked on a phone. Like ```cards (test/cards-block.test.mjs, which this
// follows case for case), it has to work in every layer that reads a fence: both renderers, the published page's
// sanitizer, cross-posts, the component checker, the agent catalog, the WorkBench block model and the shared stylesheet.
//
// Two tests matter most. The image one: each picture must reach Astro as a real mdast image node, or it ships as its raw
// ./images/ path and 404s while every check passes. And balanceImageRows: one height comes only from each item growing
// by its picture's width over its height, so a row whose items all grow by 1 still renders, still passes every markup
// test, and shows a tall card twice the height of the wide one beside it.
//
// The new module is imported dynamically, falling back to an empty object, so against code without the block every case
// fails on an assertion rather than on a missing export.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkRehype from 'remark-rehype';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize from 'rehype-sanitize';
import rehypeStringify from 'rehype-stringify';
import * as blocks from '../client/src/content-blocks.mjs';
import { renderMarkdown } from '../client/src/markdown.mjs';
import { remarkContentBlocks } from '../src/lib/remark-content-blocks.mjs';
import { sanitizeSchema, rehypeIframeHostAllowlist, rehypeStyleAllowlist, rehypeIdSafety } from '../src/lib/markdown-sanitize.mjs';
import { parseBlocks, serializeBlocks } from '../client-ui/src/markdown-blocks.mjs';
import { COMPONENTS } from '../client/src/components-catalog.mjs';
import { dataBlocksToMarkdown, rewriteRelativeImages } from '../clients/syndication/devto-body.mjs';
import { resolveMarkdownAssets } from '../client-ui/src/assets.mjs';
import { bodyImageRefs } from '../src/lib/workbench-client-core.mjs';
import { readFileSync } from 'node:fs';
import { TOOLS } from '../client/src/mcp-tools.mjs';

const row = await import('../client/src/content-row.mjs').catch(() => ({}));

// The PUBLISHED pipeline, in astro.config.mjs order, as cards-block.test.mjs builds it.
async function published(md) {
  const out = await unified()
    .use(remarkParse).use(remarkGfm).use(remarkContentBlocks)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeRaw).use(rehypeSanitize, sanitizeSchema)
    .use(rehypeIframeHostAllowlist).use(rehypeStyleAllowlist).use(rehypeIdSafety)
    .use(rehypeStringify).process(md);
  return String(out);
}
// The mdast tree after the site's pass, as Astro's remarkCollectImages (which runs next) sees it.
async function siteTree(md) {
  const proc = unified().use(remarkParse).use(remarkGfm).use(remarkContentBlocks);
  return proc.run(proc.parse(md));
}
const all = (node, type, out = []) => {
  if (node?.type === type) out.push(node);
  for (const c of node?.children || []) all(c, type, out);
  return out;
};

const ROW = [
  '```row',
  '![Tall story card for Roboto over a mountain lake](./images/roboto-9x16.webp)',
  "![Wide post card for Roboto's lake](./images/roboto-16x9.webp)",
  'caption: Roboto on a 9:16 story card and a 16:9 post card.',
  '```',
].join('\n');
const INNER = ROW.split('\n').slice(1, -1).join('\n');
const DOC = `Before the row.\n\n${ROW}\n\nAfter the row.\n`;

test('row: is a known data block, and reads its pictures in order and its caption', () => {
  assert.ok(blocks.DATA_BLOCKS.includes('row'));
  assert.ok(blocks.KNOWN_FENCES.includes('row'));
  assert.equal(typeof row.parseRow, 'function', 'content-row.mjs exports parseRow');
  const p = row.parseRow(INNER);
  assert.deepEqual(p.images, [
    { alt: 'Tall story card for Roboto over a mountain lake', src: './images/roboto-9x16.webp' },
    { alt: "Wide post card for Roboto's lake", src: './images/roboto-16x9.webp' },
  ]);
  assert.equal(p.caption, 'Roboto on a 9:16 story card and a 16:9 post card.');
});

test('row: the preview builds one item per picture inside the row, then the caption, all escaped', () => {
  const html = blocks.renderDataBlock('row', INNER);
  assert.equal(html, '<div class="gbti-row"><div class="gbti-row-items">'
    + '<span class="gbti-row-item"><img src="./images/roboto-9x16.webp" alt="Tall story card for Roboto over a mountain lake" loading="lazy"></span>'
    + '<span class="gbti-row-item"><img src="./images/roboto-16x9.webp" alt="Wide post card for Roboto&#39;s lake" loading="lazy"></span>'
    + '</div><div class="gbti-row-caption">Roboto on a 9:16 story card and a 16:9 post card.</div></div>');
  assert.doesNotMatch(blocks.renderDataBlock('row', INNER.split('\n').slice(0, 2).join('\n')), /gbti-row-caption/, 'no caption line, no caption');
  assert.equal(blocks.renderDataBlock('row', 'caption: nothing else'), null, 'a row with no picture stays a code block');
  const four = ['a', 'b', 'c', 'd'].map((x) => `![${x}](./images/${x}.webp)`).join('\n');
  assert.equal((blocks.renderDataBlock('row', four).match(/gbti-row-item"/g) || []).length, 3, 'at most three pictures show');
});

test('row: on the site each picture is a real image node, so Astro resizes it and writes its width and height', async () => {
  const tree = await siteTree(DOC);
  const images = all(tree, 'image');
  assert.deepEqual(images.map((n) => n.url), ['./images/roboto-9x16.webp', './images/roboto-16x9.webp']);
  assert.equal(images[0].alt, 'Tall story card for Roboto over a mountain lake');
  for (const h of all(tree, 'html')) assert.doesNotMatch(h.value, /<img/, 'no picture is hidden inside an HTML string');
  assert.equal(all(tree, 'code').length, 0, 'the fence is gone');
});

test('row: the published page keeps the row, its items and their pictures, and the caption, after sanitizing', async () => {
  const html = await published(DOC);
  assert.match(html, /<div class="gbti-row"><div class="gbti-row-items"><span class="gbti-row-item">\s*<img src="\.\/images\/roboto-9x16\.webp" alt="Tall story card for Roboto over a mountain lake">\s*<\/span><span class="gbti-row-item">\s*<img src="\.\/images\/roboto-16x9\.webp"/);
  assert.match(html, /<\/div><div class="gbti-row-caption">Roboto on a 9:16 story card and a 16:9 post card\.<\/div><\/div>/);
  assert.match(html, /<p>Before the row\.<\/p>/);
  const evil = await published('<div class="gbti-rowx">x</div>\n\n<div class="gbti-row-itemsx">y</div>\n');
  assert.doesNotMatch(evil, /gbti-rowx|gbti-row-itemsx/, 'only the exact row classes are admitted');
});

test('row: the WorkBench preview and the reader resolve a row picture as they resolve any ./images/ file', () => {
  const html = renderMarkdown(DOC);
  assert.equal((html.match(/<span class="gbti-row-item">/g) || []).length, 2);
  assert.match(html, /<img src="\.\/images\/roboto-9x16\.webp"/, 'the preview rewrites every src="./..." after rendering');
  const reader = renderMarkdown(resolveMarkdownAssets(DOC, 'members/gbtilabs/posts/x/index.md'));
  assert.match(reader, /<img src="https:\/\/[^"]+\/members\/gbtilabs\/posts\/x\/images\/roboto-16x9\.webp"/);
  assert.deepEqual(bodyImageRefs(DOC).map((r) => r.name), ['roboto-9x16.webp', 'roboto-16x9.webp'], 'publish commits the pictures');
});

test('row: cross-posts get each picture on its own, then the caption in italics', () => {
  assert.equal(blocks.dataBlockToMarkdown('row', INNER), '![Tall story card for Roboto over a mountain lake](./images/roboto-9x16.webp)\n\n'
    + "![Wide post card for Roboto's lake](./images/roboto-16x9.webp)\n\n*Roboto on a 9:16 story card and a 16:9 post card.*");
  const devto = rewriteRelativeImages(dataBlocksToMarkdown(DOC), { source: 'post', author: 'gbtilabs', targetSlug: 'x' });
  assert.doesNotMatch(devto, /```row/, 'no row fence reaches dev.to as a code block');
  assert.doesNotMatch(devto, /\]\(\.\/images\//, 'the pictures point at the CDN, not the repository path');
});

test('row: the component checker names every problem a row can have', () => {
  assert.deepEqual(blocks.checkComponentBlocks(ROW), []);
  const bad = [
    '```row',
    '![](./images/a.webp)',
    '![Broken(./images/b.webp)',
    '![Elsewhere](//evil.example/x.webp)',
    'width: half',
    'caption: See [the page](https://a.example)[^1]',
    '```',
  ].join('\n');
  assert.deepEqual(blocks.checkComponentBlocks(bad).map((x) => x.message), [
    'row needs two or three image lines, each ![alt text](./images/<file>)',
    'row line "![Broken(./images/b.webp)" starts like an image but is not ![alt text](path); it is left out',
    'row image "//evil.example/x.webp" is not an https address, a site path or a ./images/ file; it is left out',
    'row line "width: half" is not an image line or caption:; it is left out',
    'row image 1 has no alt text; describe the picture between the [ ]',
    'row caption has a markdown link, which shows as text; the caption is plain text',
    'row caption has a footnote marker, which shows as text; put it in the paragraph above',
  ]);
  const four = ['```row', ...['a', 'b', 'c', 'd'].map((x) => `![${x}](./images/${x}.webp)`), '```'].join('\n');
  assert.deepEqual(blocks.checkComponentBlocks(four).map((x) => x.message), ['row has 4 images; only the first 3 show']);
});

test('row: the agent catalog describes it, and its example renders with no warnings', () => {
  const c = COMPONENTS.find((x) => x.name === 'row');
  assert.ok(c, 'list_components has row');
  assert.equal(c.kind, 'fence');
  assert.deepEqual(blocks.checkComponentBlocks(c.example), []);
  assert.equal((renderMarkdown(c.example).match(/<span class="gbti-row-item">/g) || []).length, 2);
  // Chain #6: the description is built from the catalog, so check what the server sends, not its source text.
  const desc = TOOLS.find((t) => t.name === 'list_components').description;
  assert.match(desc, /\brow\b/, 'the list_components description names it');
});

test('row: a WorkBench save writes the block back exactly as it was read', () => {
  const doc = `Before.\n\n${ROW}\n\nAfter.`;
  assert.equal(serializeBlocks(parseBlocks(doc)), doc);
});

test('row: the shared stylesheet styles every class the block emits, lays the row out in one line and stacks it on a phone', () => {
  const css = blocks.dataBlocksCss('.x', { fg: 'F', soft: 'S', mute: 'M', line: 'L', line2: 'L2', rest: 'R', green: 'G', green700: 'G7', green700Solid: 'G7S', greenTint: 'GT', greenBorder: 'GB', surface: 'SU', card: 'C', mono: 'MO', tint: 'TI' });
  const html = blocks.renderDataBlock('row', INNER) || '';
  const classes = [...new Set([...html.matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1].split(' ')))];
  assert.deepEqual(classes.sort(), ['gbti-row', 'gbti-row-caption', 'gbti-row-item', 'gbti-row-items']);
  for (const cls of classes) assert.match(css, new RegExp(`\\.x \\.${cls}[{:, ]`), `no rule for .${cls}`);
  assert.match(css, /\.x \.gbti-row-items\{display:flex;gap:12px;align-items:flex-start\}/);
  assert.match(css, /\.x \.gbti-row-item\{display:block;flex:1 1 0;min-width:0\}/, 'items grow from zero, so their growth alone sets their widths');
  assert.match(css, /\.x \.gbti-row-item img\{display:block;width:100%;max-width:none;height:auto;margin:0\}/, 'the article image margin is reset');
  assert.match(css, /@media \(max-width: 640px\)\{\.x \.gbti-row-items\{display:block\}/, 'a phone stacks the pictures');
  assert.match(css, /\.x \.gbti-row-caption\{[^}]*background:TI/, 'the caption uses the host tint, like a figure caption');
});

test('row: the article page, the WorkBench preview and the reader each balance the rows after rendering', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  assert.match(read('../src/components/blog/Prose.astro'), /forEach\(\(el\) => balanceImageRows\(el\)\)/);
  assert.match(read('../src/lib/preview-page.ts'), /^\s+balanceImageRows\(bodyEl\);/m);
  assert.match(read('../client-ui/src/elements/gbti-reader.mjs'), /enhanceAudioCards\(this\.root\); balanceImageRows\(this\.root\);/);
});

// Stub DOM: a row item with one picture. `attrs` stands for what Astro writes; `natural` for a loaded picture.
function stubItem({ attrs = {}, natural = [0, 0] } = {}) {
  const listeners = {};
  const img = {
    getAttribute: (k) => (k in attrs ? String(attrs[k]) : null),
    naturalWidth: natural[0],
    naturalHeight: natural[1],
    addEventListener: (ev, fn) => { listeners[ev] = fn; },
  };
  const item = { style: {}, querySelector: (sel) => (sel === 'img' ? img : null) };
  return { item, img, listeners };
}
const stubRoot = (items) => ({ querySelectorAll: (sel) => (sel === '.gbti-row-item' ? items.map((x) => x.item) : []) });

test('row: balanceImageRows grows each item by its picture width over height, from attributes or once loaded', () => {
  assert.equal(typeof row.balanceImageRows, 'function', 'content-row.mjs exports balanceImageRows');
  const tall = stubItem({ attrs: { width: 1080, height: 1920 } });
  const wide = stubItem({ attrs: { width: 1920, height: 1080 } });
  const later = stubItem();
  const zero = stubItem({ attrs: { width: 0, height: 0 } });
  assert.equal(row.balanceImageRows(stubRoot([tall, wide, later, zero])), 2, 'two items sized at once');
  assert.equal(tall.item.style.flexGrow, String(1080 / 1920));
  assert.equal(wide.item.style.flexGrow, String(1920 / 1080));
  // Equal heights: width = grow x (W - gap) / sum(grow), height = width / ratio, the same for both.
  const g = [Number(tall.item.style.flexGrow), Number(wide.item.style.flexGrow)];
  const W = 760 - 12, sum = g[0] + g[1];
  const heights = [(g[0] * W / sum) * 1920 / 1080, (g[1] * W / sum) * 1080 / 1920];
  assert.ok(Math.abs(heights[0] - heights[1]) < 0.01, `heights ${heights.join(' and ')} match`);
  assert.equal(later.item.style.flexGrow, undefined, 'a picture with no size yet waits');
  later.img.naturalWidth = 1600; later.img.naturalHeight = 900;
  later.listeners.load();
  assert.equal(later.item.style.flexGrow, String(1600 / 900), 'and is sized when it loads');
  assert.equal(zero.item.style.flexGrow, undefined, 'a zero size is never used');
  assert.equal(row.balanceImageRows(null), 0);
});
