// sow-231 Phase 2: redeeming an ISSUED INVITE, not just a campaign code.
//
// Each test here pins one of the five traps identified in planning. They are not general coverage of
// redemption (test/worker-coupons.test.mjs has that); they are the specific ways this feature goes wrong,
// written down so a later refactor that reintroduces one fails loudly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveRedeemable, redeemCoupon, couponGrantKey, couponRedemptionCheck, COUPON_REFUSAL } from '../workers/signup/coupons.mjs';
import { newInvite, inviteKey, inviteState } from '../membership/invites.mjs';
import { redemptionKey, redemptionCountKey, COUPONS_MIRROR_KEY } from '../membership/coupons.mjs';
import { runSignup } from '../workers/signup/signup.mjs';
import { yearStateFor, CLAIM_STATE } from '../membership/prepared-listings.mjs';

const NOW = new Date('2026-08-16T12:00:00.000Z');

/** KV double. Coupon config is seeded as the mirror the Worker actually reads. */
function fakeKv({ coupons = [], invites = [], extra = {} } = {}) {
  const store = new Map(Object.entries(extra));
  store.set(COUPONS_MIRROR_KEY, JSON.stringify({ generatedAt: NOW.toISOString(), coupons }));
  for (const inv of invites) store.set(inviteKey(inv.code), JSON.stringify(inv));
  return {
    store,
    async get(key, type) {
      const v = store.get(key);
      if (v === undefined) return null;
      return type === 'json' || type?.type === 'json' ? JSON.parse(v) : v;
    },
    async put(key, value) { store.set(key, value); },
    async delete(key) { store.delete(key); },
  };
}

const CAMPAIGN = { code: 'CODEABLEYEAR', freeDays: 365, active: true, tier: 'creator', maxRedemptions: null, expiresAt: null };
const invite = (over = {}) => ({ ...newInvite({ campaign: 'CODEABLEYEAR', code: 'CODEABLE7F3Q', now: NOW }), ...over });

// ---------------------------------------------------------------------------
// TRAP 1: a retired campaign must not void invites already sent
// ---------------------------------------------------------------------------

test('an invitation is accepted whatever has happened to its campaign: off, deleted, or a registry nobody can read', async () => {
  // A campaign is a label (sow-510). The invitation was issued to a person, and nothing about a label may void a link that
  // is already in somebody's inbox.
  for (const [why, coupons] of [['off', [{ ...CAMPAIGN, active: false }]], ['deleted', []], ['unreadable', null]]) {
    const kv = fakeKv({ coupons: coupons ?? [], invites: [invite()] });
    if (coupons === null) kv.store.set(COUPONS_MIRROR_KEY, 'null');
    assert.equal((await resolveRedeemable(kv, 'CODEABLE7F3Q', NOW))?.code, 'CODEABLE7F3Q', why);
    const out = await redeemCoupon({ kv, code: 'CODEABLE7F3Q', githubId: '5', now: NOW });
    assert.equal(out.life, true, why);
    assert.equal(out.tier, why === 'off' ? 'creator' : undefined, why);
  }
});

test('the shared campaign code is refused, on or off', async () => {
  for (const active of [true, false]) {
    const kv = fakeKv({ coupons: [{ ...CAMPAIGN, active }], invites: [invite()] });
    assert.equal(await resolveRedeemable(kv, 'CODEABLEYEAR', NOW), null);
  }
});

test('a revoked, expired or already-redeemed invite resolves to nothing', async () => {
  const cases = [
    ['revoked', invite({ revokedAt: NOW.toISOString(), revokedBy: '1' })],
    ['expired', invite({ expiresAt: '2026-01-01T00:00:00.000Z' })],
    ['redeemed', invite({ redeemedAt: NOW.toISOString(), redeemedBy: '999' })],
  ];
  for (const [label, inv] of cases) {
    const kv = fakeKv({ coupons: [CAMPAIGN], invites: [inv] });
    assert.equal(await resolveRedeemable(kv, inv.code, NOW), null, `${label} must not resolve`);
  }
});

// ---------------------------------------------------------------------------
// TRAP 2: never burn an invite when no grant was written
// ---------------------------------------------------------------------------

test('a member who ALREADY holds a grant does not burn the invite', async () => {
  // The realistic loss. A member clicks an invite link. They are a member already, so it must NOT be spent for nothing.
  const existing = { code: 'OTHER', until: '2027-01-01T00:00:00.000Z' };
  const kv = fakeKv({
    coupons: [CAMPAIGN], invites: [invite()],
    extra: { [couponGrantKey('12345')]: JSON.stringify(existing) },
  });
  const out = await redeemCoupon({ kv, code: 'CODEABLE7F3Q', githubId: '12345', now: NOW });
  assert.equal(out.already, true, 'the existing grant is returned');
  const after = JSON.parse(kv.store.get(inviteKey('CODEABLE7F3Q')));
  assert.equal(after.redeemedBy, null, 'the invite is untouched');
  assert.equal(inviteState(after, NOW), 'issued');
});

