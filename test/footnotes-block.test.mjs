// sow-513: the ```footnotes block, footnotes at the bottom with no markers in the text (owner, 2026-12-18, for "Only a
// Bowl of Rice"). The block must look like numbered footnotes on every surface, keep its links, survive the site's
// sanitizer, and warn when it is misplaced or mixed with numbered notes.
import { test } from 'node:test';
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
import { DATA_BLOCKS, KNOWN_FENCES, renderDataBlock, dataBlockToMarkdown, checkComponentBlocks } from '../client/src/content-blocks.mjs';

const F = '```';
// The site's chain as astro.config.mjs runs it, through the sanitizer and the pass that sets rel on outside links.
const site = async (md) => String(await unified().use(remarkParse).use(remarkGfm).use(remarkContentBlocks).use(remarkTableSort)
  .use(remarkRehype, { allowDangerousHtml: true }).use(rehypeRaw).use(rehypeSanitize, sanitizeSchema).use(rehypeExternalLinks)
  .use(rehypeStringify).process(md));

const NOTES = 'A retelling of the parable *不過一碗飯*, inspired by [Derek Lin](https://taoism.net/only-a-bowl-of-rice/).\n\n'
  + 'Sources: [Monthly Review, May 2014, page 6](https://www.greattao.org/monthly/May2014.pdf#page=6).';
const ARTICLE = `Once there were two young men.\n\n**"Only a bowl of rice."**\n\n${F}footnotes\n${NOTES}\n${F}\n`;

test('footnotes is a known block', () => {
  assert.ok(DATA_BLOCKS.includes('footnotes'));
  assert.ok(KNOWN_FENCES.includes('footnotes'));
});

test('it renders a Footnotes heading over one paragraph per note, with inline formatting, and nothing when empty', () => {
  const html = renderDataBlock('footnotes', NOTES);
  assert.match(html, /^<div class="md-footnotes"><h2>Footnotes<\/h2><p>A retelling/);
  assert.equal((html.match(/<p>/g) || []).length, 2, 'a blank line is not a note');
  assert.match(html, /<em>不過一碗飯<\/em>/);
  assert.match(html, /<a href="https:\/\/taoism\.net\/only-a-bowl-of-rice\/" target="_blank" rel="noopener">Derek Lin<\/a>/);
  assert.match(html, /href="https:\/\/www\.greattao\.org\/monthly\/May2014\.pdf#page=6"/);
  assert.equal(renderDataBlock('footnotes', '\n  \n'), null);
});

test('a note is escaped, and a link that is not http or https stays text', () => {
  const html = renderDataBlock('footnotes', '<script>alert(1)</script> [x](javascript:alert(1))');
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /href="javascript/);
});

test('on the site it survives the sanitizer as footnotes with no numbers, and its links get nofollow', async () => {
  const html = await site(ARTICLE);
  assert.match(html, /<div class="md-footnotes"><h2>Footnotes<\/h2>/, 'the sanitizer removed the block or its class');
  assert.doesNotMatch(html, /<sup|data-footnote-ref|data-footnotes/, 'a marker or a numbered list was drawn');
  assert.match(html, /<a href="https:\/\/taoism\.net\/only-a-bowl-of-rice\/"[^>]*rel="[^"]*nofollow/);
  assert.equal((html.match(/<h2/g) || []).length, 1, 'one Footnotes heading');
});

test('in the preview and the reader it renders the same block', () => {
  const html = renderMarkdown(ARTICLE);
  assert.match(html, /<div class="md-footnotes"><h2>Footnotes<\/h2><p>A retelling/);
  assert.doesNotMatch(html, /md-fnref|<sup/);
});

test('cross-posts get the heading in bold and each note as a paragraph', () => {
  assert.equal(dataBlockToMarkdown('footnotes', NOTES), `**Footnotes**\n\nA retelling of the parable *不過一碗飯*, inspired by [Derek Lin](https://taoism.net/only-a-bowl-of-rice/).\n\nSources: [Monthly Review, May 2014, page 6](https://www.greattao.org/monthly/May2014.pdf#page=6).`);
  assert.equal(dataBlockToMarkdown('footnotes', ''), '');
});

test('the checker passes a closing block and warns when it is empty, misplaced, marked or mixed', () => {
  assert.deepEqual(checkComponentBlocks(ARTICLE), []);
  const msgs = (md) => checkComponentBlocks(md).map((w) => w.message).join('\n');
  assert.match(msgs(`${F}footnotes\n${F}`), /footnotes is empty/);
  assert.match(msgs(`${F}footnotes big\nA note.\n${F}`), /takes no options after its name \(got "big"\)/);
  assert.match(msgs(`${F}footnotes\nA note.\n${F}\n\nMore story.`), /should be the last thing in the body/);
  assert.match(msgs(`${F}footnotes\nA note.[^1]\n${F}`), /has a footnote marker/);
  assert.match(msgs(`Text.[^1]\n\n[^1]: A source.\n\n${F}footnotes\nA note.\n${F}`), /two Footnotes lists/);
});
