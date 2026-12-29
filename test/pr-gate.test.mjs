// SOW-005 PR-gate tests. Drives the pure core evaluatePR() with fixture PR-event payloads and
// in-memory overrides Maps. sow-510: the gate has no Stripe client; the member list is the whole answer. No network, no secrets, no GitHub. Confirms the gate
// reuses decide() and fails closed.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { evaluatePR, parseEvent, STATUS_CONTEXT, shouldAutoClose, shouldAutoMerge, CLOSE_LABELS, CLOSE_NUDGE } from '../scripts/pr-gate.mjs';

// ---- fixtures --------------------------------------------------------------

// github_id -> username folder map (house/members-index.yml shape, already parsed).
const MEMBERS_INDEX = new Map([
  ['100', 'octocat'], // paid member
  ['200', 'signedin'], // a free account that has a folder
  ['300', 'badactor'], // member who tries to escalate
  ['900', 'adminuser'], // admin
]);

// roles.yml -> github_id -> role.
const ROLES = new Map([['900', 'admin']]);

const EMPTY_BANS = new Map();
/** The members: 100 and 300. Nobody else here is one. */
const MEMBERS = new Map([['100', { github_id: '100', reason: 'coupon:CODEABLE7F3Q' }], ['300', { github_id: '300' }]]);

function overrides({ roles = ROLES, bans = EMPTY_BANS, grandfathers = MEMBERS } = {}) {
  return { roles, bans, grandfathers, membersIndex: MEMBERS_INDEX };
}

const NOW = new Date('2026-06-02T00:00:00Z');

// A PR-event payload fixture (the pull_request_target event shape the gate reads).
function event({ number = 1, authorId, headSha = 'sha-' + number }) {
  return { number, pull_request: { number, user: { id: authorId }, head: { sha: headSha } } };
}

// ---- core decision matrix --------------------------------------------------

test('a member editing only their own folder -> success + paid (auto-merge)', async () => {
  const ev = event({ authorId: 100 });
  const d = await evaluatePR({
    author: ev.pull_request.user.id,
    paths: ['members/octocat/posts/hello/index.md'],
    overrides: overrides(),
    now: NOW,
  });
  assert.equal(d.check, 'pass');
  assert.equal(d.label, 'paid');
  assert.equal(d.autoMerge, true);
  assert.equal(d.status, 'paid');
});

// 2026-10-16: editorial review is retired. The hold was aimed at a plain MEMBER-tier author whose PR the publishing app
// did NOT open (the opener is the member, not the bot), read through the same
// parseEvent the gate runs. Every reviewed content type must pass and auto-merge.
test('member-tier author, own-folder content PR opened by hand (not the app) -> success + paid + auto-merge', async () => {
  const handOpened = { number: 9, pull_request: { number: 9, user: { id: 100 }, head: { sha: 'h9', ref: 'my-post', repo: { id: 2, owner: { id: 100 } } }, base: { repo: { id: 1 } } } };
  const ev = parseEvent(handOpened, '999');
  assert.equal(ev.botOpened, false);
  for (const paths of [
    ['members/octocat/posts/hello/index.md', 'members/octocat/_enc/post-hello-body.enc'],
    ['members/octocat/projects/tool/index.md'],
    ['members/octocat/prompts/ask/index.md'],
    ['members/octocat/shares/20261016120000-x.md'],
  ]) {
    const d = await evaluatePR({ author: ev.author, paths, overrides: overrides(), now: NOW });
    assert.equal(d.tier, 'member', paths[0]);
    assert.equal(d.check, 'pass', paths[0]);
    assert.equal(d.label, 'paid', `${paths[0]}: never held-for-review`);
    assert.equal(d.autoMerge, true, paths[0]);
    assert.equal(shouldAutoMerge(d, paths), true, paths[0]);
  }
});

test('an account that is not a member -> rejected, even with a folder of its own', async () => {
  const ev = event({ authorId: 200 });
  const d = await evaluatePR({ author: ev.pull_request.user.id, paths: ['members/signedin/profile.md'], overrides: overrides(), now: NOW });
  assert.equal(d.check, 'fail');
  assert.equal(d.label, 'rejected-not-a-member');
  assert.equal(d.autoMerge, false);
  assert.equal(d.status, 'none');
});

test('sow-510: a grant for life passes, one that has ended does not, and a ban beats both', async () => {
  const paths = ['members/octocat/posts/hello/index.md'];
  const gate = (over) => evaluatePR({ author: 100, paths, overrides: overrides(over), now: NOW });
  assert.equal((await gate({ grandfathers: new Map([['100', { github_id: '100', until: null }]]) })).label, 'paid');
  assert.equal((await gate({ grandfathers: new Map([['100', { github_id: '100', until: '2027-01-01' }]]) })).label, 'paid', 'a date still ahead');
  assert.equal((await gate({ grandfathers: new Map([['100', { github_id: '100', until: '2026-01-01' }]]) })).check, 'fail');
  assert.equal((await gate({ bans: new Map([['100', { github_id: '100' }]]) })).check, 'fail');
});