test('the signup chain redeeming TWICE marks the invite once and keeps the same grant', async () => {
  // runSignup calls redeemCoupon on the GitHub hop and again on the deferred Discord link.
  const kv = fakeKv({ coupons: [CAMPAIGN], invites: [invite()] });
  const first = await redeemCoupon({ kv, code: 'CODEABLE7F3Q', githubId: '12345', login: 'octocat', now: NOW });
  const second = await redeemCoupon({ kv, code: 'CODEABLE7F3Q', githubId: '12345', login: 'octocat', now: NOW });
  assert.equal(first.already, false);
  assert.equal(second.already, true);
  assert.equal(Number(kv.store.get(redemptionCountKey('CODEABLEYEAR'))), 1, 'counted once, not twice');
  const after = JSON.parse(kv.store.get(inviteKey('CODEABLE7F3Q')));
  assert.equal(after.redeemedBy, '12345');
});

// ---------------------------------------------------------------------------
// TRAP 4: the record carries the campaign so the fold can resolve a tier
// ---------------------------------------------------------------------------

test('the redemption record keys on the INVITE code and also names its campaign', async () => {
  const kv = fakeKv({ coupons: [CAMPAIGN], invites: [invite()] });
  const out = await redeemCoupon({ kv, code: 'CODEABLE7F3Q', githubId: '12345', now: NOW });
  assert.equal(out.code, 'CODEABLE7F3Q', 'provenance: the roster joins on the code actually used');
  assert.equal(out.campaign, 'CODEABLEYEAR', 'the fold needs a registry key it can resolve');
  assert.equal(out.tier, 'creator');
  assert.ok(kv.store.has(redemptionKey('CODEABLE7F3Q', '12345')), 'the per-member record uses the invite code');
});

// ---------------------------------------------------------------------------------------------------------------
// TRAP 5 (sow-427): a BOUND invite grants nothing to any other account, and stays unused for the right one
// ---------------------------------------------------------------------------------------------------------------
// Owner decision 3: "A different account signs in on a tied invitation: refuse BOTH the year and the listing. They
// end up with a plain free account and nothing more; the invitation stays unused so the right person can still
// claim both." redeemCoupon is the first point an account number exists, so the refusal lives there, and it must
// look exactly like the other early returns: nothing written, the link untouched.

const bound = (over = {}) => invite({ listingId: 'ABCDEFGHJKMNPQRS', boundGithubId: '4242', boundLogin: 'sam-dev', ...over });
const grantOrRedemptionKeys = (kv) => [...kv.store.keys()].filter((k) => k.startsWith('coupon-grant:') || k.startsWith('redemption:') || k.startsWith('redemptions:'));

test('TRAP 5: a bound invite and a DIFFERENT account: no grant, nothing written, the invite stays issued', async () => {
  const kv = fakeKv({ coupons: [CAMPAIGN], invites: [bound()] });
  const out = await redeemCoupon({ kv, code: 'CODEABLE7F3Q', githubId: '9999', login: 'someone-else', now: NOW });
  assert.equal(out, null, 'no year for the wrong account');
  const after = JSON.parse(kv.store.get(inviteKey('CODEABLE7F3Q')));
  assert.equal(after.redeemedBy, null, 'the link is not burned');
  assert.equal(inviteState(after, NOW), 'issued', 'the right person can still redeem it');
  assert.deepEqual(grantOrRedemptionKeys(kv), [], 'no coupon-grant:, redemption: or counter key was written');
});

test('TRAP 5: the same bound invite and the RIGHT account: they become a member and the invite is marked', async () => {
  const kv = fakeKv({ coupons: [CAMPAIGN], invites: [bound()] });
  // The wrong account first, then the right one: the refusal must not have spent anything the right one needs.
  assert.equal(await redeemCoupon({ kv, code: 'CODEABLE7F3Q', githubId: '9999', now: NOW }), null);
  const out = await redeemCoupon({ kv, code: 'CODEABLE7F3Q', githubId: '4242', login: 'sam-dev', now: NOW });
  assert.ok(out, 'the tied account gets its year');
  assert.equal(out.already, false);
  assert.ok(kv.store.has(couponGrantKey('4242')));
  const after = JSON.parse(kv.store.get(inviteKey('CODEABLE7F3Q')));
  assert.equal(after.redeemedBy, '4242');
});

