// sow-511: the signup Worker's half of "draft, preview, review, accept, publish".
//   handleDraftAcceptance   GET a draft's review state; POST accept/withdraw, from the website session ONLY
//   checkPublishAcceptance  the /membership/author gate: an agent publishes only the draft its author accepted
// All injectable (fake KV with list/delete, stubbed authorizer, role lookup and GitHub): no network, no secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  handleDraftAcceptance, checkPublishAcceptance, ACCEPTANCE_KEY, eraseMemberAcceptances, itemsPublishedBy,
} from '../workers/signup/membership-draft-acceptance.mjs';
import { DRAFTS_KEY } from '../workers/signup/membership-drafts.mjs';
import { draftImageKey } from '../membership/draft-images.mjs';
import { buildContentFile, serializeContentFile, parseContentFile, flipContentStatus } from '../client/src/content-ops.mjs';
import { pngBase64 } from './lib/png.mjs';

const ALICE = '42';
const NETWORK = '125175036';
const PATH = 'members/alice/posts/bowl/index.md';
const FM = Object.freeze({
  title: 'Only a Bowl of Rice', slug: 'bowl', excerpt: 'Two young men ask whether to quit.', categories: ['entertainment'],
  coverImage: './images/cover.png', status: 'published', visibility: 'public',
});
const BODY = 'The story.\n\n![Two roads](./images/road.png)\n\nThe end.';
const IMAGES = { 'cover.png': pngBase64(1600, 900), 'road.png': pngBase64(1600, 900) };
const ON = { ACCEPTANCE_REQUIRED: 'true' };

function kvFake() {
  const m = new Map();
  return {
    m,
    async get(k, t) { const v = m.get(k); if (v == null) return null; return t === 'json' || t?.type === 'json' ? JSON.parse(v) : v; },
    async put(k, v) { m.set(k, typeof v === 'string' ? v : JSON.stringify(v)); },
    async delete(k) { m.delete(k); },
    async list({ prefix = '' } = {}) { return { keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; },
  };
}

/** A KV store holding Alice's draft and its two staged images. */
function seeded({ record = {}, images = IMAGES, owner = ALICE, path = PATH } = {}) {
  const kv = kvFake();
  const rec = { type: 'post', slug: 'bowl', pendingSlug: null, path, frontmatter: { ...FM }, body: BODY, updatedAt: '2026-12-17T00:00:00Z', ...record };
  kv.m.set(DRAFTS_KEY(owner), JSON.stringify({ items: { 'post:bowl': rec } }));
  for (const [name, dataBase64] of Object.entries(images)) kv.m.set(draftImageKey(ALICE, 'post:bowl', name), JSON.stringify({ dataBase64, contentType: 'image/png' }));
  return kv;
}

const as = (githubId, via) => async () => ({ ok: true, githubId, via });
const role = (r) => async () => ({ ok: true, role: r });
const getReq = (q) => ({ method: 'GET', url: `https://signup.gbti.network/membership/draft-acceptance?${new URLSearchParams(q)}` });
const postReq = (body) => ({ method: 'POST', url: 'https://signup.gbti.network/membership/draft-acceptance', json: async () => body });
const deps = (kv, over = {}) => ({ kv, authorize: as(ALICE, 'bearer'), roleOf: role('member'), getToken: async () => null, ...over });

test('GET: the author reads the review state: conditions, version, preview link, and not yet accepted', async () => {
  const kv = seeded();
  const r = await handleDraftAcceptance(getReq({ type: 'post', slug: 'bowl' }), ON, deps(kv));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.state, 'awaiting');
  assert.equal(r.body.conditionsMet, true, JSON.stringify(r.body.conditions));
  assert.equal(r.body.ready, false, 'not ready until the author accepts, while acceptance is required');
  assert.equal(r.body.required, true);
  assert.match(r.body.version, /^[0-9a-f]{16}$/);
  assert.equal(r.body.previewUrl, 'https://gbti.network/workbench/preview/?type=post&slug=bowl');
  const off = await handleDraftAcceptance(getReq({ type: 'post', slug: 'bowl' }), {}, deps(kv));
  assert.equal(off.body.ready, true, 'with acceptance not yet required, a draft meeting every condition is ready');
});

