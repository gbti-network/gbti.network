// sow-504, 2026-12-09: the ```bars block (option B, "Name and score above each bar", on the web fonts chart canvas),
// with `fonts: names` setting each label in the font it names. The block has to work in every layer that reads a
// fence: both renderers, the published page's sanitizer, cross-posts, the component checker, the agent catalog, the
// WorkBench block model and the shared stylesheet. The font option adds two more: the registry has to name a file for
// every font it promises, and the stylesheet has to declare every file and class the renderer can emit.
//
// The modules are imported as namespaces (and the new ones dynamically, falling back to an empty object), so that
// against code without the block every case fails on an assertion rather than on a missing export.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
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
import { dataBlocksToMarkdown } from '../clients/syndication/devto-body.mjs';
import { TOOLS } from '../client/src/mcp-tools.mjs';

const bars = await import('../client/src/content-bars.mjs').catch(() => ({}));
const fonts = await import('../client/src/specimen-fonts.mjs').catch(() => ({}));
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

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

const INNER = [
  'caption: Relative usage index, Roboto = 100. Not a percentage of websites.',
  'fonts: names',
  'Roboto: 100',
  'Inter: 97',
  'Arial*: 48',
  'Times New Roman*: 12',
  'note: * A system or commercial font, drawn in an open-source look-alike.',
].join('\n');
const BARS = '```bars\n' + INNER + '\n```';
const DOC = `Before.\n\n${BARS}\n\nAfter.\n`;

test('bars: is a known data block; rows keep their order and scale to the largest value', () => {
  assert.ok(blocks.DATA_BLOCKS.includes('bars'));
  assert.ok(blocks.KNOWN_FENCES.includes('bars'));
  const b = bars.parseBars(INNER);
  assert.equal(b.caption, 'Relative usage index, Roboto = 100. Not a percentage of websites.', 'a colon-free caption reads whole');
  assert.equal(b.fonts, 'names');
  assert.deepEqual(b.rows.map((r) => [r.label, r.raw, r.w]), [['Roboto', '100', 100], ['Inter', '97', 97], ['Arial*', '48', 48], ['Times New Roman*', '12', 12]]);
  assert.deepEqual(bars.parseBars('A: 4\nB: 2\nC: 1').rows.map((r) => r.w), [100, 50, 25], 'the largest value is the full bar');
  assert.deepEqual(bars.parseBars('max: 200\nA: 50').rows.map((r) => r.w), [25], 'max: sets the full bar');
  assert.deepEqual(bars.parseBars('Ratio: A: 3\ncaption: Text: with a colon').rows.map((r) => r.label), ['Ratio: A'], 'a row splits at its last colon');
  assert.equal(bars.parseBars('caption: Text: with a colon').caption, 'Text: with a colon', 'a key splits at its first colon');
  assert.deepEqual(bars.parseBars('A: 48%\nB: 7.5').rows.map((r) => [r.raw, r.value]), [['48%', 48], ['7.5', 7.5]]);
  assert.deepEqual(bars.parseBars('A: 0\nB: 0').rows.map((r) => r.w), [0, 0], 'all zero draws empty bars, not NaN');
  assert.deepEqual(bars.parseBars('A: -3\nB: 1,000\nC: lots').bad, ['A: -3', 'B: 1,000', 'C: lots']);
});

