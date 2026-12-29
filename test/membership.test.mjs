// Tests for the membership trust core: status derivation, override precedence, and the shared
// PR-classification / merge decision (the anti-escalation heart). Run with `node --test`.
// No secrets, no network: a fake Stripe client and in-memory override maps stand in for live infra.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  deriveStatus,
  deriveStatusFromCustomer,
  mostRelevantSubscription,
  STATUS,
  TRIAL_DAYS,
} from '../membership/derive-status.mjs';
import {
  rolesFromParsed,
  bansFromParsed,
  grandfathersFromParsed,
  membersIndexFromParsed,
  roleOf,
  isBanned,
  grandfatherActive,
  effectiveStatus,
  ROLE,
} from '../membership/overrides.mjs';
import { decide, classifyPaths, ownedFolderFor, contentTypesTouched, contributionTarget, isContributionToFolder, requiredTierFor, TYPE_OTHER } from '../membership/classify-pr.mjs';
import { TIER } from '../membership/tiers.mjs';

const NOW = new Date('2026-06-02T00:00:00Z');
const daysAgo = (n) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000).toISOString();

const customer = (over = {}) => ({
  id: 'cus_1',
  metadata: { github_id: '100', trial_started_at: daysAgo(10), ...(over.metadata || {}) },
  subscriptions: over.subscriptions ?? { data: [] },
});
const sub = (status, created = 1) => ({ status, created });

// ---------------------------------------------------------------------------
// deriveStatusFromCustomer
// ---------------------------------------------------------------------------
test('active subscription = paid', () => {
  assert.equal(deriveStatusFromCustomer(customer({ subscriptions: { data: [sub('active')] } }), NOW), STATUS.paid);
});
test('past_due subscription stays paid (dunning grace)', () => {
  assert.equal(deriveStatusFromCustomer(customer({ subscriptions: { data: [sub('past_due')] } }), NOW), STATUS.paid);
});
test('canceled / unpaid / incomplete_expired = cancelled', () => {
  for (const s of ['canceled', 'unpaid', 'incomplete_expired']) {
    assert.equal(deriveStatusFromCustomer(customer({ subscriptions: { data: [sub(s)] } }), NOW), STATUS.cancelled, s);
  }
});
test('no subscription within 90 days = trialing', () => {
  assert.equal(deriveStatusFromCustomer(customer({ metadata: { trial_started_at: daysAgo(10) } }), NOW), STATUS.trialing);
});
test('no subscription past 90 days = expired', () => {
  assert.equal(deriveStatusFromCustomer(customer({ metadata: { trial_started_at: daysAgo(120) } }), NOW), STATUS.expired);
});
test('trial boundary is exactly 90 days', () => {
  const justInside = deriveStatusFromCustomer(customer({ metadata: { trial_started_at: daysAgo(TRIAL_DAYS - 1) } }), NOW);
  const justOutside = deriveStatusFromCustomer(customer({ metadata: { trial_started_at: daysAgo(TRIAL_DAYS + 1) } }), NOW);
  assert.equal(justInside, STATUS.trialing);
  assert.equal(justOutside, STATUS.expired);
});
test('incomplete sub within trial falls through to trialing', () => {
  const c = customer({ metadata: { trial_started_at: daysAgo(5) }, subscriptions: { data: [sub('incomplete')] } });
  assert.equal(deriveStatusFromCustomer(c, NOW), STATUS.trialing);
});
// --- The 90-day trial is RETIRED (owner, 2026-08-11) -----------------------------------------------------
// Signup no longer writes trial_started_at, so no NEW customer can ever be trialing. The four tests above
// keep the clock's behaviour pinned because members whose clocks were already running finish their 90 days
// rather than being cut; they are the reason that branch still exists.

// Rewritten, not deleted. This used to assert 'expired'. A customer with no subscription and no trial clock
// is now the shape of EVERY new signup, and telling a member who joined ten seconds ago that they expired is
// a lie the account page renders literally. Nothing expired: they never had anything. The property the test
// actually guards (fail toward unpaid) is unchanged, since `none` is not paid either.
test('no trial_started_at and no sub = none, the FREE member (fail toward unpaid)', () => {
  assert.equal(deriveStatusFromCustomer({ id: 'c', metadata: {}, subscriptions: { data: [] } }, NOW), STATUS.none);
});

test('a RUN-OUT trial clock still says expired, which is the honest word there', () => {
  // The distinction the retirement introduces: `expired` now means something actually ended, and is reserved
  // for the draining trial population and dead subscriptions. It is no longer the catch-all.
  assert.equal(deriveStatusFromCustomer(customer({ metadata: { trial_started_at: daysAgo(120) } }), NOW), STATUS.expired);
  assert.equal(deriveStatusFromCustomer(customer({ subscriptions: { data: [sub('canceled')] } }), NOW), STATUS.cancelled);
});
test('null customer = none', () => {
  assert.equal(deriveStatusFromCustomer(null, NOW), STATUS.none);
});
test('mostRelevantSubscription prefers active over a newer canceled one', () => {
  const picked = mostRelevantSubscription([sub('canceled', 999), sub('active', 1)]);
  assert.equal(picked.status, 'active');
});
test('subscriptions accepted as a plain array too', () => {
  assert.equal(deriveStatusFromCustomer({ metadata: {}, subscriptions: [sub('active')] }, NOW), STATUS.paid);
});