test('POST: an agent bearer token can never accept, and nothing is recorded', async () => {
  const kv = seeded();
  const { body: state } = await handleDraftAcceptance(getReq({ type: 'post', slug: 'bowl' }), ON, deps(kv));
  const r = await handleDraftAcceptance(postReq({ op: 'accept', type: 'post', slug: 'bowl', version: state.version }), ON, deps(kv));
  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'accept_on_the_website');
  assert.equal(kv.m.has(ACCEPTANCE_KEY(ALICE, 'post', 'bowl')), false);
});

test('POST: the author accepts the version they saw; a change afterwards needs a new acceptance', async () => {
  const kv = seeded();
  const cookie = deps(kv, { authorize: as(ALICE, 'cookie') });
  const { body: state } = await handleDraftAcceptance(getReq({ type: 'post', slug: 'bowl' }), ON, cookie);
  const stale = await handleDraftAcceptance(postReq({ op: 'accept', type: 'post', slug: 'bowl', version: '0000000000000000' }), ON, cookie);
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error, 'changed');
  const ok = await handleDraftAcceptance(postReq({ op: 'accept', type: 'post', slug: 'bowl', version: state.version }), ON, cookie);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.state, 'accepted');
  assert.equal(ok.body.ready, true);
  assert.equal(JSON.parse(kv.m.get(ACCEPTANCE_KEY(ALICE, 'post', 'bowl'))).version, state.version);
  // The agent edits the draft after acceptance.
  const items = JSON.parse(kv.m.get(DRAFTS_KEY(ALICE))).items;
  items['post:bowl'].body = `${BODY}\n\nOne more line.`;
  kv.m.set(DRAFTS_KEY(ALICE), JSON.stringify({ items }));
  const after = await handleDraftAcceptance(getReq({ type: 'post', slug: 'bowl' }), ON, deps(kv));
  assert.equal(after.body.state, 'changed');
  assert.equal(after.body.ready, false);
  // Replacing a staged image counts as a change too.
  const kv2 = seeded();
  const c2 = deps(kv2, { authorize: as(ALICE, 'cookie') });
  const s2 = (await handleDraftAcceptance(getReq({ type: 'post', slug: 'bowl' }), ON, c2)).body;
  await handleDraftAcceptance(postReq({ op: 'accept', type: 'post', slug: 'bowl', version: s2.version }), ON, c2);
  kv2.m.set(draftImageKey(ALICE, 'post:bowl', 'road.png'), JSON.stringify({ dataBase64: pngBase64(1700, 900) }));
  assert.equal((await handleDraftAcceptance(getReq({ type: 'post', slug: 'bowl' }), ON, deps(kv2))).body.state, 'changed');
});

test('POST: a draft that misses a condition cannot be accepted, and the refusal lists what is missing', async () => {
  const kv = seeded({ record: { frontmatter: { ...FM, excerpt: undefined } } });
  const cookie = deps(kv, { authorize: as(ALICE, 'cookie') });
  const { body: state } = await handleDraftAcceptance(getReq({ type: 'post', slug: 'bowl' }), ON, cookie);
  const r = await handleDraftAcceptance(postReq({ op: 'accept', type: 'post', slug: 'bowl', version: state.version }), ON, cookie);
  assert.equal(r.status, 422);
  assert.equal(r.body.error, 'conditions_unmet');
  assert.match(r.body.conditions.find((c) => c.id === 'basics').detail, /an excerpt/);
  const noImage = seeded({ images: { 'cover.png': IMAGES['cover.png'] } });
  const st = (await handleDraftAcceptance(getReq({ type: 'post', slug: 'bowl' }), ON, deps(noImage))).body;
  assert.equal(st.conditions.find((c) => c.id === 'images').ok, false, 'an image the body uses must be attached');
});

test('POST: another member cannot see or accept Alice\'s draft', async () => {
  const kv = seeded();
  const bob = deps(kv, { authorize: as('7', 'cookie') });
  const r = await handleDraftAcceptance(postReq({ op: 'accept', type: 'post', slug: 'bowl', version: 'x' }), ON, bob);
  assert.equal(r.status, 404);
  assert.equal((await handleDraftAcceptance(getReq({ type: 'post', slug: 'bowl' }), ON, bob)).status, 404);
});

