// sow-516: the picture contents block (owner, 2026-12-24: "A with a new image grid based table of contents element added
// to our system", then "B but we want these styles to be component variant options"). A grid of tiles, one per section,
// each a picture and the section's name, linking to the id the site gives that section's heading.
//
// What has to hold: every name and look word the owner asked for opens the block; each tile links to the id Astro
// stamps on its heading (proven here through Astro's own heading-id plugin, not a copy of its rule); on the site each
// picture is a real image node, so Astro resizes it; the sanitizer keeps the block's own classes and nothing an author
// could add; the preview, the reader and the cross-posts all get it; and the checker names every mistake.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkRehype from 'remark-rehype';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize from 'rehype-sanitize';
import rehypeStringify from 'rehype-stringify';
import { rehypeHeadingIds } from '@astrojs/markdown-remark';
import * as blocks from '../client/src/content-blocks.mjs';
import { renderMarkdown } from '../client/src/markdown.mjs';
import { remarkContentBlocks } from '../src/lib/remark-content-blocks.mjs';
import { remarkTableSort } from '../src/lib/remark-table-sort.mjs';
import { sanitizeSchema, rehypeIframeHostAllowlist, rehypeStyleAllowlist, rehypeIdSafety } from '../src/lib/markdown-sanitize.mjs';
import { parseBlocks, serializeBlocks } from '../client-ui/src/markdown-blocks.mjs';
import { COMPONENTS } from '../client/src/components-catalog.mjs';
import { dataBlocksToMarkdown, stripSiteOnlyFences, articleUrlFor } from '../clients/syndication/devto-body.mjs';
import { resolveMarkdownAssets } from '../client-ui/src/assets.mjs';
import { bodyImageRefs } from '../src/lib/workbench-client-core.mjs';

const contents = await import('../client/src/content-contents.mjs').catch(() => ({}));
const F = '```';

// The PUBLISHED pipeline in astro.config.mjs order, then Astro's own heading ids, which it adds after every user plugin.
async function published(md) {
  return String(await unified()
    .use(remarkParse).use(remarkGfm).use(remarkContentBlocks).use(remarkTableSort)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeRaw).use(rehypeSanitize, sanitizeSchema)
    .use(rehypeIframeHostAllowlist).use(rehypeStyleAllowlist).use(rehypeIdSafety)
    .use(rehypeHeadingIds).use(rehypeStringify).process(md));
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
const msgs = (md) => blocks.checkComponentBlocks(md).map((w) => w.message);

const INNER = [
  '![The Osiris crew in close-up, rendered in photoreal CG](./images/osiris.webp)',
  'Final Flight of the Osiris: photoreal CG from the Final Fantasy team',
  '---',
  "![A boy's face drawn in rough pencil lines](./images/kids.webp)",
  "Kid's Story: rough pencil lines left in",
  'crop: left',
  '---',
  '![A figure on a tiled roof before a full moon and a red sky](./images/program.webp)',
  'Program: red sky, black grass and samurai armor',
  'crop: right',
].join('\n');
const BLOCK = `${F}contents\n${INNER}\n${F}`;
const DOC = [
  'The Animatrix is nine short films.', BLOCK,
  '## Final Flight of the Osiris: photoreal CG from the Final Fantasy team', 'The only short made entirely in CG.',
  "## Kid's Story: rough pencil lines left in", 'Drawn by the Cowboy Bebop team.',
  '## Program: red sky, black grass and samurai armor', 'A training fight.',
].join('\n\n');

test('contents: every name the owner asked for is a known block, hyphenated phrases included', () => {
  assert.deepEqual([...contents.CONTENTS_NAMES], ['contents', 'toc', 'sections', 'chapters', 'jump', 'table-of-contents', 'in-this-article', 'on-this-page', 'jump-to']);
  for (const n of contents.CONTENTS_NAMES) {
    assert.ok(blocks.DATA_BLOCKS.includes(n), `${n} is not a data block`);
    assert.ok(blocks.KNOWN_FENCES.includes(n), `${n} is not a known fence`);
    assert.match(blocks.renderDataBlock(n, INNER), /^<nav class="gbti-contents gbti-contents-posters"/, `${n} does not render`);
  }
});

