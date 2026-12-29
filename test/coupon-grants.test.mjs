// The daily job's half of an accepted invitation (scripts/lib/coupon-grants.mjs): each redemption the Worker recorded is
// copied into the member list. sow-510: with no end date, never over somebody who is a member already, and never back onto
// the list after a superadmin removed them. No network: injected fetch and writers.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { planCouponGrants, grantEntry, listCouponRedemptions, syncCouponGrants } from '../scripts/lib/coupon-grants.mjs';
import { grandfathersFromParsed, effectiveStatus } from '../membership/overrides-core.mjs';

const NOW = new Date('2026-07-15T12:00:00.000Z');
const YEAR_ON = '2027-07-15T12:00:00.000Z'; // what every redemption before 2026-12-29 carries
const LIST = { grandfathered: [
  { github_id: '111', login: 'existing', reason: 'complimentary access', until: null },
  { github_id: '666', login: 'folded', reason: 'coupon:CODEABLEYEAR', until: '2027-01-01T00:00:00.000Z' },
  { github_id: '777', login: 'temporary', reason: 'temporary comp', until: '2026-12-01T00:00:00.000Z' },
  { github_id: '888', login: 'ended', reason: 'coupon:CODEABLEYEAR', until: '2026-01-01T00:00:00.000Z', tier: 'creator' },
] };
const REGISTRY = { coupons: [{ code: 'CODEABLEYEAR', active: false, tier: 'member' }, { code: 'TOPTIER', active: true, tier: 'creator' }] };
const plan = (redemptions, extra = {}) => planCouponGrants({ redemptions, grandfatheredParsed: LIST, couponsParsed: REGISTRY, now: NOW, ...extra }).grants;

test('planCouponGrants adds whoever is missing or has ended, and leaves every live member alone', () => {
  const grants = plan([
    { githubId: '111', code: 'CODEABLEYEAR', until: YEAR_ON }, // a permanent member: used to be REPLACED by a one-year entry
    { githubId: '666', code: 'CODEABLEYEAR', until: YEAR_ON }, // already copied
    { githubId: '777', code: 'CODEABLEYEAR', until: YEAR_ON }, // a member until December, by hand
    { githubId: '222', code: 'CODEABLE7F3Q', login: 'Newbie', life: true }, // nobody yet -> ADD
    { githubId: '222', code: 'CODEABLE8G4R', life: true }, // a second one for the same account
    { githubId: '888', code: 'CODEABLE9H5S', life: true }, // ended, invited again -> ADD
    { githubId: '333', code: 'CODEABLEYEAR', until: '2026-01-01T00:00:00.000Z' }, // its year was over before this
    { githubId: '444', code: 'CODEABLEYEAR', until: 'garbage' },
    { githubId: '', code: 'CODEABLEYEAR', life: true },
  ]);
  assert.deepEqual(grants, [{ githubId: '222', login: 'newbie', code: 'CODEABLE7F3Q' }, { githubId: '888', login: null, code: 'CODEABLE9H5S', tier: 'creator' }]);
});

test('an old one-year redemption is copied as a membership with NO end date', () => {
  // The day the 28 were converted, this job still held their dated records. Copying the date would have put it back.
  const [g] = plan([{ githubId: '222', code: 'CODEABLEYEAR', login: 'early', until: YEAR_ON }]);
  const entry = grantEntry(g);
  assert.deepEqual(entry, { login: 'early', reason: 'coupon:CODEABLEYEAR', tier: 'member' });
  const list = grandfathersFromParsed({ grandfathered: [{ github_id: '222', ...entry }] });
  assert.equal(effectiveStatus('222', null, { bans: new Map(), grandfathers: list }, new Date('2040-01-01')).status, 'paid');
});

// sow-185, "TIER IS EXPLICIT, NOT INHERITED": strict precedence, and nothing is ever invented.
test('tier precedence: set by hand > stamped on the redemption > its campaign > its code > none', () => {
  const tierFor = (r, extra) => plan([{ life: true, ...r }], extra)[0].tier;
  assert.equal(tierFor({ githubId: '888', code: 'CODEABLEYEAR', tier: 'member' }), 'creator', 'the hand-set tier on an ended entry');
  assert.equal(tierFor({ githubId: '222', code: 'TOPTIER', tier: 'member' }), 'member', 'what was promised when it was accepted');
  assert.equal(tierFor({ githubId: '222', code: 'CODEABLE7F3Q', campaign: 'TOPTIER' }), 'creator', 'an invitation resolves through its campaign');
  assert.equal(tierFor({ githubId: '222', code: 'TOPTIER' }), 'creator', 'a record from before invitations, by its code');
  assert.equal(tierFor({ githubId: '222', code: 'NOSUCHCODE' }), undefined);
  assert.equal(tierFor({ githubId: '222', code: 'TOPTIER' }, { couponsParsed: null }), undefined, 'an unreadable registry costs explicitness, not correctness');
  assert.equal(tierFor({ githubId: '222', code: 'NOSUCHCODE', tier: 'creater' }), undefined, 'junk is not written through');
});