// ---------------------------------------------------------------------------
// deriveStatus (async lookup, fail closed)
// ---------------------------------------------------------------------------
test('deriveStatus returns none when the customer is not found', async () => {
  const client = { findCustomerByGithubId: async () => null };
  assert.equal(await deriveStatus('999', client, NOW), STATUS.none);
});
test('deriveStatus fails closed to none when the client throws', async () => {
  const client = { findCustomerByGithubId: async () => { throw new Error('stripe down'); } };
  assert.equal(await deriveStatus('100', client, NOW), STATUS.none);
});
test('deriveStatus resolves a found customer', async () => {
  const client = { findCustomerByGithubId: async () => customer({ subscriptions: { data: [sub('active')] } }) };
  assert.equal(await deriveStatus('100', client, NOW), STATUS.paid);
});

// ---------------------------------------------------------------------------
// overrides parsing + effective status precedence
// ---------------------------------------------------------------------------
const roles = rolesFromParsed({
  superadmins: [{ github_id: '1', login: 'hudson' }, { github_id: 'REPLACE_AT_M0' }],
  admins: [{ github_id: '2' }, { github_id: '900', login: 'gbti-bot' }],
  moderators: [{ github_id: '3' }],
});

test('roles parse with correct ladder and ignore M0 placeholders', () => {
  assert.equal(roleOf('1', roles), ROLE.superadmin);
  assert.equal(roleOf('2', roles), ROLE.admin);
  assert.equal(roleOf('3', roles), ROLE.moderator);
  assert.equal(roleOf('100', roles), ROLE.member); // unlisted default
  assert.equal(roles.has('REPLACE_AT_M0'), false);
});

test('ban overrides a grant on the list and a grant of their own', () => {
  const bans = bansFromParsed({ bans: [{ github_id: '100' }] });
  const grandfathers = grandfathersFromParsed({ grandfathered: [{ github_id: '100' }] });
  assert.equal(isBanned('100', bans), true);
  const eff = effectiveStatus('100', null, { bans, grandfathers }, NOW);
  assert.deepEqual(eff, { status: 'banned', source: 'ban' });
  assert.deepEqual(effectiveStatus('100', { life: true }, { bans, grandfathers }, NOW), { status: 'banned', source: 'ban' });
});

test('an entry on the member list makes a member', () => {
  const bans = bansFromParsed({ bans: [] });
  const grandfathers = grandfathersFromParsed({ grandfathered: [{ github_id: '100', until: null }] });
  const eff = effectiveStatus('100', null, { bans, grandfathers }, NOW);
  assert.deepEqual(eff, { status: 'paid', source: 'grandfather' });
});

test('grandfather respects an until in the past (expires) and future (active)', () => {
  const bans = bansFromParsed({ bans: [] });
  const past = grandfathersFromParsed({ grandfathered: [{ github_id: '100', until: daysAgo(1) }] });
  const future = grandfathersFromParsed({ grandfathered: [{ github_id: '100', until: daysAgo(-30) }] });
  assert.equal(grandfatherActive('100', past, NOW), false);
  assert.equal(grandfatherActive('100', future, NOW), true);
  assert.equal(effectiveStatus('100', null, { bans, grandfathers: past }, NOW).status, STATUS.none);
  assert.equal(effectiveStatus('100', null, { bans, grandfathers: future }, NOW).status, STATUS.paid);
});

test('sow-510: with no override, an own grant decides, and nothing Stripe says can stand in for one', () => {
  const none = { bans: new Map(), grandfathers: new Map() };
  assert.deepEqual(effectiveStatus('100', null, none, NOW), { status: STATUS.none, source: 'none' });
  assert.deepEqual(effectiveStatus('100', { life: true }, none, NOW), { status: STATUS.paid, source: 'coupon' });
  assert.deepEqual(effectiveStatus('100', { until: daysAgo(-30) }, none, NOW), { status: STATUS.paid, source: 'coupon' });
  assert.deepEqual(effectiveStatus('100', { until: daysAgo(1) }, none, NOW), { status: STATUS.none, source: 'none' });
  // The second argument used to be a Stripe status word. A caller nobody updated must fail closed, not open.
  for (const word of [STATUS.paid, STATUS.trialing, 'active']) assert.equal(effectiveStatus('100', word, none, NOW).status, STATUS.none, word);
});

test('staff (privileged role) is paid-equivalent; ban overrides staff; gate path (no roles) skips it', () => {
  const roles = rolesFromParsed({ superadmins: [{ github_id: '100' }], moderators: [{ github_id: '7' }] });
  const noBan = new Map();
  const noGf = new Map();
  assert.deepEqual(effectiveStatus('100', null, { bans: noBan, grandfathers: noGf, roles }, NOW), { status: 'paid', source: 'staff' });
  assert.equal(effectiveStatus('7', null, { bans: noBan, grandfathers: noGf, roles }, NOW).status, 'paid'); // moderator
  assert.equal(effectiveStatus('999', null, { bans: noBan, grandfathers: noGf, roles }, NOW).status, 'none'); // not staff, no grant
  const banned = bansFromParsed({ bans: [{ github_id: '100' }] });
  assert.equal(effectiveStatus('100', null, { bans: banned, grandfathers: noGf, roles }, NOW).status, 'banned'); // ban wins
  assert.equal(effectiveStatus('100', null, { bans: noBan, grandfathers: noGf }, NOW).status, STATUS.none); // no roles passed -> staff tier skipped
});