test('bars: the preview draws each row as a name, its number and a bar; names in their fonts with fonts: names', () => {
  const html = renderMarkdown(BARS);
  assert.match(html, /^<div class="gbti-bars gbti-bars-fonts"><div class="gbti-bars-caption">Relative usage index, Roboto = 100\. Not a percentage of websites\.<\/div>/);
  assert.equal((html.match(/<div class="gbti-bars-row">/g) || []).length, 4);
  assert.match(html, /<span class="gbti-bars-label gbti-font-roboto">Roboto<\/span> <span class="gbti-bars-value">100<\/span><\/div><span class="gbti-bars-track"><span class="gbti-bars-fill gbti-bar-w-100"><\/span><\/span>/);
  assert.match(html, /<span class="gbti-bars-label gbti-font-liberation-sans">Arial\*<\/span>/, 'Arial is drawn in its look-alike');
  assert.match(html, /<span class="gbti-bars-label gbti-font-liberation-serif">Times New Roman\*<\/span>/);
  assert.match(html, /<div class="gbti-bars-note">\* A system or commercial font, drawn in an open-source look-alike\.<\/div><\/div>$/);
  const plain = blocks.renderDataBlock('bars', 'Roboto: 100\nComic Sans: 3');
  assert.doesNotMatch(plain, /gbti-font-|gbti-bars-fonts/, 'without fonts: names every name is in the body font, at the plain size');
  assert.match(plain, /^<div class="gbti-bars">/);
  assert.match(blocks.renderDataBlock('bars', 'fonts: names\nComic Sans: 3'), /<span class="gbti-bars-label">Comic Sans<\/span>/, 'an unknown font gets no class');
  assert.match(blocks.renderDataBlock('bars', 'A <b>: 1'), /A &lt;b&gt;/, 'a label is text, never markup');
  assert.equal(blocks.renderDataBlock('bars', 'caption: Nothing\nnote: here'), null, 'no rows, no chart');
});

test('bars: the published page keeps every class and the font classes after sanitizing', async () => {
  const html = await published(DOC);
  assert.match(html, /<div class="gbti-bars gbti-bars-fonts">/, 'the font chart keeps its size class');
  for (const cls of ['gbti-bars-caption', 'gbti-bars-row', 'gbti-bars-head', 'gbti-bars-note']) assert.match(html, new RegExp(`<div class="${cls}">`), cls);
  assert.match(html, /<span class="gbti-bars-label gbti-font-roboto">Roboto<\/span> <span class="gbti-bars-value">100<\/span>/);
  assert.match(html, /<span class="gbti-bars-fill gbti-bar-w-48"><\/span>/);
  assert.match(html, /<p>After\.<\/p>/);
  const evil = await published('<div class="gbti-barsx">x</div>\n\n<div class="gbti-bars-evil">y</div>\n');
  assert.doesNotMatch(evil, /gbti-barsx|gbti-bars-evil/, 'only the exact block classes are admitted');
});