test('listCouponRedemptions is a reported no-op without CF creds and parses keys with them', async () => {
  const none = await listCouponRedemptions({ env: {} });
  assert.equal(none.available, false);

  const env = { CF_ACCOUNT_ID: 'a', CF_KV_NAMESPACE_ID: 'n', CF_API_TOKEN: 't' };
  const fetchImpl = async (url) => {
    if (String(url).includes('/keys?')) {
      return { ok: true, json: async () => ({ result: [{ name: 'redemption:CODEABLEYEAR:222' }, { name: 'weird:key' }], result_info: {} }) };
    }
    return { ok: true, json: async () => ({ code: 'CODEABLEYEAR', login: 'newbie', redeemedAt: NOW.toISOString(), until: '2027-07-15T12:00:00.000Z' }) };
  };
  const r = await listCouponRedemptions({ env, fetchImpl });
  assert.equal(r.available, true);
  assert.equal(r.redemptions.length, 1);
  assert.equal(r.redemptions[0].githubId, '222');
  assert.equal(r.redemptions[0].code, 'CODEABLEYEAR');
});

test('listCouponRedemptions: a revoked or damaged record grants nothing, and is still listed for erasure', async () => {
  const values = {
    'redemption:CODEABLE7F3Q:1': { life: true, campaign: 'CODEABLEYEAR' },
    'redemption:CODEABLE8G4R:2': { life: true, revokedAt: NOW.toISOString() },
    'redemption:CODEABLE9H5S:3': { code: 'CODEABLE9H5S' },
  };
  const fetchImpl = async (url) => (String(url).includes('/keys?')
    ? { ok: true, json: async () => ({ result: Object.keys(values).map((name) => ({ name })), result_info: {} }) }
    : { ok: true, json: async () => values[decodeURIComponent(String(url).split('/values/')[1])] });
  const r = await listCouponRedemptions({ env: { CF_ACCOUNT_ID: 'a', CF_KV_NAMESPACE_ID: 'n', CF_API_TOKEN: 't' }, fetchImpl });
  assert.deepEqual(r.redemptions.map((x) => x.githubId), ['1'], 'somebody a superadmin removed is not put back the next morning');
  assert.equal(r.redemptions[0].life, true);
  assert.equal(r.redemptions[0].campaign, 'CODEABLEYEAR');
  assert.equal(r.matches.length, 3);
});

test('sow-213 Step 3: syncCouponGrants writes each new grant to the member list in KV', async () => {
  const writes = [];
  const r = await syncCouponGrants({
    env: { CF_ACCOUNT_ID: 'a', CF_KV_NAMESPACE_ID: 'n', CF_API_TOKEN: 't' },
    now: NOW,
    listRedemptions: async () => ({ available: true, redemptions: [{ githubId: '222', code: 'CODEABLE7F3Q', login: 'newbie', life: true }] }),
    readGrandfathered: async () => ({ parsed: LIST }),
    writeGrant: async (args) => { writes.push(args); return { written: true, changed: true }; },
  });
  assert.equal(r.synced, true);
  assert.equal(r.additions, 1);
  assert.deepEqual(writes, [{ section: 'grandfathered', githubId: '222', entry: { login: 'newbie', reason: 'coupon:CODEABLE7F3Q' }, remove: false }]);
});

test('sow-213 Step 3: syncCouponGrants SKIPS LOUDLY when the mirror grants source is unavailable (never re-grants everyone)', async () => {
  const r = await syncCouponGrants({
    env: { CF_ACCOUNT_ID: 'a', CF_KV_NAMESPACE_ID: 'n', CF_API_TOKEN: 't' },
    now: NOW,
    listRedemptions: async () => ({ available: true, redemptions: [{ githubId: '222', code: 'CODEABLE7F3Q', life: true }] }),
    readGrandfathered: async () => null, // the mirror could not be read (creds/read error)
    writeGrant: async () => { throw new Error('must not write when the source is unavailable'); },
  });
  assert.equal(r.synced, false);
  assert.match(r.reason, /cannot read the grants source/);
  assert.equal(r.redemptions, 1);
});

test('sow-213 Step 3: a grant that FAILS to write is reported LOUD, naming the id (never a silent skip)', async () => {
  const r = await syncCouponGrants({
    env: { CF_ACCOUNT_ID: 'a', CF_KV_NAMESPACE_ID: 'n', CF_API_TOKEN: 't' },
    now: NOW,
    listRedemptions: async () => ({ available: true, redemptions: [{ githubId: '222', code: 'CODEABLE7F3Q', life: true }] }),
    readGrandfathered: async () => ({ parsed: LIST }),
    writeGrant: async () => ({ written: false, reason: 'could not read the overrides mirror (status 500)' }),
  });
  assert.equal(r.additions, 0);
  assert.equal(r.synced, false);
  assert.match(r.reason, /grant write failed for: 222/);
  assert.deepEqual(r.errors, ['222: could not read the overrides mirror (status 500)']);
});

test('syncCouponGrants writes nothing when everybody is on the list already', async () => {
  const r = await syncCouponGrants({
    env: {}, now: NOW,
    listRedemptions: async () => ({ available: true, redemptions: [{ githubId: '111', code: 'CODEABLEYEAR', until: YEAR_ON }, { githubId: '666', code: 'CODEABLEYEAR', until: YEAR_ON }] }),
    readGrandfathered: async () => ({ parsed: LIST }),
    writeGrant: async () => { throw new Error('nothing to write'); },
  });
  assert.equal(r.synced, false);
  assert.equal(r.reason, 'all redemptions already granted');
});
