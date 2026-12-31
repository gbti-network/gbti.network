// sow-510 phase 3: a maker submits their own project. The core (membership/project-submission.mjs) and the Worker
// routes (workers/signup/project-submission.mjs), with a fake store, a fake sender and no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  submissionProblems, buildSubmission, publicStatus, adminSubmission, submissionDraft, cleanUrl, githubLoginFrom,
  acceptSubmission, inviteSubmission, declineSubmission, receivedMail, invitationMail, declinedMail, submissionNotice,
  submissionKey, submissionState, SUBMISSION_LIMITS, DECIDED_TTL_SECONDS,
} from '../membership/project-submission.mjs';
import {
  handleSubmission, handleSubmissionPreview, handleSubmissionStatus, membershipSubmissionsGet, membershipSubmissionsPost,
  projectNameFrom, tokenHashOf, newSubmissionId, MAKER_REPLY_TO,
} from '../workers/signup/project-submission.mjs';
import { createResendClient } from '../clients/resend.mjs';
import { validatePreparedDraft } from '../membership/prepared-listings.mjs';
import { sellingProblems } from '../scripts/lib/membership-cta-rules.mjs';

const GOOD = {
  url: 'https://example.com/tool', name: 'Tidy', description: 'Keeps a changelog tidy.', why: 'It writes itself.',
  maker: true, person: 'Ada Example', email: 'ada@example.com', github: '@ada-dev',
};
const ID = 'a'.repeat(24);
const TOKEN = 'b'.repeat(48);
const LISTING = '23456789ABCDEFGH';
const NOW = new Date('2026-12-28T12:00:00Z');
const KEYS = { MAIL_SUPPRESS_KEY: 'suppress-secret', MAIL_EMAIL_KEY: Buffer.alloc(32, 7).toString('base64') };
const MAIL = { MAIL_FROM: 'hello@gbti.network', ADMIN_ALERT_EMAIL: 'owner@gbti.network' };

