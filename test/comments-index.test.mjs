// SOW-089: the comments index — the row builder, the ops fast path (index-first with the reader fallback,
// alias union, gate + echo composition), and the Worker trial carve-out for comment envelopes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toCommentIndexRow, isPublishedComment } from '../src/lib/comments-index.mjs';
import { listComments, _resetCommentsIndexCache } from '../client/src/operations.mjs';
import { membershipDecrypt } from '../workers/signup/membership-content.mjs';
import { encryptAsset, generateEpochKey } from '../client/src/crypto-assets.mjs';

test('toCommentIndexRow: public bodies ship; members rows withhold the body and carry the pointer', () => {
  const pub = toCommentIndexRow({ body: 'Hello thread', data: { id: 'c1', author: 'alice', targetType: 'prompt', targetSlug: 'x', createdAt: '2026-07-01', authorNote: false } });
  assert.equal(pub.body, 'Hello thread');
  assert.equal(pub.path, 'members/alice/comments/c1.md');
  assert.equal(pub.encryptedBody, null);
  const mem = toCommentIndexRow({ body: 'SECRET', data: { id: 'c2', author: 'bob', targetType: 'post', targetSlug: 'y', visibility: 'members', encryptedBody: 'members/bob/_enc/comment-c2-body.enc', createdAt: '2026-07-02' } });
  assert.equal(mem.body, '');
  assert.equal(mem.encryptedBody, 'members/bob/_enc/comment-c2-body.enc');
  const house = toCommentIndexRow({ body: 'Intro', data: { id: 'intro-x', author: 'gbti', targetType: 'prompt', targetSlug: 'x', authorNote: true, createdAt: '2026-07-01' } });
  assert.equal(house.path, 'house/comments/intro-x.md');
  assert.equal(house.authorNote, true);
  assert.equal(isPublishedComment({ data: {} }), true); // missing status = published
  assert.equal(isPublishedComment({ data: { status: 'draft' } }), false);
});

const INDEX = {
  items: [
    { id: 'c1', author: 'alice', targetType: 'prompt', targetSlug: 'new-name', visibility: 'public', createdAt: '2026-07-02T00:00:00Z', body: 'newer', path: 'members/alice/comments/c1.md' },
    { id: 'c0', author: 'bob', targetType: 'prompt', targetSlug: 'old-name', visibility: 'public', createdAt: '2026-07-01T00:00:00Z', body: 'older (pre-rename)', path: 'members/bob/comments/c0.md' },
    { id: 'c9', author: 'zed', targetType: 'post', targetSlug: 'new-name', visibility: 'public', createdAt: '2026-07-03T00:00:00Z', body: 'other type', path: 'members/zed/comments/c9.md' },
    { id: 'cm', author: 'mem', targetType: 'prompt', targetSlug: 'new-name', visibility: 'members', createdAt: '2026-07-04T00:00:00Z', body: '', encryptedBody: 'members/mem/_enc/comment-cm-body.enc', path: 'members/mem/comments/cm.md' },
  ],
};

function ctxFor({ fetchImpl, membership = 'paid', walk = null } = {}) {
  return {
    identity: () => ({ username: 'alice' }),
    membership: async () => membership,
    fetch: fetchImpl,
    store: { get: () => null }, // no token -> the echo merge short-circuits
    reader: walk ? { listComments: walk } : {},
  };
}

test('listComments consumes the index: type + alias union, oldest-first, member gating by tier', async () => {
  _resetCommentsIndexCache();
  const fetchImpl = async () => ({ ok: true, json: async () => INDEX });
  const r = await listComments(ctxFor({ fetchImpl }), { targetType: 'prompt', targetSlug: 'new-name', aliases: ['old-name'] });
  assert.deepEqual(r.items.map((c) => c.id), ['c0', 'c1', 'cm']); // oldest first, alias row included, post row excluded
  _resetCommentsIndexCache();
  const free = await listComments(ctxFor({ fetchImpl, membership: 'none' }), { targetType: 'prompt', targetSlug: 'new-name', aliases: ['old-name'] });
  assert.deepEqual(free.items.map((c) => c.id), ['c0', 'c1']); // members stub gated for non-members
});

test('listShareComments rides the same index fast path (SOW-089 parity for share threads)', async () => {
  _resetCommentsIndexCache();
  const { listShareComments } = await import('../client/src/operations.mjs');
  const idx = { items: [{ id: 's1', author: 'alice', targetType: 'share', targetSlug: 'alice/20260701-x', visibility: 'public', createdAt: '2026-07-01T00:00:00Z', body: 'share reply', path: 'members/alice/comments/s1.md' }] };
  const r = await listShareComments(ctxFor({ fetchImpl: async () => ({ ok: true, json: async () => idx }) }), { targetSlug: 'alice/20260701-x' });
  assert.deepEqual(r.items.map((c) => c.id), ['s1']);
  _resetCommentsIndexCache();
});

test('listComments falls back to the reader walk when the index fetch fails', async () => {
  _resetCommentsIndexCache();
  const walk = async () => [{ id: 'w1', author: 'alice', targetType: 'prompt', targetSlug: 'x', visibility: 'public', createdAt: '2026-07-01T00:00:00Z', body: 'walked' }];
  const r = await listComments(ctxFor({ fetchImpl: async () => ({ ok: false, status: 500 }), walk }), { targetType: 'prompt', targetSlug: 'x' });
  assert.deepEqual(r.items.map((c) => c.id), ['w1']);
  _resetCommentsIndexCache();
});

// ---- the Worker rule: comments, shares and content all open for a member and for nobody else (sow-510 dropped the trial).
// The worker-membership-content harness pattern: inject fetchUser; REAL envelopes prove full decrypt.
const KEY = generateEpochKey();
const freshMirror = (over = {}) => ({ generatedAt: new Date().toISOString(), roles: {}, bans: over.bans ?? { bans: [] }, grandfathered: { grandfathered: [{ github_id: '1' }] } });
const ENV = (mirror = freshMirror()) => ({ MEMBER_CONTENT_KEY: KEY, MEMBER_CONTENT_KID: '1', SIGNUP_KV: { get: async (k) => (k === 'overrides:mirror' ? mirror : null) } });
const as = (githubId) => ({ fetchUser: async () => ({ githubId, githubLogin: 'u' + githubId }) });
const POST = (body) => new Request('https://signup.gbti.network/membership/decrypt', { method: 'POST', headers: { Authorization: 'Bearer g' }, body: JSON.stringify(body) });

test('decrypt: a member opens comments, shares and content; anybody else opens none of them', async () => {
  const envs = {};
  for (const [name, assetId] of [['comment', 'comment:c1:body'], ['share', 'share:s1:body'], ['content', 'prompt:x:body']]) {
    envs[name] = await encryptAsset({ plaintext: name, key: KEY, assetId, kid: '1' });
    const r = await membershipDecrypt(POST(envs[name]), ENV(), as('1'));
    assert.equal(r.status, 200, name);
    assert.equal(r.body.text, name);
    assert.equal((await membershipDecrypt(POST(envs[name]), ENV(), as('9'))).status, 403, name);
  }
  const banned = ENV(freshMirror({ bans: { bans: [{ github_id: '1' }] } }));
  assert.equal((await membershipDecrypt(POST(envs.comment), banned, as('1'))).status, 403, 'a ban locks comments too');
  // an envelope relabelled as something else fails its integrity check
  assert.equal((await membershipDecrypt(POST({ ...envs.content, aad: 'comment:x:body' }), ENV(), as('1'))).status, 422);
});
