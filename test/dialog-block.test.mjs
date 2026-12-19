// sow-514: the ```dialog block, spoken lines in the picked style (option A, Book voice, owner 2026-12-18). The block
// must keep each line's own opening quote (wrapped so it can hang), survive the site's sanitizer with its classes,
// render the same in the preview and reader, carry its CSS on every surface, and warn on misuse.
import { test } from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkRehype from 'remark-rehype';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize from 'rehype-sanitize';
import rehypeStringify from 'rehype-stringify';
import { remarkContentBlocks } from '../src/lib/remark-content-blocks.mjs';
import { remarkTableSort } from '../src/lib/remark-table-sort.mjs';
import { sanitizeSchema } from '../src/lib/markdown-sanitize.mjs';
import { rehypeExternalLinks } from '../src/lib/rehype-external-links.mjs';
import { renderMarkdown } from '../client/src/markdown.mjs';
import { DATA_BLOCKS, KNOWN_FENCES, renderDataBlock, dataBlockToMarkdown, checkComponentBlocks, dataBlocksCss } from '../client/src/content-blocks.mjs';

const F = '```';
// The site's chain as astro.config.mjs runs it, through the sanitizer and the pass that sets rel on outside links.
const site = async (md) => String(await unified().use(remarkParse).use(remarkGfm).use(remarkContentBlocks).use(remarkTableSort)
  .use(remarkRehype, { allowDangerousHtml: true }).use(rehypeRaw).use(rehypeSanitize, sanitizeSchema).use(rehypeExternalLinks)
  .use(rehypeStringify).process(md));

const SPEECH = '"One of you discovered that work was a means to an end. The other discovered that work could be an end in itself.\n\n'
  + '"Though your intentions differed, both of you cultivated yourselves through the pursuit of [excellence](https://example.com/). In doing so, each discovered an *abundance*."';
const ARTICLE = `Buddha smiled.\n\n${F}dialog\n${SPEECH}\n${F}\n\nBuddha closed his eyes and, after a long silence, spoke once more:\n\n${F}dialog large\n"Only a bowl of rice."\n${F}\n`;

test('dialog is a known block', () => {
  assert.ok(DATA_BLOCKS.includes('dialog'));
  assert.ok(KNOWN_FENCES.includes('dialog'));
});

test('it renders one paragraph per line, the opening quote in its own span, and nothing when empty', () => {
  const html = renderDataBlock('dialog', SPEECH);
  assert.match(html, /^<div class="gbti-dialog"><p><span class="gbti-dialog-q">&quot;<\/span>One of you discovered/);
  assert.equal((html.match(/<p>/g) || []).length, 2, 'a blank line is not a paragraph');
  assert.equal((html.match(/class="gbti-dialog-q"/g) || []).length, 2, 'each paragraph hangs its own quote');
  assert.match(html, /<em>abundance<\/em>\.&quot;<\/p><\/div>$/, 'the closing quote stays in the text');
  assert.match(html, /<a href="https:\/\/example\.com\/" target="_blank" rel="noopener">excellence<\/a>/);
  assert.equal(renderDataBlock('dialog', '\n  \n'), null);
});

test('large adds its class, a line with no opening quote gets no span, and a curly opening quote hangs too', () => {
  assert.match(renderDataBlock('dialog', '"Only a bowl of rice."', 'large'), /^<div class="gbti-dialog gbti-dialog-large"><p><span class="gbti-dialog-q">/);
  assert.equal(renderDataBlock('dialog', 'He said "yes."'), '<div class="gbti-dialog"><p>He said &quot;yes.&quot;</p></div>');
  assert.match(renderDataBlock('dialog', '“Yes.”'), /<span class="gbti-dialog-q">“<\/span>Yes\./);
});

test('a line is escaped, and a link that is not http or https stays text', () => {
  const html = renderDataBlock('dialog', '"<script>alert(1)</script> [x](javascript:alert(1))"');
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /href="javascript/);
});