function fakeKv(seed = {}) {
  const m = new Map(Object.entries(seed).map(([k, v]) => [k, JSON.stringify(v)]));
  const opts = new Map();
  return {
    m, opts,
    get: async (k, t) => { const v = m.get(k); return v === undefined ? null : (t === 'json' || t?.type === 'json') ? JSON.parse(v) : v; },
    put: async (k, v, o) => { m.set(k, v); opts.set(k, o); },
    delete: async (k) => { m.delete(k); },
    list: async ({ prefix }) => ({ keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) }),
  };
}
const post = (path, body, headers = {}) => new Request(`https://signup.x${path}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.9', ...headers }, body: JSON.stringify(body),
});
const deps = (over = {}) => {
  const sent = [];
  return { sent, kv: fakeKv(), rateLimitFn: async () => ({ allowed: true, count: 1 }), verifyTurnstileFn: async () => true, sendEmail: async (m) => { sent.push(m); }, newId: () => ID, newToken: () => TOKEN, makerCheckFn: async () => ({ status: 'owner' }), now: () => NOW.getTime(), ...over };
};
const superadmin = async () => ({ ok: true, githubId: '99' });
const denied = async () => ({ ok: false, status: 403, body: { error: 'forbidden' } });
const listing = (over = {}) => ({ v: 1, id: LISTING, code: 'SHWCASEABCDEFGHJKMNPQ', state: 'prepared', sentAt: null, updatedAt: '2026-12-27T00:00:00.000Z', ...over });

/** Store a real submission through the real route, then hand back the store. */
async function received(env = { ...KEYS, ...MAIL }, body = GOOD, over = {}) {
  const d = deps(over);
  const res = await handleSubmission(post('/submission', body), env, d);
  return { ...d, res, body: await res.json(), env };
}

// ---- the core -----------------------------------------------------------------------------------------------------

test('a complete submission has no problems, and every missing field is named at once', () => {
  assert.deepEqual(submissionProblems(GOOD), []);
  assert.deepEqual(submissionProblems({}).map((p) => p.field), ['url', 'name', 'description', 'maker', 'person', 'email']);
  for (const off of [false, '', 'no', undefined, 'false']) assert.ok(submissionProblems({ ...GOOD, maker: off }).some((p) => p.field === 'maker'), String(off));
  for (const on of [true, 'on', 'yes', '1']) assert.deepEqual(submissionProblems({ ...GOOD, maker: on }), [], String(on));
  assert.equal(submissionProblems({ ...GOOD, name: 'x'.repeat(SUBMISSION_LIMITS.name + 1) })[0].field, 'name');
  for (const p of submissionProblems({})) assert.doesNotMatch(p.message, /[\u2013\u2014]|\b\w+'(?:t|s|re|ll|ve)\b/, p.message);
});

test('only a public web address is a project link', () => {
  assert.equal(cleanUrl('example.com/x#frag'), 'https://example.com/x');
  for (const bad of ['javascript:alert(1)', 'ftp://example.com', 'https://user:pw@example.com', 'localhost', 'not a url', '', 'https://a b.com']) assert.equal(cleanUrl(bad), '', bad);
});

test('a GitHub name is read from a name, an @name or a profile address', () => {
  for (const s of ['ada-dev', '@ada-dev', 'https://github.com/ada-dev/']) assert.equal(githubLoginFrom(s), 'ada-dev', s);
  for (const s of ['-ada', 'ada--dev', 'a/b', 'x'.repeat(40)]) assert.equal(githubLoginFrom(s), '', s);
});

test('the record holds no address and no status token', () => {
  const rec = buildSubmission({ ...GOOD, id: ID, at: NOW, tokenHash: 'c'.repeat(64), emailHash: 'd'.repeat(64), emailEnvelope: { ct: 'x' } });
  assert.doesNotMatch(JSON.stringify(rec), /@|ada@/, 'no address');
  assert.equal(rec.emailDomain, 'example.com');
  assert.equal(rec.state, 'received');
  assert.equal(buildSubmission({ ...GOOD, id: ID, image: 'http://example.com/a.png' }).image, '', 'an image must be https');
});

test('accept, invite and decline move only from where they may', () => {
  const rec = buildSubmission({ ...GOOD, id: ID, at: NOW });
  assert.equal(inviteSubmission(rec).error, 'not_accepted', 'nothing is prepared yet');
  const a = acceptSubmission(rec, { listingId: LISTING, by: 99, now: NOW }).next;
  assert.deepEqual([a.state, a.listingId, a.decidedBy], ['accepted', LISTING, '99']);
  assert.equal(acceptSubmission(a, { listingId: LISTING }).changed, false, 'a repeat is a no-op');
  assert.equal(acceptSubmission(a, { listingId: 'JKMNPQRSTVWXYZ23' }).next.listingId, 'JKMNPQRSTVWXYZ23', 'another page may replace it before it is sent');
  const i = inviteSubmission(a, { now: NOW }).next;
  assert.equal(acceptSubmission(i, { listingId: 'JKMNPQRSTVWXYZ23' }).error, 'invited');
  assert.equal(declineSubmission(i).error, 'invited', 'a maker holding a link is not declined');
  const d = declineSubmission(a, { note: ' Too early. ', now: NOW }).next;
  assert.deepEqual([d.state, d.note, d.listingId], ['declined', 'Too early.', null]);
  assert.equal(acceptSubmission(d, { listingId: LISTING }).error, 'declined');
  assert.equal(declineSubmission(rec, { note: 'x'.repeat(1001) }).error, 'note_too_long');
  assert.equal(submissionState({ ...rec, state: 'toString' }), null, 'an unknown state is not received');
});

test('the status view says accepted only once the invitation has gone, and never says who decided', () => {
  const rec = buildSubmission({ ...GOOD, id: ID, at: NOW });
  const a = acceptSubmission(rec, { listingId: LISTING, by: 99, now: NOW }).next;
  assert.equal(publicStatus(a).state, 'received');
  assert.equal(publicStatus(a).decidedAt, null);
  assert.equal(publicStatus(inviteSubmission(a, { now: NOW }).next).state, 'accepted');
  const d = publicStatus(declineSubmission(rec, { note: 'Not yet.', by: 99, now: NOW }).next);
  assert.deepEqual(Object.keys(d).sort(), ['decidedAt', 'kind', 'name', 'note', 'receivedAt', 'state']);
  assert.equal(d.note, 'Not yet.');
  const admin = adminSubmission(rec, 'ada@example.com');
  for (const secret of ['tokenHash', 'emailHash', 'emailEnvelope']) assert.equal(secret in admin, false, secret);
});

test('the received email repeats nothing the sender typed except the host name', () => {
  const rec = buildSubmission({ ...GOOD, id: ID, name: 'BUY PILLS', description: 'BUY PILLS', why: 'BUY PILLS', person: 'BUY PILLS' });
  const m = receivedMail(rec, { statusUrl: 'https://gbti.network/submit-project/?id=1&t=2' });
  assert.doesNotMatch(m.subject + m.text + m.html, /BUY PILLS/);
  assert.match(m.text, /example\.com/);
  assert.match(m.text, /submit-project\/\?id=1&t=2/);
});

test('every email follows the writing rules, sells nothing and escapes what the maker typed', () => {
  const rec = { ...buildSubmission({ ...GOOD, id: ID, name: '<b>Tidy</b>' }), note: 'Come <i>back</i>.' };
  const all = [receivedMail(rec, { statusUrl: 'https://x/' }), invitationMail(rec, { link: 'https://gbti.network/claim/?code=X', reservedFor: 'ada-real' }), declinedMail(rec)];
  for (const m of all) {
    const own = m.text.replace(rec.name, '').replace(rec.note, '');
    assert.doesNotMatch(m.subject + own, /[\u2013\u2014]|\b\w+'(?:t|s|re|ll|ve|d)\b/, m.subject);
    assert.deepEqual(sellingProblems(m.text), []);
    assert.doesNotMatch(m.text, /free year|for life|a year\b/i, 'no length is promised');
    assert.doesNotMatch(m.html, /<b>Tidy|<i>back/);
  }
  assert.match(all[1].text, /claim\/\?code=X/);
  assert.match(all[1].text, /reserved for the GitHub account ada-real/, 'the page decides, not what was typed on the form');
  assert.doesNotMatch(all[1].text, /ada-dev/);
  assert.match(all[1].text, /add a short note of your own, and publish it/, 'the claim refuses without one (note_required)');
  assert.doesNotMatch(invitationMail(rec, { link: 'https://x/' }).text, /reserved/);
  assert.match(all[2].text, /Come <i>back<\/i>\./);
  assert.match(submissionNotice(rec, { email: 'ada@example.com', adminUrl: 'https://a/' }).text, /ada@example\.com[\s\S]*https:\/\/a\//);
});

test('the prepared editor receives a draft it can read, with the maker quoted and never paraphrased', () => {
  const d = submissionDraft(buildSubmission({ ...GOOD, id: ID, url: 'https://github.com/ada-dev/tidy' }));
  assert.deepEqual(d.frontmatter.links, [{ type: 'repository', url: 'https://github.com/ada-dev/tidy', visibility: 'public', primary: true }]);
  assert.match(d.body, /^> It writes itself\.$/m);
  assert.equal(d.prepared.githubLogin, 'ada-dev');
  // The reviewer fills in the rest. What is prefilled must not be what the save refuses.
  const v = validatePreparedDraft({ type: 'project', slug: 'tidy', frontmatter: d.frontmatter, body: d.body });
  for (const issue of v.issues || []) assert.doesNotMatch(issue, /links|title|shortDescription/i, issue);
});

// ---- POST /submission -----------------------------------------------------------------------------------------------

test('a submission is stored encrypted, and both people are written to', async () => {
  const r = await received();
  assert.equal(r.res.status, 200);
  assert.equal(r.body.status, `https://gbti.network/submit-project/#status=${ID}.${TOKEN}`);
  const raw = r.kv.m.get(submissionKey(ID));
  assert.doesNotMatch(raw, /ada@example\.com/);
  assert.ok(!raw.includes(TOKEN), 'only the hash of the status token is stored');
  assert.equal(JSON.parse(raw).tokenHash, await tokenHashOf(TOKEN));
  assert.equal(r.kv.opts.get(submissionKey(ID)), undefined, 'an undecided submission does not expire');
  const [maker, owner] = [r.sent.find((m) => m.to === 'ada@example.com'), r.sent.find((m) => m.to === 'owner@gbti.network')];
  assert.ok(maker && owner && r.sent.length === 2);
  assert.equal(owner.replyTo, 'ada@example.com', 'answering the notice answers the maker');
});

