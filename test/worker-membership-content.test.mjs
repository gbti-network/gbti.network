// SOW-016: the server-side member-content endpoints. The AES-256-GCM key NEVER leaves the Worker; decrypt
// returns plaintext, encrypt returns ciphertext, both ONLY to an effective-paid caller with ban > staff >
// member grant applied server-side from the KV overrides mirror. Verifies every fail-closed path plus
// the decrypt/encrypt round-trip. Injected fetchUser + KV: no network, no secrets.
// sow-510: Stripe is not asked at all, so every Stripe double below throws if anything calls it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { membershipDecrypt, membershipEncrypt, authorizePaid, authorizeMember, authorizeMemberCheap, authorizeSignedIn, OVERRIDES_KV_KEY, MAX_OVERRIDES_AGE_MS } from '../workers/signup/membership-content.mjs';
import { encryptAsset, generateEpochKey } from '../client/src/crypto-assets.mjs';
import { signSession } from '../workers/signup/session.mjs'; // sow-158 Phase 3b: sign a website session for the cookie-encrypt tests
import { CSRF_COOKIE, CSRF_HEADER } from '../workers/signup/csrf.mjs';

const KEY = generateEpochKey();
const ENC = (body, headers = {}) => new Request('https://signup.gbti.network/membership/decrypt', { method: 'POST', headers, body: body == null ? undefined : JSON.stringify(body) });
const POST = (path, auth, body) => new Request('https://signup.gbti.network/membership/' + path, { method: 'POST', headers: auth ? { Authorization: auth } : {}, body: body == null ? undefined : JSON.stringify(body) });

const freshMirror = (over = {}) => ({ generatedAt: new Date().toISOString(), roles: over.roles ?? {}, bans: over.bans ?? { bans: [] }, grandfathered: over.grandfathered ?? { grandfathered: [{ github_id: '1' }] } }); // account 1 is the member in these tests, 9 is not
const kvWith = (mirror) => ({ get: async (k) => (k === OVERRIDES_KV_KEY ? mirror : null) });
const ENV = (over = {}, mirror = freshMirror()) => ({ MEMBER_CONTENT_KEY: KEY, MEMBER_CONTENT_KID: '1', SIGNUP_KV: kvWith(mirror), ...over });
const noStripe = () => { throw new Error('Stripe must not be asked who is a member'); };
const userIs = (githubId) => async () => ({ githubId, githubLogin: 'u' + githubId });
const deps = (githubId) => ({ fetchUser: userIs(githubId), makeStripe: noStripe });

test('decrypt: requires a bearer token', async () => {
  assert.equal((await membershipDecrypt(POST('decrypt', null, { ct: 'x' }), ENV())).status, 401);
});

test('decrypt: 403 for a non-paid member (fail closed)', async () => {
  const r = await membershipDecrypt(POST('decrypt', 'Bearer g', { v: 1, kid: '1', iv: 'a', aad: 'a', ct: 'x' }), ENV(), deps('9'));
  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'membership_required', 'sow-425: "not a member" has its own code, so the page can say so');
});

test('decrypt: 403 for a banned account that is also on the member list', async () => {
  const mirror = freshMirror({ bans: { bans: [{ github_id: '1' }] } });
  const r = await membershipDecrypt(POST('decrypt', 'Bearer g', { v: 1, kid: '1', iv: 'a', aad: 'a', ct: 'x' }), ENV({}, mirror), deps('1'));
  assert.equal(r.status, 403);
  assert.match(r.body.message, /not permitted/);
  assert.equal(r.body.error, 'forbidden', 'sow-425: a ban is not told to become a member');
});