test('network content: either superadmin accepts it; a member cannot reach it', async () => {
  const net = 'members/gbtilabs/posts/bowl/index.md';
  const kv = seeded({ owner: NETWORK, path: net });
  const sa = deps(kv, { authorize: as(ALICE, 'cookie'), roleOf: role('superadmin') });
  const { body: state } = await handleDraftAcceptance(getReq({ type: 'post', slug: 'bowl', path: net }), ON, sa);
  assert.equal(state.canAccept, true, JSON.stringify(state));
  const ok = await handleDraftAcceptance(postReq({ op: 'accept', type: 'post', slug: 'bowl', path: net, version: state.version }), ON, sa);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.ok(kv.m.has(ACCEPTANCE_KEY(NETWORK, 'post', 'bowl')), 'recorded under the network account');
  const member = deps(kv, { authorize: as(ALICE, 'cookie'), roleOf: role('member') });
  assert.equal((await handleDraftAcceptance(getReq({ type: 'post', slug: 'bowl', path: net }), ON, member)).status, 404);
});

test('withdraw removes an acceptance; erasure removes every acceptance a member holds', async () => {
  const kv = seeded();
  const cookie = deps(kv, { authorize: as(ALICE, 'cookie') });
  const { body: state } = await handleDraftAcceptance(getReq({ type: 'post', slug: 'bowl' }), ON, cookie);
  await handleDraftAcceptance(postReq({ op: 'accept', type: 'post', slug: 'bowl', version: state.version }), ON, cookie);
  const w = await handleDraftAcceptance(postReq({ op: 'withdraw', type: 'post', slug: 'bowl' }), ON, cookie);
  assert.equal(w.body.state, 'awaiting');
  kv.m.set(ACCEPTANCE_KEY(ALICE, 'post', 'a'), '{}');
  kv.m.set(ACCEPTANCE_KEY(ALICE, 'prompt', 'b'), '{}');
  kv.m.set(ACCEPTANCE_KEY('7', 'post', 'c'), '{}');
  assert.deepEqual(await eraseMemberAcceptances({}, ALICE, { kv }), { ok: true, deleted: 2 });
  assert.ok(kv.m.has(ACCEPTANCE_KEY('7', 'post', 'c')), 'another member keeps theirs');
});

// ---- the publish gate ---------------------------------------------------------------------------------------------

/** The file set publish() sends for Alice's draft: the article file and its two staged images. */
function publishFiles({ body = BODY, fm = {}, images = IMAGES } = {}) {
  const built = buildContentFile({ type: 'post', username: 'alice', input: { ...FM, ...fm, publishedAt: '2026-12-17T01:00:00.000Z', status: 'published' }, body });
  return [{ path: built.path, content: built.markdown }, ...Object.entries(images).map(([n, b]) => ({ path: `members/alice/posts/bowl/images/${n}`, contentBase64: b }))];
}
const ACC = { type: 'post', slug: 'bowl', store: 'kv', path: PATH };
const gate = (kv, payload, env = ON) => checkPublishAcceptance({ payload, env, kv, githubId: ALICE, folder: 'alice', allowAnyFolder: false, roleOf: role('member'), instToken: null, fetchImpl: async () => ({ ok: false, status: 500 }) });
async function accepted(kv = seeded()) {
  const cookie = deps(kv, { authorize: as(ALICE, 'cookie') });
  const { body: state } = await handleDraftAcceptance(getReq({ type: 'post', slug: 'bowl' }), ON, cookie);
  const r = await handleDraftAcceptance(postReq({ op: 'accept', type: 'post', slug: 'bowl', version: state.version }), ON, cookie);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return kv;
}

test('gate: while acceptance is not required, every write passes as before', async () => {
  assert.deepEqual(await gate(seeded(), { files: publishFiles() }, {}), { ok: true });
});

test('gate: a publish that names no accepted draft is refused with the steps to follow', async () => {
  const r = await gate(seeded(), { files: publishFiles() });
  assert.equal(r.ok, false);
  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'acceptance_required');
  assert.match(r.body.message, /preview link/);
  const named = await gate(seeded(), { files: publishFiles(), acceptance: ACC });
  assert.equal(named.body.error, 'acceptance_required');
  assert.match(named.body.message, /has not accepted/);
  assert.equal(named.body.previewUrl, 'https://gbti.network/workbench/preview/?type=post&slug=bowl');
});

