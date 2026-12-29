// SOW-011: the signup Worker's /membership/status oracle. Verifies the bearer GitHub token is required and
// verified, and the answer comes from the member list. Injected fetchUser + KV: no network, no secrets. sow-510: no Stripe key
// and no Stripe client anywhere here, because nothing bought is a membership.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { membershipStatus } from '../workers/signup/membership-status.mjs';
import { signSession } from '../workers/signup/session.mjs'; // sow-158 Phase 1b: mint a website session cookie
import { OVERRIDES_KV_KEY } from '../workers/signup/membership-content.mjs'; // sow-185: the overrides-mirror KV key

const req = (auth) => new Request('https://signup.gbti.network/membership/status', { headers: auth ? { Authorization: auth } : {} });
const ENV = {};

test('requires a bearer token', async () => {
  assert.equal((await membershipStatus(req(null), ENV)).status, 401);
  assert.equal((await membershipStatus(req('Basic xyz'), ENV)).status, 401);
});

test('401 when the GitHub token cannot be verified', async () => {
  const r = await membershipStatus(req('Bearer bad'), ENV, { fetchUser: async () => { throw new Error('401'); } });
  assert.equal(r.status, 401);
  assert.equal(r.body.error, 'unauthorized');
});

const who = (githubId, githubLogin = 'alice') => async () => ({ githubId, githubLogin });

test('verifies the token -> github_id and returns the whole answer for a member', async () => {
  const env = { SIGNUP_KV: { get: async (k) => (k === OVERRIDES_KV_KEY ? freshMirror({ grandfathered: [{ github_id: '1' }] }) : null) } };
  const r = await membershipStatus(req('Bearer good'), env, { fetchUser: who('1'), now: NOW });
  assert.equal(r.status, 200);
  // sow-428: `folder` is the member's GBTI name. With no members index reachable here it falls back to the login.
  assert.deepEqual(r.body, { ok: true, github_id: '1', login: 'alice', folder: 'alice', status: 'paid', effectiveStatus: 'paid', role: 'member', canCurate: false, paidTier: 'member' });
});

