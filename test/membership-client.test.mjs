// SOW-011: the client-side publish-eligibility (membership.mjs) + the operations.publish choke point.
// Pure, no network: the status oracle + the host reader are injected. Mirrors the gate's precedence so the
// client blocks exactly the publishes the gate would reject.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  effectiveMembership,
  canPublish,
  canStageDrafts,
  canSeeNews,
  canFollow,
  canSave,
  canBrowse,
  isBlockedFromPublishing,
  isLockedMembership,
  upgradePromptKind,
  lockedAccountCopy,
  bannedIdsFromText,
  grandfathersFromText,
  grandfatherActive,
  fetchStripeStatus,
  resolveMembership,
} from '../client/src/membership.mjs';
import { publish, getStatus, OperationError } from '../client/src/operations.mjs';

// ---- effectiveMembership precedence (ban > staff > grandfather > stripe) ----
test('effectiveMembership folds the git overrides with the gate precedence', () => {
  const roles = new Map([['10', 'admin']]);
  const banned = new Set(['20']);
  const grandfathers = new Map([['30', { github_id: '30' }]]);
  // plain Stripe statuses pass through
  assert.equal(effectiveMembership({ githubId: '1', stripeStatus: 'paid' }), 'paid');
  assert.equal(effectiveMembership({ githubId: '1', stripeStatus: 'trialing' }), 'trialing');
  assert.equal(effectiveMembership({ githubId: '1', stripeStatus: 'none' }), 'none');
  // staff is paid-equivalent even with no sub
  assert.equal(effectiveMembership({ githubId: '10', stripeStatus: 'expired', roles }), 'paid');
  // grandfather is paid-equivalent even with no sub
  assert.equal(effectiveMembership({ githubId: '30', stripeStatus: 'none', grandfathers }), 'paid');
  // a ban overrides everything (even a paid sub, even staff)
  assert.equal(effectiveMembership({ githubId: '20', stripeStatus: 'paid', banned }), 'banned');
  assert.equal(effectiveMembership({ githubId: '20', stripeStatus: 'paid', roles: new Map([['20', 'admin']]), banned }), 'banned');
  // missing oracle -> unknown
  assert.equal(effectiveMembership({ githubId: '1' }), 'unknown');
});

test('canPublish + isBlockedFromPublishing: only paid publishes; unknown is not blocked (fails open)', () => {
  assert.equal(canPublish('paid'), true);
  for (const s of ['trialing', 'expired', 'cancelled', 'none', 'banned', 'unknown']) assert.equal(canPublish(s), false);
  for (const s of ['trialing', 'expired', 'cancelled', 'none', 'banned']) assert.equal(isBlockedFromPublishing(s), true);
  assert.equal(isBlockedFromPublishing('paid'), false);
  assert.equal(isBlockedFromPublishing('unknown'), false); // unknown fails OPEN to the gate
});

test('canStageDrafts (SOW-082): trial + paid may save drafts privately; free/lapsed/banned may not', () => {
  for (const s of ['paid', 'trialing']) assert.equal(canStageDrafts(s), true);
  for (const s of ['expired', 'cancelled', 'none', 'banned', 'unknown']) assert.equal(canStageDrafts(s), false);
  // staging is BROADER than publishing (trial can stage but not publish) and NARROWER than canSave (no lapsed/free)
  assert.equal(canStageDrafts('trialing') && !canPublish('trialing'), true);
  assert.equal(canSave('none') && !canStageDrafts('none'), true);
});

test('override parsers tolerate missing/garbage text and read the github_id lists', () => {
  assert.deepEqual([...bannedIdsFromText('bans:\n  - github_id: "5"\n  - 6\n')].sort(), ['5', '6']);
  assert.deepEqual([...bannedIdsFromText(null)], []);
  assert.deepEqual([...bannedIdsFromText(': not yaml :')], []);
  const g = grandfathersFromText('grandfathered:\n  - github_id: "7"\n  - github_id: "8"\n    until: "2020-01-01"\n');
  assert.ok(g.has('7'));
  assert.equal(grandfatherActive(g.get('7')), true); // no until -> active
  assert.equal(grandfatherActive(g.get('8')), false); // past until -> expired
  assert.equal(grandfatherActive(g.get('8'), new Date('2019-01-01').getTime()), true); // before until -> active
  assert.equal(grandfatherActive({ until: 'not-a-date' }), false); // unparseable -> fail closed
});

