// sow-511: the agent tools' half of "draft, preview, review, accept, publish". "published" submits (saves a draft and
// returns the preview link), check_draft reports the conditions and acceptance, and publish_draft publishes only a
// ready draft, naming the accepted draft to the Worker so the server can check the files against it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { authorContent, publishDraft, checkDraft, draftPreviewUrl, agentDraftView } from '../client/src/operations-drafts.mjs';
import { TOOLS, SERVER_INSTRUCTIONS } from '../client/src/mcp-tools.mjs';
import { REVIEW_PATH, readyReview } from './lib/review-ready.mjs';

const INPUT = { title: 'Bowl', slug: 'bowl', excerpt: 'A parable.', categories: ['entertainment'] };

/** The network the tools see: a draft store that keeps what is saved, a review answer, and the publish route. */
function network(review = {}) {
  const net = { authored: [], drafts: [], reviews: [] };
  net.fetch = async (url, init = {}) => {
    const path = new URL(String(url)).pathname;
    const body = init.body ? JSON.parse(init.body) : null;
    const json = (status, data) => ({ ok: status < 400, status, json: async () => data });
    if (path === REVIEW_PATH) { net.reviews.push(String(url)); return readyReview(url, review); }
    if (path === '/membership/drafts' && !body) return json(200, { ok: true, drafts: net.drafts });
    if (path === '/membership/drafts' && body.op === 'put') { net.drafts = net.drafts.filter((d) => d.slug !== body.draft.slug).concat([body.draft]); return json(200, { ok: true }); }
    if (path === '/membership/drafts' && body.op === 'delete') { net.drafts = net.drafts.filter((d) => d.slug !== body.slug); return json(200, { ok: true }); }
    if (path === '/membership/author') { net.authored.push(body); return json(200, { ok: true, number: 5, html_url: 'pr', branch: 'b' }); }
    return json(404, {});
  };
  return net;
}
const ctxFor = (net) => ({
  identity: () => ({ login: 'alice', githubId: '42', username: 'alice' }),
  getRepoClient: () => ({ upstream: 'gbti-network/gbti.network', getFileContent: async () => null }),
  membership: () => 'paid',
  store: { get: (k) => ({ githubToken: 'tok' })[k] },
  reader: { readFile: async () => null },
  fetch: net.fetch,
});
const AWAITING = { required: true, ready: false, state: 'awaiting', previewUrl: 'https://gbti.network/workbench/preview/?type=post&slug=bowl' };

test('"published" saves the draft and hands back the preview link while the author has not accepted; nothing publishes', async () => {
  const net = network(AWAITING);
  const out = await authorContent(ctxFor(net), { type: 'post', input: INPUT, body: 'Story.', status: 'published' });
  assert.equal(net.authored.length, 0, 'nothing reached the publish route');
  assert.equal(net.drafts.length, 1, 'the work is saved as a draft');
  assert.equal(out.submitted, true);
  assert.equal(out.published, false);
  assert.equal(out.previewUrl, AWAITING.previewUrl);
  assert.equal(out.acceptance, 'awaiting the author');
  assert.match(out.next, /press Accept/);
});

test('"published" with a condition unmet says what to fix before the author can accept', async () => {
  const net = network({ ...AWAITING, conditions: [{ id: 'basics', label: 'L', ok: false, detail: 'Add a cover image.' }] });
  const out = await authorContent(ctxFor(net), { type: 'post', input: INPUT, body: 'Story.', status: 'published' });
  assert.equal(net.authored.length, 0);
  assert.match(out.next, /Add a cover image\./);
  assert.deepEqual(out.conditions.map((c) => c.ok), [false]);
});

test('publish_draft refuses a draft that is not ready and publishes nothing', async () => {
  const net = network(AWAITING);
  net.drafts.push({ type: 'post', slug: 'bowl', path: 'members/alice/posts/bowl/index.md', frontmatter: { ...INPUT }, body: 'Story.' });
  await assert.rejects(publishDraft(ctxFor(net), { type: 'post', slug: 'bowl' }), (err) => {
    assert.equal(err.code, 'not-ready');
    assert.match(err.message, /Nothing was published/);
    assert.equal(err.details.previewUrl, AWAITING.previewUrl);
    return true;
  });
  assert.equal(net.authored.length, 0);
});