test('decrypt: 403 (fail closed) when the overrides mirror is missing or stale', async () => {
  const env1 = ENV({}, null);
  assert.equal((await membershipDecrypt(POST('decrypt', 'Bearer g', { v: 1, kid: '1', iv: 'a', aad: 'a', ct: 'x' }), env1, deps('1'))).status, 403);
  const stale = freshMirror(); stale.generatedAt = new Date(Date.now() - MAX_OVERRIDES_AGE_MS - 1000).toISOString();
  assert.equal((await membershipDecrypt(POST('decrypt', 'Bearer g', { v: 1, kid: '1', iv: 'a', aad: 'a', ct: 'x' }), ENV({}, stale), deps('1'))).status, 403);
  // sow-425: an outage is not "you are not a member": it keeps `forbidden`, which pages read as "try again later".
  assert.equal((await membershipDecrypt(POST('decrypt', 'Bearer g', { v: 1, kid: '1', iv: 'a', aad: 'a', ct: 'x' }), ENV({}, stale), deps('1'))).body.error, 'forbidden');
  assert.equal((await membershipDecrypt(POST('decrypt', 'Bearer g', { v: 1, kid: '1', iv: 'a', aad: 'a', ct: 'x' }), env1, deps('1'))).body.error, 'forbidden');
});

test('decrypt: 400 on a malformed (non-envelope) body for a paid member', async () => {
  const r = await membershipDecrypt(POST('decrypt', 'Bearer g', { not: 'an envelope' }), ENV(), deps('1'));
  assert.equal(r.status, 400);
});

test('decrypt: a paid member gets the plaintext (round-trip with a real envelope)', async () => {
  const envelope = await encryptAsset({ plaintext: 'members-only instructions', key: KEY, assetId: 'post:x:body', kid: '1' });
  const r = await membershipDecrypt(POST('decrypt', 'Bearer g', envelope), ENV(), deps('1'));
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(r.body.text, 'members-only instructions');
});

test('decrypt: a tampered ciphertext is 422 (undecryptable), never a partial read', async () => {
  const envelope = await encryptAsset({ plaintext: 'secret', key: KEY, assetId: 'a', kid: '1' });
  envelope.ct = envelope.ct.slice(0, -4) + 'AAAA'; // corrupt the tail
  const r = await membershipDecrypt(POST('decrypt', 'Bearer g', envelope), ENV(), deps('1'));
  assert.equal(r.status, 422);
});

test('decrypt: a wrong-epoch envelope (no key for that kid) is a 500 misconfig, not a leak', async () => {
  const envelope = await encryptAsset({ plaintext: 'x', key: KEY, assetId: 'a', kid: '99' });
  const r = await membershipDecrypt(POST('decrypt', 'Bearer g', envelope), ENV(), deps('1'));
  assert.equal(r.status, 500);
});

test('encrypt: a paid author gets an envelope that the same epoch decrypts; the key is never returned', async () => {
  const r = await membershipEncrypt(POST('encrypt', 'Bearer g', { plaintext: 'new perk', assetId: 'post:y:body' }), ENV(), deps('1'));
  assert.equal(r.status, 200);
  assert.equal(r.body.envelope.kid, '1');
  assert.equal(r.body.envelope.aad, 'post:y:body');
  assert.equal(r.body.key, undefined, 'the response must NOT contain the key');
  // round-trip the produced envelope back through decrypt
  const back = await membershipDecrypt(POST('decrypt', 'Bearer g', r.body.envelope), ENV(), deps('1'));
  assert.equal(back.body.text, 'new perk');
});

test('encrypt: a non-paid author cannot encrypt (403)', async () => {
  const r = await membershipEncrypt(POST('encrypt', 'Bearer g', { plaintext: 'x', assetId: 'a' }), ENV(), deps('9'));
  assert.equal(r.status, 403);
});


test('encrypt: 400 when plaintext or assetId is missing', async () => {
  assert.equal((await membershipEncrypt(POST('encrypt', 'Bearer g', { assetId: 'a' }), ENV(), deps('1'))).status, 400);
  assert.equal((await membershipEncrypt(POST('encrypt', 'Bearer g', { plaintext: 'x' }), ENV(), deps('1'))).status, 400);
});