test('members index resolves github_id to folder', () => {
  const idx = membersIndexFromParsed({ members: { '100': 'octocat', '200': 'defunkt' } });
  assert.equal(ownedFolderFor('100', idx), 'octocat');
  assert.equal(ownedFolderFor('999', idx), null);
});

// ---------------------------------------------------------------------------
// PR classification + merge decision (the anti-escalation heart)
// ---------------------------------------------------------------------------
const PAID = { status: 'paid' };
const TRIAL = { status: 'trialing' };
const BANNED = { status: 'banned' };

test('paid Content Creator, own-folder content => pass + auto-merge', () => {
  const d = decide({ paths: ['members/octocat/posts/hello/index.md'], role: ROLE.member, effective: PAID, ownedFolder: 'octocat', tier: TIER.creator });
  assert.equal(d.check, 'pass');
  assert.equal(d.autoMerge, true);
  assert.equal(d.label, 'paid');
});

test('trial member, own-folder content => rejected-not-paid (no profile carve-out; the draft stays saved privately)', () => {
  for (const file of ['members/octocat/profile.md', 'members/octocat/posts/x/index.md', 'members/octocat/projects/y/index.md']) {
    const d = decide({ paths: [file], role: ROLE.member, effective: TRIAL, ownedFolder: 'octocat' });
    assert.equal(d.check, 'fail', file);
    assert.equal(d.label, 'rejected-not-paid', file);
    assert.equal(d.autoMerge, false, file);
    // sow-274: the reason is shown to the member, and there is no fork to send them to any more.
    assert.doesNotMatch(d.reasons.join(' '), /fork/i, file);
    assert.match(d.reasons.join(' '), /saved privately/, file);
  }
});

test('banned member => fail even when paid and own-folder', () => {
  const d = decide({ paths: ['members/octocat/posts/x/index.md'], role: ROLE.member, effective: BANNED, ownedFolder: 'octocat' });
  assert.equal(d.check, 'fail');
  assert.equal(d.label, 'banned');
});

// SOW-024: the SOW-013 favorites carve-out is RETIRED. Favorites moved off the immutable public repo onto the
// deletable edge store (KV), so there is no longer a "favorited" auto-merge label. A stray
// members/<me>/favorites.yml PR is now just own-folder content: paid publishes, trial is rejected-not-paid (the
// stricter, fail-safe behavior). These tests pin that the loophole (trial auto-merge of favorites.yml) is gone.
test('favorites.yml PR is no longer a carve-out: trial => rejected-not-paid, paid => publishes, label never "favorited"', () => {
  const trial = decide({ paths: ['members/octocat/favorites.yml'], role: ROLE.member, effective: TRIAL, ownedFolder: 'octocat' });
  assert.equal(trial.check, 'fail');
  assert.equal(trial.label, 'rejected-not-paid');
  assert.notEqual(trial.autoMerge, true);

  const paid = decide({ paths: ['members/octocat/favorites.yml'], role: ROLE.member, effective: PAID, ownedFolder: 'octocat', tier: TIER.creator });
  assert.equal(paid.check, 'pass');
  assert.equal(paid.label, 'paid');
});

test('a banned member still fails on a favorites.yml PR (ban precedes everything)', () => {
  const d = decide({ paths: ['members/octocat/favorites.yml'], role: ROLE.member, effective: BANNED, ownedFolder: 'octocat' });
  assert.equal(d.check, 'fail');
  assert.equal(d.label, 'banned');
});

test('a non-member still fails on a favorites.yml PR (members-only)', () => {
  const d = decide({ paths: ['members/octocat/favorites.yml'], role: ROLE.member, effective: { status: 'none' }, ownedFolder: 'octocat' });
  assert.equal(d.check, 'fail');
  assert.equal(d.label, 'rejected-not-a-member');
});

test('member editing ANOTHER members folder without owner approval => held contribution', () => {
  const d = decide({ paths: ['members/someone-else/posts/x/index.md'], role: ROLE.member, effective: PAID, ownedFolder: 'octocat', tier: TIER.creator });
  assert.equal(d.check, 'fail');
  assert.equal(d.label, 'contribution-pending-owner');
});

test('contribution: owner approved + owner paid => accepted, no auto-merge', () => {
  const d = decide({ paths: ['members/bob/posts/x/index.md'], role: ROLE.member, effective: PAID, ownedFolder: 'octocat', ownerApproved: true, ownerPaid: true, tier: TIER.creator, ownerTier: TIER.creator });
  assert.equal(d.check, 'pass');
  assert.equal(d.label, 'contribution-accepted');
  assert.equal(d.autoMerge, false);
});

test('contribution: owner approved but NOT paid => held', () => {
  const d = decide({ paths: ['members/bob/posts/x/index.md'], role: ROLE.member, effective: PAID, ownedFolder: 'octocat', ownerApproved: true, ownerPaid: false, tier: TIER.creator });
  assert.equal(d.label, 'contribution-pending-owner');
});

