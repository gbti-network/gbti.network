// Accepting an invitation at sign-in (workers/signup/coupons.mjs) + the runSignup path + what membership-status then says.
// sow-510: a personal invitation makes its account a member for life, and a shared campaign code makes nobody one. No network, no secrets: in-memory KV/Stripe/Discord fakes.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  readCouponsConfig,
  validateCouponParam,
  redeemCoupon,
  readCouponGrant,
  couponGrantKey,
  forgetMemberGrant,
} from '../workers/signup/coupons.mjs';
import { redemptionKey, redemptionCountKey } from '../membership/coupons.mjs';
import { newInvite, inviteKey, inviteState } from '../membership/invites.mjs';
import { memberGrantLive, grantForLife, dateAhead } from '../membership/member-grant.mjs';
import { runSignup } from '../workers/signup/signup.mjs';
import { membershipStatus } from '../workers/signup/membership-status.mjs';

const NOW = new Date('2026-07-15T12:00:00.000Z');

function fakeKv(seed = {}) {
  const store = new Map(Object.entries(seed));
  return {
    store,
    async get(key, type) {
      const v = store.get(key);
      if (v === undefined) return null;
      return type === 'json' || type?.type === 'json' ? JSON.parse(v) : v;
    },
    async put(key, value) {
      store.set(key, value);
    },
    async delete(key) { store.delete(key); },
    async list({ prefix }) { return { keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; },
  };
}
/** The registry plus open personal invitations, which are the only thing that can be accepted. */
const withInvites = (...codes) => fakeKv({
  'coupons:config': MIRROR,
  ...Object.fromEntries(codes.map((code) => [inviteKey(code), JSON.stringify(newInvite({ campaign: 'CODEABLEYEAR', code, now: NOW }))])),
});
const LATER = new Date('2036-07-15T12:00:00.000Z');

// Older entries still carry a length and a limit. Nothing reads them, which is what CAPPED is here to show.
const MIRROR = JSON.stringify({
  generatedAt: NOW.toISOString(),
  coupons: [
    { code: 'CODEABLEYEAR', freeDays: 365, active: true, tier: 'creator', note: '', maxRedemptions: null, expiresAt: null },
    { code: 'CAPPED', freeDays: 30, active: true, note: '', maxRedemptions: 1, expiresAt: null },
  ],
});

test('readCouponsConfig honors the freshness guard', async () => {
  const fresh = fakeKv({ 'coupons:config': MIRROR });
  assert.ok(await readCouponsConfig(fresh, NOW));
  const stale = fakeKv({
    'coupons:config': JSON.stringify({ generatedAt: '2026-07-01T00:00:00.000Z', coupons: [] }),
  });
  assert.equal(await readCouponsConfig(stale, NOW), null); // > 48h old
  assert.equal(await readCouponsConfig(fakeKv(), NOW), null); // absent
});

test('the one rule for a live grant: marked for life, or dated and not over; damaged is never live', () => {
  assert.equal(memberGrantLive({ life: true }, LATER), true);
  assert.equal(memberGrantLive({ until: '2027-07-15T12:00:00.000Z' }, NOW), true);
  assert.equal(memberGrantLive({ until: '2027-07-15T12:00:00.000Z' }, LATER), false);
  for (const bad of [null, undefined, {}, [], 'paid', { life: 'true' }, { until: 'garbage' }, { until: '' }, { until: null }]) {
    assert.equal(memberGrantLive(bad, NOW), false, JSON.stringify(bad));
  }
  assert.deepEqual(grantForLife({ code: 'A', until: 'x', tier: 'member' }), { code: 'A', tier: 'member', life: true });
  assert.equal(dateAhead('2027-01-01', NOW), true);
});

test('only a personal invitation passes the ?coupon= check; a shared campaign code never does', async () => {
  const kv = withInvites('CODEABLE7F3Q');
  assert.equal(await validateCouponParam(kv, ' codeable7f3q ', NOW), 'CODEABLE7F3Q');
  assert.equal(await validateCouponParam(kv, 'CODEABLEYEAR', NOW), '', 'the shared link closed on 2026-12-29');
  assert.equal(await validateCouponParam(kv, 'UNKNOWN', NOW), '');
  assert.equal(await validateCouponParam(kv, '', NOW), '');
  assert.equal(await validateCouponParam({ get: async () => { throw new Error('kv down'); } }, 'CODEABLE7F3Q', NOW), '', 'an outage never breaks the sign-in');
});

test('a shared campaign code grants nothing and writes nothing, even while its campaign is on', async () => {
  for (const code of ['CODEABLEYEAR', 'CAPPED', 'UNKNOWN']) {
    const kv = withInvites();
    const before = kv.store.size;
    assert.equal(await redeemCoupon({ kv, code, githubId: '42', now: NOW }), null, code);
    assert.equal(kv.store.size, before, code);
  }
  assert.equal(await redeemCoupon({ kv: null, code: 'CODEABLE7F3Q', githubId: '4', now: NOW }), null);
});

test('accepting an invitation writes a grant for life, the history record and the campaign counter', async () => {
  const kv = withInvites('CODEABLE7F3Q');
  const r = await redeemCoupon({ kv, code: 'CODEABLE7F3Q', githubId: '42', login: 'newbie', now: NOW });
  assert.equal(r.already, false);
  assert.equal(r.life, true);
  assert.equal('until' in r, false, 'no end date is written anywhere');
  const grant = JSON.parse(kv.store.get(couponGrantKey('42')));
  assert.deepEqual(grant, { code: 'CODEABLE7F3Q', campaign: 'CODEABLEYEAR', redeemedAt: NOW.toISOString(), life: true, tier: 'creator', login: 'newbie' });
  assert.deepEqual(JSON.parse(kv.store.get(redemptionKey('CODEABLE7F3Q', '42'))), grant);
  assert.equal(kv.store.get(redemptionCountKey('CODEABLEYEAR')), '1');
  assert.ok(await readCouponGrant(kv, '42', LATER), 'and it is still live ten years on');
});

test('an old length or limit on the campaign is read by nothing', async () => {
  const kv = fakeKv({
    'coupons:config': MIRROR, [redemptionCountKey('CAPPED')]: '9',
    [inviteKey('CAPPED7F3Q')]: JSON.stringify(newInvite({ campaign: 'CAPPED', code: 'CAPPED7F3Q', now: NOW })),
  });
  const r = await redeemCoupon({ kv, code: 'CAPPED7F3Q', githubId: '43', now: NOW });
  assert.equal(r.life, true, 'CAPPED allowed one, for thirty days');
  assert.equal(r.tier, undefined, 'a campaign that names no tier writes none');
});

test('accepting twice changes nothing: the sign-in runs it again for the Discord link', async () => {
  const kv = withInvites('CODEABLE7F3Q', 'CODEABLE8G4R');
  await redeemCoupon({ kv, code: 'CODEABLE7F3Q', githubId: '42', now: NOW });
  const again = await redeemCoupon({ kv, code: 'CODEABLE7F3Q', githubId: '42', now: NOW });
  assert.equal(again.already, true);
  assert.equal(kv.store.get(redemptionCountKey('CODEABLEYEAR')), '1', 'the counter did not move');
  const other = await redeemCoupon({ kv, code: 'CODEABLE8G4R', githubId: '42', now: NOW });
  assert.equal(other.already, true, 'a second invitation is not spent on a member');
  assert.equal(kv.store.has(redemptionKey('CODEABLE8G4R', '42')), false);
  assert.equal(inviteState(JSON.parse(kv.store.get(inviteKey('CODEABLE8G4R'))), NOW), 'issued');
});

test('somebody whose earlier grant ended, or is damaged, can accept a new invitation', async () => {
  for (const old of [{ code: 'OLD', until: '2026-01-01T00:00:00.000Z' }, { code: 'OLD', until: 'garbage' }]) {
    const kv = withInvites('CODEABLE7F3Q');
    kv.store.set(couponGrantKey('42'), JSON.stringify(old));
    const r = await redeemCoupon({ kv, code: 'CODEABLE7F3Q', githubId: '42', now: NOW });
    assert.equal(r.already, false);
    assert.equal(JSON.parse(kv.store.get(couponGrantKey('42'))).life, true);
  }
});

test('a removed membership stays removed, its history says so, and a new invitation still works', async () => {
  const kv = withInvites('CODEABLE7F3Q', 'CODEABLE8G4R', 'CODEABLE9H5S');
  await redeemCoupon({ kv, code: 'CODEABLE7F3Q', githubId: '42', now: NOW });
  await redeemCoupon({ kv, code: 'CODEABLE8G4R', githubId: '142', now: NOW }); // an id that ENDS in the same digits
  assert.equal(await forgetMemberGrant(kv, '42', NOW), true);
  assert.equal(await readCouponGrant(kv, '42', NOW), null);
  assert.equal(JSON.parse(kv.store.get(redemptionKey('CODEABLE7F3Q', '42'))).revokedAt, NOW.toISOString());
  assert.ok(await readCouponGrant(kv, '142', NOW), 'nobody else is touched');
  assert.equal(JSON.parse(kv.store.get(redemptionKey('CODEABLE8G4R', '142'))).revokedAt, undefined);
  assert.equal(await forgetMemberGrant(kv, '42', NOW), false, 'a second press changes nothing');
  assert.equal((await redeemCoupon({ kv, code: 'CODEABLE9H5S', githubId: '42', now: NOW })).already, false);
});

test('readCouponGrant honors a date that is still there and fails closed on junk', async () => {
  const kv = fakeKv({
    [couponGrantKey('42')]: JSON.stringify({ code: 'CODEABLEYEAR', redeemedAt: NOW.toISOString(), until: '2027-07-15T12:00:00.000Z' }),
    [couponGrantKey('99')]: JSON.stringify({ code: 'CODEABLEYEAR', redeemedAt: '2025-01-01T00:00:00.000Z', until: '2026-01-01T00:00:00.000Z' }),
    [couponGrantKey('66')]: JSON.stringify({ code: 'X', until: 'garbage' }),
    [couponGrantKey('55')]: JSON.stringify({ code: 'X' }),
  });
  assert.equal((await readCouponGrant(kv, '42', NOW))?.code, 'CODEABLEYEAR');
  for (const id of ['99', '66', '55', '77']) assert.equal(await readCouponGrant(kv, id, NOW), null, id);
});

function fakeStripeCreate() {
  const created = [];
  return {
    created,
    async searchCustomerByGithubId() { return null; },
    async createCustomer(body, idem) { created.push({ body, idem }); return { id: 'cus_test1' }; },
    async updateCustomer() { throw new Error('should not update on create path'); },
  };
}
const fakeDiscord = { async addGuildMember() {}, async addRole() {} };

test('runSignup accepts an invitation for a new customer and reports it', async () => {
  const kv = withInvites('CODEABLE7F3Q');
  const out = await runSignup({
    identity: { githubId: '4242', githubLogin: 'octo', discordUserId: null, email: 'o@example.com', discordAccessToken: null },
    stripe: fakeStripeCreate(),
    discord: fakeDiscord,
    kv,
    config: { trialRoleId: 'r', guildId: 'g' },
    refCode: '',
    via: '',
    touchSession: '',
    coupon: 'CODEABLE7F3Q',
    now: NOW,
  });
  assert.equal(out.couponApplied, true);
  assert.ok(kv.store.has(couponGrantKey('4242')));
});

test('an invited signup becomes a member and mints NO trial clock', async () => {
  const kv = withInvites('CODEABLE7F3Q');
  const stripe = fakeStripeCreate();
  const out = await runSignup({
    identity: { githubId: '4244', githubLogin: 'codeable-expert', discordUserId: null, email: 'e@example.com', discordAccessToken: null },
    stripe,
    discord: fakeDiscord,
    kv,
    config: { trialRoleId: 'r', guildId: 'g' },
    refCode: '', via: '', touchSession: '',
    coupon: 'CODEABLE7F3Q',
    now: NOW,
  });

  assert.equal(out.couponApplied, true);
  assert.ok(kv.store.has(couponGrantKey('4244')));

  // And the retirement holds even here: no trial clock is minted, so this member is never `trialing`.
  const md = stripe.created[0].body.metadata;
  assert.equal(md.trial_started_at, undefined, 'the trial is retired: no clock, even on the invite path');
  assert.equal(md.coupon, 'CODEABLE7F3Q', 'the arrival record survives');
});

test('an ordinary new signup mints NO trial clock (the retirement, at the one tap)', async () => {
  const kv = fakeKv({ 'coupons:config': MIRROR });
  const stripe = fakeStripeCreate();
  await runSignup({
    identity: { githubId: '4245', githubLogin: 'plain', discordUserId: null, email: null, discordAccessToken: null },
    stripe,
    discord: fakeDiscord,
    kv,
    config: { trialRoleId: 'r', guildId: 'g' },
    refCode: '', via: '', touchSession: '', coupon: '',
    now: NOW,
  });
  const md = stripe.created[0].body.metadata;
  assert.equal(md.trial_started_at, undefined);
  assert.equal(md.github_id, '4245', 'the rest of the metadata is untouched');
});

test('runSignup with no coupon reports couponApplied false and writes no grant', async () => {
  const kv = fakeKv({ 'coupons:config': MIRROR });
  const out = await runSignup({
    identity: { githubId: '4243', githubLogin: 'octo2', discordUserId: null, email: null, discordAccessToken: null },
    stripe: fakeStripeCreate(),
    discord: fakeDiscord,
    kv,
    config: {},
    now: NOW,
  });
  assert.equal(out.couponApplied, false);
  assert.equal(kv.store.has(couponGrantKey('4243')), false);
});

test('runSignup records the invitation in new-customer metadata', async () => {
  const kv = withInvites('CODEABLE7F3Q');
  const stripe = fakeStripeCreate();
  await runSignup({
    identity: { githubId: '4244', githubLogin: 'octo3', discordUserId: null, email: null, discordAccessToken: null },
    stripe,
    discord: fakeDiscord,
    kv,
    config: {},
    coupon: 'CODEABLE7F3Q',
    now: NOW,
  });
  assert.equal(stripe.created[0].body.metadata.coupon, 'CODEABLE7F3Q');
});

const statusOf = async (kv, now = NOW) => (await membershipStatus(
  new Request('https://signup.example/membership/status', { headers: { Authorization: 'Bearer tok' } }),
  { SIGNUP_KV: kv }, // no Stripe key at all: nothing here needs one
  { fetchImpl: async () => { throw new Error('no network'); }, fetchUser: async () => ({ githubId: 777, githubLogin: 'invitee' }), now },
)).body;
const list = (grandfathered = [], bans = []) => JSON.stringify({ generatedAt: NOW.toISOString(), roles: {}, bans: { bans }, grandfathered: { grandfathered } });
const GRANT = JSON.stringify({ code: 'CODEABLE7F3Q', redeemedAt: NOW.toISOString(), life: true });

test('membership-status: an accepted invitation is a member at once, before and after the daily job copies it', async () => {
  const fresh = await statusOf(fakeKv({ [couponGrantKey('777')]: GRANT, 'overrides:mirror': list() }));
  assert.equal(fresh.effectiveStatus, 'paid');
  assert.equal(fresh.status, 'paid');
  assert.equal(fresh.paidTier, 'member');
  const copied = await statusOf(fakeKv({ 'overrides:mirror': list([{ github_id: '777', reason: 'coupon:CODEABLE7F3Q' }]) }));
  assert.equal(copied.effectiveStatus, 'paid');
  for (const b of [fresh, copied]) assert.equal('couponUntil' in b, false, 'no end date is reported');
});

test('membership-status: a ban beats a grant for life', async () => {
  const b = await statusOf(fakeKv({ [couponGrantKey('777')]: GRANT, 'overrides:mirror': list([{ github_id: '777' }], [{ github_id: '777' }]) }));
  assert.equal(b.effectiveStatus, 'banned');
  assert.equal(b.paidTier, 'none');
});

test('membership-status: with no member list to read, an own grant still counts and anybody else is unknown, not "none"', async () => {
  const own = await statusOf(fakeKv({ [couponGrantKey('777')]: GRANT }));
  assert.equal(own.effectiveStatus, 'paid');
  assert.equal(own.paidTier, 'none', 'the gate refuses on an unreadable list, so the page must not offer what it would refuse');
  assert.equal((await statusOf(fakeKv())).effectiveStatus, 'unknown');
  assert.equal((await statusOf(fakeKv({ 'overrides:mirror': list() }))).effectiveStatus, 'none');
});

// The owner's notice says how many people a campaign has brought in, so the number on the return has to be the one stored.
test('sow-279: the count on the return matches the stored counter and continues from it', async () => {
  const kv = withInvites('CODEABLE7F3Q', 'CODEABLE8G4R');
  kv.store.set(redemptionCountKey('CODEABLEYEAR'), '11');
  assert.equal((await redeemCoupon({ kv, code: 'CODEABLE7F3Q', githubId: '42', now: NOW })).redemptionCount, 12);
  assert.equal((await redeemCoupon({ kv, code: 'CODEABLE8G4R', githubId: '43', now: NOW })).redemptionCount, 13);
  assert.equal(kv.store.get(redemptionCountKey('CODEABLEYEAR')), '13');
});