// sow-158 Phase 3b: encrypt is COOKIE-eligible now (a website member posts a members-only comment; the body is
// encrypted server-side before the git write). Same authorizePaid + double-submit CSRF posture as cookie decrypt.
const SESSION_SECRET = 'test-session-secret';
const COOKIE_ENV = (mirror = freshMirror()) => ENV({ SESSION_SECRET, CORS_ALLOWED_ORIGINS: 'https://gbti.network' }, mirror);
async function encryptCookieReq({ csrfCookie = 'C', csrfHeader = 'C', origin = 'https://gbti.network', githubId = '1', body = { plaintext: 'members reply', assetId: 'comment:20260101-abc:body' } } = {}) {
  const session = await signSession({ githubId, githubLogin: 'u' + githubId }, SESSION_SECRET);
  const cookies = [`gbti_session=${session}`];
  if (csrfCookie != null) cookies.push(`${CSRF_COOKIE}=${csrfCookie}`);
  const headers = { Cookie: cookies.join('; '), 'Content-Type': 'application/json' };
  if (csrfHeader != null) headers[CSRF_HEADER] = csrfHeader;
  if (origin != null) headers['Origin'] = origin;
  return new Request('https://signup.gbti.network/membership/encrypt', { method: 'POST', headers, body: JSON.stringify(body) });
}

test('encrypt (Phase 3b): a website COOKIE paid caller gets an envelope (no bearer, CSRF satisfied)', async () => {
  const r = await membershipEncrypt(await encryptCookieReq(), COOKIE_ENV(), { allowCookie: true, makeStripe: noStripe });
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(r.body.envelope.aad, 'comment:20260101-abc:body');
  assert.equal(r.body.key, undefined, 'the key must never be returned to the cookie caller either');
});

test('encrypt (Phase 3b): a cookie POST WITHOUT the X-GBTI-CSRF header is 403 (CSRF-gated)', async () => {
  const r = await membershipEncrypt(await encryptCookieReq({ csrfHeader: null }), COOKIE_ENV(), { allowCookie: true, makeStripe: noStripe });
  assert.equal(r.status, 403);
});

test('encrypt (Phase 3b): allowCookie omitted -> a cookie caller is still 401 (cookie acceptance stays opt-in)', async () => {
  const r = await membershipEncrypt(await encryptCookieReq(), COOKIE_ENV(), { makeStripe: noStripe });
  assert.equal(r.status, 401);
});

test('encrypt (Phase 3b): a cookie caller who is NOT paid cannot encrypt (403, fail closed)', async () => {
  const r = await membershipEncrypt(await encryptCookieReq({ githubId: '9' }), COOKIE_ENV(), { allowCookie: true, makeStripe: noStripe });
  assert.equal(r.status, 403);
});

// Shares and comments had a door of their own for trial accounts. There are no trials, so a member reads all of it and
// nobody else reads any, whatever an old trial clock or a live subscription on their Stripe record says.
test('decrypt: an account that is not a member reads no share, comment, article or prompt', async () => {
  for (const assetId of ['share:20260610-x:body', 'comment:20260610120000-x:body', 'post:x:body', 'prompt:x:body']) {
    const envelope = await encryptAsset({ plaintext: 'for members', key: KEY, assetId, kid: '1' });
    const r = await membershipDecrypt(POST('decrypt', 'Bearer g', envelope), ENV({ STRIPE_SECRET_KEY: 'rk_test' }), deps('9'));
    assert.equal(r.status, 403, assetId);
    assert.equal(r.body.error, 'membership_required', assetId);
  }
});

test('decrypt: a PAID member CAN read a member COMMENT (any effective-paid caller, not the author only)', async () => {
  const envelope = await encryptAsset({ plaintext: 'a members reply', key: KEY, assetId: 'comment:20260610120000-x:body', kid: '1' });
  const r = await membershipDecrypt(POST('decrypt', 'Bearer g', envelope), ENV(), deps('1'));
  assert.equal(r.status, 200);
  assert.equal(r.body.text, 'a members reply');
});

test('decrypt: a paid member can still read a Share asset', async () => {
  const envelope = await encryptAsset({ plaintext: 'a quick find', key: KEY, assetId: 'share:20260610-x:body', kid: '1' });
  const r = await membershipDecrypt(POST('decrypt', 'Bearer g', envelope), ENV(), deps('1'));
  assert.equal(r.status, 200);
});