test('contribution: a TRIAL contributor is paid-gated => rejected-not-paid even with owner approval', () => {
  // Publishing a contribution surfaces the contributor's credit on the live site, which is paid-only.
  const d = decide({ paths: ['members/bob/posts/x/index.md'], role: ROLE.member, effective: TRIAL, ownedFolder: 'octocat', ownerApproved: true, ownerPaid: true });
  assert.equal(d.check, 'fail');
  assert.equal(d.label, 'rejected-not-paid');
});

test('contribution to TWO other members => rejected escalation', () => {
  const d = decide({ paths: ['members/bob/posts/x/index.md', 'members/carol/posts/y/index.md'], role: ROLE.member, effective: PAID, ownedFolder: 'octocat', ownerApproved: true, ownerPaid: true });
  assert.equal(d.check, 'fail');
  assert.equal(d.label, 'rejected-escalation');
});

test('mixed own + other folder => rejected escalation', () => {
  const d = decide({ paths: ['members/octocat/posts/a/index.md', 'members/bob/posts/x/index.md'], role: ROLE.member, effective: PAID, ownedFolder: 'octocat', ownerApproved: true, ownerPaid: true });
  assert.equal(d.check, 'fail');
  assert.equal(d.label, 'rejected-escalation');
});

test('members-only: visitor (none), expired, cancelled => rejected-not-a-member', () => {
  for (const status of ['none', 'expired', 'cancelled']) {
    const d = decide({ paths: ['members/octocat/posts/x/index.md'], role: ROLE.member, effective: { status }, ownedFolder: 'octocat' });
    assert.equal(d.check, 'fail', status);
    assert.equal(d.label, 'rejected-not-a-member', status);
  }
});

test('members-only: a non-member cannot contribute either (rejected before the contribution path)', () => {
  const d = decide({ paths: ['members/bob/posts/x/index.md'], role: ROLE.member, effective: { status: 'expired' }, ownedFolder: null, ownerApproved: true, ownerPaid: true });
  assert.equal(d.label, 'rejected-not-a-member');
});

test('members-only: a trial member is a member but cannot publish (rejected-not-paid, distinct from non-member)', () => {
  const d = decide({ paths: ['members/octocat/posts/x/index.md'], role: ROLE.member, effective: TRIAL, ownedFolder: 'octocat' });
  assert.equal(d.label, 'rejected-not-paid'); // not 'rejected-not-a-member' (trial IS a member) and not held
});

// sow-185: the TIER gate. Public presence (post/product/prompt/profile) needs Content Creator; comments need
// only Network Member. A paid member below the required tier is rejected-not-creator (auto-closed with a nudge).
// sow-323: these four cases asserted the OPPOSITE until 2026-09-12. The owner collapsed the two paid plans into
// one, so every paid supporter authors every content type and the merge gate no longer decides audience at all
// (and since 2026-10-16 nobody reviews it either: a paid member's content is live when they publish it). What
// survives here is the fail-closed behaviour on SHAPE: an unclassifiable own-folder path still needs the higher tier.
test('sow-323: a paid supporter publishes own-folder content of every type => pass', () => {
  // Editorial review was retired on 2026-10-16: who opened the PR no longer matters, so a hand-opened PR of the
  // same content merges exactly as one GBTI's publishing app opened (test/editorial-gate.test.mjs).
  for (const p of ['members/octocat/posts/x/index.md', 'members/octocat/projects/y/index.md', 'members/octocat/prompts/z/index.md', 'members/octocat/profile.md']) {
    const d = decide({ paths: [p], role: ROLE.member, effective: PAID, ownedFolder: 'octocat', tier: TIER.member });
    assert.equal(d.check, 'pass', p);
    assert.equal(d.label, 'paid', p);
    assert.equal(d.autoMerge, true, p);
  }
  // the shape guard still discriminates: a path this gate cannot classify is NOT on the member floor
  const odd = decide({ paths: ['members/octocat/mystery/x.md'], role: ROLE.member, effective: PAID, ownedFolder: 'octocat', tier: TIER.member });
  assert.equal(odd.check, 'fail', 'an unclassifiable own-folder path must still need the higher tier');
  assert.equal(odd.label, 'rejected-not-creator');
});

test('sow-185: a Network Member publishing an own-folder comment => pass (member suffices)', () => {
  const d = decide({ paths: ['members/octocat/comments/hello.md'], role: ROLE.member, effective: PAID, ownedFolder: 'octocat', tier: TIER.member });
  assert.equal(d.check, 'pass');
  assert.equal(d.label, 'paid');
});

test('sow-185: a Content Creator publishes every own-folder content type', () => {
  for (const p of ['members/octocat/posts/x/index.md', 'members/octocat/projects/y/index.md', 'members/octocat/prompts/z/index.md', 'members/octocat/profile.md', 'members/octocat/comments/c.md']) {
    const d = decide({ paths: [p], role: ROLE.member, effective: PAID, ownedFolder: 'octocat', tier: TIER.creator });
    assert.equal(d.check, 'pass', p);
    assert.equal(d.label, 'paid', p);
  }
});