test('publish_draft publishes an accepted draft and names it to the Worker, for both kinds of draft', async () => {
  const net = network({ required: true, ready: true, state: 'accepted' });
  net.drafts.push({ type: 'post', slug: 'bowl', path: 'members/alice/posts/bowl/index.md', frontmatter: { ...INPUT }, body: 'Story.' });
  const r = await publishDraft(ctxFor(net), { type: 'post', slug: 'bowl' });
  assert.equal(r.prNumber, 5);
  assert.deepEqual(net.authored[0].acceptance, { type: 'post', slug: 'bowl', store: 'kv', path: 'members/alice/posts/bowl/index.md' });
  // A draft committed to the site publishes by its status flip, carrying the same naming.
  const repoNet = network({ required: true, ready: true, state: 'accepted', store: 'repo' });
  const ctx = { ...ctxFor(repoNet), reader: { readFile: async () => '---\ntitle: Bowl\nslug: bowl\nstatus: draft\n---\n\nStory.\n' } };
  const path = 'members/alice/posts/bowl/index.md';
  await publishDraft(ctx, { type: 'post', slug: 'bowl', store: 'repo', path });
  assert.deepEqual(repoNet.authored[0].acceptance, { type: 'post', slug: 'bowl', store: 'repo', path });
  assert.match(repoNet.reviews[0], /store=repo/);
});

test('a review that cannot be read never publishes', async () => {
  const net = network();
  net.drafts.push({ type: 'post', slug: 'bowl', path: 'members/alice/posts/bowl/index.md', frontmatter: { ...INPUT }, body: 'Story.' });
  const broken = { ...ctxFor(net), fetch: async (url, init) => (new URL(String(url)).pathname === REVIEW_PATH ? { ok: false, status: 503, json: async () => ({ message: 'down' }) } : net.fetch(url, init)) };
  await assert.rejects(publishDraft(broken, { type: 'post', slug: 'bowl' }), /could not be read/);
  assert.equal(net.authored.length, 0);
  const out = await authorContent(broken, { type: 'post', input: INPUT, body: 'Story.', status: 'published' });
  assert.equal(out.acceptance, 'unknown');
  assert.equal(net.authored.length, 0);
});

test('check_draft reports the link, the conditions and the acceptance; a profile is not reviewed', async () => {
  const net = network({ required: true, ready: false, state: 'changed', conditions: [{ id: 'valid', label: 'V', ok: true, detail: 'ok' }] });
  const r = await checkDraft(ctxFor(net), { type: 'post', slug: 'bowl' });
  assert.equal(r.ready, false);
  assert.equal(r.acceptance, 'changed since accepted');
  assert.match(r.next, /review it again/);
  assert.equal((await checkDraft(ctxFor(net), { type: 'profile', slug: 'alice' })).ready, true);
});

test('preview links open the committed copy of a committed draft, and list rows carry them', () => {
  const path = 'members/alice/posts/bowl/index.md';
  assert.equal(draftPreviewUrl('post', 'bowl', { store: 'repo', path }), 'https://gbti.network/workbench/preview/?type=post&slug=bowl&store=repo&path=members%2Falice%2Fposts%2Fbowl%2Findex.md');
  assert.equal(draftPreviewUrl('product', 'tool'), 'https://gbti.network/workbench/preview/?type=project&slug=tool');
  assert.match(agentDraftView({ type: 'post', slug: 'bowl', store: 'repo', path }).previewUrl, /store=repo/);
});

test('the agent tools describe the flow: check_draft exists, and no tool says "published" goes live at once', () => {
  assert.ok(TOOLS.some((t) => t.name === 'check_draft'));
  for (const name of ['add_post', 'add_product', 'add_prompt', 'publish_content']) {
    const d = TOOLS.find((t) => t.name === name).description;
    assert.doesNotMatch(d, /"published" publishes it live|"published" merges it/, name);
    assert.match(d, /accept/i, `${name} says the author accepts`);
  }
  assert.match(SERVER_INSTRUCTIONS, /press Accept/);
});
