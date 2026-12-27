// Chain #6 (owner, 2026-12-15: "make sure that our MCP has an excellent understanding of our available components").
// What the agent is told has to be what the site does. Every catalog example is rendered through the site's
// markdown chain and the reader's renderer and must produce the element it describes; the rules are held to the
// sanitizer, the sort rule and the members marker they quote; the server's first reply points the agent at them.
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
import { MIN_SORTABLE_ROWS } from '../src/lib/table-sort.mjs';
import { COMPONENTS, WRITING_RULES, RAW_HTML_TAGS, componentNames, listComponents } from '../client/src/components-catalog.mjs';
import { checkComponentBlocks } from '../client/src/content-blocks.mjs';
import { renderMarkdown } from '../client/src/markdown.mjs';
import { MEMBER_MARKER } from '../client/src/member-content.mjs';
import { dispatch, TOOLS } from '../client/src/mcp-tools.mjs';

// The site's markdown chain as astro.config.mjs runs it, up to the sanitizer (the later passes only add links,
// scroll boxes and rel values, and never remove an element).
const site = async (md) => String(await unified().use(remarkParse).use(remarkGfm).use(remarkContentBlocks).use(remarkTableSort)
  .use(remarkRehype, { allowDangerousHtml: true }).use(rehypeRaw).use(rehypeSanitize, sanitizeSchema).use(rehypeStringify).process(md));

// What each example must produce, on the site and in the reader. A catalog entry with no line here fails the
// first test, so a new entry cannot ship without proof that its example renders.
const EXPECT = {
  callout: [/class="callout callout-tip"/, /class="md-callout md-callout-tip"/],
  embed: [/class="embed-wrap embed-lightbox"/, /class="md-embed md-embed-poster"/],
  directory: [/class="sortlist"/, /class="sortlist"/],
  tags: [/class="gbti-tags"/, /class="gbti-tags"/],
  bar: [/class="gbti-bar"/, /class="gbti-bar"/],
  facts: [/class="gbti-facts"/, /class="gbti-facts"/],
  stats: [/class="gbti-stats"/, /class="gbti-stats"/],
  button: [/class="gbti-button"/, /class="gbti-button"/],
  reveal: [/class="gbti-reveal"/, /class="gbti-reveal"/],
  audio: [/class="gbti-audio"/, /class="gbti-audio"/],
  faq: [/class="gbti-faq-item"/, /class="gbti-faq-item"/],
  cards: [/class="gbti-card"/, /class="gbti-card"/],
  row: [/class="gbti-row"/, /class="gbti-row"/],
  bars: [/class="gbti-bars gbti-bars-fonts"/, /class="gbti-bars gbti-bars-fonts"/],
  'image layout': [/<img[^>]*class="img-full"/, /<img[^>]*class="img-full"/],
  'list style': [/<ol class="list-lower-alpha"/, /<ol class="list-lower-alpha"/],
  table: [/<table data-sort="on">[\s\S]*<td>4,000,000<\/td>/, /<table>[\s\S]*<td>4,000,000<\/td>/],
  footnote: [/<sup><a href="#user-content-fn-1"[^>]*data-footnote-ref[^>]*>1<\/a><\/sup>[\s\S]*<section data-footnotes/, /<sup class="md-fnref" data-fn="1"><a href="#fn-1"[^>]*>1<\/a><\/sup>[\s\S]*class="md-footnotes"/],
  footnotes: [/<div class="md-footnotes"><h2[^>]*>Footnotes<\/h2><p>This story[\s\S]*<a href="https:\/\/example\.com"/, /<div class="md-footnotes"><h2>Footnotes<\/h2><p>This story[\s\S]*<a href="https:\/\/example\.com"/],
  contents: [/<nav class="gbti-contents gbti-contents-posters" aria-label="Contents">[\s\S]*href="#final-flight-of-the-osiris-photoreal-cg"[\s\S]*class="gbti-contents-tile gbti-contents-at-right" href="#program-red-sky-and-black-grass"/, /<nav class="gbti-contents gbti-contents-posters" aria-label="Contents">[\s\S]*href="#final-flight-of-the-osiris-photoreal-cg"/],
  dialog: [/<p>The farmer explained:<\/p>\s*<div class="gbti-dialog"><p>(?:"|&quot;)When I realized[\s\S]*<div class="gbti-dialog gbti-dialog-large"><p>(?:"|&quot;)Only a bowl of rice\./, /<p>The farmer explained:<\/p>\s*<div class="gbti-dialog"><p>(?:"|&quot;)When I realized[\s\S]*<div class="gbti-dialog gbti-dialog-large"><p>(?:"|&quot;)Only a bowl of rice\./],
  'captioned image': [/<figure><img src="\/og-image\.png"[^>]*><figcaption>The card/, /<figure><img src="\/og-image\.png"[^>]*><figcaption>The card/],
  'code block': [/<pre><code class="language-bash">claude mcp add/, /<pre><code class="language-bash"[^>]*>claude mcp add/],
};

test('every catalog entry has a render expectation, and no expectation names a removed entry', () => {
  assert.deepEqual(Object.keys(EXPECT).sort(), componentNames().slice().sort());
});