test('gate: the accepted draft publishes, and its acceptance is used up', async () => {
  const kv = await accepted();
  const r = await gate(kv, { files: publishFiles(), acceptance: ACC });
  assert.equal(r.ok, true, JSON.stringify(r.body));
  await r.consume();
  assert.equal(kv.m.has(ACCEPTANCE_KEY(ALICE, 'post', 'bowl')), false);
});

test('gate: a publish that differs from the accepted draft is refused, whatever differs', async () => {
  const kv = await accepted();
  const cases = {
    text: { files: publishFiles({ body: `${BODY}\n\nSlipped in.` }) },
    field: { files: publishFiles({ fm: { title: 'Another title' } }) },
    image: { files: [...publishFiles(), { path: 'members/alice/posts/bowl/images/extra.png', contentBase64: pngBase64(10, 10) }] },
    swapped: { files: publishFiles({ images: { 'cover.png': pngBase64(1700, 900), 'road.png': IMAGES['road.png'] } }) },
    note: { files: [...publishFiles(), { path: 'members/alice/comments/intro-bowl.md', content: serializeContentFile({ id: 'intro-bowl' }, 'A note nobody accepted.') }] },
  };
  for (const [what, payload] of Object.entries(cases)) {
    const r = await gate(kv, { ...payload, acceptance: ACC });
    assert.equal(r.ok, false, `a changed ${what} must be refused`);
    assert.equal(r.body.error, 'not_the_accepted_draft', `${what}: ${JSON.stringify(r.body)}`);
  }
});

test('gate: an edit to the draft after acceptance stops the old acceptance from publishing it', async () => {
  const kv = await accepted();
  const items = JSON.parse(kv.m.get(DRAFTS_KEY(ALICE))).items;
  items['post:bowl'].body = `${BODY}\n\nEdited.`;
  kv.m.set(DRAFTS_KEY(ALICE), JSON.stringify({ items }));
  const r = await gate(kv, { files: publishFiles({ body: `${BODY}\n\nEdited.` }), acceptance: ACC });
  assert.equal(r.ok, false, 'the old acceptance must not publish the edited draft');
  assert.equal(r.body.error, 'acceptance_required');
  assert.match(r.body.message, /changed after the author accepted/);
});

test('gate: unpublishing, shares and comments pass; images alone and two items at once do not', async () => {
  const kv = seeded();
  const live = serializeContentFile({ ...FM, status: 'draft' }, BODY);
  assert.equal((await gate(kv, { files: [{ path: PATH, content: live }] })).ok, true, 'a write that leaves the item a draft');
  assert.equal((await gate(kv, { files: [{ path: 'members/alice/shares/s1.md', content: '---\nid: s1\n---\nhi' }] })).ok, true);
  assert.equal((await gate(kv, { files: [{ path: 'members/alice/comments/c1.md', content: '---\nid: c1\n---\nhi' }] })).ok, true);
  assert.equal((await gate(kv, { files: [{ path: PATH, content: null }] })).ok, true, 'a delete');
  const imgs = await gate(kv, { files: [{ path: 'members/alice/posts/bowl/images/x.png', contentBase64: pngBase64(10, 10) }] });
  assert.equal(imgs.body.error, 'acceptance_required', 'a write into an item without its article file cannot show its status');
  const two = await gate(kv, { files: [...publishFiles(), { path: 'members/alice/posts/other/index.md', content: serializeContentFile({ title: 'O', status: 'published' }, 'x') }], acceptance: ACC });
  assert.equal(two.status, 400);
  assert.deepEqual(itemsPublishedBy([{ path: PATH, content: live }]).needsAcceptance, false);
});