test('no letter to a maker carries the alert address: it may be a private inbox, and a reply-to is shown to them', async () => {
  const r = await received({ ...KEYS, ...MAIL, ADMIN_ALERT_EMAIL: 'private@example.org' });
  await op({ op: 'decline', id: ID }, r);
  const theirs = r.sent.filter((m) => m.to === 'ada@example.com');
  assert.equal(theirs.length, 2);
  for (const m of theirs) {
    assert.equal(m.replyTo, MAKER_REPLY_TO);
    assert.doesNotMatch(JSON.stringify(m), /private@example\.org/);
  }
  assert.equal(MAKER_REPLY_TO, 'opportunities@gbti.network');
});

test('ids sort newest first, so the queue\'s one page is the newest submissions', async () => {
  const at = [Date.parse('2026-12-27'), Date.parse('2026-12-28'), Date.parse('2031-01-01')];
  const ids = at.map(newSubmissionId);
  for (const id of ids) assert.ok(submissionKey(id), id);
  assert.deepEqual([...ids].sort(), [...ids].reverse());
  assert.notEqual(newSubmissionId(at[0]), newSubmissionId(at[0]), 'two in the same millisecond differ');
  const r = await received();
  const kv = { ...r.kv, list: async (o) => ({ ...(await r.kv.list(o)), list_complete: false }) };
  const res = await membershipSubmissionsGet(new Request('https://x/s'), r.env, { authorize: superadmin, kv });
  assert.equal(res.body.older, true, 'a cut list says so');
});