test('member touching house/roles.yml -> failure + rejected-escalation', async () => {
  const ev = event({ authorId: 300 });
  const d = await evaluatePR({
    author: ev.pull_request.user.id,
    paths: ['house/roles.yml'],
    overrides: overrides(),
    now: NOW,
  });
  assert.equal(d.check, 'fail');
  assert.equal(d.label, 'rejected-escalation');
});

test("member editing another member's folder with no owner approval -> held contribution", async () => {
  const ev = event({ authorId: 300 });
  const d = await evaluatePR({
    author: ev.pull_request.user.id,
    paths: ['members/octocat/posts/steal/index.md'],
    overrides: overrides(),
    now: NOW,
  });
  assert.equal(d.check, 'fail');
  assert.equal(d.label, 'contribution-pending-owner');
  assert.equal(d.contributionTarget, 'octocat');
});

test('contribution merges when the folder owner approved and is paid', async () => {
  const ev = event({ authorId: 300 });
  // resolveOwner is what main() builds from the reviews API + owner Stripe status; here it is faked.
  const resolveOwner = async (owner) => {
    assert.equal(owner, 'octocat');
    return { ownerApproved: true, ownerPaid: true, ownerTier: 'creator' }; // sow-185: owner is a Content Creator (folder can host a post)
  };
  const d = await evaluatePR({
    author: ev.pull_request.user.id,
    paths: ['members/octocat/posts/improve/index.md'],
    overrides: overrides(),
    now: NOW,
    resolveOwner,
  });
  assert.equal(d.check, 'pass');
  assert.equal(d.label, 'contribution-accepted');
  assert.equal(d.autoMerge, false);
});

test('contribution stays held when the owner approved but is not paid', async () => {
  const ev = event({ authorId: 300 });
  const resolveOwner = async () => ({ ownerApproved: true, ownerPaid: false });
  const d = await evaluatePR({
    author: ev.pull_request.user.id,
    paths: ['members/octocat/posts/improve/index.md'],
    overrides: overrides(),
    now: NOW,
    resolveOwner,
  });
  assert.equal(d.check, 'fail');
  assert.equal(d.label, 'contribution-pending-owner');
});

test('admin disabling another member (status flip) -> success', async () => {
  const ev = event({ authorId: 900 });
  const d = await evaluatePR({
    author: ev.pull_request.user.id,
    paths: ['members/octocat/posts/hello/index.md'],
    overrides: overrides(),
    now: NOW,
  });
  assert.equal(d.check, 'pass');
  // Cross-folder change by a privileged author falls to admin review (auto-merge off).
  assert.equal(d.label, 'admin-review');
  assert.equal(d.autoMerge, false);
  assert.equal(d.role, 'admin');
});

test('admin editing only their OWN folder -> success + auto-merge (staff own-folder content)', async () => {
  const ev = event({ authorId: 900 });
  const paths = ['members/adminuser/posts/hello/index.md'];
  const d = await evaluatePR({
    author: ev.pull_request.user.id,
    paths,
    overrides: overrides(),
    now: NOW,
  });
  assert.equal(d.check, 'pass');
  assert.equal(d.autoMerge, true); // own-folder staff content is auto-merge eligible
  assert.equal(d.role, 'admin');
  assert.equal(shouldAutoMerge(d, paths), true); // ...and the actuator fires for it
});

// ---- additional fail-closed / override coverage ----------------------------

test('banned author -> failure + banned, overriding paid status', async () => {
  const ev = event({ authorId: 100 });
  const d = await evaluatePR({
    author: ev.pull_request.user.id,
    paths: ['members/octocat/posts/hello/index.md'],
    overrides: overrides({ bans: new Map([['100', { github_id: '100' }]]) }),
    now: NOW,
  });
  assert.equal(d.check, 'fail');
  assert.equal(d.label, 'banned');
});

// sow-323: this asserted a REJECTION until 2026-09-12, and the rejection was the whole subject of sow-301: the
// owner's Q15 flip made a tierless grandfather resolve to member, which put every grandfathered account below the
// publishing floor. There were twenty-two of them. Collapsing the two paid plans into one removes the floor, so
// the case now asserts the outcome sow-301 was filed to restore. What gates their PUBLIC audience instead is the
// superadmin approval in membership-author.mjs, which this gate never sees.
test('sow-323: a grandfathered author (tierless -> member) publishes, and is still effective-paid', async () => {
  const ev = event({ authorId: 100 });
  const d = await evaluatePR({
    author: ev.pull_request.user.id,
    paths: ['members/octocat/profile.md'],
    overrides: overrides({ grandfathers: new Map([['100', { github_id: '100' }]]) }),
    now: NOW,
  });
  assert.equal(d.check, 'pass');
  assert.equal(d.status, 'paid'); // the grandfather confers effective-paid, and the tier no longer gates publishing
});

test('unmapped author (no folder, no customer) -> rejected-not-a-member, never default-open', async () => {
  const ev = event({ authorId: 555 });
  const d = await evaluatePR({
    author: ev.pull_request.user.id,
    paths: ['members/someoneelse/posts/x/index.md'],
    overrides: overrides(),
    now: NOW,
  });
  // A visitor with no customer is not a member; the members-only gate rejects before anything else.
  assert.equal(d.check, 'fail');
  assert.equal(d.label, 'rejected-not-a-member');
});