test('authorizePaid: an account on the member list is authorized (source grandfather)', async () => {
  const mirror = freshMirror({ grandfathered: { grandfathered: [{ github_id: '3' }] } });
  const r = await authorizePaid(POST('decrypt', 'Bearer g'), ENV({}, mirror), deps('3'));
  assert.equal(r.ok, true);
  assert.equal(r.source, 'grandfather');
});

// SOW-060: authorizeMember is the FREE / member tier (the news/follows/prefs gate). Any signed-in, non-banned
// caller passes; it inherits resolveEffective's fail-closed behavior (401 no-token, 403 stale/incomplete mirror).
test('authorizeMember: a signed-in member with NO subscription (none) is authorized (free tier)', async () => {
  const r = await authorizeMember(POST('news', 'Bearer g'), ENV(), deps('9'));
  assert.equal(r.ok, true);
  assert.equal(r.githubId, '9');
});

test('authorizeMember: a banned member is denied (fail closed)', async () => {
  const mirror = freshMirror({ bans: { bans: [{ github_id: '1' }] } });
  const r = await authorizeMember(POST('news', 'Bearer g'), ENV({}, mirror), deps('1'));
  assert.equal(r.ok, false);
  assert.equal(r.status, 403);
  assert.match(r.body.message, /not permitted/);
});

test('authorizeMember: no bearer token -> 401', async () => {
  const r = await authorizeMember(POST('news', null), ENV(), deps('9'));
  assert.equal(r.ok, false);
  assert.equal(r.status, 401);
});

test('authorizeMember: a missing/stale overrides mirror fails closed (403), never opens to a free caller', async () => {
  const r = await authorizeMember(POST('news', 'Bearer g'), ENV({}, null), deps('9'));
  assert.equal(r.ok, false);
  assert.equal(r.status, 403);
});

// SOW-078 made a second gate that skipped the Stripe call. No gate makes one now, so the two are the same function.
test('authorizeMemberCheap is authorizeMember', () => { assert.equal(authorizeMemberCheap, authorizeMember); });

test('authorizeMember: a member reads as paid, and a stale list still fails closed', async () => {
  assert.equal((await authorizeMember(POST('activity', 'Bearer g'), ENV(), deps('1'))).status, 'paid');
  const stale = freshMirror(); stale.generatedAt = new Date(Date.now() - MAX_OVERRIDES_AGE_MS - 1000).toISOString();
  assert.equal((await authorizeMember(POST('activity', 'Bearer g'), ENV({}, stale), deps('1'))).status, 403);
});

// SOW-077: authorizeSignedIn is the READ gate for the news feed — like authorizeMember but it ADMITS a banned
// account (a ban is a community ban, not total; news is non-KV). It keeps the token + fail-closed mirror checks and
// reports the status, so news analytics stay per tier, including the 'banned' bucket.
test('authorizeSignedIn: a BANNED member is ADMITTED (read access), with the banned status for analytics', async () => {
  const mirror = freshMirror({ bans: { bans: [{ github_id: '1' }] } });
  const r = await authorizeSignedIn(POST('news', 'Bearer g'), ENV({}, mirror), deps('1'));
  assert.equal(r.ok, true);
  assert.equal(r.status, 'banned');
});

test('authorizeSignedIn: a free (none) member is admitted; no token -> 401; a stale mirror still fails closed', async () => {
  assert.equal((await authorizeSignedIn(POST('news', 'Bearer g'), ENV(), deps('9'))).ok, true);
  assert.equal((await authorizeSignedIn(POST('news', null), ENV(), deps('9'))).status, 401);
  assert.equal((await authorizeSignedIn(POST('news', 'Bearer g'), ENV({}, null), deps('9'))).status, 403);
});

// sow-185: the paid TIER resolves override-aware from resolveEffective, and authorizePaid reports it. These cases used to
// run through authorizeCreator, the trusted-author publish gate; sow-458 retired that gate with editorial review
// (2026-10-16), but the tier still decides the Curator badge (the Discord Creator role), so how it resolves is pinned
// here through the check that reports it.
const tierOf = async (env, d) => { const r = await authorizePaid(POST('encrypt', 'Bearer g'), env, d); assert.equal(r.ok, true, JSON.stringify(r.body)); return r.tier; };

