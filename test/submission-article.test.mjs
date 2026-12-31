// sow-510 phase 3b: an article, from the form to the draft in its author's WorkBench. Real code over one memory store:
// the form route, the superadmin's "Accept and invite", the sign-in's own redemption, and the started draft.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { handleSubmission, membershipSubmissionsPost } from '../workers/signup/project-submission.mjs';
import { startArticleDraft, ARTICLE_CAMPAIGN } from '../workers/signup/submission-article.mjs';
import { redeemCoupon } from '../workers/signup/coupons.mjs';
import { handleDrafts } from '../workers/signup/membership-drafts.mjs';
import { membershipInviteList, membershipInviteUpdate } from '../workers/signup/membership-invites-admin.mjs';
import { inviteKey } from '../membership/invites.mjs';
import { submissionKey, DECIDED_TTL_SECONDS } from '../membership/project-submission.mjs';
import { submissionForPage } from '../workers/signup/project-submission.mjs';

const NOW = new Date('2026-12-31T12:00:00.000Z');
const ME = '2002207';
const SAM = '5551234';
const ENV = { MAIL_FROM: 'x@gbti.network', MAIL_SUPPRESS_KEY: 's', MAIL_EMAIL_KEY: Buffer.alloc(32, 7).toString('base64') };
const authorize = async () => ({ ok: true, githubId: ME, role: 'superadmin', mirror: { roles: { superadmins: [{ github_id: ME, login: 'atwellpub' }] } } });
const json = (path, body) => new Request(`https://x${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const FORM = { kind: 'article', published: 'yes', url: 'https://sam.example.com/changelogs', name: 'Changelogs people read', summary: 'How I got people to read them.', intent: 'For small tools.', maker: true, person: 'Sam Rivera', email: 'sam@example.com' };

async function world({ github = 'sam-example', members = [], mailFails = false, lookup = null, form = {}, refuseWrite = () => false } = {}) {
  const store = new Map([['coupons:config', JSON.stringify({ generatedAt: NOW.toISOString(), coupons: [{ code: 'CODEABLEYEAR', active: true, tier: 'member' }] })]]);
  const ttl = new Map();
  const kv = {
    get: async (k, t) => { const v = store.get(k); return v === undefined ? null : (t === 'json' || t?.type === 'json') ? JSON.parse(v) : v; },
    put: async (k, v, o) => { if (refuseWrite(k, v)) throw new Error('down'); store.set(k, v); ttl.set(k, o?.expirationTtl ?? null); }, delete: async (k) => { store.delete(k); },
    list: async ({ prefix }) => ({ keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }),
  };
  const env = { ...ENV, SIGNUP_KV: kv };
  const mail = [];
  const sendEmail = async (m) => { if (mailFails && /We would like/.test(m.subject)) throw new Error('down'); mail.push(m); };
  const recipientMember = async ({ githubId }) => members.includes(String(githubId));
  const res = await handleSubmission(json('/submission', { ...FORM, github, ...form }), env, { rateLimitFn: async () => ({ allowed: true, count: 1 }), makerCheckFn: async () => ({ status: 'unchecked', why: 'not_a_repository' }), sendEmail, now: () => NOW.getTime() });
  const id = (await res.json()).reference;
  const press = async (body = {}) => {
    const r = await membershipSubmissionsPost(json('/x', { op: 'invite', id, ...body }), env, {
      authorize, now: NOW, sendEmail, recipientMember,
      lookupUser: lookup || (async (_e, l) => (l === 'sam-example' ? { ok: true, githubId: SAM, login: 'Sam-Example' } : { ok: false, status: 404, error: 'unknown_github_login' })),
    });
    return { status: r.status, ...r.body };
  };
  const invites = () => [...store.keys()].filter((k) => k.startsWith('invite:')).map((k) => JSON.parse(store.get(k)));
  /** What the GitHub callback does with the code in the link: redeem it, then start the draft. */
  const signIn = async (githubId, code, now = NOW) => {
    const grant = await redeemCoupon({ kv, code, githubId, now });
    return { member: Boolean(grant), started: await startArticleDraft({ env, kv, code, githubId, joined: Boolean(grant), now, recipientMember }) };
  };
  const drafts = async (githubId) => (await handleDrafts(new Request('https://x/membership/drafts'), env, { authorize: async () => ({ ok: true, githubId }), roleOf: async () => ({ ok: true, role: 'member' }) })).body.drafts;
  const rec = () => JSON.parse(store.get(submissionKey(id)));
  const letter = () => mail.filter((m) => /We would like/.test(m.subject));
  return { store, ttl, kv, env, id, mail, press, invites, signIn, drafts, rec, letter };
}
const codeIn = (m) => /coupon=([A-Z0-9]+)/.exec(m.text)[1];

test('accepting invites the author, and joining puts the started draft in their WorkBench with the original address', async () => {
  const w = await world();
  const r = await w.press();
  assert.equal(r.status, 200);
  assert.equal(r.submission.state, 'accepted');
  assert.equal('inviteCode' in r.submission, false, 'the code never comes back to the screen');
  const [inv] = w.invites();
  assert.deepEqual([inv.campaign, inv.boundGithubId, inv.boundLogin, inv.submissionId, inv.note], [ARTICLE_CAMPAIGN, SAM, 'Sam-Example', w.id, 'Article: Changelogs people read']);
  const [m] = w.letter();
  assert.equal(m.to, 'sam@example.com');
  assert.match(m.text, new RegExp(`https://gbti\\.network/member-invite/\\?coupon=${inv.code}`));
  assert.match(m.text, /reserved for the GitHub account Sam-Example/, 'as GitHub writes it, not as it was typed');

  const s = await w.signIn(SAM, codeIn(m));
  assert.deepEqual(s, { member: true, started: true });
  const [d] = await w.drafts(SAM);
  assert.deepEqual([d.type, d.slug, d.frontmatter.title, d.frontmatter.canonicalUrl], ['post', 'changelogs-people-read', FORM.name, FORM.url]);
  assert.ok(d.body.includes(FORM.summary));
  assert.ok(w.rec().joinedAt);
  assert.equal(w.ttl.get(submissionKey(w.id)), DECIDED_TTL_SECONDS, 'joining is what starts its clock');
  assert.equal(w.rec().joinedBy, SAM);
});