test('bars: cross-posts get the caption and note in italics and every row with its number', () => {
  const md = blocks.dataBlockToMarkdown('bars', INNER);
  assert.equal(md, '_Relative usage index, Roboto = 100. Not a percentage of websites._\n\n'
    + '- Roboto: **100**\n- Inter: **97**\n- Arial\\*: **48**\n- Times New Roman\\*: **12**\n\n'
    + '_\\* A system or commercial font, drawn in an open-source look-alike._');
  const devto = dataBlocksToMarkdown(DOC);
  assert.doesNotMatch(devto, /```bars/, 'no bars fence reaches dev.to as a code block');
  assert.match(devto, /- Inter: \*\*97\*\*/);
});

test('bars: the component checker names every problem a chart can have', () => {
  assert.deepEqual(blocks.checkComponentBlocks(BARS), []);
  const msgs = (body, meta = '') => blocks.checkComponentBlocks('```bars' + (meta ? ` ${meta}` : '') + `\n${body}\n\`\`\``).map((w) => w.message);
  assert.deepEqual(msgs('A: 1', 'wide'), ['bars takes no options after its name (got "wide")']);
  assert.deepEqual(msgs('caption: only'), ['bars needs at least one row: a line like "Roboto: 100"']);
  assert.deepEqual(msgs('A: 1\nB: lots'), ['bars line "B: lots" is not a "label: number" row or one of caption, note, max, fonts; it is left out']);
  assert.deepEqual(msgs('max: big\nA: 1'), ['bars max "big" is not a number above zero; bars are scaled to the largest row']);
  assert.deepEqual(msgs('max: 10\nA: 12'), ['bars row "A" (12) is larger than max 10; its bar is drawn full']);
  assert.deepEqual(msgs('fonts: all\nA: 1'), ['bars fonts "all" is not known; only "names" is']);
  assert.deepEqual(msgs('fonts: names\nComic Sans: 1\nRoboto: 2'), ['bars font "Comic Sans" is not in the specimen font list, so its name shows in the body font']);
  assert.deepEqual(blocks.checkComponentBlocks('```bars\nA: 1\n'), [{ line: 1, block: 'bars', message: 'the block is never closed with ```' }]);
});

test('bars: the agent catalog describes it, and its example renders with no warnings', () => {
  const c = COMPONENTS.find((x) => x.name === 'bars');
  assert.ok(c, 'list_components has bars');
  assert.equal(c.kind, 'fence');
  assert.deepEqual(blocks.checkComponentBlocks(c.example), []);
  assert.equal((renderMarkdown(c.example).match(/<div class="gbti-bars-row">/g) || []).length, 4);
  for (const f of fonts.SPECIMEN_FONTS.filter((x) => x.lookalike)) assert.ok(c.purpose.includes(f.name), `the catalog names ${f.name}`);
  // Chain #6: the description is built from the catalog, so check what the server sends, not its source text.
  const desc = TOOLS.find((t) => t.name === 'list_components').description;
  assert.match(desc, /\bbars\b/, 'the list_components description names it');
});

test('bars: a WorkBench save writes the block back exactly as it was read', () => {
  assert.equal(serializeBlocks(parseBlocks(DOC.trimEnd())), DOC.trimEnd());
});

test('bars: the shared stylesheet styles every class the block emits, in the site and the reader token sets', () => {
  const css = blocks.dataBlocksCss('.x', { fg: 'F', soft: 'S', mute: 'M', line: 'L', line2: 'L2', rest: 'R', green: 'G', green700: 'G7', green700Solid: 'G7S', greenTint: 'GT', greenBorder: 'GB', surface: 'SU', card: 'C', mono: 'MO' });
  const html = blocks.renderDataBlock('bars', 'caption: c\nA: 2\nB: 1\nnote: n') || '';
  const classes = [...new Set([...html.matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1].split(' ')))];
  assert.ok(classes.length >= 9, `the block emits its classes (found ${classes.length})`);
  for (const cls of classes) assert.match(css, new RegExp(`\\.x \\.${cls}[{:, +]`), `no rule for .${cls}`);
  assert.match(css, /\.x \.gbti-bars-track\{[^}]*height:20px;margin-top:5px;[^}]*background:R\}/, 'board B: a 20 px bar on a faint track');
  assert.match(css, /\.x \.gbti-bars-fill\{[^}]*border-radius:0 4px 4px 0;background:G\}/, 'board B: the fill is green with a rounded end');
  assert.doesNotMatch(css.match(/\.x \.gbti-bars-value\{[^}]*\}/)[0], /:G[;}]/, 'text wears text tokens, never the bar green');
  const big = blocks.renderDataBlock('bars', 'fonts: names\nRoboto: 2') || '';
  assert.match(big, /^<div class="gbti-bars gbti-bars-fonts">/, 'fonts: names marks the chart');
  const px = (re) => Number((css.match(re) || [])[1]);
  const plainHead = px(/\.x \.gbti-bars-head\{[^}]*font-size:(\d+)px/), plainValue = px(/\.x \.gbti-bars-value\{[^}]*font-size:(\d+)px/);
  assert.equal(px(/\.x \.gbti-bars-fonts \.gbti-bars-head\{[^}]*font-size:(\d+)px/), 2 * plainHead, 'a font chart draws its names at twice the plain size (owner, 2026-12-09)');
  assert.equal(px(/\.x \.gbti-bars-fonts \.gbti-bars-value\{[^}]*font-size:(\d+)px/), 2 * plainValue, 'and each number with its name');
  assert.ok(plainHead > 0 && plainValue > 0, 'the plain sizes were read');
  for (const p of ['client-ui/src/elements/gbti-reader.mjs', 'src/components/blog/Prose.astro']) {
    const src = read(p);
    const call = src.slice(src.indexOf('dataBlocksCss('), src.indexOf('dataBlocksCss(') + 600);
    for (const k of ['fg', 'mute', 'line', 'rest', 'green', 'card', 'mono']) assert.match(call, new RegExp(`\\b${k}: `), `${p} passes ${k}`);
  }
});

