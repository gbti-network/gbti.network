// sow-511 phase 5: the Accept control in the preview bar (owner pick, design round accept-on-preview-2026-12-17,
// option A with Withdraw kept). The states are decided in src/lib/preview-accept-core.mjs; the order in which the
// preview reads the review and the draft is what makes an Accept mean "the version I saw", so it is pinned here too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { acceptanceQuery, acceptView, acceptErrorText } from '../src/lib/preview-accept-core.mjs';

const OK = [
  { id: 'valid', label: 'Fields and blocks are valid', ok: true, detail: 'Everything validates.' },
  { id: 'images', label: 'Images are attached and sized', ok: true, detail: 'All 5 images are in place.' },
  { id: 'basics', label: 'Summary, category and picture are set', ok: true, detail: 'All three are set.' },
];
const UNMET = [OK[0], OK[1], { id: 'basics', label: 'Summary, category and picture are set', ok: false, detail: 'Add a summary.' }];
const review = (over = {}) => ({ ok: true, state: 'awaiting', conditions: OK, conditionsMet: true, version: 'fe672eaf549bbebc', canAccept: true, ...over });
const opts = { authorName: 'Hudson Atwell', fmtTime: (iso) => `T(${iso})` };

test('acceptanceQuery: a saved draft names type and slug; a committed one adds its store and path', () => {
  assert.equal(acceptanceQuery({ type: 'post', slug: 'bowl' }), 'type=post&slug=bowl');
  assert.equal(acceptanceQuery({ type: 'post', slug: 'bowl', store: 'kv', path: 'members/a/posts/bowl/index.md' }), 'type=post&slug=bowl');
  assert.equal(acceptanceQuery({ type: 'post', slug: 'bowl', store: 'repo', path: 'members/a/posts/bowl/index.md' }),
    'type=post&slug=bowl&store=repo&path=members%2Fa%2Fposts%2Fbowl%2Findex.md');
});

test('acceptView: ready to accept shows the version, a met chip, a closed checklist and an enabled Accept', () => {
  const v = acceptView(review(), opts);
  assert.equal(v.tone, 'ready');
  assert.equal(v.rest, 'Ready for your review.');
  assert.equal(v.version, 'fe672eaf549bbebc');
  assert.deepEqual(v.chip, { ok: true, long: '3 of 3 conditions met', short: '3 of 3 met' });
  assert.equal(v.panelOpen, false);
  assert.deepEqual(v.action, { kind: 'accept', disabled: false });
  assert.match(v.footer, /covers version fe672eaf549bbebc only/);
  assert.equal(v.rows.length, 3);
});

test('acceptView: an unmet condition disables Accept, opens the checklist and names what to fix', () => {
  const v = acceptView(review({ conditions: UNMET, conditionsMet: false }), opts);
  assert.equal(v.tone, 'unmet');
  assert.equal(v.rest, 'Not ready yet.');
  assert.deepEqual(v.chip, { ok: false, long: '1 condition unmet', short: '1 unmet' });
  assert.equal(v.panelOpen, true);
  assert.deepEqual(v.action, { kind: 'accept', disabled: true });
  assert.equal(v.rows[2].ok, false);
  assert.equal(v.rows[2].detail, 'Add a summary.');
  const two = acceptView(review({ conditions: [OK[0], UNMET[2], { ...UNMET[2], id: 'x' }], conditionsMet: false }), opts);
  assert.equal(two.chip.long, '2 conditions unmet');
});

test('acceptView: unmet wins over an earlier acceptance', () => {
  const v = acceptView(review({ state: 'accepted', acceptedAt: '2026-12-17T21:42:00Z', conditions: UNMET, conditionsMet: false }), opts);
  assert.equal(v.tone, 'unmet');
  assert.equal(v.action.disabled, true);
});