test('signing in again never brings back a draft the author changed or threw away', async () => {
  const w = await world();
  await w.press();
  const code = codeIn(w.letter()[0]);
  await w.signIn(SAM, code);
  w.store.delete(`drafts:${SAM}`);
  assert.equal((await w.signIn(SAM, code)).started, false);
  assert.deepEqual(await w.drafts(SAM), []);
  const own = await world();
  await own.press();
  own.store.set(`drafts:${SAM}`, JSON.stringify({ items: { 'post:changelogs-people-read': { type: 'post', slug: 'changelogs-people-read', frontmatter: { title: 'Mine' }, body: 'mine' } } }));
  await own.signIn(SAM, codeIn(own.letter()[0]));
  assert.equal((await own.drafts(SAM))[0].body, 'mine', 'a draft of their own under that name is left alone');
});

test('only the author gets it: another account neither joins nor is given the draft', async () => {
  const w = await world();
  await w.press();
  const code = codeIn(w.letter()[0]);
  assert.deepEqual(await w.signIn('999', code), { member: false, started: false });
  assert.deepEqual(await w.drafts('999'), []);
  assert.equal(w.rec().joinedAt, undefined);
  assert.equal((await w.signIn(SAM, code)).started, true, 'and the invitation still works for them');
});

test('accepting twice, or after the invitation was used or revoked, makes no second invitation', async () => {
  const w = await world();
  await w.press();
  assert.deepEqual([(await w.press()).error, w.invites().length, w.letter().length], ['already_invited', 1, 1]);
  assert.equal((await w.press({ again: true })).status, 200, 'a deliberate second letter');
  assert.deepEqual([w.invites().length, codeIn(w.letter()[1])], [1, codeIn(w.letter()[0])], 'carries the same link');
  await w.signIn(SAM, codeIn(w.letter()[0]));
  assert.deepEqual([(await w.press({ again: true })).error, w.invites().length, w.letter().length], ['invite_used', 1, 2]);
  const r = await world();
  await r.press();
  const [inv] = r.invites();
  r.store.set(inviteKey(inv.code), JSON.stringify({ ...inv, revokedAt: NOW.toISOString() }));
  assert.equal((await r.press({ again: true })).error, 'invite_used');
  assert.deepEqual(await r.signIn(SAM, inv.code), { member: false, started: false }, 'and a revoked link starts nothing');
});