test('shouldAutoClose closes a content PR from somebody who is not a member, and nothing else', () => {
  // It used to ask whether the Stripe lookup was healthy, so an outage never closed anybody's work. The list this reads now
  // is loaded before any decision, and the gate stops there when it cannot be read (test/pr-gate-*.test.mjs).
  for (const label of ['rejected-not-a-member', 'rejected-not-paid']) assert.equal(shouldAutoClose(label), true, label);
  for (const label of ['contribution-pending-owner', 'paid', 'admin-review', 'rejected-escalation', '', undefined]) assert.equal(shouldAutoClose(label), false, String(label));
});

test('shouldAutoMerge: a passing own-folder member PR auto-merges; a protected-path or non-pass PR never does', () => {
  const ownFolder = ['members/alice/posts/hello/index.md', 'members/alice/_enc/hello-body.enc'];
  // passing own-folder paid/admin content -> auto-merge
  assert.equal(shouldAutoMerge({ check: 'pass', autoMerge: true }, ownFolder), true);
  // defense-in-depth: autoMerge flagged but a path escapes members/ -> NEVER machine-merge (protected paths must be reviewed)
  assert.equal(shouldAutoMerge({ check: 'pass', autoMerge: true }, ['members/alice/profile.md', 'house/roles.yml']), false);
  assert.equal(shouldAutoMerge({ check: 'pass', autoMerge: true }, ['.github/workflows/x.yml']), false);
  // not flagged for auto-merge (a held contribution, a rejected trial) -> never
  assert.equal(shouldAutoMerge({ check: 'pass', autoMerge: false }, ownFolder), false);
  // a failing gate never auto-merges, even if autoMerge were somehow set
  assert.equal(shouldAutoMerge({ check: 'fail', autoMerge: true }, ownFolder), false);
  // empty / missing paths -> never (cannot prove own-folder)
  assert.equal(shouldAutoMerge({ check: 'pass', autoMerge: true }, []), false);
  assert.equal(shouldAutoMerge({ check: 'pass', autoMerge: true }, undefined), false);
  // SOW-108: a superadmin-automerge decision fires on ANY path, including house/** + Tier S
  assert.equal(shouldAutoMerge({ check: 'pass', autoMerge: true, label: 'superadmin-automerge' }, ['house/quotes.yml']), true);
  assert.equal(shouldAutoMerge({ check: 'pass', autoMerge: true, label: 'superadmin-automerge' }, ['house/roles.yml', 'CODEOWNERS']), true);
  // ...but only when the gate actually passed with autoMerge set (the label alone never merges a failing PR)
  assert.equal(shouldAutoMerge({ check: 'fail', autoMerge: true, label: 'superadmin-automerge' }, ['house/quotes.yml']), false);
});

test('CLOSE_NUDGE says who publishes and that nothing is lost, and sells nothing', () => {
  for (const label of CLOSE_LABELS) assert.ok(CLOSE_NUDGE[label], `a nudge exists for ${label}`);
  assert.match(CLOSE_NUDGE['rejected-not-a-member'], /nothing is lost/i);
  assert.match(CLOSE_NUDGE['rejected-not-paid'], /nothing is lost/i);
  assert.match(CLOSE_NUDGE['rejected-not-paid'], /privately/i, 'says where drafts are kept');
  // SOW-075: NEITHER nudge may tell the author to "reopen" the closed PR (after upgrading they publish afresh).
  // sow-274: and neither may send anyone to a fork. Drafts are saved privately in the member's account now, so a
  // nudge that still said "your draft stays on your own fork" would point a trial member at nothing.
  for (const label of ['rejected-not-a-member', 'rejected-not-paid']) {
    assert.doesNotMatch(CLOSE_NUDGE[label], /fork/i, `${label} still talks about a fork`);
    assert.doesNotMatch(CLOSE_NUDGE[label], /reopen/i, `${label} must not say "reopen"`);
    assert.match(CLOSE_NUDGE[label], /for members of the network/i, `${label} states who publishes`);
    assert.doesNotMatch(CLOSE_NUDGE[label], /trial|upgrade|paid|sign up/i, `${label} offers something to buy (sow-510)`);
  }
});

test('bot author (botId) is treated as admin and is membership-exempt', async () => {
  const ev = event({ authorId: 4242 });
  const d = await evaluatePR({
    author: ev.pull_request.user.id,
    paths: ['members/octocat/posts/hello/index.md'],
    overrides: overrides({ roles: new Map() }), // bot not even in roles.yml here
    botId: 4242,
    now: NOW,
  });
  assert.equal(d.check, 'pass');
  assert.equal(d.role, 'member'); // raw role is member; isBot promotes it inside decide()
});

// ---- exported constant -----------------------------------------------------

test('the status check context is the branch-protection required check name', () => {
  assert.equal(STATUS_CONTEXT, 'membership-gate');
});