test('acceptView: accepted says when, in mint, and offers Withdraw', () => {
  const v = acceptView(review({ state: 'accepted', acceptedAt: '2026-12-17T21:42:00Z' }), opts);
  assert.equal(v.tone, 'accepted');
  assert.equal(v.lead, 'Accepted at T(2026-12-17T21:42:00Z).');
  assert.equal(v.leadTone, 'mint');
  assert.equal(v.rest, 'Your agent can publish it now.');
  assert.deepEqual(v.action, { kind: 'withdraw' });
  assert.equal(v.version, null, 'the bar stays one line; the version is in the checklist footer');
  assert.match(v.footer, /You accepted version fe672eaf549bbebc/);
});

test('acceptView: changed since accepted asks for a new Accept of the new version', () => {
  const v = acceptView(review({ state: 'changed', version: '3a91c07e00000000', acceptedVersion: 'fe672eaf549bbebc' }), opts);
  assert.equal(v.tone, 'changed');
  assert.equal(v.lead, 'Changed since you accepted it.');
  assert.equal(v.leadTone, 'amber');
  assert.equal(v.version, '3a91c07e00000000');
  assert.deepEqual(v.action, { kind: 'accept', disabled: false });
});

test('acceptView: a viewer who cannot accept sees the checklist and no button', () => {
  const v = acceptView(review({ canAccept: false }), opts);
  assert.equal(v.tone, 'cannot');
  assert.equal(v.rest, 'Only the author, Hudson Atwell, can accept this draft.');
  assert.equal(v.action, null);
  assert.equal(v.rows.length, 3);
});

test('acceptView: a page showing an older copy than the review offers no Accept', () => {
  const v = acceptView(review(), { ...opts, stale: true });
  assert.equal(v.tone, 'stale');
  assert.equal(v.action, null);
  assert.equal(v.version, null);
  assert.match(v.rest, /Reload/);
});

test('acceptView: nothing to show for no review or a published item', () => {
  assert.equal(acceptView(null, opts), null);
  assert.equal(acceptView({ ok: false }, opts), null);
  assert.equal(acceptView(review({ state: 'published' }), opts), null);
});

test('acceptErrorText: each refusal gets a sentence that says what to do', () => {
  assert.match(acceptErrorText(409, { error: 'changed' }), /Reload/);
  assert.match(acceptErrorText(422, { error: 'conditions_unmet' }), /Reload/);
  assert.match(acceptErrorText(401, null), /Sign in/);
  assert.match(acceptErrorText(500, null), /Try again/);
});

test('preview page: the saved draft review is awaited before the draft is fetched', () => {
  const src = readFileSync(new URL('../src/lib/preview-page.ts', import.meta.url), 'utf8');
  // sow-512: the look is a function the page may run more than once (a quiet recheck of a draft saved a moment ago),
  // so the order is checked inside it, and every repeat asks for the review again before it looks.
  const start = src.indexOf('let kvReviewP = fetchReview(');
  const lookUp = src.indexOf('const lookUp = async');
  const awaited = src.indexOf('kvReview = await kvReviewP;', lookUp);
  const drafts = src.indexOf('fetch(`${base}/membership/drafts`');
  assert.ok(start > 0 && lookUp > start && awaited > lookUp, 'the review is requested, then awaited at the top of each look');
  assert.ok(drafts > awaited, 'the draft list is fetched only after the review has come back');
  assert.equal(src.split('fetch(`${base}/membership/drafts`').length, 2, 'the draft list is read in one place, the look');
  assert.match(src, /kvReviewP = fetchReview\(base, \{ type, slug \}\);\n\s*outcome = await lookUp\(\);/, 'a repeat look asks for the review first');
  assert.match(src, /renderedRaw = text;/, 'a committed draft keeps the exact text it rendered for the hash check');
});

test('preview page: the bar carries the chip, the panel and the action, in the picked order', () => {
  const page = readFileSync(new URL('../src/pages/workbench/preview.astro', import.meta.url), 'utf8');
  const order = ['data-pv-note', 'data-pv-acc-chip', 'data-pv-acc-panel', 'data-pv-as="visitor"', 'data-pv-acc-act'].map((m) => page.indexOf(m));
  assert.ok(order.every((i) => i > 0), JSON.stringify(order));
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'note, chip, panel, view toggle, then the action');
});