test('the gates: method, limit, trap field, shape, then the human check', async () => {
  const get = await handleSubmission(new Request('https://x/submission'), {}, deps());
  assert.equal(get.status, 405);
  const limited = deps({ rateLimitFn: async () => ({ allowed: false, count: 6 }) });
  assert.equal((await handleSubmission(post('/submission', GOOD), {}, limited)).status, 429);

  const trap = deps();
  const t = await handleSubmission(post('/submission', { ...GOOD, company: 'Acme' }), { ...MAIL }, trap);
  assert.equal(t.status, 200, 'a bot is told it worked');
  assert.deepEqual([trap.kv.m.size, trap.sent.length], [0, 0], 'and nothing happened');

  let asked = 0;
  const bot = deps({ verifyTurnstileFn: async () => { asked += 1; return false; } });
  const invalid = await handleSubmission(post('/submission', { ...GOOD, maker: false }), { TURNSTILE_SECRET_KEY: 's' }, bot);
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).problems[0].field, 'maker');
  assert.equal(asked, 0, 'no human check is spent on an incomplete form');
  assert.equal((await handleSubmission(post('/submission', GOOD), { TURNSTILE_SECRET_KEY: 's' }, bot)).status, 403);
  assert.deepEqual([bot.kv.m.size, bot.sent.length], [0, 0]);
});

test('a plain form post works without scripting', async () => {
  const d = deps();
  const f = new FormData();
  for (const [k, v] of Object.entries({ ...GOOD, maker: 'on' })) f.set(k, v);
  const res = await handleSubmission(new Request('https://x/submission', { method: 'POST', body: f, headers: { 'CF-Connecting-IP': '1.2.3.4' } }), {}, d);
  assert.equal(res.status, 200);
});

test('a submission that cannot be stored is refused, and nobody is told it arrived', async () => {
  const kv = { ...fakeKv(), put: async () => { throw new Error('down'); } };
  const r = await received({ ...KEYS, ...MAIL }, GOOD, { kv });
  assert.equal(r.res.status, 503);
  assert.equal(r.sent.length, 0);
});