// ---- fetchStripeStatus: injected oracle, fails open on any error ----
test('fetchStripeStatus returns the oracle body ({ status, effectiveStatus, couponUntil, paidTier }), failing open on any error', async () => {
  const ok = await fetchStripeStatus({ token: 't', signupBase: 'https://s', fetch: async () => ({ ok: true, json: async () => ({ status: 'trialing' }) }) });
  assert.deepEqual(ok, { status: 'trialing', effectiveStatus: 'unknown', couponUntil: null, paidTier: 'none', folder: null }); // older oracle omits effectiveStatus/paidTier -> fail-closed to 'unknown'/'none'
  // sow-213 R2: the server-folded effectiveStatus is carried through verbatim when present; a non-string fails closed to 'unknown'.
  assert.equal((await fetchStripeStatus({ token: 't', signupBase: 'https://s', fetch: async () => ({ ok: true, json: async () => ({ status: 'trialing', effectiveStatus: 'paid' }) }) })).effectiveStatus, 'paid');
  assert.equal((await fetchStripeStatus({ token: 't', signupBase: 'https://s', fetch: async () => ({ ok: true, json: async () => ({ status: 'trialing', effectiveStatus: 5 }) }) })).effectiveStatus, 'unknown');
  const withUntil = await fetchStripeStatus({ token: 't', signupBase: 'https://s', fetch: async () => ({ ok: true, json: async () => ({ status: 'paid', effectiveStatus: 'paid', couponUntil: '2027-07-18T00:00:00.000Z' }) }) });
  assert.deepEqual(withUntil, { status: 'paid', effectiveStatus: 'paid', couponUntil: '2027-07-18T00:00:00.000Z', paidTier: 'none', folder: null });
  // sow-185: the oracle's authoritative paidTier is carried through verbatim; a non-string fails closed to 'none'.
  assert.equal((await fetchStripeStatus({ token: 't', signupBase: 'https://s', fetch: async () => ({ ok: true, json: async () => ({ status: 'paid', paidTier: 'creator' }) }) })).paidTier, 'creator');
  assert.equal((await fetchStripeStatus({ token: 't', signupBase: 'https://s', fetch: async () => ({ ok: true, json: async () => ({ status: 'paid', paidTier: 'member' }) }) })).paidTier, 'member');
  assert.equal((await fetchStripeStatus({ token: 't', signupBase: 'https://s', fetch: async () => ({ ok: true, json: async () => ({ status: 'paid', paidTier: 5 }) }) })).paidTier, 'none');
  assert.deepEqual(await fetchStripeStatus({ token: 't', signupBase: 'https://s', fetch: async () => ({ ok: false }) }), { status: 'unknown', effectiveStatus: 'unknown', couponUntil: null, paidTier: 'none', folder: null });
  assert.deepEqual(await fetchStripeStatus({ token: 't', signupBase: 'https://s', fetch: async () => { throw new Error('net'); } }), { status: 'unknown', effectiveStatus: 'unknown', couponUntil: null, paidTier: 'none', folder: null });
  assert.deepEqual(await fetchStripeStatus({ token: '', signupBase: 'https://s' }), { status: 'unknown', effectiveStatus: 'unknown', couponUntil: null, paidTier: 'none', folder: null }); // no token -> no call
  assert.deepEqual(await fetchStripeStatus({ token: 't', signupBase: '' }), { status: 'unknown', effectiveStatus: 'unknown', couponUntil: null, paidTier: 'none', folder: null }); // no base -> no call
});

test('sow-213 R2: resolveMembership TRUSTS the Worker effectiveStatus instead of folding local overrides', async () => {
  // The oracle folds ban > staff > grandfather > Stripe SERVER-SIDE and returns effectiveStatus; the client
  // trusts it. There is no readFile fold any more: house/bans.yml + house/grandfathered.yml left the public repo.
  const oracle = (body) => async () => ({ ok: true, json: async () => body });
  // a plain trial member: effectiveStatus === the Stripe status
  assert.deepEqual(
    await resolveMembership({ githubId: '1', token: 't', signupBase: 'https://s', fetch: oracle({ status: 'trialing', effectiveStatus: 'trialing' }) }),
    { stripeStatus: 'trialing', membership: 'trialing', couponUntil: null, paidTier: 'none', folder: null });
  // staff or grandfather: the Worker returns effectiveStatus 'paid' even on a trial Stripe status
  assert.equal((await resolveMembership({ githubId: '99', token: 't', signupBase: 'https://s', fetch: oracle({ status: 'trialing', effectiveStatus: 'paid' }) })).membership, 'paid');
  // banned: the Worker returns effectiveStatus 'banned'
  assert.equal((await resolveMembership({ githubId: '77', token: 't', signupBase: 'https://s', fetch: oracle({ status: 'paid', effectiveStatus: 'banned' }) })).membership, 'banned');
  // FAIL-OPEN, asserted as a CONTRACT not left to accident: the Worker unreachable -> effectiveStatus 'unknown'
  // -> a non-banned, non-paid view. Safe ONLY because the gate re-checks every real action (publish/decrypt).
  assert.equal((await resolveMembership({ githubId: '77', token: 't', signupBase: 'https://s', fetch: async () => ({ ok: false }) })).membership, 'unknown');
  // an older Worker that omits effectiveStatus -> falls back to the Stripe status, still never a local git fold
  assert.equal((await resolveMembership({ githubId: '1', token: 't', signupBase: 'https://s', fetch: oracle({ status: 'trialing' }) })).membership, 'trialing');
});

