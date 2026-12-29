// sow-510 phase 3: from a submission to a claim link that works. Real code end to end over one memory store: the form
// route, the listing save, the invitation, and then the claim page's own decision for the account that opens the link.
// OnboardingMaster's review of 4084b140 (2026-12-28) wrote these cases; each "refuses" one sent a dead link before it.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { handleSubmission, membershipSubmissionsGet, membershipSubmissionsPost } from '../workers/signup/project-submission.mjs';
import { membershipPreparedPost, membershipPreparedGet } from '../workers/signup/membership-prepared-admin.mjs';
import { couponRedemptionCheck, couponGrantKey } from '../workers/signup/coupons.mjs';
import { checkMaker, githubRepoOf, githubRepoCard } from '../workers/signup/submission-maker.mjs';
import { redemptionCountKey } from '../membership/coupons.mjs';
import { claimDecision, CLAIM_STATE } from '../membership/prepared-listings.mjs';
import { makerCheckText, submissionKey } from '../membership/project-submission.mjs';
import { draftImageKey } from '../membership/draft-images.mjs';
import { inviteKey } from '../membership/invites.mjs';
import { reservedText, submissionLane } from '../client-ui/src/submissions-core.mjs';

const NOW = new Date('2026-12-28T12:00:00.000Z');
const ME = '2002207';
const ENV = { MAIL_FROM: 'x@gbti.network', ADMIN_ALERT_EMAIL: 'owner@gbti.network', MAIL_SUPPRESS_KEY: 's', MAIL_EMAIL_KEY: Buffer.alloc(32, 7).toString('base64') };
const ACCOUNTS = { 'ada-typed': '111', 'ada-real': '222' };
const COUPONS = { generatedAt: NOW.toISOString(), coupons: [
  { code: 'CODEABLEYEAR', freeDays: 365, active: true, tier: 'member' },
  { code: 'CAPPED', freeDays: 365, active: true, tier: 'member', maxRedemptions: 2 },
] };
const authorize = async () => ({ ok: true, githubId: ME, role: 'superadmin', mirror: { roles: { superadmins: [{ github_id: ME, login: 'atwellpub' }] } } });
const json = (path, body) => new Request(`https://x${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** One store, and the four things people do to it. */
async function world({ github = 'ada-typed', stale = null } = {}) {
  const store = new Map([['coupons:config', JSON.stringify(COUPONS)]]);
  const kv = {
    get: async (k, t) => { if (stale?.(k)) return null; const v = store.get(k); return v === undefined ? null : (t === 'json' || t?.type === 'json') ? JSON.parse(v) : v; },
    put: async (k, v) => { store.set(k, v); }, delete: async (k) => { store.delete(k); },
    list: async ({ prefix }) => ({ keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }),
  };
  const mail = [];
  const env = { ...ENV, SIGNUP_KV: kv };
  const sendEmail = async (m) => { mail.push(m); };
  const submit = async (over = {}) => {
    const r = await handleSubmission(json('/submission', { url: 'https://example.com', name: 'Tidy', description: 'Keeps it tidy.', maker: true, person: 'Ada', email: 'ada@example.com', github, ...over }), env, { rateLimitFn: async () => ({ allowed: true, count: 1 }), makerCheckFn: async () => ({ status: 'none' }), sendEmail, now: () => NOW.getTime() });
    return (await r.json()).reference;
  };
  const save = async (body, slug = 'tidy') => {
    for (const n of ['icon.png', 'cover.webp']) store.set(draftImageKey(ME, `project:${slug}`, n), JSON.stringify({ dataBase64: Buffer.alloc(40, 3).toString('base64'), contentType: 'image/png' }));
    const r = await membershipPreparedPost(json('/membership/admin/prepared', {
      op: 'save', ...(body.id ? {} : { campaign: 'CODEABLEYEAR' }), recipientName: 'Ada', message: 'Hello.', stagedItem: `project:${slug}`,
      draft: { type: 'project', slug, body: 'It keeps things tidy.', frontmatter: { title: 'Tidy', shortDescription: 'x', icon: './images/icon.png', featuredImage: './images/cover.webp', categories: ['devops'] } }, ...body,
    }), env, {
      authorize, now: NOW, siteBase: 'https://gbti.network', getToken: async () => 't', recipientMember: async () => false,
      lookupUser: async (_e, l) => (ACCOUNTS[l] ? { ok: true, githubId: ACCOUNTS[l], login: l } : { ok: false, status: 404, message: 'No account has that name.' }),
      readTree: async () => ({ content: [], shares: [] }), loadHouse: async () => ({ ok: true, parsed: { tree: { devops: { label: 'DevOps' } } } }),
    });
    return { status: r.status, ...r.body };
  };
  const answer = async (body) => { const r = await membershipSubmissionsPost(json('/membership/admin/submissions', body), env, { authorize, now: NOW, sendEmail }); return { status: r.status, ...r.body }; };
  const queue = async () => (await membershipSubmissionsGet(new Request('https://x/membership/admin/submissions'), env, { authorize })).body.submissions;
  /** What the claim page would tell this account, decided by the code the claim page runs. */
  const opens = async (code, account) => {
    const invite = JSON.parse(store.get(inviteKey(code)));
    const listing = JSON.parse(store.get(`invite-listing:${invite.listingId}`));
    const claimantId = ACCOUNTS[account] || '999';
    const { reason } = await couponRedemptionCheck({ kv, code, githubId: claimantId, now: NOW });
    return claimDecision({ invite, listing, claimantId, effective: { status: 'none', source: 'none' }, yearRefusal: reason, now: NOW }).state;
  };
  const invited = () => mail.find((m) => /claim\/\?code=/.test(m.text));
  const edit = (key, fn) => store.set(key, JSON.stringify(fn(JSON.parse(store.get(key)))));
  const rec = (id) => JSON.parse(store.get(submissionKey(id)));
  return { store, kv, env, mail, submit, save, answer, queue, opens, invited, edit, rec };
}

test('one save accepts the submission, and the invitation opens for the account it names', async () => {
  const w = await world();
  const id = await w.submit();
  const s = await w.save({ submissionId: id, githubLogin: 'ada-typed' });
  assert.equal(s.submission, 'accepted', JSON.stringify(s));
  assert.equal(w.rec(id).listingId, s.listing.id);
  assert.equal(w.mail.length, 2, 'the maker has not been told yet');
  assert.equal((await w.answer({ op: 'invite', id })).status, 200);
  assert.match(w.invited().text, /reserved for the GitHub account ada-typed/);
  assert.equal(await w.opens(s.code, 'ada-typed'), CLAIM_STATE.redeem);
});

test('accepting does not read back what the save just wrote: KV may not show it for a minute', async () => {
  // Every listing reads as missing, which is what the second of two requests could have seen.
  const w = await world({ stale: (k) => k.startsWith('invite-listing:') });
  const id = await w.submit();
  const s = await w.save({ submissionId: id });
  assert.deepEqual([s.status, s.submission], [200, 'accepted']);
  assert.equal(w.rec(id).state, 'accepted');
});

test('the page is tied to another account than the maker typed: the email names the one that works, and the reviewer is warned', async () => {
  const w = await world();
  const id = await w.submit();
  const s = await w.save({ submissionId: id, githubLogin: 'ada-real' });
  const [row] = await w.queue();
  assert.deepEqual(reservedText(row), { warn: true, text: 'The invitation is reserved for ada-real, but the maker gave ada-typed. Only ada-real can claim it.' });
  await w.answer({ op: 'invite', id });
  assert.match(w.invited().text, /reserved for the GitHub account ada-real/);
  assert.doesNotMatch(w.invited().text, /ada-typed/);
  assert.equal(await w.opens(s.code, 'ada-typed'), CLAIM_STATE.wrong_account, 'control: the typed account really is refused');
  assert.equal(await w.opens(s.code, 'ada-real'), CLAIM_STATE.redeem);
});

test('an untied page: the email reserves it for nobody', async () => {
  const w = await world();
  const id = await w.submit();
  const s = await w.save({ submissionId: id }); // the reviewer cleared the account
  assert.match(reservedText((await w.queue())[0]).text, /not reserved: whoever opens the link first/);
  await w.answer({ op: 'invite', id });
  assert.doesNotMatch(w.invited().text, /reserved/);
  assert.equal(await w.opens(s.code, 'ada-real'), CLAIM_STATE.redeem);
});

test('the maker gave no account and the reviewer tied the page: the email says which one', async () => {
  const w = await world({ github: '' });
  const id = await w.submit();
  await w.save({ submissionId: id, githubLogin: 'ada-real' });
  await w.answer({ op: 'invite', id });
  assert.match(w.invited().text, /reserved for the GitHub account ada-real, so sign in with that one/);
});

test('no invitation is sent when its link would refuse the maker', async () => {
  const cases = {
    'another account already used the link': [{}, (w, s) => w.edit(inviteKey(s.code), (i) => ({ ...i, redeemedBy: '333', redeemedAt: NOW.toISOString() })), /another account has used it/, 'ada-real', CLAIM_STATE.inactive],
    'the invitation was revoked on its own': [{}, (w, s) => w.edit(inviteKey(s.code), (i) => ({ ...i, revokedAt: NOW.toISOString() })), /no longer works/, 'ada-real', CLAIM_STATE.inactive],
  };
  for (const [name, [body, spoil, says, account, state]] of Object.entries(cases)) {
    const w = await world();
    const id = await w.submit();
    const s = await w.save({ submissionId: id, ...body });
    spoil(w, s);
    assert.equal(await w.opens(s.code, account), state, `control: ${name} really does refuse them`);
    const r = await w.answer({ op: 'invite', id });
    assert.equal(r.status, 409, name);
    assert.match(r.message, says, name);
    assert.equal(w.invited(), undefined, `${name}: nothing was sent`);
    assert.equal(w.rec(id).invitedAt, null, name);
  }
});

test('sow-510: an old limit, an old year or an erased account no longer stands in anybody\'s way', async () => {
  const spoil = {
    'a campaign that had a limit': (w) => w.store.set(redemptionCountKey('CAPPED'), '99'),
    'a year that ended': (w) => w.store.set(couponGrantKey('222'), JSON.stringify({ code: 'OLD', until: '2026-01-01T00:00:00.000Z' })),
  };
  for (const [name, fn] of Object.entries(spoil)) {
    const w = await world();
    const id = await w.submit();
    const s = await w.save({ submissionId: id, githubLogin: 'ada-real', campaign: 'CAPPED' });
    fn(w);
    assert.equal(await w.opens(s.code, 'ada-real'), CLAIM_STATE.redeem, name);
    assert.equal((await w.answer({ op: 'invite', id })).status, 200, name);
  }
});

test('an account that is already a member is still invited, whatever it used before', async () => {
  const w = await world();
  const id = await w.submit();
  const s = await w.save({ submissionId: id, githubLogin: 'ada-real' });
  w.store.set(couponGrantKey('222'), JSON.stringify({ code: 'OLD', until: '2027-06-01T00:00:00.000Z' }));
  assert.equal((await w.answer({ op: 'invite', id })).status, 200, 'a running grant');
  const w2 = await world();
  const id2 = await w2.submit();
  const s2 = await w2.save({ submissionId: id2, githubLogin: 'ada-real' });
  w2.store.set(couponGrantKey('222'), JSON.stringify({ code: 'OLD', until: '2026-01-01T00:00:00.000Z' }));
  w2.edit(`invite-listing:${s2.listing.id}`, (l) => ({ ...l, recipientMember: true }));
  assert.equal((await w2.answer({ op: 'invite', id: id2 })).status, 200, 'a member by other means');
  assert.ok(s.listing.id);
});

test('a submission never takes a page that belongs to somebody else', async () => {
  const w = await world();
  const [a, b] = [await w.submit(), await w.submit({ email: 'bob@example.com', person: 'Bob' })];
  const pageA = await w.save({ submissionId: a });
  const takesA = await w.save({ id: pageA.listing.id, submissionId: b });
  assert.deepEqual([takesA.status, takesA.error], [409, 'page_taken']);

  const plain = await w.save({}, 'other');
  await membershipPreparedPost(json('/p', { op: 'mark-sent', id: plain.listing.id }), w.env, { authorize, now: NOW });
  const takesSent = await w.save({ id: plain.listing.id, submissionId: b }, 'other');
  assert.deepEqual([takesSent.status, takesSent.error], [409, 'page_sent']);
  assert.equal(w.rec(b).state, 'received', 'and Bob is still waiting');
});

test('one page for each submission; an ordinary page that was never sent may become it; a deleted one frees it', async () => {
  const w = await world();
  const id = await w.submit();
  const first = await w.save({ submissionId: id });
  const second = await w.save({ submissionId: id }, 'tidy-two');
  assert.deepEqual([second.status, second.error], [409, 'has_page']);
  const again = await w.save({ id: first.listing.id, submissionId: id, message: 'Better.' });
  assert.deepEqual([again.status, again.submission], [200, 'accepted'], 'saving the same page again is fine');

  await membershipPreparedPost(json('/p', { op: 'delete', id: first.listing.id }), w.env, { authorize, now: NOW });
  assert.equal(submissionLane((await w.queue())[0]), 'waiting', 'it is back in front of a person');
  const plain = await w.save({}, 'plain');
  const joined = await w.save({ id: plain.listing.id, submissionId: id }, 'plain');
  assert.deepEqual([joined.status, joined.submission], [200, 'accepted']);
  assert.equal(JSON.parse(w.store.get(`invite-listing:${plain.listing.id}`)).submissionId, id);
});

test('a submission that cannot be accepted refuses the save before anything is written', async () => {
  const w = await world();
  const id = await w.submit();
  await w.answer({ op: 'decline', id });
  for (const [submissionId, status] of [[id, 409], ['f'.repeat(24), 404], ['nope', 400]]) {
    assert.equal((await w.save({ submissionId })).status, status);
  }
  assert.equal([...w.store.keys()].some((k) => k.startsWith('invite')), false, 'no page and no invitation');
});

test('a page saved without a submission is what it always was, and the editor gets the id back on reopening', async () => {
  const w = await world();
  const plain = await w.save({});
  assert.equal('submission' in plain, false);
  assert.equal(JSON.parse(w.store.get(`invite-listing:${plain.listing.id}`)).submissionId, null);
  const id = await w.submit();
  const s = await w.save({ submissionId: id }, 'tidy-two');
  const back = await membershipPreparedGet(new Request(`https://x/p?id=${s.listing.id}`), w.env, { authorize, now: NOW });
  assert.equal(back.body.listing.submissionId, id);
});