test('on the site both blocks survive the sanitizer with their classes, and the narration stays ordinary paragraphs', async () => {
  const html = await site(ARTICLE);
  assert.match(html, /<p>Buddha smiled\.<\/p>/);
  assert.match(html, /<div class="gbti-dialog"><p><span class="gbti-dialog-q">"<\/span>One of you discovered/, 'the sanitizer removed the block, its class or the quote span');
  assert.match(html, /<div class="gbti-dialog gbti-dialog-large"><p><span class="gbti-dialog-q">"<\/span>Only a bowl of rice\."<\/p><\/div>/, 'the large class was removed');
  assert.match(html, /<a href="https:\/\/example\.com\/"[^>]*rel="[^"]*nofollow/);
  assert.doesNotMatch(html, /```|<pre/, 'the fence printed as code');
});

test('in the preview and the reader it renders the same blocks', () => {
  const html = renderMarkdown(ARTICLE);
  assert.match(html, /<div class="gbti-dialog"><p><span class="gbti-dialog-q">&quot;<\/span>One of you discovered/);
  assert.match(html, /<div class="gbti-dialog gbti-dialog-large">/);
  assert.doesNotMatch(html, /<pre/);
});

test('a cross-post gets each line as a plain paragraph, quotes and all', () => {
  assert.equal(dataBlockToMarkdown('dialog', SPEECH), SPEECH);
  assert.equal(dataBlockToMarkdown('dialog', '"Only a bowl of rice."', 'large'), '"Only a bowl of rice."');
});

test('the shared CSS sets the picked style: Newsreader in full ink, the green hanging quote, large a size up, and phone sizes last', () => {
  const css = dataBlocksCss('.x', { fg: 'FG', soft: 'S', mute: 'M', line: 'L', line2: 'L2', rest: 'R', green: 'GREEN', green700: 'G7', green700Solid: 'G7S', greenTint: 'GT', greenBorder: 'GB', surface: 'SU', card: 'C', mono: 'MO' });
  assert.match(css, /\.x \.gbti-dialog p\{[^}]*padding-left:30px[^}]*font-family:'Newsreader',Georgia[^}]*font-size:19\.5px[^}]*color:FG\}/);
  assert.match(css, /\.x \.gbti-dialog-q\{position:absolute;[^}]*color:GREEN\}/);
  assert.match(css, /\.x \.gbti-dialog-large p\{font-size:23px;font-weight:500\}/);
  const phone = css.slice(css.indexOf('@media (max-width:560px)'));
  const at = (re) => phone.search(re);
  assert.ok(at(/\.x \.gbti-dialog p\{padding-left:22px;font-size:18px\}/) > 0, 'the phone size is inside the media block');
  assert.ok(at(/\.x \.gbti-dialog-large p\{font-size:21px\}/) > at(/\.x \.gbti-dialog p\{padding-left:22px/), 'the large phone size comes after the plain one, or the plain one wins');
});

test('the checker warns on an unknown option, an empty block, a footnote marker and a line with no quote', () => {
  const msgs = (md) => checkComponentBlocks(md).map((w) => w.message);
  assert.deepEqual(msgs(ARTICLE), []);
  assert.ok(msgs(`${F}dialog loud\n"Hi."\n${F}\n`).some((m) => /option "loud" is not known/.test(m)));
  assert.ok(msgs(`${F}dialog\n${F}\n`).some((m) => /dialog is empty/.test(m)));
  assert.ok(msgs(`${F}dialog\n"Hi."[^1]\n${F}\n`).some((m) => /footnote marker/.test(m)));
  assert.ok(msgs(`${F}dialog\nThe farmer explained:\n${F}\n`).some((m) => /no quotation mark/.test(m)));
});

test('the face ships on both surfaces: the same Newsreader files and licence on the site and in the extension, declared on each', () => {
  for (const f of ['newsreader-latin-opsz-normal.woff2', 'newsreader-latin-opsz-italic.woff2', 'newsreader-OFL.txt']) {
    const site = fs.readFileSync(`src/assets/fonts/${f}`), ext = fs.readFileSync(`extension/fonts/${f}`);
    assert.ok(site.length > 0 && site.equals(ext), `${f}: the site and extension copies differ`);
  }
  const siteCss = fs.readFileSync('src/styles/dialog-font.css', 'utf8'), extCss = fs.readFileSync('extension/shell.css', 'utf8');
  for (const style of ['normal', 'italic']) {
    assert.match(siteCss, new RegExp(`font-family: 'Newsreader';\\s*font-style: ${style};[^}]*src: url\\("\\.\\./assets/fonts/newsreader-latin-opsz-${style}\\.woff2"\\)`));
    assert.match(extCss, new RegExp(`font-family: 'Newsreader';\\s*font-style: ${style};[^}]*src: url\\(fonts/newsreader-latin-opsz-${style}\\.woff2\\)`));
  }
  assert.match(fs.readFileSync('src/components/blog/Prose.astro', 'utf8'), /import '\.\.\/\.\.\/styles\/dialog-font\.css';/, 'article bodies, the preview and the WorkBench load the face through Prose');
});