test('every catalog example renders what it describes, on the site and in the reader', async () => {
  for (const c of COMPONENTS) {
    const [onSite, inReader] = EXPECT[c.name];
    assert.match(await site(c.example), onSite, `${c.name}: the site does not render the example as described`);
    assert.match(renderMarkdown(c.example), inReader, `${c.name}: the reader does not render the example as described`);
  }
});

test('every fence example is a well formed block, and the markdown entries hold no fence', () => {
  for (const c of COMPONENTS.filter((x) => x.kind === 'fence')) assert.deepEqual(checkComponentBlocks(c.example), [], `${c.name} example warns`);
  for (const c of COMPONENTS.filter((x) => x.kind === 'markdown')) assert.deepEqual(checkComponentBlocks(c.example), [], `${c.name} example warns`);
});

test('the table entry states the sort rule the site applies, and both override words', async () => {
  const table = COMPONENTS.find((c) => c.name === 'table');
  assert.match(table.purpose, new RegExp(`at least ${MIN_SORTABLE_ROWS} rows under the header`));
  assert.match(table.purpose, /<!-- sort: on -->/);
  assert.match(table.purpose, /<!-- sort: off -->/);
  // The override is real: the same table without the marker gets no data-sort, and off is carried too.
  const plain = table.example.replace('<!-- sort: on -->\n', '');
  assert.doesNotMatch(await site(plain), /data-sort/);
  assert.match(await site(`<!-- sort: off -->\n${plain}`), /<table data-sort="off">/);
});

test('the members-only rule quotes the marker the publish path splits on', () => {
  const rule = WRITING_RULES.find((r) => r.name === 'members-only section');
  assert.ok(rule.rule.includes(MEMBER_MARKER), 'the rule does not quote MEMBER_MARKER exactly');
});

test('every tag the raw HTML rule names survives the sanitizer, and what it leaves out is removed', async () => {
  const fixture = {
    details: '<details><summary>More</summary>Hidden text</details>', summary: '<details><summary>More</summary>x</details>',
    kbd: '<kbd>Ctrl</kbd>', sub: 'H<sub>2</sub>O', sup: 'x<sup>2</sup>', del: '<del>old</del>', ins: '<ins>new</ins>', br: 'a<br>b',
    dl: '<dl><dt>Term</dt><dd>Meaning</dd></dl>', dt: '<dl><dt>Term</dt><dd>Meaning</dd></dl>', dd: '<dl><dt>Term</dt><dd>Meaning</dd></dl>',
    q: '<q>quoted</q>', samp: '<samp>output</samp>', var: '<var>n</var>',
  };
  assert.deepEqual(Object.keys(fixture).sort(), RAW_HTML_TAGS.slice().sort(), 'every named tag needs a fixture');
  for (const tag of RAW_HTML_TAGS) assert.match(await site(fixture[tag]), new RegExp(`<${tag}[ >]`), `<${tag}> is named as kept but removed`);
  const rule = WRITING_RULES.find((r) => r.name === 'raw HTML').rule;
  for (const tag of RAW_HTML_TAGS) assert.ok(rule.includes(tag), `the rule does not name ${tag}`);
  // Named as removed: gone, and so are class and style on a kept tag.
  const out = await site('<script>alert(1)</script>\n\n<style>p{color:red}</style>\n\n<video src="/x.mp4"></video>\n\n<kbd class="x" style="color:red">K</kbd>');
  assert.doesNotMatch(out, /<script|<style|<video/);
  assert.match(out, /<kbd>K<\/kbd>/);
});

test('the server tells the agent, in its first reply, to read the components and fields before writing', async () => {
  const res = await dispatch({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, {});
  const text = res.result.instructions;
  assert.equal(typeof text, 'string');
  // sow-511: the draft's review link is the previewUrl a save returns. preview_link fetches a web page's title and image
  // for a share, so naming it here sent agents to the wrong tool; the publishing steps are check_draft and publish_draft.
  for (const tool of ['list_components', 'list_fields', 'validate_content', 'check_draft', 'publish_draft', 'previewUrl', 'whoami']) assert.ok(text.includes(tool), `instructions do not name ${tool}`);
  assert.doesNotMatch(text, /preview_link/, 'the share link preview tool is not the draft preview');
  assert.doesNotMatch(text, /[—–]/);
});

test('the list_components description names every entry, and its result carries the rules', async () => {
  const desc = TOOLS.find((t) => t.name === 'list_components').description;
  for (const name of componentNames()) assert.ok(desc.includes(name), `the description does not name ${name}`);
  for (const r of WRITING_RULES) assert.ok(desc.includes(r.name), `the description does not name the ${r.name} rule`);
  const res = await dispatch({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_components', arguments: {} } }, {});
  const out = JSON.parse(res.result.content[0].text);
  assert.deepEqual(out.rules.map((r) => r.name), WRITING_RULES.map((r) => r.name));
  assert.deepEqual(out.components.map((c) => c.name), listComponents().components.map((c) => c.name));
  for (const r of WRITING_RULES) assert.doesNotMatch(r.rule, /[—–]/, `${r.name} rule has a dash`);
});

test('the three add tools say how to lock part of a body for paid members', () => {
  for (const name of ['add_post', 'add_product', 'add_prompt']) {
    assert.ok(TOOLS.find((t) => t.name === name).description.includes(MEMBER_MARKER), `${name} does not mention the members-only marker`);
  }
});
