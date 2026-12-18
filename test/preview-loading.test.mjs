// sow-512 (owner pick, 2026-12-18, option C "What we know first"): the WorkBench preview's loading layer. The string
// builders are pure; the page wiring is read through previewSource(), the page and its script modules in order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  loadingShape, loadingHtml, endHtml, cleanTitle, statusText, STAGES, SLOW_TEXT, END_NOTE,
  RECHECK_MS, RECHECK_EVERY_MS, SLOW_MS, TITLE_MAX, BAR_LOADING,
} from '../src/lib/preview-loading.mjs';
import { previewSource } from './lib/preview-source.mjs';
import { withPreviewTitle, draftPreviewUrl } from '../client/src/operations-drafts.mjs';
import { previewHrefFor } from '../client-ui/src/handbook-core.mjs';

test('loadingShape: each type previews in the shape its published page has', () => {
  assert.equal(loadingShape('post'), 'article');
  assert.equal(loadingShape('project'), 'project');
  assert.equal(loadingShape('product'), 'project');
  assert.equal(loadingShape('prompt'), 'prompt', 'a skill is a prompt');
  assert.equal(loadingShape(''), 'project', 'the page default type is project, as in the page script');
});

test('loadingHtml: every shape has one title slot and the status line, and no media box', () => {
  for (const shape of ['article', 'project', 'prompt']) {
    const html = loadingHtml(shape);
    assert.equal((html.match(/data-pvl-title/g) || []).length, 1, `${shape}: one title slot`);
    assert.match(html, /data-pvl-status-text[^>]*>Reading your saved draft</, `${shape}: the first step's words`);
    assert.doesNotMatch(html, /<img|<video|<iframe/, `${shape}: nothing a draft may not have`);
    // The render half finds the shell by these names while the layer is in the document; sharing one would hand it
    // the layer's element instead of the shell's.
    assert.doesNotMatch(html, /data-pv-(?!l)|class="[^"]*\b(pd|art|detail)-/, `${shape}: no shell class or data-pv attribute`);
  }
  assert.match(loadingHtml('project'), /pvl-hero/);
  assert.match(loadingHtml('project'), /data-pvl-barname/);
  assert.match(loadingHtml('prompt'), /pvl-band/);
  assert.match(loadingHtml('article'), /pvl-art/);
});

test('cleanTitle: controls and direction marks go, space collapses, and it stops at the cap', () => {
  assert.equal(cleanTitle('  Is our   future\nfull of MCP servers?  '), 'Is our future full of MCP servers?');
  assert.equal(cleanTitle('a\u202Eb\u200Bc\u0007d'), 'a b c d');
  assert.equal(cleanTitle(null), '');
  const long = 'word '.repeat(80);
  const out = cleanTitle(long);
  assert.equal(Array.from(out).length <= TITLE_MAX, true);
  assert.ok(out.endsWith('…'));
  assert.equal(cleanTitle('<b>x</b>'), '<b>x</b>', 'markup is kept as text; the page sets it with textContent');
});

test('statusText: steps say what is happening, and the slow line belongs to the image and page steps', () => {
  assert.equal(statusText('draft'), STAGES.draft.text);
  assert.equal(statusText('recheck', true), STAGES.recheck.text, 'still looking is not "many images"');
  assert.equal(statusText('images', true), SLOW_TEXT);
  assert.equal(statusText('page', true), SLOW_TEXT);
  assert.equal(statusText('nope'), STAGES.draft.text);
  const order = ['draft', 'recheck', 'images', 'page'].map((s) => STAGES[s].pct);
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'the line only moves forward');
});

test('endHtml: not found, sign in and no slug, and none carries a title from the link', () => {
  const nf = endHtml('notfound', { type: 'post', slug: 'is-our-future-full-of-mcp-servers', title: 'Your account is locked' });
  assert.match(nf, /We could not find this draft/);
  assert.match(nf, /article \/ is-our-future-full-of-mcp-servers/);
  assert.match(nf, /data-pvl-retry[^>]*>Check again</);
  assert.match(nf, /href="\/workbench\/"/);
  assert.doesNotMatch(nf, /locked/);
  assert.doesNotMatch(endHtml('notfound', { type: 'post', slug: 'Your account is locked' }), /locked/, 'a slug that is not a slug is not shown');
  const si = endHtml('signin', { returnTo: '/workbench/preview/?type=post&slug=x&title=Hi' });
  assert.match(si, /Sign in to open this preview/);
  assert.match(si, /href="\/login\/\?return_to=%2Fworkbench%2Fpreview%2F%3Ftype%3Dpost%26slug%3Dx%26title%3DHi"/);
  assert.match(endHtml('noslug'), /This link names no draft/);
  assert.equal(END_NOTE.notfound, 'Draft not found');
  assert.equal(END_NOTE.signin, 'Sign in to continue');
});