test('gate: a draft committed to the site publishes by a status flip of exactly the accepted version', async () => {
  const raw = serializeContentFile({ ...FM, status: 'draft' }, BODY);
  const gh = async (url) => {
    const u = String(url);
    if (u.includes('/contents/house/members-index.yml')) return { ok: true, status: 200, json: async () => ({ content: Buffer.from('members:\n  "42": alice\n').toString('base64') }) };
    if (u.includes(`/contents/${PATH}?ref=main`)) return { ok: true, status: 200, json: async () => ({ content: Buffer.from(raw).toString('base64') }) };
    if (u.includes('/contents/members/alice/posts/bowl/images?ref=main')) return { ok: true, status: 200, json: async () => [{ type: 'file', name: 'cover.png', sha: 'b1' }, { type: 'file', name: 'road.png', sha: 'b2' }] };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const kv = kvFake();
  const cookie = { kv, authorize: as(ALICE, 'cookie'), roleOf: role('member'), getToken: async () => 'inst', fetchImpl: gh };
  const q = { type: 'post', slug: 'bowl', store: 'repo', path: PATH };
  const { body: state } = await handleDraftAcceptance(getReq(q), ON, cookie);
  assert.equal(state.conditionsMet, true, JSON.stringify(state.conditions));
  assert.equal(state.canAccept, true);
  // The preview page compares this with the file it rendered, which may come from an older commit than main.
  const { createHash } = await import('node:crypto');
  assert.equal(state.markdownSha, createHash('sha256').update(raw).digest('hex'), 'a committed review names the hash of the file it read');
  const ok = await handleDraftAcceptance(postReq({ op: 'accept', ...q, version: state.version }), ON, cookie);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const flip = flipContentStatus(raw, 'published').content;
  const repoGate = (files) => checkPublishAcceptance({ payload: { files, acceptance: q }, env: ON, kv, githubId: ALICE, folder: 'alice', roleOf: role('member'), instToken: 'inst', fetchImpl: gh });
  const pass = await repoGate([{ path: PATH, content: flip }]);
  assert.equal(pass.ok, true, JSON.stringify(pass.body));
  const more = await repoGate([{ path: PATH, content: flip.replace('The end.', 'A new end.') }]);
  assert.equal(more.body.error, 'not_the_accepted_draft');
  assert.equal(parseContentFile(flip).frontmatter.status, 'published');
  // sow-515: publish_draft's flip records the publication moment, and the gate still takes it as the accepted draft.
  const stamped = flipContentStatus(raw, 'published', { publishedAt: new Date().toISOString() }).content;
  const passStamped = await repoGate([{ path: PATH, content: stamped }]);
  assert.equal(passStamped.ok, true, JSON.stringify(passStamped.body));
  const old = flipContentStatus(raw, 'published', { publishedAt: '2020-01-01T00:00:00.000Z' }).content;
  assert.equal((await repoGate([{ path: PATH, content: old }])).body.error, 'not_the_accepted_draft', 'a backdated stamp is more than a status change');
});

test('erasure: the member erasure deletes the acceptance records under the same prefix the Worker writes', async () => {
  const { ACCEPTANCES_PREFIX, eraseAcceptances, planErasure } = await import('../scripts/lib/erase-member.mjs');
  const { acceptancePrefix, ACCEPTANCE_KEY } = await import('../workers/signup/membership-draft-acceptance.mjs');
  assert.equal(ACCEPTANCES_PREFIX('42'), acceptancePrefix('42'));
  assert.ok(ACCEPTANCE_KEY('42', 'post', 'bowl').startsWith(ACCEPTANCES_PREFIX('42')));
  assert.ok(planErasure({ githubId: '42' }).some((s) => s.step === 'acceptances'), 'the plan lists the step');
  const deleted = [];
  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    if ((init.method ?? 'GET') === 'DELETE') { deleted.push(decodeURIComponent(u.split('/values/')[1])); return { ok: true, status: 200, json: async () => ({ success: true }) }; }
    if (u.includes('/keys?')) {
      const prefix = new URL(u).searchParams.get('prefix');
      const all = ['acceptance:42:post:bowl', 'acceptance:42:project:tool', 'acceptance:420:post:other'];
      return { ok: true, status: 200, json: async () => ({ success: true, result: all.filter((k) => k.startsWith(prefix)).map((name) => ({ name })), result_info: { cursor: '' } }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const env = { CF_API_TOKEN: 't', CF_ACCOUNT_ID: 'a', CF_KV_NAMESPACE_ID: 'n' };
  const r = await eraseAcceptances({ githubId: '42', env, fetchImpl });
  assert.equal(r.available, true, JSON.stringify(r));
  assert.deepEqual(deleted.sort(), ['acceptance:42:post:bowl', 'acceptance:42:project:tool'], 'only member 42, never 420');
});
