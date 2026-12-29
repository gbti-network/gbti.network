// sow-480: an invitation tied to an account that is ALREADY a member is not told it will become one. The resolver
// (workers/signup/prepared-recipient.mjs), the save path that stores its answer, the public read that then leaves the
// line out, the manager row, and the words that led an agent to write the year into a message. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { recipientIsMember } from '../workers/signup/prepared-recipient.mjs';
import { membershipPreparedPost } from '../workers/signup/membership-prepared-admin.mjs';
import { inviteListingRead } from '../workers/signup/prepared-claim-read.mjs';
import { OVERRIDES_KV_KEY } from '../workers/signup/membership-content.mjs';
import { listingKey, listingSummary, publicListingView, memberAnswer } from '../membership/prepared-listings.mjs';
import { draftImageKey } from '../membership/draft-images.mjs';
import { preparedRowMeta } from '../client-ui/src/prepared-listings-core.mjs';
import { membershipLine } from '../src/lib/claim-core.mjs';
import * as F from './prepared-claim-fixtures.mjs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const NOW = F.NOW;
const COUPONS = JSON.stringify({ generatedAt: NOW.toISOString(), coupons: [{ code: F.CAMPAIGN, freeDays: 365, active: true, tier: 'member' }] });

// ---- the resolver ------------------------------------------------------------------------------------------------

function mirrorWith({ grandfathered = [], bans = [], at = NOW } = {}) {
  const m = F.mirror({ bans, at });
  m.grandfathered = { grandfathered: grandfathered.map((github_id) => ({ github_id, login: 'x', reason: 'complimentary', until: null })) };
  return m;
}
const kvWith = (mirror) => F.fakeKv(mirror ? { [OVERRIDES_KV_KEY]: JSON.stringify(mirror) } : {});
const ask = (over) => recipientIsMember({ githubId: F.CLAIMANT, now: NOW, kv: kvWith(mirrorWith()), ...over });

test('a member by the list, by a staff role, or by an invitation accepted today', async () => {
  assert.equal(await ask({ kv: kvWith(mirrorWith({ grandfathered: [F.CLAIMANT] })) }), true);
  assert.equal(await ask({ githubId: F.PREPARER }), true, 'a superadmin in the roles mirror');
  const own = kvWith(mirrorWith());
  own.store.set(`coupon-grant:${F.CLAIMANT}`, JSON.stringify({ code: 'X', life: true }));
  assert.equal(await ask({ kv: own }), true, 'the daily job has not copied it yet');
});

test('not a member when the list says so; a ban is not a member', async () => {
  assert.equal(await ask({}), false);
  assert.equal(await ask({ kv: kvWith(mirrorWith({ grandfathered: [F.CLAIMANT], bans: [F.CLAIMANT] })) }), false);
});

test('a list it could not read is null, and it never throws', async () => {
  assert.equal(await ask({ kv: kvWith(null) }), null);
  assert.equal(await ask({ kv: kvWith(mirrorWith({ at: new Date(NOW.getTime() - 30 * 86400e3) })) }), null, 'a stale mirror is not read');
  assert.equal(await ask({ kv: { ...kvWith(mirrorWith()), async get() { throw new Error('kv down'); } } }), null);
  assert.equal(await ask({ githubId: 'sam' }), null, 'not an account number');
});

// ---- the save stores the answer, and the public read leaves the terms out ---------------------------------------