test('sow-158: folds staff into effectiveStatus + returns the role (a superadmin on no member list reads as paid)', async () => {
  const now = new Date('2026-06-18T00:00:00Z');
  const mirror = {
    generatedAt: new Date(now.getTime() - 60_000).toISOString(),
    bans: { bans: [] },
    roles: { superadmins: [{ github_id: '5' }], admins: [], moderators: [], newsEditors: [] },
    grandfathered: { grandfathered: [] },
  };
  const env = { SIGNUP_KV: { get: async () => mirror } };
  const r = await membershipStatus(req('Bearer good'), env, {
    fetchUser: async () => ({ githubId: '5', githubLogin: 'sam' }),
    now,
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'paid', 'the older field repeats the answer, for clients that still read it');
  assert.equal(r.body.effectiveStatus, 'paid', 'staff are members');
  assert.equal(r.body.role, 'superadmin', 'the resolved role lets the site reveal Admin tools on the cookie session');
  assert.equal(r.body.paidTier, 'creator', 'sow-185: staff resolves to the creator tier (resolveEffectiveTier staff -> creator)');
});

test('SOW-046 C: canCurate is true for a roles.yml curator (read from the fresh KV overrides mirror)', async () => {
  const now = new Date('2026-06-18T00:00:00Z');
  const mirror = {
    generatedAt: new Date(now.getTime() - 60_000).toISOString(),
    roles: { superadmins: [], admins: [], moderators: [], newsEditors: [{ github_id: '7' }] },
  };
  const env = { SIGNUP_KV: { get: async () => mirror } };
  // a curator
  const r = await membershipStatus(req('Bearer good'), env, {
    fetchUser: async () => ({ githubId: '7', githubLogin: 'cara' }),
    now,
  });
  assert.equal(r.body.canCurate, true);
  // a plain member with the same fresh mirror is not a curator
  const r2 = await membershipStatus(req('Bearer good'), env, {
    fetchUser: async () => ({ githubId: '9', githubLogin: 'dan' }),
    now,
  });
  assert.equal(r2.body.canCurate, false);
});

test('somebody on no list is none; with no list to read the answer is unknown, never none', async () => {
  const listed = { SIGNUP_KV: { get: async (k) => (k === OVERRIDES_KV_KEY ? freshMirror() : null) } };
  assert.equal((await membershipStatus(req('Bearer good'), listed, { fetchUser: who('2', 'bob'), now: NOW })).body.effectiveStatus, 'none');
  for (const env of [ENV, { SIGNUP_KV: { get: async () => { throw new Error('kv down'); } } }]) {
    const r = await membershipStatus(req('Bearer good'), env, { fetchUser: who('2', 'bob'), now: NOW });
    assert.equal(r.status, 200);
    assert.equal(r.body.effectiveStatus, 'unknown');
    assert.equal(r.body.paidTier, 'none');
  }
});

test('sow-158 Phase 1b: accepts the website session cookie and makes NO GitHub /user call', async () => {
  const SESSION_SECRET = 'status-cookie-secret';
  const session = await signSession({ githubId: '1', githubLogin: 'alice' }, SESSION_SECRET);
  const reqCookie = new Request('https://signup.gbti.network/membership/status', { headers: { Cookie: 'gbti_session=' + session } });
  const r = await membershipStatus(reqCookie, { SESSION_SECRET, SIGNUP_KV: { get: async (k) => (k === OVERRIDES_KV_KEY ? freshMirror({ grandfathered: [{ github_id: '1' }] }) : null) } }, {
    now: NOW,
    fetchUser: async () => { throw new Error('the cookie path must not call GitHub /user'); }, // proves no round-trip
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.github_id, '1');
  assert.equal(r.body.status, 'paid');
});

test('sow-158 Phase 1b: an unsigned/absent cookie and no bearer fails closed (401)', async () => {
  const r = await membershipStatus(req(null), { SESSION_SECRET: 'x' });
  assert.equal(r.status, 401);
});

// sow-185: the paidTier matrix. The oracle must resolve the SAME tier the gate (authorizeCreator / resolveEffective)
// would, from resolveEffectiveTier, and FAIL CLOSED to 'none'.
const NOW = new Date('2026-08-08T00:00:00Z');
const freshMirror = (o = {}) => ({
  generatedAt: new Date(NOW.getTime() - 60_000).toISOString(),
  bans: { bans: o.bans ?? [] },
  roles: { superadmins: o.superadmins ?? [], admins: [], moderators: [], newsEditors: [] },
  grandfathered: { grandfathered: o.grandfathered ?? [] },
});
const kvOf = (mirror, coupon = null) => ({ get: async (k) => (k === OVERRIDES_KV_KEY ? mirror : coupon) });
const tierOf = async ({ mirror = freshMirror(), coupon = null, id = '1' } = {}) => {
  const r = await membershipStatus(req('Bearer good'), { SIGNUP_KV: kvOf(mirror, coupon) }, {
    fetchUser: async () => ({ githubId: id, githubLogin: 'alice' }),
    now: NOW,
  });
  return r.body.paidTier;
};

test('paidTier: a non-paid member (fresh list, not on it) resolves to none', async () => {
  assert.equal(await tierOf(), 'none');
});
test('paidTier: a grandfather grant confers member by default (owner Q15 flip); an explicit tier is honored', async () => {
  assert.equal(await tierOf({ mirror: freshMirror({ grandfathered: [{ github_id: '1' }] }) }), 'member'); // tierless -> member (the flip; the 15 co-op comps)
  assert.equal(await tierOf({ mirror: freshMirror({ grandfathered: [{ github_id: '1', tier: 'creator' }] }) }), 'creator'); // the escape hatch: an explicit creator keeps full access
  assert.equal(await tierOf({ mirror: freshMirror({ grandfathered: [{ github_id: '1', tier: 'member' }] }) }), 'member');
});
test('paidTier: a fresh TIERLESS coupon grant confers MEMBER (ruling 2026-08-24)', async () => {
  // Was 'creator'. The owner ruled coupons offer membership only, and grantTier() now defaults a tierless
  // record to member, the same default house/coupons.yml and house/grandfathered.yml already carried.
  //
  // This is the ORACLE the UI renders from, and the gate above is what the server enforces. They read the
  // same grantTier() so they cannot drift; a disagreement between them shows a member a perk that is then
  // denied, which is worse than either answer alone.
  const coupon = { until: new Date(NOW.getTime() + 86_400_000).toISOString() };
  assert.equal(await tierOf({ coupon }), 'member');
});
test('paidTier: a MEMBER-tier coupon grant confers member, not creator (sow-142; LINKEDINCONNECT is member)', async () => {
  const coupon = { until: new Date(NOW.getTime() + 86_400_000).toISOString(), tier: 'member' };
  assert.equal(await tierOf({ coupon }), 'member');
});
test('paidTier: a BAN outranks everything -> none, even a place on the list or a grant of their own', async () => {
  assert.equal(await tierOf({ mirror: freshMirror({ bans: [{ github_id: '1' }], grandfathered: [{ github_id: '1', tier: 'creator' }] }) }), 'none');
  const coupon = { until: new Date(NOW.getTime() + 86_400_000).toISOString() };
  assert.equal(await tierOf({ mirror: freshMirror({ bans: [{ github_id: '1' }] }), coupon }), 'none');
});
test('paidTier: fails closed to none when the mirror is STALE (the gate denies creator then too)', async () => {
  const stale = freshMirror({ grandfathered: [{ github_id: '1', tier: 'creator' }] }); stale.generatedAt = new Date(NOW.getTime() - 1000 * 60 * 60 * 72).toISOString();
  assert.equal(await tierOf({ mirror: stale }), 'none');
});