// ---- who made it --------------------------------------------------------------------------------------------------------

test('only a github.com repository is looked up', () => {
  assert.deepEqual(githubRepoOf('https://github.com/ada-dev/tidy.git'), { owner: 'ada-dev', repo: 'tidy' });
  assert.deepEqual(githubRepoOf('https://www.github.com/ada-dev/tidy/tree/main'), { owner: 'ada-dev', repo: 'tidy' });
  for (const u of ['https://github.com/ada-dev', 'https://example.com/a/b', 'https://github.com.evil.example/a/b', 'https://gitlab.com/a/b', 'https://github.com/a/..', 'x']) assert.equal(githubRepoOf(u), null, u);
});

test('the look-up tells an owner, a fork, a contributor and a stranger apart, and never throws', async () => {
  const gh = (repo, commits = []) => async (u) => {
    const p = new URL(u).pathname;
    const body = p.endsWith('/commits') ? commits : repo;
    return typeof body === 'number' ? new Response('{}', { status: body }) : new Response(JSON.stringify(body));
  };
  const ask = (fetchImpl, over = {}) => checkMaker({}, { url: 'https://github.com/acme/tidy', github: 'Ada-Dev', ...over }, { fetchImpl, getToken: async () => { throw new Error('no key'); } });
  assert.deepEqual(await ask(gh({ owner: { login: 'ada-dev' } })), { status: 'owner' });
  assert.deepEqual(await ask(gh({ owner: { login: 'ada-dev' }, fork: true })), { status: 'fork' });
  assert.deepEqual(await ask(gh({ owner: { login: 'acme' } }, [{ sha: 'x' }])), { status: 'contributor' });
  assert.deepEqual(await ask(gh({ owner: { login: 'acme' } }, [])), { status: 'none' });
  assert.equal((await ask(gh(404))).why, 'no_repository');
  assert.equal((await ask(gh(403))).why, 'failed');
  assert.equal((await ask(gh({ owner: { login: 'acme' } }, 500))).why, 'failed', 'a failed second look is not "none"');
  assert.equal((await ask(async () => { throw new Error('down'); })).why, 'failed');
  let asked = 0;
  const count = async () => { asked += 1; return new Response('{}'); };
  assert.equal((await ask(count, { url: 'https://example.com' })).why, 'not_a_repository');
  assert.equal((await ask(count, { github: '' })).why, 'no_account');
  assert.equal(asked, 0);
  const slow = await checkMaker({}, { url: 'https://github.com/a/b', github: 'c' }, { timeoutMs: 20, getToken: async () => null, fetchImpl: (_u, o) => new Promise((_r, no) => { o.signal.addEventListener('abort', () => no(new Error('aborted'))); }) });
  assert.equal(slow.why, 'failed', 'a maker never waits long for it');
});