test('a failed email never fails a stored submission', async () => {
  const r = await received({ ...KEYS, ...MAIL }, GOOD, { sendEmail: async () => { throw new Error('resend down'); } });
  assert.equal(r.res.status, 200);
  assert.equal(r.kv.m.size, 1);
});

test('one address is written to three times a day at most; the submission is still taken', async () => {
  const r = await received({ ...KEYS, ...MAIL }, GOOD, { rateLimitFn: async ({ prefix }) => ({ allowed: prefix !== 'rl:submissionmail:', count: 4 }) });
  assert.equal(r.res.status, 200);
  assert.deepEqual(r.sent.map((m) => m.to), ['owner@gbti.network']);
});

test('the mail client sends reply_to: it was accepted and dropped until 2026-12-27', async () => {
  let body;
  const c = createResendClient({ apiKey: 'k', fetch: async (_u, o) => { body = JSON.parse(o.body); return new Response('{}'); } });
  await c.sendEmail({ from: 'a@x.co', to: 'b@x.co', subject: 's', text: 't', replyTo: 'c@x.co' });
  assert.equal(body.reply_to, 'c@x.co');
  await c.sendEmail({ from: 'a@x.co', to: 'b@x.co', subject: 's', text: 't' });
  assert.equal('reply_to' in body, false);
});

// ---- the prefill ----------------------------------------------------------------------------------------------------

const page = (title, extra = '') => new Response(`<html><head><title>${title}</title>${extra}</head></html>`, { headers: { 'content-type': 'text/html' } });
const preview = async (url, fetchImpl, over = {}) => {
  const res = await handleSubmissionPreview(post('/submission/preview', { url }), {}, { ...deps(), fetchImpl, ...over });
  return { status: res.status, body: await res.json() };
};

test('the prefill reads what a page says about itself', async () => {
  const r = await preview('https://example.com', async () => page('Tidy | Changelogs', '<meta property="og:description" content="Keeps it tidy."><meta property="og:image" content="https://example.com/og.png">'));
  assert.deepEqual(r.body, { ok: true, found: true, name: 'Tidy', description: 'Keeps it tidy.', image: 'https://example.com/og.png' });
  assert.equal(projectNameFrom('GitHub - ada-dev/tidy: Keeps it tidy', 'https://github.com/ada-dev/tidy'), 'tidy');
});

test('a GitHub repository answers from the API; when that has nothing, the page is read as before', async () => {
  let pages = 0;
  const fetchImpl = async () => { pages += 1; return page('ada-dev/tidy: from the page'); };
  const api = await preview('https://github.com/ada-dev/tidy', fetchImpl, { repoCard: async () => ({ name: 'tidy', description: 'From the API.', image: 'https://i/' }) });
  assert.deepEqual([api.body.name, api.body.description, pages], ['tidy', 'From the API.', 0]);
  const fell = await preview('https://github.com/ada-dev/tidy', fetchImpl, { repoCard: async () => null });
  assert.deepEqual([fell.body.name, pages], ['tidy', 1]);
});

test('the prefill never fetches a private address, typed or redirected to', async () => {
  const PRIVATE = ['http://127.0.0.1.', 'http://10.0.0.5', 'http://169.254.169.254/latest/meta-data', 'http://192.168.1.1', 'http://metadata.google.internal', 'http://[::1].x'];
  for (const url of PRIVATE) {
    const seen = [];
    await preview(url, async (u) => { seen.push(u); return page('internal'); });
    assert.deepEqual(seen, [], url);
    const hops = [];
    const r = await preview('https://example.com/go', async (u, o) => {
      hops.push(u);
      assert.equal(o.redirect, 'manual', 'a followed redirect would skip the check');
      return hops.length === 1 ? new Response(null, { status: 302, headers: { location: url } }) : page('internal');
    });
    assert.deepEqual(hops, ['https://example.com/go'], `redirected to ${url}`);
    assert.equal(r.body.found, false);
  }
});