test('TRAP 5: an UNBOUND prepared invite is first-come, exactly as sow-231 ruled', async () => {
  const kv = fakeKv({ coupons: [CAMPAIGN], invites: [invite({ listingId: 'ABCDEFGHJKMNPQRS' })] });
  const out = await redeemCoupon({ kv, code: 'CODEABLE7F3Q', githubId: '9999', now: NOW });
  assert.ok(out, 'whoever holds the link redeems it');
  assert.equal(JSON.parse(kv.store.get(inviteKey('CODEABLE7F3Q'))).redeemedBy, '9999');
});

test('TRAP 5: a refused bound invite leaves no copy of its code on the wrong account\'s customer record', async () => {
  const kv = fakeKv({ coupons: [CAMPAIGN], invites: [bound()] });
  const created = [];
  const stripe = {
    async searchCustomerByGithubId() { return null; },
    async createCustomer(body) { created.push(body); return { id: 'cus_x' }; },
    async updateCustomer() { throw new Error('create path only'); },
  };
  const out = await runSignup({
    identity: { githubId: '9999', githubLogin: 'someone-else', discordUserId: null, email: null, discordAccessToken: null },
    stripe, discord: { async addGuildMember() {}, async addRole() {} }, kv, config: {},
    refCode: '', via: '', touchSession: '', coupon: 'CODEABLE7F3Q', now: NOW,
  });
  assert.equal(out.couponApplied, false, 'a plain free signup');
  assert.equal(created[0].metadata.coupon, undefined, 'the bearer code is not recorded against the wrong account');
});

test('TRAP 5: a claim-pending or claimed invite resolves to nothing, so the next link holder gets no year', async () => {
  const at = NOW.toISOString();
  for (const inv of [invite({ claimPendingAt: at, claimPendingBy: '42' }), invite({ claimedAt: at, claimedBy: '42' })]) {
    const kv = fakeKv({ coupons: [CAMPAIGN], invites: [inv] });
    assert.equal(await resolveRedeemable(kv, 'CODEABLE7F3Q', NOW), null);
    assert.equal(await redeemCoupon({ kv, code: 'CODEABLE7F3Q', githubId: '77', now: NOW }), null);
  }
});

// ---------------------------------------------------------------------------------------------------------------
// sow-427 amendment 6: the claim page decides from the SAME reasons redeemCoupon refuses on
// ---------------------------------------------------------------------------------------------------------------
// The loop this closes: the claim page says "sign in to redeem your free year", the person signs in, redeemCoupon
// refuses for a reason the page did not know about, and they land back on the same offer. So every early return is
// named once (couponRefusalReason), redeemCoupon decides through it, and each one is pinned here against BOTH.

async function reasonAndRedeem(kv, githubId = '4242', { code = 'CODEABLE7F3Q' } = {}) {
  const check = await couponRedemptionCheck({ kv, code, githubId, now: NOW });
  const out = await redeemCoupon({ kv, code, githubId, now: NOW });
  return { reason: check.reason, out };
}

test('amendment 6: a grantable invite has NO refusal reason, and redeemCoupon grants', async () => {
  const { reason, out } = await reasonAndRedeem(fakeKv({ coupons: [CAMPAIGN], invites: [invite()] }));
  assert.equal(reason, null);
  assert.ok(out && out.already === false);
});

test('amendment 6: a live grant refuses as grant_active, and the record comes back unchanged with the invite untouched', async () => {
  for (const held of [{ code: 'OTHER', life: true }, { code: 'OTHER', until: '2027-01-01T00:00:00.000Z' }]) {
    const kv = fakeKv({ coupons: [CAMPAIGN], invites: [invite()], extra: { [couponGrantKey('4242')]: JSON.stringify(held) } });
    const { reason, out } = await reasonAndRedeem(kv);
    assert.equal(reason, COUPON_REFUSAL.grantActive);
    assert.deepEqual(out, { ...held, already: true });
    assert.equal(JSON.parse(kv.store.get(inviteKey('CODEABLE7F3Q'))).redeemedBy, null);
  }
});

test('amendment 6: a shared code refuses as not_redeemable', async () => {
  const { reason, out } = await reasonAndRedeem(fakeKv({ coupons: [CAMPAIGN] }), '4242', { code: 'CODEABLEYEAR' });
  assert.equal(reason, COUPON_REFUSAL.notRedeemable);
  assert.equal(out, null);
});

test('amendment 6: a bound invite and another account refuses as bound_elsewhere', async () => {
  const { reason, out } = await reasonAndRedeem(fakeKv({ coupons: [CAMPAIGN], invites: [bound()] }), '9999');
  assert.equal(reason, COUPON_REFUSAL.boundElsewhere);
  assert.equal(out, null);
});