test('sow-185: a paid status with tier none (an unmapped price) is denied even for a comment (fail closed)', () => {
  const d = decide({ paths: ['members/octocat/comments/c.md'], role: ROLE.member, effective: PAID, ownedFolder: 'octocat', tier: TIER.none });
  assert.equal(d.check, 'fail');
  assert.equal(d.label, 'rejected-not-creator');
});

test('sow-323 contribution: a paid supporter contributes content into another supporter\'s folder', () => {
  // Both sides sit on the member floor now, so a contribution turns only on the owner's approving review.
  const d = decide({ paths: ['members/bob/posts/x/index.md'], role: ROLE.member, effective: PAID, ownedFolder: 'octocat', tier: TIER.member, ownerApproved: true, ownerPaid: true, ownerTier: TIER.member });
  assert.equal(d.check, 'pass');
  assert.equal(d.label, 'contribution-accepted');
});

test('sow-323 contribution: without the owner\'s approving review it still holds', () => {
  const d = decide({ paths: ['members/bob/posts/x/index.md'], role: ROLE.member, effective: PAID, ownedFolder: 'octocat', tier: TIER.member, ownerApproved: false, ownerPaid: true, ownerTier: TIER.member });
  assert.equal(d.check, 'fail');
  assert.equal(d.label, 'contribution-pending-owner');
});

test('sow-185 contribution: a comment by a Network Member into a Network Member owner folder is accepted', () => {
  const d = decide({ paths: ['members/bob/comments/c.md'], role: ROLE.member, effective: PAID, ownedFolder: 'octocat', tier: TIER.member, ownerApproved: true, ownerPaid: true, ownerTier: TIER.member });
  assert.equal(d.check, 'pass');
  assert.equal(d.label, 'contribution-accepted');
});

test('sow-323 requiredTierFor: every recognised type -> member; an unclassified one, or no set at all -> creator', () => {
  for (const t of ['post', 'project', 'prompt', 'profile', 'comment', 'share']) assert.equal(requiredTierFor([t]), TIER.member, t);
  assert.equal(requiredTierFor(['comment', 'post']), TIER.member, 'a mixed set of recognised types is still the member floor');
  // the fail-closed half, which is the only part of the old rule that survives: `other` is what
  // contentTypesTouched adds for an own-folder path it could not classify, and it must not ride in on a default
  assert.equal(requiredTierFor(['other']), TIER.creator);
  assert.equal(requiredTierFor(['comment', 'other']), TIER.creator, 'one unclassified member spoils the set');
  assert.equal(requiredTierFor([]), TIER.creator);
  assert.equal(requiredTierFor(null), TIER.creator);
  // and ownFolder is inert now rather than removed, so both call sites get the same answer
  assert.equal(requiredTierFor(['share']), requiredTierFor(['share'], { ownFolder: true }));
});

test('SOW-108: a superadmin auto-merges any path they touch, including house/** and Tier S', () => {
  const sup = (paths) => decide({ paths, role: ROLE.superadmin, effective: PAID });
  const q = sup(['house/quotes.yml']);
  assert.equal(q.check, 'pass');
  assert.equal(q.autoMerge, true);
  assert.equal(q.label, 'superadmin-automerge');
  // Tier S too (roles.yml, CODEOWNERS, .github) -> the owner-elected removal of the two-person review
  assert.equal(sup(['house/roles.yml']).autoMerge, true);
  assert.equal(sup(['CODEOWNERS']).autoMerge, true);
  assert.equal(sup(['.github/workflows/x.yml']).autoMerge, true);
});

test('sow-193: a hosted CONTENT branch cannot reach a governance path, superadmin included', () => {
  // Before this, SOW-108 skipped the Tier S hard-fail for a superadmin, so the Worker's HOUSE_CONTENT_PREFIXES
  // allowlist was the ONLY wall between the content-authoring endpoint and roles.yml / CODEOWNERS / .github.
  // The gate is a real second wall now: the SAME superadmin touching the SAME path is allowed from an ordinary
  // branch and refused from a hosted/<id>/ content branch.
  const fromContentBranch = (paths) => decide({ paths, role: ROLE.superadmin, effective: PAID, hostedContent: true });
  const fromOrdinaryBranch = (paths) => decide({ paths, role: ROLE.superadmin, effective: PAID });

  for (const p of ['house/roles.yml', 'CODEOWNERS', '.github/workflows/x.yml']) {
    const blocked = fromContentBranch([p]);
    assert.equal(blocked.check, 'fail', `${p} must be refused from a content branch`);
    assert.equal(blocked.label, 'rejected-escalation');
    assert.equal(blocked.autoMerge, false);
    // The control: SOW-108 is untouched for an ordinary superadmin PR.
    assert.equal(fromOrdinaryBranch([p]).autoMerge, true, `${p} must still auto-merge from an ordinary branch`);
  }

  // Tier A (the rest of house/**) is refused from a content branch too.
  assert.equal(fromContentBranch(['house/quotes.yml']).check, 'fail');
  assert.equal(fromOrdinaryBranch(['house/quotes.yml']).autoMerge, true);

  // ALL of house/** is refused from a content branch, house/posts/** included, because isTierA covers
  // everything under house/ except roles.yml. That is deliberate rather than a rough edge: the owner decided
  // (2026-08-08) that house CONTENT moves to members/gbtilabs/ and house/ keeps only settings and config, so
  // a content-authoring branch has no legitimate reason to reach house/** at all. Shipping this strict costs
  // nothing today either, since hosted house authoring is already refused client-side at operations.mjs:625.
  assert.equal(fromContentBranch(['house/posts/x/index.md']).check, 'fail');

  // A member publishing their OWN content from a hosted branch is completely unaffected.
  const own = decide({ paths: ['members/alice/posts/x/index.md'], role: ROLE.member, effective: PAID, ownedFolder: 'alice', tier: TIER.creator, hostedContent: true });
  assert.equal(own.check, 'pass');
});