test('the prefill follows a public redirect, stops a loop, and gives up quietly on anything else', async () => {
  let n = 0;
  const moved = await preview('https://example.com', async () => { n += 1; return n === 1 ? new Response(null, { status: 301, headers: { location: '/new' } }) : page('Tidy'); });
  assert.equal(moved.body.name, 'Tidy');
  let loops = 0;
  await preview('https://example.com', async () => { loops += 1; return new Response(null, { status: 302, headers: { location: '/again' } }); });
  assert.equal(loops, 4);
  for (const f of [async () => { throw new Error('refused'); }, async () => new Response('x', { status: 500 }), async () => new Response('x', { headers: { 'content-type': 'application/pdf' } })]) {
    assert.deepEqual((await preview('https://example.com', f)).body, { ok: true, found: false, name: '', description: '', image: '' });
  }
});

test('the prefill reads a bounded part of a page, and is closed when the limiter cannot answer', async () => {
  let pulled = 0;
  const endless = new ReadableStream({ pull(c) { pulled += 1; c.enqueue(new TextEncoder().encode('<title>Big</title>' + ' '.repeat(50000))); } });
  const r = await preview('https://example.com', async () => new Response(endless, { headers: { 'content-type': 'text/html' } }));
  assert.equal(r.body.name, 'Big');
  assert.ok(pulled < 10, `read ${pulled} chunks of an endless page`);
  let fetched = 0;
  const f = async () => { fetched += 1; return page('x'); };
  for (const rateLimitFn of [async () => ({ allowed: false, count: 0 }), async () => { throw new Error('kv'); }]) assert.equal((await preview('https://example.com', f, { rateLimitFn })).status, 429);
  assert.equal(fetched, 0);
});

// ---- the status link --------------------------------------------------------------------------------------------------

test('a status link opens its own submission and no other', async () => {
  const { kv } = await received();
  const OTHER = 'c'.repeat(24);
  kv.m.set(submissionKey(OTHER), JSON.stringify(buildSubmission({ ...GOOD, id: OTHER, name: 'Private', tokenHash: await tokenHashOf('d'.repeat(48)) })));
  const ask = async (id, t) => { const r = await handleSubmissionStatus(post('/submission/status', { id, t }), {}, { kv }); return { status: r.status, body: await r.json() }; };
  assert.equal((await handleSubmissionStatus(new Request(`https://x/submission/status?id=${ID}&t=${TOKEN}`), {}, { kv })).status, 405, 'never in an address');
  const mine = await ask(ID, TOKEN);
  assert.deepEqual([mine.status, mine.body.state, mine.body.name], [200, 'received', 'Tidy']);
  assert.doesNotMatch(JSON.stringify(mine.body), /ada|example\.com/i, 'no address, no person');
  const cross = await ask(OTHER, TOKEN);
  const unknown = await ask('e'.repeat(24), TOKEN);
  assert.deepEqual(cross, unknown, 'a wrong token and an unknown id answer alike');
  assert.equal(cross.status, 404);
  for (const [id, t] of [[ID, ''], ['../x', TOKEN], [ID, 'x']]) assert.equal((await ask(id, t)).status, 404);
  // A record with no token hash (written badly) opens for nobody.
  kv.m.set(submissionKey(ID), JSON.stringify(buildSubmission({ ...GOOD, id: ID })));
  assert.equal((await ask(ID, TOKEN)).status, 404);
});

// ---- superadmin --------------------------------------------------------------------------------------------------------

const op = (body, r, over = {}) => membershipSubmissionsPost(post('/membership/admin/submissions', body), r.env, { authorize: superadmin, kv: r.kv, now: NOW, sendEmail: async (m) => { r.sent.push(m); }, ...over });