test('amendment 6: an unreadable store refuses as unreadable, never as grantable', async () => {
  const kv = { async get() { throw new Error('kv down'); }, async put() {}, async delete() {} };
  const { reason, out } = await reasonAndRedeem(kv);
  assert.equal(reason, COUPON_REFUSAL.unreadable);
  assert.equal(out, null);
  // The invitation alone failing to read is the same answer: "not redeemable" would say the link had closed.
  const half = { ...kv, async get(k) { if (k.startsWith('invite:')) throw new Error('kv down'); return null; } };
  assert.equal((await reasonAndRedeem(half)).reason, COUPON_REFUSAL.unreadable);
});

test('amendment 6: every refusal reason maps to a claim state, and only a grantable issued invite offers redeem', () => {
  assert.equal(yearStateFor(null, 'issued'), CLAIM_STATE.redeem);
  assert.equal(yearStateFor(null, 'redeemed'), CLAIM_STATE.year_unavailable, 'redeem is offered only while the link is unused');
  assert.equal(yearStateFor(undefined, 'issued'), CLAIM_STATE.year_unavailable, 'nobody asked is not the same as grantable');
  for (const reason of Object.values(COUPON_REFUSAL)) assert.equal(yearStateFor(reason, 'issued'), CLAIM_STATE.year_unavailable, `${reason} is never redeem`);
});

// ---------------------------------------------------------------------------------------------------------------
// TRAP 6 (sow-427): a MEMBER, or a banned account, never uses up an invitation
// ---------------------------------------------------------------------------------------------------------------
// The claim page's sign-in always carries the code, because a signed-out visitor could be anyone. A member who opens the
// link signed out (a fresh browser, a phone) must not have it redeemed: the link would be spent on somebody it changes
// nothing for, and the owner told of a member who already was one. The claim then runs on the unused invitation.

const OVERRIDES = 'overrides:mirror';
const mirror = (over = {}) => JSON.stringify({
  generatedAt: NOW.toISOString(), roles: { superadmins: [], admins: [], moderators: [] },
  bans: { bans: [] }, grandfathered: { grandfathered: [] }, ...over,
});
const customer = (subs) => ({ id: 'cus_1', metadata: { github_id: '5555' }, ...(subs ? { subscriptions: { data: subs } } : {}) });

async function signInWithCode(kv, existing, code = 'CODEABLE7F3Q') {
  const stripe = {
    async searchCustomerByGithubId() { return existing; },
    async createCustomer() { return { id: 'cus_new' }; },
    async updateCustomer() { return {}; },
  };
  return runSignup({
    identity: { githubId: '5555', githubLogin: 'holder', discordUserId: null, email: null, discordAccessToken: null },
    stripe, discord: {}, kv, config: {}, refCode: '', via: '', touchSession: '', coupon: code, now: NOW,
  });
}

test('TRAP 6: a member, staff or a banned account leaves both kinds of invitation unused', async () => {
  const who = {
    member: { grandfathered: { grandfathered: [{ github_id: '5555', reason: 'founding member' }] } },
    staff: { roles: { superadmins: ['5555'], admins: [], moderators: [] } },
    banned: { bans: { bans: [{ github_id: '5555' }] } },
  };
  for (const [name, over] of Object.entries(who)) {
    for (const inv of [invite({ listingId: 'ABCDEFGHJKMNPQRS' }), invite()]) {
      const kv = fakeKv({ coupons: [CAMPAIGN], invites: [inv], extra: { [OVERRIDES]: mirror(over) } });
      const out = await signInWithCode(kv, customer());
      assert.equal(out.couponApplied, false, name);
      assert.equal(out.couponRedeemed, null, `${name}: no owner notice and no nudge`);
      assert.deepEqual(grantOrRedemptionKeys(kv), [], name);
      assert.equal(inviteState(JSON.parse(kv.store.get(inviteKey('CODEABLE7F3Q'))), NOW), 'issued', name);
    }
  }
});

test('TRAP 6: a free account becomes a member, and so does one with a live subscription: paying is not membership', async () => {
  for (const existing of [customer(), customer([{ status: 'active' }])]) {
    const kv = fakeKv({ coupons: [CAMPAIGN], invites: [invite({ listingId: 'ABCDEFGHJKMNPQRS' })], extra: { [OVERRIDES]: mirror() } });
    const out = await signInWithCode(kv, existing);
    assert.equal(out.couponApplied, true);
    assert.equal(JSON.parse(kv.store.get(couponGrantKey('5555'))).life, true);
    assert.equal(JSON.parse(kv.store.get(inviteKey('CODEABLE7F3Q'))).redeemedBy, '5555');
  }
});

test('TRAP 6: a list too old to trust is not evidence of anything, so the redemption runs', async () => {
  const kv = fakeKv({
    coupons: [CAMPAIGN], invites: [invite()],
    extra: { [OVERRIDES]: mirror({ generatedAt: '2026-01-01T00:00:00.000Z', grandfathered: { grandfathered: [{ github_id: '5555' }] } }) },
  });
  assert.equal((await signInWithCode(kv, customer())).couponApplied, true);
});