test('SOW-108: an admin house edit still needs review; a non-privileged Tier/house PR still hard-fails', () => {
  const admin = decide({ paths: ['house/quotes.yml'], role: ROLE.admin, effective: PAID });
  assert.equal(admin.check, 'pass');
  assert.equal(admin.autoMerge, false); // admins are unchanged: house edits fall to code-owner review
  assert.equal(admin.label, 'admin-review');
  // an admin cannot touch Tier S (roles.yml) at all
  assert.equal(decide({ paths: ['house/roles.yml'], role: ROLE.admin, effective: PAID }).label, 'rejected-escalation');
  // a plain member touching house is rejected
  assert.equal(decide({ paths: ['house/quotes.yml'], role: ROLE.member, effective: PAID }).label, 'rejected-escalation');
});

test('contributionTarget resolves a single other owner, else null', () => {
  assert.equal(contributionTarget(['members/bob/posts/x/index.md'], 'octocat'), 'bob');
  assert.equal(contributionTarget(['members/octocat/posts/x/index.md'], 'octocat'), null); // own folder
  assert.equal(contributionTarget(['members/bob/posts/x/index.md', 'members/carol/p/y/index.md'], 'octocat'), null); // two owners
  assert.equal(contributionTarget(['members/bob/posts/x/index.md', 'house/roles.yml'], 'octocat'), null); // protected
  assert.equal(contributionTarget(['members/octocat/../bob/x.md'], 'octocat'), null); // non-canonical
});

test('isContributionToFolder is the owner-side mirror of contributionTarget (SOW-028)', () => {
  // True only when every path sits cleanly inside members/<owner>/.
  assert.equal(isContributionToFolder(['members/bob/posts/x/index.md'], 'bob'), true);
  assert.equal(isContributionToFolder(['members/bob/posts/x/index.md', 'members/bob/projects/y/index.md'], 'bob'), true);
  assert.equal(isContributionToFolder(['members/carol/posts/z/index.md'], 'bob'), false); // another folder
  assert.equal(isContributionToFolder(['members/bob/posts/x/index.md', 'house/roles.yml'], 'bob'), false); // mixed w/ infra
  assert.equal(isContributionToFolder(['members/bob/posts/x/index.md', 'members/carol/p/y/index.md'], 'bob'), false); // two owners
  assert.equal(isContributionToFolder(['members/bob/../carol/x.md'], 'bob'), false); // non-canonical
  assert.equal(isContributionToFolder(['members/bobby/posts/x/index.md'], 'bob'), false); // prefix is not a path boundary
  assert.equal(isContributionToFolder([], 'bob'), false); // empty
  // SOW-093: a share is the member's own activity stream, not a contribution to review (was wrongly true).
  assert.equal(isContributionToFolder(['members/bob/shares/20260701-x.md'], 'bob'), false);
  assert.equal(isContributionToFolder(['members/bob/posts/x/index.md', 'members/bob/shares/s.md'], 'bob'), false); // a post + a share is not a clean contribution
  assert.equal(isContributionToFolder(['members/bob/comments/c1.md'], 'bob'), true); // comments still count (unchanged by the shares fix)
  assert.equal(isContributionToFolder(['members/bob/posts/x/index.md'], null), false); // no owner folder
});

test('member editing house/bans.yml => rejected escalation', () => {
  const d = decide({ paths: ['house/bans.yml'], role: ROLE.member, effective: PAID, ownedFolder: 'octocat' });
  assert.equal(d.check, 'fail');
  assert.equal(d.label, 'rejected-escalation');
});

test('member editing house/grandfathered.yml (self-grant attempt) => rejected escalation', () => {
  const d = decide({ paths: ['house/grandfathered.yml'], role: ROLE.member, effective: PAID, ownedFolder: 'octocat' });
  assert.equal(d.check, 'fail');
  assert.equal(d.label, 'rejected-escalation');
});

test('member editing house/roles.yml => rejected escalation', () => {
  const d = decide({ paths: ['house/roles.yml'], role: ROLE.member, effective: PAID, ownedFolder: 'octocat' });
  assert.equal(d.check, 'fail');
  assert.equal(d.label, 'rejected-escalation');
});

test('member editing .github workflow (gate tampering) => rejected escalation', () => {
  const d = decide({ paths: ['.github/workflows/pr-membership-gate.yml'], role: ROLE.member, effective: PAID, ownedFolder: 'octocat' });
  assert.equal(d.check, 'fail');
  assert.equal(d.label, 'rejected-escalation');
});