test('timings: a quiet recheck of 20 seconds, a look every 2.5, and the slow line at 10', () => {
  assert.equal(RECHECK_MS, 20000);
  assert.equal(RECHECK_EVERY_MS, 2500);
  assert.equal(SLOW_MS, 10000);
});

test('preview page: it opens in the loading shape, before any script runs', () => {
  const page = readFileSync(new URL('../src/pages/workbench/preview.astro', import.meta.url), 'utf8');
  assert.match(page, /data-preview-root data-pv-loading/, 'the root starts loading');
  assert.match(page, /set:html=\{loadingHtml\('article'\)\}/, 'the first paint is drawn at build time');
  assert.match(page, /data-pv-note>\{BAR_LOADING\}</);
  assert.equal(BAR_LOADING, 'Loading the text and images');
  assert.match(page, /\[data-pv-loading\] > :not\(\.pv-bar\):not\(\.pv-load\) \{ display: none !important; \}/, 'the shell hides while loading');
  // The layer comes after the shell, so querySelector finds the shell's elements first.
  assert.ok(page.indexOf('data-pv-load ') > page.indexOf('class="pd-rail"'), 'the layer is the last thing in the root');
  assert.match(page, /prefers-reduced-motion: reduce\)[\s\S]*?\.pvl-sk::after \{ animation: none/, 'the shimmer stands still under Reduce Motion');
});

test('preview script: loading starts before any fetch and ends after the first render', () => {
  const src = previewSource();
  const start = src.indexOf('const loading = startLoading(');
  const firstFetch = src.indexOf('fetchReview(base');
  const apply = src.indexOf('  apply();\n  // sow-512');
  const done = src.indexOf('loading.done();');
  assert.ok(start > 0 && firstFetch > start, 'the layer is set up before the first request');
  assert.ok(apply > 0 && done > apply, 'the page shows only once it has been filled');
  assert.match(src, /showTitle: !!readCsrf\(\)/, 'a signed-out browser never shows the link title');
  assert.match(src, /while \(outcome === 'missing' && Date\.now\(\) < lookUntil\)/, 'a miss is looked for again');
  assert.match(src, /kvReviewP = fetchReview\(base, \{ type, slug \}\);\n\s*outcome = await lookUp\(\);/, 'each look asks for the review first');
  assert.match(src, /stopLoading\(document\.querySelector\('\[data-preview-root\]'\)\);\n\s*throw err;/, 'a render that throws still gives the page back');
  // sow-512: the commit lookup no longer holds up the draft list.
  const shaStart = src.indexOf('const contentShaP');
  const lookUpDef = src.indexOf('const lookUp = async');
  assert.ok(shaStart > 0 && lookUpDef > shaStart && !src.slice(shaStart, lookUpDef).includes('await fetch'), 'repo-drafts is started, not awaited, before the draft is read');
});

test('preview links carry the title', () => {
  assert.equal(withPreviewTitle('https://gbti.network/workbench/preview/?type=post&slug=x', 'Is our future full of MCP servers?'),
    'https://gbti.network/workbench/preview/?type=post&slug=x&title=Is%20our%20future%20full%20of%20MCP%20servers%3F');
  assert.equal(withPreviewTitle('https://gbti.network/workbench/preview/?type=post&slug=x&title=A', 'B'), 'https://gbti.network/workbench/preview/?type=post&slug=x&title=A', 'an existing title stays');
  assert.equal(withPreviewTitle('https://gbti.network/workbench/preview/?type=post&slug=x', '  '), 'https://gbti.network/workbench/preview/?type=post&slug=x');
  assert.match(draftPreviewUrl('product', 'clean-image-meta', { title: 'Clean Image Metadata' }), /type=project&slug=clean-image-meta&title=Clean%20Image%20Metadata$/);
  assert.match(previewHrefFor({ type: 'post', slug: 'x', title: 'A  title' }), /[?&]title=A\+title(&|$)/);
  assert.doesNotMatch(previewHrefFor({ type: 'post', slug: 'x' }), /title=/);
});