test('sow-185: resolveMembership carries the oracle paidTier through; a ban forces it to none', async () => {
  const oracle = (body) => async () => ({ ok: true, json: async () => body });
  // a paid creator carries creator through (the Worker is authoritative; the client does not re-derive the tier)
  assert.equal((await resolveMembership({ githubId: '1', token: 't', signupBase: 'https://s', fetch: oracle({ status: 'paid', effectiveStatus: 'paid', paidTier: 'creator' }) })).paidTier, 'creator');
  // a banned member gets paidTier 'none' even though the oracle said creator (fail-closed; ban outranks)
  assert.equal((await resolveMembership({ githubId: '77', token: 't', signupBase: 'https://s', fetch: oracle({ status: 'paid', effectiveStatus: 'banned', paidTier: 'creator' }) })).paidTier, 'none');
  // an older Worker that sends no paidTier -> 'none'
  assert.equal((await resolveMembership({ githubId: '1', token: 't', signupBase: 'https://s', fetch: oracle({ status: 'paid', effectiveStatus: 'paid' }) })).paidTier, 'none');
});

test('sow-213 R2: resolveMembership carries couponUntil from the ORACLE only (no local git fallback); a ban suppresses it', async () => {
  const until = '2027-07-01T00:00:00.000Z';
  const oracle = (body) => async () => ({ ok: true, json: async () => body });
  // the oracle emits couponUntil when a coupon grant is the paid source, and the client carries it verbatim
  const viaOracle = await resolveMembership({ githubId: '55', token: 't', signupBase: 'https://s', fetch: oracle({ status: 'paid', effectiveStatus: 'paid', couponUntil: until }) });
  assert.deepEqual(viaOracle, { stripeStatus: 'paid', membership: 'paid', couponUntil: until, paidTier: 'none', folder: null });
  // a real Stripe subscription: the oracle emits no couponUntil, so there is no countdown (and no git fallback fabricates one)
  const stripePaid = await resolveMembership({ githubId: '55', token: 't', signupBase: 'https://s', fetch: oracle({ status: 'paid', effectiveStatus: 'paid' }) });
  assert.equal(stripePaid.couponUntil, null);
  // a ban suppresses the countdown even if the oracle (wrongly) sent one
  const banned = await resolveMembership({ githubId: '77', token: 't', signupBase: 'https://s', fetch: oracle({ status: 'paid', effectiveStatus: 'banned', couponUntil: until }) });
  assert.equal(banned.couponUntil, null);
});