test('member editing infra (src/, root config, CODEOWNERS) => rejected escalation', () => {
  for (const p of ['src/pages/index.astro', 'package.json', 'CODEOWNERS', 'scripts/reconcile.mjs']) {
    const d = decide({ paths: [p], role: ROLE.member, effective: PAID, ownedFolder: 'octocat' });
    assert.equal(d.check, 'fail', p);
    assert.equal(d.label, 'rejected-escalation', p);
  }
});

test('member mixing own content with a sneaky house file => rejected (whole PR fails)', () => {
  const d = decide({
    paths: ['members/octocat/posts/x/index.md', 'house/grandfathered.yml'],
    role: ROLE.member,
    effective: PAID,
    ownedFolder: 'octocat',
  });
  assert.equal(d.check, 'fail');
  assert.equal(d.label, 'rejected-escalation');
});

test('moderator deplatforming another members content => pass', () => {
  const d = decide({ paths: ['members/someone-else/posts/x/index.md'], role: ROLE.moderator, effective: TRIAL, ownedFolder: 'mod-folder' });
  assert.equal(d.check, 'pass');
  assert.equal(d.label, 'admin-review');
  assert.equal(d.autoMerge, false);
});

test('moderator editing bans.yml => rejected (ban is admin-only)', () => {
  const d = decide({ paths: ['house/bans.yml'], role: ROLE.moderator, effective: PAID, ownedFolder: 'mod-folder' });
  assert.equal(d.check, 'fail');
  assert.equal(d.label, 'rejected-escalation');
});

test('admin editing bans.yml => pass', () => {
  const d = decide({ paths: ['house/bans.yml'], role: ROLE.admin, effective: TRIAL, ownedFolder: null });
  assert.equal(d.check, 'pass');
});

test('admin editing roles.yml (self-promotion attempt) => rejected escalation', () => {
  const d = decide({ paths: ['house/roles.yml'], role: ROLE.admin, effective: PAID, ownedFolder: null });
  assert.equal(d.check, 'fail');
  assert.equal(d.label, 'rejected-escalation');
});

test('superadmin editing roles.yml => pass', () => {
  const d = decide({ paths: ['house/roles.yml'], role: ROLE.superadmin, effective: PAID, ownedFolder: null });
  assert.equal(d.check, 'pass');
});

test('reconcile bot (isBot) disabling another members content => pass', () => {
  const d = decide({ paths: ['members/someone-else/posts/x/index.md'], role: ROLE.member, effective: { status: 'none' }, ownedFolder: null, isBot: true });
  assert.equal(d.check, 'pass');
});

test('isBot is a floor, not an override: an unprivileged bot becomes admin (cannot touch roles.yml)', () => {
  const d = decide({ paths: ['house/roles.yml'], role: ROLE.member, effective: { status: 'none' }, ownedFolder: null, isBot: true });
  assert.equal(d.check, 'fail');
  assert.equal(d.label, 'rejected-escalation'); // admin floor, not superadmin
});

test('a bot that is also superadmin keeps superadmin powers (may edit roles.yml)', () => {
  const d = decide({ paths: ['house/roles.yml'], role: ROLE.superadmin, effective: { status: 'none' }, ownedFolder: null, isBot: true });
  assert.equal(d.check, 'pass'); // superadmin not demoted to admin by isBot
});

test('banned admin is still deplatformed (ban beats privilege)', () => {
  const d = decide({ paths: ['members/someone-else/posts/x/index.md'], role: ROLE.admin, effective: BANNED, ownedFolder: null });
  assert.equal(d.check, 'fail');
  assert.equal(d.label, 'banned');
});

test('empty PR (no changed paths) does not auto-pass', () => {
  const d = decide({ paths: [], role: ROLE.member, effective: PAID, ownedFolder: 'octocat' });
  assert.equal(d.autoMerge, false);
});

test('classifyPaths buckets own vs other vs tiers', () => {
  const c = classifyPaths(
    ['members/octocat/posts/a/index.md', 'members/bob/posts/b/index.md', 'house/bans.yml', 'house/roles.yml', 'src/x.ts'],
    'octocat',
  );
  assert.deepEqual(c.ownPaths, ['members/octocat/posts/a/index.md']);
  assert.deepEqual(c.otherMemberPaths, ['members/bob/posts/b/index.md']);
  assert.deepEqual(c.tierA, ['house/bans.yml']);
  assert.deepEqual(c.tierS.sort(), ['house/roles.yml', 'src/x.ts'].sort());
  assert.deepEqual(c.unclean, []);
  assert.equal(c.ownFolderOnly, false);
});

test('contentTypesTouched reports published types', () => {
  const types = contentTypesTouched(
    ['members/octocat/profile.md', 'members/octocat/posts/a/index.md', 'members/octocat/projects/b/index.md'],
    'octocat',
  ).sort();
  assert.deepEqual(types, ['post', 'profile', 'project']); // .sort() is alphabetical; sow-196 moved product -> project
});