test('the queue is superadmin only, and reads the address back', async () => {
  const r = await received();
  const req = new Request('https://x/membership/admin/submissions');
  assert.equal((await membershipSubmissionsGet(req, r.env, { authorize: denied, kv: r.kv })).status, 403);
  assert.equal((await op({ op: 'decline', id: ID }, r, { authorize: denied })).status, 403);
  r.kv.m.set('submission:broken', '{"v":1}');
  const list = (await membershipSubmissionsGet(req, r.env, { authorize: superadmin, kv: r.kv })).body;
  assert.equal(list.submissions[0].email, 'ada@example.com');
  assert.equal(list.unreadable, 1, 'a record that cannot be read is counted, not hidden');
  const one = (await membershipSubmissionsGet(new Request(`https://x/s?id=${ID}`), r.env, { authorize: superadmin, kv: r.kv })).body;
  assert.equal(one.draft.frontmatter.title, 'Tidy');
});

test('the invitation is mailed, recorded once, and marks the page sent; accepting is not an op here', async () => {
  const r = await received();
  r.sent.length = 0;
  const accept = await op({ op: 'accept', id: ID, listingId: LISTING }, r);
  assert.equal(accept.status, 400, 'a page is saved for it instead (test/submission-page-join.test.mjs)');
  assert.equal((await op({ op: 'invite', id: ID }, r)).body.error, 'not_accepted');
  const CODE = 'SHWCASEABCDEFGHJKMNPQ';
  r.kv.m.set('coupons:config', JSON.stringify({ generatedAt: NOW.toISOString(), coupons: [{ code: 'SHWCASE', freeDays: 365, active: true, tier: 'member' }] }));
  r.kv.m.set(`invite:${CODE}`, JSON.stringify({ code: CODE, campaign: 'SHWCASE', issuedAt: '2026-12-27T00:00:00.000Z', issuedBy: '99', listingId: LISTING }));
  r.kv.m.set(`invite-listing:${LISTING}`, JSON.stringify(listing({ type: 'project', frontmatter: { title: 'Tidy' }, submissionId: ID })));
  r.kv.m.set(submissionKey(ID), JSON.stringify(acceptSubmission(JSON.parse(r.kv.m.get(submissionKey(ID))), { listingId: LISTING, by: 99, now: NOW }).next));
  const i = await op({ op: 'invite', id: ID }, r);
  assert.equal(i.status, 200, JSON.stringify(i.body));
  assert.equal(r.sent.length, 1);
  assert.equal(r.sent[0].to, 'ada@example.com');
  assert.match(r.sent[0].text, /https:\/\/gbti\.network\/claim\/\?code=SHWCASEABCDEFGHJKMNPQ/);
  assert.ok(JSON.parse(r.kv.m.get(`invite-listing:${LISTING}`)).sentAt, 'the Invitations tab shows it as sent');
  assert.equal(r.kv.opts.get(submissionKey(ID)).expirationTtl, DECIDED_TTL_SECONDS);
  assert.equal((await op({ op: 'invite', id: ID }, r)).body.error, 'already_invited');
  assert.equal(r.sent.length, 1, 'a second press writes to nobody');
});

test('decline sends one letter with the note; a failed letter changes nothing', async () => {
  const r = await received();
  r.sent.length = 0;
  const before = r.kv.m.get(submissionKey(ID));
  const failed = await op({ op: 'decline', id: ID, note: 'Not yet.' }, r, { sendEmail: async () => { throw new Error('down'); } });
  assert.equal(failed.status, 502);
  assert.equal(r.kv.m.get(submissionKey(ID)), before);
  assert.equal((await op({ op: 'decline', id: ID, note: 'Not yet.' }, r)).status, 200);
  assert.equal(r.sent.length, 1);
  assert.match(r.sent[0].text, /Not yet\./);
  assert.equal((await op({ op: 'decline', id: ID }, r)).status, 409);
  assert.equal(r.sent.length, 1);
});

test('a submission whose address cannot be read is never answered into the void', async () => {
  const r = await received({ ...MAIL }); // the mail keys were unset when it arrived
  r.sent.length = 0;
  const d = await op({ op: 'decline', id: ID }, r);
  assert.deepEqual([d.status, d.body.error], [409, 'no_address']);
  assert.equal(JSON.parse(r.kv.m.get(submissionKey(ID))).state, 'received');
});