test('contents: each look word picks its look, posters is the default, and an unknown word shows as posters', () => {
  const look = (meta) => blocks.renderDataBlock('contents', INNER, meta).match(/gbti-contents-(posters|stills|list)"/)[1];
  assert.equal(look(''), 'posters');
  for (const w of ['posters', 'poster', 'tall']) assert.equal(look(w), 'posters', w);
  for (const w of ['stills', 'grid', 'wide', 'frames']) assert.equal(look(w), 'stills', w);
  for (const w of ['list', 'menu', 'rows', 'LIST']) assert.equal(look(w), 'list', w);
  assert.equal(look('mosaic'), 'posters');
});

test('contents: a tile is its picture, the name before the colon, the rest as a second line, and a link to its heading', () => {
  const html = blocks.renderDataBlock('contents', INNER, 'stills');
  assert.ok(html.startsWith('<nav class="gbti-contents gbti-contents-stills" aria-label="Contents"><span class="gbti-contents-label">Contents</span><ul>'));
  assert.match(html, /<li><a class="gbti-contents-tile" href="#final-flight-of-the-osiris-photoreal-cg-from-the-final-fantasy-team"><span class="gbti-contents-media"><img src="\.\/images\/osiris\.webp" alt="The Osiris crew in close-up, rendered in photoreal CG" loading="lazy"><\/span><span class="gbti-contents-text"><span class="gbti-contents-name">Final Flight of the Osiris<\/span><span class="gbti-contents-look">photoreal CG from the Final Fantasy team<\/span><\/span><\/a><\/li>/);
  assert.match(html, /href="#kids-story-rough-pencil-lines-left-in"/);
  assert.match(html, /alt="A boy&#39;s face drawn in rough pencil lines"/);
  assert.equal((html.match(/<li>/g) || []).length, 3);
  assert.ok(html.endsWith('</ul></nav>'));
  // A heading with no colon is all name; a tile with no picture still links.
  assert.match(blocks.renderDataBlock('contents', 'Where to watch'), /href="#where-to-watch"><span class="gbti-contents-text"><span class="gbti-contents-name">Where to watch<\/span><\/span><\/a>/);
  assert.equal(blocks.renderDataBlock('contents', '![x](./images/x.webp)'), null, 'a block with no heading text renders nothing');
});

test('contents: label: renames the label once, and crop: puts a class on the tile only for left and right', () => {
  const html = blocks.renderDataBlock('contents', `label: The eight episodes\n${INNER}`);
  assert.match(html, /aria-label="The eight episodes"><span class="gbti-contents-label">The eight episodes<\/span>/);
  assert.match(html, /<a class="gbti-contents-tile gbti-contents-at-left" href="#kids-story/);
  assert.match(html, /<a class="gbti-contents-tile gbti-contents-at-right" href="#program/);
  assert.match(html, /<a class="gbti-contents-tile" href="#final-flight/);
  assert.match(blocks.renderDataBlock('contents', 'A\ncrop: center'), /<a class="gbti-contents-tile" href="#a">/);
});

test('contents: text is escaped, and a picture that is not https, a site path or a ./ file is left out', () => {
  const html = blocks.renderDataBlock('contents', '![x" onerror="alert(1)](javascript:alert(1))\nA <script>alert(1)</script> title\nlabel: <b>x</b>');
  assert.doesNotMatch(html, /<script>|<b>|javascript:|onerror="/);
  assert.match(html, /&lt;b&gt;x&lt;\/b&gt;/);
  assert.doesNotMatch(blocks.renderDataBlock('contents', '![x](//evil.example/x.webp)\nA'), /<img/);
  assert.match(blocks.renderDataBlock('contents', '![x](/media/a.webp)\nA'), /<img src="\/media\/a\.webp"/);
  assert.match(blocks.renderDataBlock('contents', '![x](https://cdn.example/a.webp)\nA'), /<img src="https:\/\/cdn\.example\/a\.webp"/);
});

test('contents: on the site each tile links to the id Astro gives its heading, with every class intact after sanitizing', async () => {
  const html = await published(DOC);
  const ids = [...html.matchAll(/<h2 id="([^"]+)"/g)].map((m) => m[1]);
  const hrefs = [...html.matchAll(/<a class="gbti-contents-tile[^"]*" href="#([^"]+)"/g)].map((m) => m[1]);
  assert.equal(hrefs.length, 3, 'the tiles or their class were removed');
  assert.deepEqual(hrefs, ids, 'a tile does not land on its heading');
  assert.match(html, /<nav class="gbti-contents gbti-contents-posters" aria-label="Contents"><span class="gbti-contents-label">Contents<\/span><ul>/);
  assert.match(html, /<a class="gbti-contents-tile gbti-contents-at-left" href="#kids-story-rough-pencil-lines-left-in"><span class="gbti-contents-media">\s*<img src="\.\/images\/kids\.webp" alt="A boy(?:'|&#x27;)s face drawn in rough pencil lines">\s*<\/span><span class="gbti-contents-text"><span class="gbti-contents-name">Kid's Story<\/span><span class="gbti-contents-look">rough pencil lines left in<\/span><\/span><\/a>/);
  assert.doesNotMatch(html, /```|<pre/, 'the fence printed as code');
  for (const n of ['table-of-contents', 'in-this-article', 'on-this-page', 'jump-to']) {
    assert.match(await published(`${F}${n} list\nA heading\n${F}\n\n## A heading`), /<nav class="gbti-contents gbti-contents-list"[\s\S]*href="#a-heading"[\s\S]*<h2 id="a-heading">/, n);
  }
});

test('contents: the sanitizer admits only the block\'s own classes and label, not lookalikes an author writes', async () => {
  const evil = await published([
    '<nav class="gbti-contents-evil" aria-label="x" onclick="alert(1)" style="color:red">n</nav>',
    '<a class="gbti-contents-tilex" href="#a">a</a> <a class="gbti-contents-at-top" href="#b">b</a>',
  ].join('\n\n'));
  assert.doesNotMatch(evil, /gbti-contents-evil|gbti-contents-tilex|gbti-contents-at-top|onclick|style=/);
  assert.match(evil, /<nav(?: class="")? aria-label="x">n<\/nav>/, 'a plain nav keeps its label');
});

test('contents: on the site each picture is a real image node, so Astro resizes it like any article image', async () => {
  const tree = await siteTree(DOC);
  const images = all(tree, 'image');
  assert.deepEqual(images.map((n) => n.url), ['./images/osiris.webp', './images/kids.webp', './images/program.webp']);
  assert.equal(images[2].alt, 'A figure on a tiled roof before a full moon and a red sky');
  for (const h of all(tree, 'html')) assert.doesNotMatch(h.value, /<img/, 'no picture is hidden inside an HTML string');
  assert.equal(all(tree, 'code').length, 0, 'the fence is gone');
});

test('contents: the preview and the reader render it and resolve its pictures, and publish commits them', () => {
  const html = renderMarkdown(DOC);
  assert.equal((html.match(/<a class="gbti-contents-tile/g) || []).length, 3);
  assert.match(html, /<img src="\.\/images\/osiris\.webp"/, 'the preview rewrites every src="./..." after rendering');
  assert.match(renderMarkdown(`${F}on-this-page\nA\n${F}`), /<nav class="gbti-contents gbti-contents-posters"/, 'a hyphenated name renders in the preview');
  const reader = renderMarkdown(resolveMarkdownAssets(DOC, 'members/gbtilabs/posts/x/index.md'));
  assert.match(reader, /<img src="https:\/\/[^"]+\/members\/gbtilabs\/posts\/x\/images\/osiris\.webp"/);
  assert.deepEqual(bodyImageRefs(DOC).map((r) => r.name), ['osiris.webp', 'kids.webp', 'program.webp'], 'publish commits the pictures');
});

test('contents: a WorkBench save writes the block back exactly as it was read', () => {
  assert.equal(serializeBlocks(parseBlocks(DOC)), DOC);
  const hy = `Before.\n\n${F}table-of-contents stills\nlabel: Parts\nA\n---\nB\n${F}\n\nAfter.`;
  assert.equal(serializeBlocks(parseBlocks(hy)), hy);
});

test('contents: cross-posts get the label and each section name linking to it on the gbti.network article', () => {
  const url = 'https://gbti.network/articles/the-art-styles-of-the-animatrix/';
  assert.equal(blocks.dataBlockToMarkdown('contents', `label: The episodes\n${INNER}`, '', { articleUrl: url }), [
    '**The episodes**', '',
    `- [Final Flight of the Osiris](${url}#final-flight-of-the-osiris-photoreal-cg-from-the-final-fantasy-team): photoreal CG from the Final Fantasy team`,
    `- [Kid's Story](${url}#kids-story-rough-pencil-lines-left-in): rough pencil lines left in`,
    `- [Program](${url}#program-red-sky-black-grass-and-samurai-armor): red sky, black grass and samurai armor`,
  ].join('\n'));
  assert.equal(blocks.dataBlockToMarkdown('contents', 'Where to watch'), '**Contents**\n\n- Where to watch', 'with no address, the names alone');
  assert.equal(blocks.dataBlockToMarkdown('contents', 'A', '', { articleUrl: 'javascript:alert(1)' }), '**Contents**\n\n- A');
  // Through the dev.to body, from the item's own address, absolute or a site path.
  const item = { source: 'post', author: 'gbtilabs', targetSlug: 'x', url: '/articles/x/' };
  assert.equal(articleUrlFor(item), 'https://gbti.network/articles/x/');
  assert.equal(articleUrlFor({ url: 'https://gbti.network/articles/x/#top' }), 'https://gbti.network/articles/x/');
  assert.equal(articleUrlFor({ url: 'javascript:alert(1)' }), null);
  const devto = stripSiteOnlyFences(DOC, item);
  assert.doesNotMatch(devto, /```contents/, 'no contents fence reaches dev.to as a code block');
  assert.match(devto, /- \[Program\]\(https:\/\/gbti\.network\/articles\/x\/#program-red-sky-black-grass-and-samurai-armor\): red sky/);
  assert.match(dataBlocksToMarkdown(`${F}jump-to\nA\n${F}`), /^\*\*Contents\*\*\n\n- A$/, 'a hyphenated name converts too');
});

test('contents: the checker is quiet on a good block and names every mistake', () => {
  assert.deepEqual(msgs(DOC), []);
  const has = (md, re) => assert.ok(msgs(md).some((m) => re.test(m)), `no warning matching ${re} for:\n${md}\ngot: ${msgs(md).join(' | ')}`);
  has(`${F}contents mosaic\nA\n${F}\n\n## A`, /look "mosaic" is not known; use posters, poster, tall, stills/);
  has(`${F}contents stills wide\nA\n${F}\n\n## A`, /one look word after its name; "wide" is left out/);
  has(`${F}contents\nlabel: One\nlabel: Two\nA\n${F}\n\n## A`, /more than one label/);
  has(`${F}contents\nlabel:\nA\n${F}\n\n## A`, /label: is empty/);
  has(`${F}contents\n${F}`, /needs at least one tile/);
  has(`${F}contents\n![x](./images/x.webp)\n---\nA\n${F}\n\n## A`, /tile 1 has no heading text/);
  has(`${F}contents\nA\n${F}\n\n## A`, /tile "A" has no picture line/);
  has(`${F}contents\n![x](./images/x.webp\nA\n${F}\n\n## A`, /starts like an image but is not/);
  has(`${F}contents\n![x](ftp://x/y.webp)\nA\n${F}\n\n## A`, /image "ftp:\/\/x\/y\.webp" is not an https address/);
  has(`${F}contents\n![](./images/x.webp)\nA\n${F}\n\n## A`, /image with no alt text/);
  has(`${F}contents\n![x](./images/x.webp)\n![y](./images/y.webp)\nA\n${F}\n\n## A`, /more than one image line/);
  has(`${F}contents\n![x](./images/x.webp)\nA\nB\n${F}\n\n## A`, /second text line "B"/);
  has(`${F}contents\n![x](./images/x.webp)\nA\ncrop: top\n${F}\n\n## A`, /crop "top" is not left, center or right/);
  has(`${F}contents stills\n![x](./images/x.webp)\nA\ncrop: left\n${F}\n\n## A`, /crop:, which only the posters look uses/);
  has(`${F}contents\n![x](./images/x.webp)\nMissing heading\n${F}\n\n## Another`, /links to a heading "Missing heading" that is not in the article/);
  has(`${F}contents\n![x](./images/x.webp)\nTwice\n${F}\n\n## Twice\n\n### Twice`, /matches 2 headings with the same text; it links to the first/);
  has(`${F}table-of-contents\nA`, /never closed/);
  // A heading written with marks or a link still matches its plain text.
  assert.deepEqual(msgs(`${F}toc\n![x](./images/x.webp)\nThe *Kid's* Story\n${F}\n\n## The **Kid's** [Story](https://x.y)`), []);
});

test('contents: widening the checker for hyphenated names changes nothing for a fence it does not know', () => {
  assert.deepEqual(msgs(`${F}objective-c\nlabel: x\n${F}\n\n${F}shell-session\n$ ls\n${F}`), []);
  assert.deepEqual(msgs(`${F}my-lang\n${F}contents\n${F}`), [], 'a line inside an unknown fence is not read as a block');
});

test('contents: the shared stylesheet draws all three looks, the phone sizes last, and still pictures under reduced motion', () => {
  const css = blocks.dataBlocksCss('.x', { fg: 'F', soft: 'S', mute: 'M', line: 'L', line2: 'L2', rest: 'R', green: 'G', green700: 'G7', green700Solid: 'G7S', greenTint: 'GT', greenBorder: 'GB', surface: 'SU', card: 'C', mono: 'MONO', tint: 'T' });
  assert.doesNotMatch(css, /undefined/);
  assert.match(css, /\.x \.gbti-contents > ul\{[^}]*grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
  // The article styles put a disc on each item itself (Prose.astro: .prose-gbti ul > li), so the item, not the list, turns it off.
  assert.match(css, /\.x \.gbti-contents > ul > li\{[^}]*list-style:none/);
  assert.match(css, /\.x \.gbti-contents-posters a\.gbti-contents-tile\{[^}]*aspect-ratio:4\/5[^}]*border-radius:10px/);
  assert.match(css, /\.x \.gbti-contents-posters a\.gbti-contents-at-left \.gbti-contents-media img\{object-position:0 50%\}/);
  assert.match(css, /\.x \.gbti-contents-posters a\.gbti-contents-at-right \.gbti-contents-media img\{object-position:100% 50%\}/);
  assert.match(css, /\.x \.gbti-contents-posters a\.gbti-contents-tile:hover \.gbti-contents-text,[^{]*:focus-visible \.gbti-contents-text\{background:#1f9e5f\}/);
  assert.match(css, /\.x \.gbti-contents-stills > ul\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\);gap:14px\}/);
  assert.match(css, /\.x \.gbti-contents-label\{[^}]*font-family:MONO[^}]*color:M\}/);
  assert.match(css, /\.x \.gbti-contents-list a\.gbti-contents-tile:hover \.gbti-contents-name\{color:G7/);
  const reduce = css.slice(css.indexOf('@media (prefers-reduced-motion:reduce)'));
  assert.match(reduce, /a\.gbti-contents-tile:hover \.gbti-contents-media img\{transform:none\}/);
  // Each phone rule sits in a media block after the base rule it overrides, or the base rule wins (same specificity).
  const ownPhone = css.indexOf('@media (max-width:560px){\n.x .gbti-contents-posters');
  assert.ok(ownPhone > 0, 'the block has its own phone sizes');
  const phone = css.slice(ownPhone, css.indexOf('\n}', ownPhone));
  for (const re of [/\.x \.gbti-contents-posters > ul\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\);gap:8px\}/, /\.x \.gbti-contents-list > ul\{grid-template-columns:minmax\(0,1fr\)\}/, /\.x \.gbti-contents-stills \.gbti-contents-name\{font-size:14\.5px\}/]) {
    assert.match(phone, re);
  }
  assert.ok(ownPhone > css.indexOf('.x .gbti-contents-list a.gbti-contents-tile:hover .gbti-contents-name{'), 'the phone block comes after every base rule');
  // Every class the block emits is styled.
  const html = blocks.renderDataBlock('contents', INNER) + blocks.renderDataBlock('contents', INNER, 'list');
  for (const cls of new Set([...html.matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1].split(' ')))) {
    assert.ok(css.includes(`.${cls}`), `.${cls} has no style`);
  }
});

test('contents: list_components describes it, names every alias and look word, and its example checks clean', () => {
  const c = COMPONENTS.find((x) => x.name === 'contents');
  assert.ok(c, 'list_components has contents');
  assert.equal(c.kind, 'fence');
  assert.deepEqual(c.aliases, contents.CONTENTS_NAMES.filter((n) => n !== 'contents'));
  for (const n of contents.CONTENTS_NAMES) assert.ok(c.purpose.includes(n), `the purpose does not name ${n}`);
  for (const w of Object.values(contents.LOOK_WORDS).flat()) assert.ok(c.purpose.includes(w), `the purpose does not name ${w}`);
  assert.deepEqual(blocks.checkComponentBlocks(c.example), []);
  assert.equal((renderMarkdown(c.example).match(/<a class="gbti-contents-tile/g) || []).length, 2);
});