// sow-293 REVERSES the sow-218 rule these tests used to pin, by owner ruling of 2026-09-03. They are
// rewritten rather than deleted, because the reversal is narrow and the half that did NOT change is now the
// easier half to break by accident.
//
// WAS (sow-218): any share required Content Creator.
// IS  (sow-293): a member's OWN-FOLDER share sits on the Network Member floor, because sharing opened to
//                every paid member. Only PUBLIC sharing stays Content Creator, and the gate cannot see
//                visibility (it reads changed PATHS only, by design), so the website enforces that half and
//                the gate admits own-folder shares at member tier. The accepted cost is recorded on
//                requiredTierFor: a paying member who hand-builds a PR can publish one public share.
//
// The relaxation is OPT-IN (`{ ownFolder: true }`), so contributing a share into SOMEBODY ELSE'S folder still
// demands creator. That was not part of the ruling and gets the strict default; the test below pins it.
test('sow-293: a Network Member posting an OWN-FOLDER share => pass (reverses sow-218)', () => {
  const d = decide({ paths: ['members/octocat/shares/2026-08-11-hello.md'], role: ROLE.member, effective: PAID, ownedFolder: 'octocat', tier: TIER.member });
  assert.equal(d.check, 'pass', 'sharing opened to every paid member on 2026-09-03');
  assert.equal(d.autoMerge, true);
});

test('sow-293: a Content Creator posting an own-folder SHARE => pass', () => {
  const d = decide({ paths: ['members/octocat/shares/2026-08-11-hello.md'], role: ROLE.member, effective: PAID, ownedFolder: 'octocat', tier: TIER.creator });
  assert.equal(d.check, 'pass');
  assert.equal(d.autoMerge, true);
});

test('sow-323: contributing a share to ANOTHER member\'s folder needs that owner\'s approving review', () => {
  // sow-293 refused this outright at the tier. With one paid plan there is no tier left to refuse it, so the
  // control is the folder owner's review, and this asserts the refusal did not simply vanish.
  const d = decide({ paths: ['members/someone-else/shares/x.md'], role: ROLE.member, effective: PAID, ownedFolder: 'octocat', tier: TIER.member });
  assert.equal(d.check, 'fail', 'a share in someone else\'s stream still does not land unreviewed');
  assert.equal(d.label, 'contribution-pending-owner');
});

test('sow-323: a bundle of own-folder types rides the member floor; an unclassified path in it does not', () => {
  const d = decide({
    paths: ['members/octocat/shares/2026-08-11-hello.md', 'members/octocat/comments/c.md', 'members/octocat/posts/p/index.md'],
    role: ROLE.member, effective: PAID, ownedFolder: 'octocat', tier: TIER.member,
  });
  assert.equal(d.check, 'pass', 'shares, comments and posts are all on the member floor now');

  // The discriminating half: one path this gate cannot classify still raises the floor, so the pass above is
  // not simply "everything passes".
  const withMystery = decide({
    paths: ['members/octocat/shares/s.md', 'members/octocat/mystery/m.md'],
    role: ROLE.member, effective: PAID, ownedFolder: 'octocat', tier: TIER.member,
  });
  assert.equal(withMystery.check, 'fail', 'an unclassified path in the bundle must still raise the floor');
  assert.equal(withMystery.label, 'rejected-not-creator');
});

test('sow-293: contentTypesTouched CLASSIFIES a share, and still reports anything else as TYPE_OTHER', () => {
  // A share reports as 'share' now rather than falling through to TYPE_OTHER. `shares` stays OUT of
  // CONTENT_DIRS, so isContributionToFolder still does not treat a share as a reviewable contribution: the
  // two questions that one list used to answer together are now separate.
  assert.deepEqual(contentTypesTouched(['members/octocat/shares/x.md'], 'octocat'), ['share']);
  // The fail-closed fallback is untouched for everything else, which is the sow-218 fix this must not undo.
  assert.deepEqual(contentTypesTouched(['members/octocat/favorites.yml'], 'octocat'), [TYPE_OTHER]);
  assert.deepEqual(
    contentTypesTouched(['members/octocat/shares/x.md', 'members/octocat/comments/c.md'], 'octocat').sort(),
    ['comment', 'share'],
  );
  // A path outside the owned folder is still not this function's business; other branches handle those.
  assert.deepEqual(contentTypesTouched(['members/someone-else/shares/x.md'], 'octocat'), []);
});

test('sow-323: ownFolder is INERT, and the unclassified fallback does not relax under it either', () => {
  // sow-293 made the share relaxation opt-in, so the default stayed strict and the contribution call site got
  // the strict answer by not opting in. With one paid plan both call sites want the same answer, so the
  // parameter is inert. It is KEPT in the signature rather than removed, and this is the pin that says so: if
  // somebody re-introduces a per-type floor, these equalities break and they are told, instead of the
  // contribution site silently changing behaviour.
  for (const set of [['share'], ['comment'], ['post'], ['share', 'comment'], ['share', 'post']]) {
    assert.equal(requiredTierFor(set), requiredTierFor(set, { ownFolder: true }), JSON.stringify(set));
  }
  assert.equal(requiredTierFor([TYPE_OTHER], { ownFolder: true }), TIER.creator, 'the unclassified fallback must not relax');
});

test('sow-218: requiredTierFor demands creator as soon as ONE unclassified type is present', () => {
  assert.equal(requiredTierFor([TYPE_OTHER]), TIER.creator);
  assert.equal(requiredTierFor(['comment', TYPE_OTHER]), TIER.creator);
  assert.equal(requiredTierFor(['comment']), TIER.member, 'comments-only still relaxes, as designed');
});