test('a repository is described from the GitHub API, and a private one is never described to a visitor', async () => {
  const ask = (repo, status = 200, url = 'https://github.com/acme/tidy') => githubRepoCard({}, url, { getToken: async () => 'app-token', fetchImpl: async () => new Response(JSON.stringify(repo), { status }) });
  assert.deepEqual(await ask({ name: 'tidy', description: 'Keeps it tidy.', private: false }), { name: 'tidy', description: 'Keeps it tidy.', image: 'https://opengraph.githubassets.com/1/acme/tidy' });
  assert.equal((await ask({ name: 'tidy', description: null, private: false })).description, '');
  assert.equal(await ask({ name: 'secret', description: 'Internal.', private: true }), null, 'our token can read our own private repositories');
  assert.equal(await ask({ name: 'secret', description: 'Internal.' }), null, 'not stated public is not public');
  assert.equal(await ask({}, 404), null);
  assert.equal(await ask({ name: 'x', private: false }, 200, 'https://example.com/a/b'), null);
});

test('the reviewer reads it in words, a doubt is marked, and "not checked" never reads as a pass', async () => {
  const say = (makerCheck) => makerCheckText({ github: 'ada-dev', makerCheck });
  assert.equal(say({ status: 'owner' }).warn, false);
  for (const status of ['none', 'fork']) assert.equal(say({ status }).warn, true, status);
  for (const why of ['not_a_repository', 'no_account', 'no_repository', 'failed', undefined]) assert.match(say({ status: 'unchecked', why }).text, /was not checked/);
  assert.match(say(undefined).text, /was not checked/);
  assert.match(say({ status: 'constructor' }).text, /was not checked/);
  const w = await world();
  await w.submit();
  assert.match(w.mail.find((m) => m.to === 'owner@gbti.network').text, /ada-typed does not own the linked repository/);
  assert.equal((await w.queue())[0].makerCheck.status, 'none');
});