// ---- the operations.publish choke point ----
// sow-274 Part 2: a publish reaches the network (POST /membership/author). `sent` records every file path the
// network received, so "nothing was published" is asserted on the one route that can publish anything.
function ctxFor(membership) {
  const sent = [];
  return {
    sent,
    identity: () => ({ login: 'alice', githubId: '1', username: 'alice' }),
    membership: () => membership,
    store: { get: () => 'tok' },
    getRepoClient: () => ({ upstream: 'gbti-network/gbti.network', getFileContent: async () => null }),
    fetch: async (url, init = {}) => {
      if (new URL(String(url)).pathname === '/membership/author') {
        sent.push(...JSON.parse(init.body).files.map((f) => f.path));
        return { ok: true, status: 200, json: async () => ({ ok: true, number: 7, html_url: 'u', branch: 'hosted/1/post-my-post' }) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    },
  };
}

test('publish: a trial member is blocked with membership-required BEFORE any PR is opened', async () => {
  const ctx = ctxFor('trialing');
  await assert.rejects(
    () => publish(ctx, { type: 'post', input: { title: 'T', slug: 'my-post' }, body: 'x' }),
    (err) => {
      assert.ok(err instanceof OperationError);
      assert.equal(err.code, 'membership-required');
      assert.equal(err.details?.membership, 'trialing');
      return true;
    },
  );
  assert.deepEqual(ctx.sent, [], 'nothing is sent to the network for a blocked member');
});

test('publish: a paid member publishes; an unknown membership fails OPEN to the gate', async () => {
  const paid = ctxFor('paid');
  const r1 = await publish(paid, { type: 'post', input: { title: 'T', slug: 'my-post' }, body: 'x' });
  assert.equal(r1.prNumber, 7);
  assert.deepEqual(paid.sent, ['members/alice/posts/my-post/index.md']);

  const unknown = ctxFor('unknown'); // oracle unreachable -> do not block; the gate is the authority
  const r2 = await publish(unknown, { type: 'post', input: { title: 'T', slug: 'my-post' }, body: 'x' });
  assert.equal(r2.prNumber, 7);
  assert.deepEqual(unknown.sent, ['members/alice/posts/my-post/index.md']);
});

test('getStatus surfaces membership + canPublish for the UI notice', () => {
  assert.deepEqual(
    (() => { const s = getStatus(ctxFor('trialing')); return { membership: s.membership, canPublish: s.canPublish }; })(),
    { membership: 'trialing', canPublish: false },
  );
  const paid = getStatus(ctxFor('paid'));
  assert.equal(paid.canPublish, true);
});

// SOW-060 + SOW-077: every known signed-in status (not banned) gets all the free perks. A BANNED account keeps the
// READ perks that need no KV (browse: a static feed; AND news, opened to banned by the SOW-077 Phase 2 Worker
// read-gate) but loses the KV "basket" (save/collect/follow). canPublish stays paid.
test('free-tier predicates: known signed-in statuses get all perks; banned keeps READ (browse + news) but not the KV basket', () => {
  for (const m of ['paid', 'trialing', 'expired', 'cancelled', 'none']) {
    assert.equal(canSeeNews(m), true, `${m} sees news`);
    assert.equal(canFollow(m), true, `${m} follows`);
    assert.equal(canSave(m), true, `${m} saves`);
    assert.equal(canBrowse(m), true, `${m} browses`);
  }
  // SOW-077: a banned (community-banned) account stays a read-only user — browse AND news, but ZERO KV.
  assert.equal(canBrowse('banned'), true, 'banned may browse (static feed, no KV)');
  assert.equal(canSeeNews('banned'), true, 'banned may read news (SOW-077 P2 read-gate, no KV)');
  assert.equal(canSave('banned'), false, 'banned has no KV basket (save)');
  assert.equal(canFollow('banned'), false, 'banned has no KV basket (follow)');
  for (const m of ['unknown', undefined, null, '']) {
    assert.equal(canBrowse(m), false, `${m} browses nothing`);
    assert.equal(canSave(m), false, `${m} no KV`);
  }
});

// SOW-060 regression: opening the free perks must NOT open publishing. A free (none) member gets every perk but
// canPublish stays false; this guards against the predicate split accidentally widening canPublish. (The
// status-object WIRING regression that asserts getStatus surfaces these rides with the operations.mjs change.)
test('SOW-060 regression: a free (none) member follows + sees news + saves + browses but cannot publish', () => {
  assert.equal(canFollow('none'), true);
  assert.equal(canSeeNews('none'), true);
  assert.equal(canSave('none'), true);
  assert.equal(canBrowse('none'), true);
  assert.equal(canPublish('none'), false);
});

// SOW-077: the new-tab read-only upgrade prompt. Free 'none' -> join; lapsed expired/cancelled -> renew; an active
// member, a banned account (paying does not lift a ban), and 'unknown' (oracle down, fail open) see NO prompt.
test('upgradePromptKind: join for free, renew for lapsed, nothing for active/banned/unknown', () => {
  assert.equal(upgradePromptKind('none'), 'join');
  assert.equal(upgradePromptKind('expired'), 'renew');
  assert.equal(upgradePromptKind('cancelled'), 'renew');
  for (const m of ['paid', 'trialing', 'banned', 'unknown', undefined, null, '']) {
    assert.equal(upgradePromptKind(m), null, `${m} gets no upgrade prompt`);
  }
});

// sow-360: what a LOCKED account is TOLD. Three states, three messages, one source for the splash and the banner.
test('sow-360: a free account is not told a membership it never had has lapsed', () => {
  const c = lockedAccountCopy('none');
  assert.equal(c.kind, 'join');
  assert.doesNotMatch(c.heading + ' ' + c.body, /lapsed|ended|renew/i, 'nothing to renew and nothing lost');
  assert.deepEqual(c.cta, { label: 'Submit your project', href: 'https://gbti.network/submit-project/' }, 'sow-510: the one way in, and nothing to buy');
});

test('sow-360: a lapsed member is told their published work is still live', () => {
  // SOW-197 stopped a lapse unpublishing anything. Saying so is what stops a renewal being confused with a rescue.
  for (const m of ['expired', 'cancelled']) {
    const c = lockedAccountCopy(m);
    assert.equal(c.kind, 'renew', m);
    assert.match(c.body, /still live/i, m);
    assert.equal(c.cta, null, m);
    assert.doesNotMatch(`${c.heading} ${c.body} ${c.short}`, /renew/i, `${m}: nothing can be renewed (sow-510)`);
  }
});

test('sow-360: a restricted account is offered NO button, because paying would not lift the restriction', () => {
  const c = lockedAccountCopy('banned');
  assert.equal(c.kind, 'restricted');
  assert.equal(c.cta, null, 'a Join or Renew here takes money and changes nothing');
  assert.doesNotMatch(c.heading + ' ' + c.body + ' ' + c.short, /renew|join|membership includes/i);
});

test('sow-360: the copy NEVER sells a free perk as something joining unlocks', () => {
  // The ruling this enforces: saving, collecting and following are free and stay free, and the owner declined
  // clawing one back to justify a sales line in August 2026. The shipped new-tab banner was making the claim
  // anyway ("Join GBTI to save, follow, unlock member-only content, and publish"), which is what this catches.
  assert.ok(canFollow('none') && canSave('none'), 'a free account really does get these, or this guard is moot');
  const join = lockedAccountCopy('none');
  const sold = `${join.heading} ${join.short}`;
  for (const perk of ['save', 'saving', 'follow', 'following', 'collect']) {
    assert.doesNotMatch(sold, new RegExp(perk, 'i'), `the join pitch must not offer "${perk}", which is already free`);
  }
  // The full body MAY name them, but only as things that STAY, never as things membership adds.
  assert.match(join.body, /keeps everything it has/i);
});

test('sow-360: every locked state answers, and only locked states reach this copy', () => {
  for (const m of ['none', 'expired', 'cancelled', 'banned']) {
    const c = lockedAccountCopy(m);
    for (const f of ['kind', 'heading', 'body', 'short']) {
      assert.equal(typeof c[f], 'string', `${m}.${f}`);
      assert.ok(c[f].trim().length > 0, `${m}.${f} is empty`);
    }
    assert.ok(c.short.length < c.body.length, `${m}: the short form must be shorter`);
    assert.doesNotMatch(c.body, /[\u2014\u2013]/, `${m}: a dash our conventions do not use`);
    assert.doesNotMatch(c.short, /[\u2014\u2013]/, `${m}: a dash our conventions do not use`);
  }
});

test('sow-360: both surfaces read the shared copy, neither keeps its own', () => {
  // The drift guard. These two are the only places the tiers are described to a person, and they had drifted
  // into contradicting each other: the splash said every locked account had lapsed, the banner sold free perks.
  const gate = fs.readFileSync(new URL('../client-ui/src/elements/gbti-lock-gate.mjs', import.meta.url), 'utf8');
  const tab = fs.readFileSync(new URL('../extension/src/newtab.mjs', import.meta.url), 'utf8');
  for (const [name, src] of [['lock gate', gate], ['new tab', tab]]) {
    assert.match(src, /lockedAccountCopy/, `${name} should read the shared copy`);
    assert.doesNotMatch(src, /membership has lapsed/i, `${name} still carries its own copy`);
  }
  assert.doesNotMatch(tab, /Join GBTI to save/i, 'the false free-perk pitch is gone');
});

// SOW-018: the extension lock-splash predicate. Lapsed accounts lock; trial reads; paid is full; unknown fails OPEN.
test('isLockedMembership: only lapsed accounts lock the extension', () => {
  for (const m of ['expired', 'cancelled', 'none', 'banned']) assert.equal(isLockedMembership(m), true, `${m} locks`);
  for (const m of ['paid', 'trialing', 'unknown', undefined, null, '']) assert.equal(isLockedMembership(m), false, `${m} does NOT lock`);
});