test('(O5) an answer that could not be recorded is pressed again with the SAME link, never a second one', async () => {
  let down = true;
  const w = await world({ refuseWrite: (k, v) => down && k.startsWith('submission:') && JSON.parse(v).state === 'accepted' });
  const first = await w.press();
  assert.deepEqual([first.status, w.invites().length, w.letter().length, w.rec().state], [503, 1, 1, 'received']);
  assert.match(first.message, /the same link goes out/);
  down = false;
  assert.equal((await w.press()).status, 200);
  assert.deepEqual([w.invites().length, codeIn(w.letter()[1])], [1, codeIn(w.letter()[0])]);
  assert.equal(w.rec().state, 'accepted');
});

test('and when the author uses that link first, they still get their draft and nobody is invited twice', async () => {
  let down = true;
  const w = await world({ refuseWrite: (k, v) => down && k.startsWith('submission:') && JSON.parse(v).state === 'accepted' });
  await w.press();
  down = false;
  assert.deepEqual(await w.signIn(SAM, codeIn(w.letter()[0])), { member: true, started: true });
  assert.deepEqual([w.rec().state, Boolean(w.rec().joinedAt)], ['accepted', true]);
  assert.deepEqual([(await w.press()).error, w.letter().length, w.invites().length], ['already_invited', 1, 1]);
});

test('a submission that cannot be written is not mailed, and its invitation is closed', async () => {
  let down = false;
  const w = await world({ refuseWrite: (k) => down && k.startsWith('submission:') });
  down = true;
  assert.deepEqual([(await w.press()).status, w.letter().length, Boolean(w.invites()[0].revokedAt)], [503, 0, true]);
});

test('choosing not to reserve it, after a press that was not recorded, closes the reserved link', async () => {
  let down = true;
  const w = await world({ refuseWrite: (k, v) => down && k.startsWith('submission:') && JSON.parse(v).state === 'accepted' });
  await w.press();
  down = false;
  await w.press({ unreserved: true });
  assert.deepEqual(w.invites().map((i) => [i.boundGithubId, Boolean(i.revokedAt)]).sort(), [[null, false], [SAM, true]].sort());
});

test('declining closes a link that went out unrecorded, and is refused once somebody has used it', async () => {
  const start = async () => { let down = true; const w = await world({ refuseWrite: (k, v) => down && k.startsWith('submission:') && JSON.parse(v).state === 'accepted' }); await w.press(); down = false; return w; };
  const w = await start();
  assert.equal((await w.press({ op: 'decline' })).status, 200);
  assert.ok(w.invites()[0].revokedAt);
  assert.deepEqual(await w.signIn(SAM, w.invites()[0].code), { member: false, started: false });
  const used = await start();
  await redeemCoupon({ kv: used.kv, code: used.invites()[0].code, githubId: SAM, now: NOW });
  assert.equal((await used.press({ op: 'decline' })).error, 'invited');
});

test('an invitation is not timed: the submission waits for its author, and revoking the link starts its clock', async () => {
  const w = await world();
  await w.press();
  const key = submissionKey(w.id);
  assert.equal(w.ttl.get(key), null, 'no end date while the link is open');
  await w.press({ again: true });
  assert.equal(w.ttl.get(key), null);
  const later = new Date(NOW.getTime() + 400 * 86400e3);
  assert.deepEqual(await w.signIn(SAM, w.invites()[0].code, later), { member: true, started: true }, 'more than a year later');
  const r = await world();
  await r.press();
  const res = await membershipInviteUpdate(new Request('https://x/', { method: 'PATCH', body: JSON.stringify({ code: r.invites()[0].code, action: 'revoke' }) }), r.env, { authorize, now: NOW });
  assert.equal(res.status, 200);
  assert.equal(r.ttl.get(submissionKey(r.id)), DECIDED_TTL_SECONDS);
});