// ---- the specimen fonts ------------------------------------------------------------------------------------------

test('specimen fonts: every name maps to a file, look-alikes included, and an author cannot reach anything else', () => {
  assert.ok(Array.isArray(fonts.SPECIMEN_FONTS) && fonts.SPECIMEN_FONTS.length >= 15);
  const want = { Roboto: 'roboto', Inter: 'inter', 'Open Sans': 'open-sans', Arial: 'liberation-sans', Poppins: 'poppins', Montserrat: 'montserrat',
    'Google Sans': 'google-sans', 'Helvetica Neue': 'nimbus-sans', Geist: 'geist', Helvetica: 'nimbus-sans', 'PingFang SC': 'noto-sans-sc', Lato: 'lato',
    'Source Sans': 'source-sans-3', 'Proxima Nova': 'montserrat', 'Times New Roman': 'liberation-serif' };
  for (const [name, file] of Object.entries(want)) assert.equal(fonts.specimenClass(name), `gbti-font-${file}`, name);
  assert.equal(fonts.specimenClass('arial**'), 'gbti-font-liberation-sans', 'case and footnote stars are ignored');
  assert.equal(fonts.specimenClass(' Open   Sans '), 'gbti-font-open-sans');
  for (const bad of ['Comic Sans', 'roboto; color:red', 'Roboto"', '', null]) assert.equal(fonts.specimenClass(bad), '', String(bad));
  assert.deepEqual(fonts.SPECIMEN_FONTS.filter((f) => f.lookalike).map((f) => f.name).sort(),
    ['Arial', 'Helvetica', 'Helvetica Neue', 'PingFang SC', 'Proxima Nova', 'Times New Roman']);
  for (const f of fonts.SPECIMEN_FILES) assert.match(f.file, /^[a-z0-9-]+$/, 'a file name is a safe class suffix');
});

test('specimen fonts: every file exists as a small WOFF2 and the stylesheet declares each file and class once', () => {
  const css = read('src/styles/specimen-fonts.css');
  const files = fs.readdirSync(new URL('../src/assets/specimen-fonts/', import.meta.url)).filter((f) => !f.startsWith('.'));
  assert.deepEqual(files.sort(), fonts.SPECIMEN_FILES.map((f) => `${f.file}.woff2`).sort(), 'one file per registry file, and no strays');
  for (const f of fonts.SPECIMEN_FILES) {
    const buf = fs.readFileSync(new URL(`../src/assets/specimen-fonts/${f.file}.woff2`, import.meta.url));
    assert.equal(buf.subarray(0, 4).toString('latin1'), 'wOF2', `${f.file} is WOFF2`);
    assert.ok(buf.length > 4096 && buf.length < 64 * 1024, `${f.file} is a Latin subset (${buf.length} bytes); over 4 KB so Vite emits a file rather than inlining it`);
    const face = `@font-face { font-family: "GBTI Specimen ${f.family}"; src: url("../assets/specimen-fonts/${f.file}.woff2") format("woff2");`;
    assert.equal(css.split(face).length - 1, 1, `one @font-face for ${f.file}`);
    assert.equal((css.match(new RegExp(`^\\.gbti-font-${f.file} \\{ font-family: "GBTI Specimen ${f.family}", `, 'm')) || []).length, 1, `one class rule for ${f.file}`);
  }
  assert.doesNotMatch(css, /https?:\/\//, 'every font is served from this origin');
  assert.match(css, /font-display: swap/);
  assert.ok(read('src/components/blog/Prose.astro').includes("import '../../styles/specimen-fonts.css';"), 'the article body loads the stylesheet');
  const emitted = new Set(fonts.SPECIMEN_FONTS.map((f) => fonts.specimenClass(f.name)));
  for (const cls of emitted) assert.match(css, new RegExp(`^\\.${cls} \\{`, 'm'), `a rule for ${cls}`);
});
