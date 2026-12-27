// sow-516: heading anchors made the way the site makes them. The picture contents block links to these ids, and the
// preview and the reader stamp them, so a difference from Astro is a tile that jumps nowhere. Every check here is
// against the real thing: github-slugger itself, and Astro's own heading-id plugin run over the repository's articles.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import GithubSlugger, { slug as ghSlug } from 'github-slugger';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkRehype from 'remark-rehype';
import rehypeStringify from 'rehype-stringify';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize from 'rehype-sanitize';
import { remarkContentBlocks } from '../src/lib/remark-content-blocks.mjs';
import { remarkTableSort } from '../src/lib/remark-table-sort.mjs';
import { sanitizeSchema, rehypeIdSafety } from '../src/lib/markdown-sanitize.mjs';
import { rehypeHeadingIds } from '@astrojs/markdown-remark';
import { headingSlug, createHeadingSlugger, headingPlainText, bodyHeadings, stampHeadingIds } from '../client/src/heading-slug.mjs';

const trimOne = (s) => (s.endsWith('-') ? s.slice(0, -1) : s);
const corpus = () => execFileSync('git', ['ls-files', 'members/**/*.md', 'house/**/*.md'], { encoding: 'utf8' }).split('\n').filter(Boolean);
const bodyOf = (path) => fs.readFileSync(path, 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '');

test('the strip pattern is github-slugger\'s, byte for byte', () => {
  const pick = (src) => src.match(/=\s*(\/\[\\0-[^\n]*\/[a-z]*)\s*$/m)?.[1];
  const ours = pick(fs.readFileSync(new URL('../client/src/heading-slug.mjs', import.meta.url), 'utf8'));
  const theirs = pick(fs.readFileSync(new URL('../node_modules/github-slugger/regex.js', import.meta.url), 'utf8'));
  assert.ok(theirs && theirs.length > 1000, 'could not read the library\'s pattern');
  assert.equal(ours, theirs);
});

test('every heading in the repository gets the id github-slugger gives it, repeats numbered the same way', () => {
  let headings = 0;
  for (const path of corpus()) {
    const lib = new GithubSlugger();
    const ours = createHeadingSlugger();
    for (const h of bodyHeadings(bodyOf(path))) {
      headings++;
      assert.equal(headingSlug(h.text), trimOne(ghSlug(h.text)), `${path}: "${h.text}"`);
      assert.equal(ours(h.text), trimOne(lib.slug(h.text)), `${path}: "${h.text}" in document order`);
    }
  }
  assert.ok(headings > 300, `only ${headings} headings were compared`);
});

test('the ids match what Astro\'s own heading-id plugin stamps on the repository\'s pages, through the site\'s chain', async () => {
  // astro.config.mjs's markdown passes in Astro's order: the user plugins, then rehypeHeadingIds (dist/index.js).
  const astro = unified().use(remarkParse).use(remarkGfm).use(remarkContentBlocks).use(remarkTableSort)
    .use(remarkRehype, { allowDangerousHtml: true }).use(rehypeRaw).use(rehypeSanitize, sanitizeSchema).use(rehypeIdSafety)
    .use(rehypeHeadingIds).use(rehypeStringify);
  let compared = 0;
  for (const path of corpus().filter((p) => /index\.md$/.test(p))) {
    const md = bodyOf(path);
    // The [^n] citations' own "Footnotes" label comes last, after every heading an author wrote; it is left out here.
    const html = String(await astro.process(md)).replace(/<section data-footnotes[\s\S]*$/, '');
    const theirs = [...html.matchAll(/<h[1-6] id="([^"]*)"/g)].map((m) => m[1]);
    assert.deepEqual(bodyHeadings(md).map((h) => h.id), theirs, path);
    compared += theirs.length;
  }
  assert.ok(compared > 300, `only ${compared} heading ids were compared`);
});

test('awkward headings get Astro\'s ids too: angle brackets, code, underscores, escapes, entities, raw tags, repeats', async () => {
  const astro = unified().use(remarkParse).use(remarkGfm).use(remarkContentBlocks).use(remarkTableSort)
    .use(remarkRehype, { allowDangerousHtml: true }).use(rehypeRaw).use(rehypeSanitize, sanitizeSchema).use(rehypeIdSafety)
    .use(rehypeHeadingIds).use(rehypeStringify);
  const md = [
    '## /ci diagnose <run-id | workflow-name>', '## The `<nav>` element', '## my_var_name and _emphasis_ and __strong__',
    '## Escaped \\_underscore\\_ here', '## Tom &amp; Jerry', '## A <em>raw</em> tag', '## Logo ![a logo](./x.webp) here',
    '## [Link text](https://x.y) and **bold**', '## Repeat', '## Repeat', '## Repeat-1', '## Repeat', '## Trailing dash -',
    '## Ünïcödé ✓ test', '## snake_case_', '###### Six', '## Closing hashes ##', '## Kid\'s Story: rough pencil lines left in',
    '```footnotes\nA note.\n```', '## Footnotes',
  ].join('\n\n');
  const theirs = [...String(await astro.process(md)).matchAll(/<h[1-6] id="([^"]*)"/g)].map((m) => m[1]);
  assert.equal(theirs.length, 20, 'the fixture did not render every heading');
  assert.deepEqual(bodyHeadings(md).map((h) => h.id), theirs);
});

test('a heading\'s visible text: links and emphasis reduced to their words, an image adds nothing', () => {
  assert.equal(headingPlainText('**Bold** and *it* and `code` with [a link](https://x.y)'), 'Bold and it and code with a link');
  assert.equal(headingPlainText('Logo ![a logo](./images/x.webp) here'), 'Logo  here');
  assert.equal(headingSlug("Kid's Story: rough pencil lines left in"), 'kids-story-rough-pencil-lines-left-in');
  assert.equal(headingSlug('Where to watch?'), 'where-to-watch');
});

test('bodyHeadings skips fenced code and reads closing hashes off', () => {
  const md = '# One\n\n```md\n## Not a heading\n```\n\n## Two ##\n\n~~~\n# Nope\n~~~\n\n### One';
  assert.deepEqual(bodyHeadings(md).map((h) => [h.depth, h.text, h.id]), [[1, 'One', 'one'], [2, 'Two', 'two'], [3, 'One', 'one-1']]);
});

test('stampHeadingIds numbers in order and keeps an id a heading already has, without counting it', () => {
  const h = (text, id = '') => ({ textContent: text, id });
  const kept = h('Intro', 'custom');
  const list = [h('Intro'), kept, h('Intro'), h('Second')];
  stampHeadingIds({ querySelectorAll: () => list });
  assert.deepEqual(list.map((x) => x.id), ['intro', 'custom', 'intro-1', 'second']);
  stampHeadingIds(null); // no element: nothing to do, no throw
});