test('an account that is a member already needs no invitation: the draft is there at once and the letter says so', async () => {
  const w = await world({ members: [SAM] });
  assert.equal((await w.press()).submission.memberAlready, true);
  assert.equal(w.invites().length, 0);
  assert.match(w.letter()[0].text, /You are a member already/);
  assert.match(w.letter()[0].text, /https:\/\/gbti\.network\/workbench\//);
  assert.equal((await w.drafts(SAM)).length, 1);
});

test('a member who opens an unreserved invitation is given the draft, and a free or banned account is not', async () => {
  const w = await world({ github: '', members: [SAM] });
  await w.press();
  const [inv] = w.invites();
  assert.equal(inv.boundGithubId, null);
  assert.doesNotMatch(w.letter()[0].text, /reserved/);
  // The sign-in leaves the invitation unused for both of these (needsNoInvitation), so nothing was redeemed.
  assert.equal(await startArticleDraft({ env: w.env, kv: w.kv, code: inv.code, githubId: '666', joined: false, now: NOW, recipientMember: async () => false }), false);
  assert.equal(await startArticleDraft({ env: w.env, kv: w.kv, code: inv.code, githubId: '666', joined: false, now: NOW, recipientMember: async () => null }), false, 'could not tell is not yes');
  assert.equal(await startArticleDraft({ env: w.env, kv: w.kv, code: inv.code, githubId: SAM, joined: false, now: NOW, recipientMember: async () => true }), true);
});

test('a name GitHub does not know sends nothing, and the reviewer may invite without it', async () => {
  const w = await world({ github: 'sam-typo' });
  const r = await w.press();
  assert.deepEqual([r.status, r.error, w.invites().length, w.letter().length], [409, 'unknown_github_login', 0, 0]);
  assert.equal((await w.press({ unreserved: true })).status, 200);
  assert.equal(w.invites()[0].boundGithubId, null);
  const down = await world({ lookup: async () => ({ ok: false, status: 502 }) });
  assert.deepEqual([(await down.press()).error, down.invites().length], ['lookup_failed', 0], 'could not ask is not "unknown"');
});

test('a letter that cannot go leaves no open link and no decision behind', async () => {
  const w = await world({ mailFails: true });
  assert.equal((await w.press()).error, 'mail_failed');
  assert.equal(w.rec().state, 'received');
  assert.ok(w.invites()[0].revokedAt, 'the invitation nobody was sent is closed');
  const none = await world();
  none.env.MAIL_EMAIL_KEY = '';
  assert.deepEqual([(await none.press()).error, none.invites().length], ['no_address', 0], 'and with no address none is made');
});

test('an article is never accepted into a page, and its invitation shows in the ordinary list', async () => {
  const w = await world();
  const r = await submissionForPage(w.kv, w.id);
  assert.deepEqual([r.ok, r.res.status, r.res.body.error], [false, 409, 'article']);
  await w.press();
  const list = await membershipInviteList(new Request('https://x/'), w.env, { authorize, now: NOW });
  assert.deepEqual(list.body.invites.map((i) => [i.campaign, i.state, i.bound]), [[ARTICLE_CAMPAIGN, 'issued', true]], 'so it can be revoked from Admin, Campaigns');
});

test('an unpublished article joins without an address, and a stray code or an outage never breaks a sign-in', async () => {
  const w = await world({ form: { published: 'no', url: '' } });
  await w.press();
  assert.doesNotMatch(w.letter()[0].text, /first appeared/);
  await w.signIn(SAM, codeIn(w.letter()[0]));
  assert.equal('canonicalUrl' in (await w.drafts(SAM))[0].frontmatter, false);
  for (const code of ['', 'NOSUCH', null]) assert.equal(await startArticleDraft({ kv: w.kv, code, githubId: SAM, joined: true }), false);
  assert.equal(await startArticleDraft({ kv: { get: async () => { throw new Error('down'); } }, code: 'X', githubId: SAM, joined: true }), false);
});

test('the sign-in route starts it after the account is made, and without holding the redirect', () => {
  const src = readFileSync(new URL('../workers/signup/signup-routes.mjs', import.meta.url), 'utf8');
  const at = src.indexOf('startArticleDraft({');
  assert.ok(at > src.indexOf("step('run_signup'"));
  assert.match(src.slice(at, at + 260), /joined: signup\.couponApplied === true \}\);\s+if \(ctx\?\.waitUntil\) ctx\.waitUntil\(started\); else await started;/);
});