test('tier: a TIERLESS grandfather is member (owner Q15); an explicit tier is honored either way', async () => {
  const tierless = freshMirror({ grandfathered: { grandfathered: [{ github_id: '3' }] } });
  assert.equal(await tierOf(ENV({}, tierless), deps('3')), 'member');
  const creator = freshMirror({ grandfathered: { grandfathered: [{ github_id: '3', tier: 'creator' }] } });
  assert.equal(await tierOf(ENV({}, creator), deps('3')), 'creator');
  const member = freshMirror({ grandfathered: { grandfathered: [{ github_id: '3', tier: 'member' }] } });
  assert.equal(await tierOf(ENV({}, member), deps('3')), 'member');
});

// sow-510: a grant counts before the daily job copies it into the member list, and for life.
test('an accepted invitation is a member at every gate at once, dated or for life, and a ban still beats it', async () => {
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
  const kvWithGrant = (mirror, grant) => ({ get: async (k) => (k === OVERRIDES_KV_KEY ? mirror : k === 'coupon-grant:7' ? grant : null) });
  for (const grant of [{ life: true, tier: 'member' }, { life: true }, { until: tomorrow }]) {
    const env = ENV({ SIGNUP_KV: kvWithGrant(freshMirror(), grant) });
    const r = await authorizePaid(POST('encrypt', 'Bearer g'), env, deps('7'));
    assert.equal(r.ok, true, JSON.stringify(grant));
    assert.equal(r.source, 'coupon');
    assert.equal(r.tier, 'member');
    assert.equal((await authorizePaid(POST('encrypt', 'Bearer g'), env, deps('8'))).status, 403, 'and it is that account alone');
  }
  const banned = ENV({ SIGNUP_KV: kvWithGrant(freshMirror({ bans: { bans: [{ github_id: '7' }] } }), { life: true }) });
  assert.equal((await authorizePaid(POST('encrypt', 'Bearer g'), banned, deps('7'))).body.error, 'forbidden');
  for (const dead of [{ until: '2026-01-01T00:00:00.000Z' }, { until: 'garbage' }, {}]) {
    assert.equal((await authorizePaid(POST('encrypt', 'Bearer g'), ENV({ SIGNUP_KV: kvWithGrant(freshMirror(), dead) }), deps('7'))).status, 403, JSON.stringify(dead));
  }
});

test('authorizePaid: a non-paid caller gets the paid-required message; a banned caller is not permitted', async () => {
  const none = await authorizePaid(POST('encrypt', 'Bearer g'), ENV(), deps('9'));
  assert.equal(none.status, 403);
  assert.match(none.body.message, /paid membership/);
  const mirror = freshMirror({ bans: { bans: [{ github_id: '1' }] } });
  const banned = await authorizePaid(POST('encrypt', 'Bearer g'), ENV({}, mirror), deps('1'));
  assert.equal(banned.status, 403);
  assert.match(banned.body.message, /not permitted/);
});

// sow-323: THE REGRESSION PIN, and it asserted the OPPOSITE until 2026-09-12 ("a $5 Network Member cannot write
// member content (creator-gated, 403)"). That was right for sow-185 and went wrong the moment sow-293 opened
// members-only sharing to every paid member at the AUTHOR route and left this gate creator-only: two gates on one
// action disagreed, the stricter won, and a PAYING member could neither publish members-only content nor stage a
// draft, while the client relabelled the 403 as "an active paid membership is required" so the symptom pointed at
// billing. Publishing is paid now; what may go PUBLIC is decided in membership-author.mjs.
test('encrypt: a plain member CAN write member content (sow-323: not creator-gated)', async () => {
  const r = await membershipEncrypt(POST('encrypt', 'Bearer g', { plaintext: 'members only', assetId: 'post:z:body' }), ENV(), deps('1'));
  assert.equal(r.status, 200, 'a member must be able to author gated content');
  assert.equal(r.body.envelope.aad, 'post:z:body');
  assert.equal(r.body.key, undefined, 'the response must NOT contain the key');
});