const ME = F.PREPARER;
const staged = (name) => [draftImageKey(ME, 'project:surfacedby', name), JSON.stringify({ dataBase64: F.IMG[name], contentType: 'image/png', bytes: 40 })];
const superadmin = async () => ({ ok: true, githubId: ME, role: 'superadmin', mirror: { roles: { superadmins: [{ github_id: ME, login: 'atwellpub' }] } } });
const lookupUser = async (_env, login) => {
  const l = String(login).toLowerCase();
  if (l === 'sam-dev') return { ok: true, githubId: F.CLAIMANT, login: 'Sam-Dev' };
  if (l === 'other') return { ok: true, githubId: F.STRANGER, login: 'other' };
  return { ok: false, status: 404, message: 'No personal GitHub account has that name.' };
};
function post(kv, body, answer, calls = []) {
  return membershipPreparedPost(new Request('https://x/membership/admin/prepared', { method: 'POST', body: JSON.stringify(body) }), { SIGNUP_KV: kv }, {
    authorize: superadmin, now: NOW, randomBytes: (n) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + 3) % 240), lookupUser,
    readTree: async () => ({ content: [], shares: [] }),
    loadHouse: async (_f, _t, _u, path) => ({ ok: true, parsed: path.endsWith('taxonomy.yml') ? F.TAXONOMY : F.LICENSES, raw: '' }),
    getToken: async () => 'tok', siteBase: 'https://gbti.network',
    recipientMember: async ({ githubId }) => { calls.push(githubId); if (answer instanceof Error) throw answer; return answer; },
  });
}
const CREATE = (over = {}) => ({
  op: 'save', campaign: F.CAMPAIGN, recipientName: 'Sam', message: 'We wrote this up for you.', draft: F.DRAFT(), stagedItem: 'project:surfacedby', ...over,
});
async function publicRead(kv, code) {
  const r = await inviteListingRead(new Request(`https://x/invite/listing?code=${code}`, { headers: { 'CF-Connecting-IP': '203.0.113.9' } }), { SIGNUP_KV: kv }, {
    kv, now: NOW, limiter: async () => ({ allowed: true }),
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.listing;
}

test('a listing tied to an existing member stores true, and its claim page does not say it will make them one', async () => {
  const kv = F.fakeKv({ 'coupons:config': COUPONS, ...Object.fromEntries([staged('icon.png'), staged('cover.webp'), staged('shot-1.png')]) });
  const calls = [];
  const r = await post(kv, CREATE({ githubLogin: 'Sam-Dev' }), true, calls);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(calls, [F.CLAIMANT], 'asked once, about the tied account number');
  assert.equal(kv.json(listingKey(r.body.listing.id)).recipientMember, true);
  assert.equal(r.body.listing.recipientMember, true, 'the manager row carries it');
  const view = await publicRead(kv, r.body.code);
  assert.equal(view.grantsMembership, false);
  assert.equal(membershipLine(view), null);
  assert.ok(!JSON.stringify(view).includes(F.CLAIMANT), 'the public view never carries the account number');
});

test('a tied newcomer and an untied invitation keep the offer, and an untied one is never looked up', async () => {
  const seedKv = () => F.fakeKv({ 'coupons:config': COUPONS, ...Object.fromEntries([staged('icon.png'), staged('cover.webp'), staged('shot-1.png')]) });
  const a = seedKv();
  const r = await post(a, CREATE({ githubLogin: 'Sam-Dev' }), false);
  assert.equal(a.json(listingKey(r.body.listing.id)).recipientMember, false);
  const view = await publicRead(a, r.body.code);
  assert.match(membershipLine(view), /^The invitation makes this account a member of the network\./);

  const b = seedKv();
  const calls = [];
  const u = await post(b, CREATE(), true, calls);
  assert.deepEqual(calls, [], 'no tie, nothing to ask about');
  assert.equal(b.json(listingKey(u.body.listing.id)).recipientMember, null);
  assert.equal((await publicRead(b, u.body.code)).grantsMembership, true);

  const c = seedKv();
  const t = await post(c, CREATE({ githubLogin: 'Sam-Dev' }), new Error('kv down'));
  assert.equal(t.status, 200, 'a failed check never fails the save');
  assert.equal(c.json(listingKey(t.body.listing.id)).recipientMember, null, 'and leaves the offer showing, as before');
});

test('an edit re-checks a tied listing, writes even when that is the only change, and keeps the answer on a failed check', async () => {
  const { kv } = F.seed({ bound: F.CLAIMANT, extra: { 'coupons:config': COUPONS } });
  const before = kv.json(listingKey(F.LISTING_ID));
  assert.equal(before.recipientMember, null, 'saved before the check existed');
  const calls = [];
  let r = await post(kv, { op: 'save', id: F.LISTING_ID }, true, calls);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(calls, [F.CLAIMANT], 'the stored tie is asked about without a GitHub lookup');
  assert.equal(r.body.changed, true);
  const after = kv.json(listingKey(F.LISTING_ID));
  assert.equal(after.recipientMember, true, 'a re-save is how an older invitation picks the check up');
  assert.equal(after.updatedAt, before.updatedAt, 'and it does not refuse an open edit by moving the edit token');
  assert.equal((await publicRead(kv, F.CODE)).grantsMembership, false);

  r = await post(kv, { op: 'save', id: F.LISTING_ID, message: 'A new message.' }, null);
  assert.equal(r.status, 200);
  assert.equal(kv.json(listingKey(F.LISTING_ID)).recipientMember, true, 'a check that could not be made keeps what was known');
  r = await post(kv, { op: 'save', id: F.LISTING_ID }, new Error('kv down'));
  assert.equal(kv.json(listingKey(F.LISTING_ID)).recipientMember, true, 'a throwing check too');
});

test('untying clears the answer, and a new tie starts again rather than inheriting the old one', async () => {
  const { kv } = F.seed({ bound: F.CLAIMANT, extra: { 'coupons:config': COUPONS }, listingOver: { recipientMember: true } });
  const calls = [];
  let r = await post(kv, { op: 'save', id: F.LISTING_ID, githubLogin: '' }, true, calls);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(calls, [], 'an untied listing is not asked about');
  assert.equal(kv.json(listingKey(F.LISTING_ID)).recipientMember, null);
  assert.equal((await publicRead(kv, F.CODE)).grantsMembership, true, 'the offer is back');

  const s = F.seed({ bound: F.CLAIMANT, extra: { 'coupons:config': COUPONS }, listingOver: { recipientMember: true } });
  r = await post(s.kv, { op: 'save', id: F.LISTING_ID, githubLogin: 'other' }, null);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(s.kv.json(listingKey(F.LISTING_ID)).recipientMember, null, 'the old account\'s answer is not carried to a new one');
});

// ---- the pure pieces -------------------------------------------------------------------------------------------

test('the public view drops the line only for a TIED member; the row and the summary say so', () => {
  const { listing, invite } = F.seed({ bound: F.CLAIMANT });
  assert.deepEqual([publicListingView({ ...listing, recipientMember: true }).grantsMembership, publicListingView({ ...listing, recipientMember: false }).grantsMembership], [false, true]);
  const untied = { ...listing, boundGithubId: null, boundLogin: null, recipientMember: true };
  assert.equal(publicListingView(untied).grantsMembership, true, 'a stray flag on an untied listing changes nothing');
  assert.equal(listingSummary({ ...listing, recipientMember: true }, invite, NOW).recipientMember, true);
  assert.equal(listingSummary(listing, invite, NOW).recipientMember, null);
  assert.deepEqual([memberAnswer(true), memberAnswer(false), memberAnswer('yes'), memberAnswer(undefined)], [true, false, null, null]);

  const row = { id: 'ABCDEFGHJKMNPQRS', state: 'prepared', bound: true, boundLogin: 'bomsn', code: 'X1', recipientMember: true };
  assert.ok(preparedRowMeta(row).includes('Already a member'));
  assert.ok(!preparedRowMeta({ ...row, recipientMember: null }).some((m) => m.startsWith('Already a member')));
  assert.ok(!preparedRowMeta({ ...row, state: 'claimed' }).some((m) => m.startsWith('Already a member')), 'a landed row is past the offer');
});

test('the agent tool says what the invitation does, and never to mention a length or a price', () => {
  const tools = read('client/src/mcp-tools.mjs');
  const desc = tools.slice(tools.indexOf("name: 'prepare_listing'"), tools.indexOf("name: 'prepare_listing'") + 6000);
  assert.match(desc, /never mention a length, a price or a free year in `message`/);
  assert.doesNotMatch(desc, /grants no year|offers no free year|a year of/);
});

test('the sign-in skip and this check read the overrides mirror through one function', () => {
  const signup = read('workers/signup/signup.mjs');
  assert.match(signup, /import \{ readFreshOverrides \} from '\.\/prepared-recipient\.mjs';/);
  assert.doesNotMatch(signup, /async function readFreshOverrides/, 'no second copy to drift');
  const admin = read('workers/signup/membership-prepared-admin.mjs');
  assert.match(admin, /recipientMember: deps\.recipientMember \?\? recipientIsMember/);
});
