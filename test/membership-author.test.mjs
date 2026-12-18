// SOW-156: the hosted-authoring Worker endpoint (workers/signup/membership-author.mjs). All injectable
// (fake KV, URL-matching fetch, stubbed authorizer/fetchUser/limiter): no network, no secrets. The
// security-relevant paths mirror the adversarial review: flag off, non-paid, identity mismatch, missing
// index entry, out-of-folder paths, and the server-inserted github_id in the branch name.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { membershipAuthor, isCommentOnly, membershipAuthorTargets } from '../workers/signup/membership-author.mjs';

const env = {
  GITHUB_APP_ID: '123', GITHUB_APP_INSTALLATION_ID: '999', GITHUB_APP_PRIVATE_KEY: 'PEM',
  UPSTREAM_REPO: 'gbti-network/gbti.network', MEMBERSHIP_AUTHOR_ENABLED: 'true',
};
const fakeKv = () => {
  const m = new Map();
  return { store: m, async get(k, t) { const v = m.get(k); return (t === 'json' || t?.type === 'json') && typeof v === 'string' ? JSON.parse(v) : v ?? null; }, async put(k, v) { m.set(k, v); }, async delete(k) { m.delete(k); } };
};
const signJwt = async () => 'fake.jwt.sig';
// sow-301: every test using this stub PUBLISHES, so it must present as a Content Creator. The route now
// requires only effective-paid; PUBLISHING additionally requires creator tier, decided from the file paths.
const paidOk = async () => ({ ok: true, githubId: '2002207', tier: 'creator' });
// sow-301: a paid NETWORK MEMBER (the 22 grandfathered accounts). Paid, but below creator.
const memberOk = async () => ({ ok: true, githubId: '2002207', tier: 'member' });
const userMe = async () => ({ githubLogin: 'atwellpub', githubId: '2002207' });
const allow = async () => ({ allowed: true, count: 1, limit: 10 });
const req = (body) => ({ headers: { get: () => 'Bearer tok' }, json: async () => body });

const INDEX_YML = 'members:\n  "2002207": atwellpub\n  "225425": rfilipo\n';
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');

/** URL-matching GitHub fake covering the whole hosted flow; records every write call. */
function ghFetch(record, { branchExists = false } = {}) {
  return async (url, init = {}) => {
    const method = init.method || 'GET';
    if (/\/access_tokens$/.test(url)) return { ok: true, status: 201, async json() { return { token: 'ghs_inst', expires_at: new Date(Date.now() + 3600e3).toISOString() }; } };
    if (/\/contents\/house\/members-index\.yml\?ref=main$/.test(url)) return { ok: true, status: 200, async json() { return { content: b64(INDEX_YML) }; } };
    if (/\/git\/ref\/heads\/main$/.test(url)) return { ok: true, status: 200, async json() { return { object: { sha: 'mainsha' } }; } };
    if (/\/git\/refs$/.test(url) && method === 'POST') {
      record.push({ method, url, body: JSON.parse(init.body) });
      return branchExists ? { ok: false, status: 422, async json() { return {}; } } : { ok: true, status: 201, async json() { return {}; } };
    }
    if (/\/git\/refs\/heads\//.test(url) && method === 'PATCH') {
      record.push({ method, url, body: JSON.parse(init.body) });
      return { ok: true, status: 200, async json() { return {}; } };
    }
    if (/\/contents\//.test(url) && method === 'GET') return { ok: false, status: 404, async json() { return {}; } }; // no existing file
    if (/\/contents\//.test(url) && (method === 'PUT' || method === 'DELETE')) {
      record.push({ method, url, body: JSON.parse(init.body) });
      return { ok: true, status: 201, async json() { return {}; } };
    }
    if (/\/pulls$/.test(url) && method === 'POST') {
      record.push({ method, url, body: JSON.parse(init.body) });
      return { ok: true, status: 201, async json() { return { number: 42, html_url: 'https://github.com/gbti-network/gbti.network/pull/42' }; } };
    }
    return { ok: false, status: 500, async json() { return {}; } };
  };
}

const goodBody = { itemId: 'my-first-post', title: 'My first post', files: [{ path: 'members/atwellpub/posts/my-first-post.md', content: '---\ntitle: x\n---\nhello' }] };
const deps = (rec, extra = {}) => ({ kv: fakeKv(), fetchImpl: ghFetch(rec, extra), signJwt, authorize: paidOk, fetchUser: userMe, limiter: allow });

test('hosted author: happy path commits to hosted/<github_id>/<itemId> on canonical and opens the PR', async () => {
  const rec = [];
  const r = await membershipAuthor(req(goodBody), env, deps(rec));
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(r.body.number, 42);
  assert.equal(r.body.branch, 'hosted/2002207/my-first-post');
  const branchCreate = rec.find((c) => /\/git\/refs$/.test(c.url));
  assert.equal(branchCreate.body.ref, 'refs/heads/hosted/2002207/my-first-post');
  assert.equal(branchCreate.body.sha, 'mainsha', 'fresh-based on live main');
  const put = rec.find((c) => c.method === 'PUT');
  assert.match(put.url, /\/repos\/gbti-network\/gbti\.network\/contents\/members\/atwellpub\/posts\/my-first-post\.md$/);
  assert.equal(put.body.branch, 'hosted/2002207/my-first-post');
  const pr = rec.find((c) => /\/pulls$/.test(c.url));
  assert.equal(pr.body.head, 'hosted/2002207/my-first-post', 'canonical-head PR (no fork owner prefix)');
  assert.equal(pr.body.base, 'main');
  assert.equal(pr.body.maintainer_can_modify, false);
});

// sow-203: this drives the REAL Worker handler, not the pure validator, because that distinction is what hid
// the last failure here. sow-165's review records that its two pure unit tests never touched the Worker path,
// so the build stayed green while production returned a 400 on the first co-located image and killed the whole
// rename. A pattern test alone would pass again today and prove nothing about this leg.
test('sow-203: a CO-LOCATED item image survives the whole Worker path, not just the validator', async () => {
  const rec = [];
  const imgB64 = Buffer.from('a fake co-located image').toString('base64');
  const body = {
    itemId: 'post-hello', title: 'Publish article: Hello',
    files: [
      { path: 'members/atwellpub/posts/hello/index.md', content: '---\ntitle: Hello\ncoverImage: ./images/fig.webp\n---\nbody' },
      { path: 'members/atwellpub/posts/hello/images/fig.webp', contentBase64: imgB64 },
    ],
  };
  const r = await membershipAuthor(req(body), env, deps(rec));
  assert.equal(r.status, 200, 'the Worker must accept a co-located image, not 400 the whole request');
  const imgPut = rec.find((c) => c.method === 'PUT' && /\/posts\/hello\/images\/fig\.webp$/.test(c.url));
  assert.ok(imgPut, 'the co-located image is committed beside its item');
  assert.equal(imgPut.body.content, imgB64, 'committed as its RAW base64');
});

test('sow-203: the Worker still 400s a co-located path that is not a real item image', async () => {
  const rec = [];
  const b64 = Buffer.from('x').toString('base64');
  const body = {
    itemId: 'post-hello', title: 'Publish article: Hello',
    files: [{ path: 'members/atwellpub/roles/x/images/a.png', contentBase64: b64 }],
  };
  const r = await membershipAuthor(req(body), env, deps(rec));
  assert.equal(r.status, 400, 'only posts/projects/prompts may carry a co-located image');
  assert.equal(rec.length, 0, 'nothing is committed on a rejected request');
});

test('sow-158 image upload: a binary { contentBase64 } entry PUTs the raw base64 (no re-encode), text unchanged', async () => {
  const rec = [];
  const imgB64 = Buffer.from('a fake image payload').toString('base64');
  const body = {
    itemId: 'post-hello', title: 'Publish article: Hello',
    files: [
      { path: 'members/atwellpub/posts/hello/index.md', content: '---\ntitle: Hello\ncoverImage: members/atwellpub/images/cover.png\n---\nbody' },
      { path: 'members/atwellpub/images/cover.png', contentBase64: imgB64 },
    ],
  };
  const r = await membershipAuthor(req(body), env, deps(rec));
  assert.equal(r.status, 200);
  const imgPut = rec.find((c) => c.method === 'PUT' && /\/images\/cover\.png$/.test(c.url));
  assert.ok(imgPut, 'the image is committed');
  assert.equal(imgPut.body.content, imgB64, 'the binary is committed as its RAW base64, not TextEncoder->btoa re-encoded');
  const mdPut = rec.find((c) => c.method === 'PUT' && /index\.md$/.test(c.url));
  assert.notEqual(mdPut.body.content, undefined, 'the .md still commits its text (base64 of the UTF-8 string)');
});

test('hosted author: the branch github_id is the VERIFIED identity, never body-controlled', async () => {
  const rec = [];
  const evil = { ...goodBody, githubId: '999', branch: 'hosted/999/x' }; // extra body fields are ignored
  const r = await membershipAuthor(req(evil), env, deps(rec));
  assert.equal(r.status, 200);
  assert.equal(r.body.branch, 'hosted/2002207/my-first-post');
});

test('hosted author: an existing branch is force-reset onto live main (fresh-base, SOW-152)', async () => {
  const rec = [];
  const r = await membershipAuthor(req(goodBody), env, deps(rec, { branchExists: true }));
  assert.equal(r.status, 200);
  const reset = rec.find((c) => c.method === 'PATCH');
  assert.match(reset.url, /\/git\/refs\/heads\/hosted\/2002207\/my-first-post$/);
  assert.equal(reset.body.force, true);
  assert.equal(reset.body.sha, 'mainsha');
});

test('hosted author: flag off is a hard 403, nothing touched', async () => {
  const rec = [];
  const r = await membershipAuthor(req(goodBody), { ...env, MEMBERSHIP_AUTHOR_ENABLED: 'false' }, deps(rec));
  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'author_disabled');
  assert.equal(rec.length, 0);
});

test('hosted author: non-paid is denied fail-closed (trial gets the SOW-011 membership-required 403)', async () => {
  const rec = [];
  const deny = async () => ({ ok: false, status: 403, body: { error: 'forbidden', message: 'an active paid membership is required' } });
  const r = await membershipAuthor(req(goodBody), env, { ...deps(rec), authorize: deny });
  assert.equal(r.status, 403);
  assert.equal(rec.length, 0);
});

test('hosted author: identity mismatch (token user != paid github_id) is unauthorized', async () => {
  const rec = [];
  const r = await membershipAuthor(req(goodBody), env, { ...deps(rec), authorize: async () => ({ ok: true, githubId: '111', tier: 'creator' }) });
  assert.equal(r.status, 401);
  assert.equal(rec.length, 0);
});

test('hosted author: a member missing from the members-index gets a 409, no git writes', async () => {
  const rec = [];
  const r = await membershipAuthor(req(goodBody), env, {
    ...deps(rec),
    authorize: async () => ({ ok: true, githubId: '55555', tier: 'creator' }),
    fetchUser: async () => ({ githubLogin: 'newbie', githubId: '55555' }),
  });
  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'folder_not_provisioned');
  assert.equal(rec.length, 0);
});

test('hosted author: an out-of-folder path is rejected 400, no git writes', async () => {
  const rec = [];
  for (const path of ['members/rfilipo/posts/x.md', 'house/roles.yml', 'members/atwellpub/../../house/roles.yml']) {
    const r = await membershipAuthor(req({ ...goodBody, files: [{ path, content: 'x' }] }), env, deps(rec));
    assert.equal(r.status, 400, `${path} must be rejected`);
  }
  assert.equal(rec.length, 0);
});

test('hosted author: rate-limited is a 429 before any git work', async () => {
  const rec = [];
  const r = await membershipAuthor(req(goodBody), env, { ...deps(rec), limiter: async () => ({ allowed: false, count: 11, limit: 10 }) });
  assert.equal(r.status, 429);
  assert.equal(rec.length, 0);
});

test('hosted author: a null-content file issues a contents DELETE on the branch', async () => {
  const rec = [];
  const fetchImpl = async (url, init = {}) => {
    const method = init.method || 'GET';
    if (/\/contents\/members\/atwellpub\/posts\/old\.md\?ref=/.test(url) && method === 'GET') {
      return { ok: true, status: 200, async json() { return { sha: 'filesha' }; } };
    }
    return ghFetch(rec)(url, init);
  };
  const r = await membershipAuthor(req({ itemId: 'old', files: [{ path: 'members/atwellpub/posts/old.md', content: null }] }), env, { ...deps(rec), fetchImpl });
  assert.equal(r.status, 200);
  const del = rec.find((c) => c.method === 'DELETE');
  assert.ok(del, 'a DELETE was issued');
  assert.equal(del.body.sha, 'filesha');
  assert.equal(del.body.branch, 'hosted/2002207/old');
});

test('hosted author: an existing PR on the branch (422) reports already, not an error', async () => {
  const rec = [];
  const fetchImpl = async (url, init = {}) => {
    if (/\/pulls$/.test(url) && (init.method || 'GET') === 'POST') return { ok: false, status: 422, async json() { return {}; } };
    return ghFetch(rec)(url, init);
  };
  const r = await membershipAuthor(req(goodBody), env, { ...deps(rec), fetchImpl });
  assert.equal(r.status, 200);
  assert.equal(r.body.already, true);
});

// ---- SOW-157: the 409 path fires the enroll dispatch (rate-limited, fail-soft) ----

test('hosted author: a missing index entry fires the enroll dispatch once (rate-limited) and reports provisioning', async () => {
  const rec = [];
  const dispatched = [];
  const dispatch = async (opts) => { dispatched.push(opts); return true; };
  const d = {
    ...deps(rec),
    authorize: async () => ({ ok: true, githubId: '55555', tier: 'creator' }),
    fetchUser: async () => ({ githubLogin: 'newbie', githubId: '55555' }),
    dispatch,
  };
  const envd = { ...env, REGATE_DISPATCH_TOKEN: 'dtok', GITHUB_CONTENT_REPO: 'gbti-network/gbti.network' };
  const r = await membershipAuthor(req(goodBody), envd, d);
  assert.equal(r.status, 409);
  assert.equal(r.body.provisioning, true);
  assert.equal(dispatched[0].eventType, 'enroll');
  assert.equal(dispatched[0].githubId, '55555');
  // second call within the window: the rl:enroll limiter (real limiter injected) would block; here the
  // injected allow-all limiter passes, so assert the dispatch carries the token wiring instead.
  assert.equal(dispatched[0].dispatchToken, 'dtok');
});

test('hosted author: the enroll rate limiter blocks a repeat nudge (provisioning false, still 409)', async () => {
  const rec = [];
  const dispatched = [];
  const d = {
    ...deps(rec),
    authorize: async () => ({ ok: true, githubId: '55555', tier: 'creator' }),
    fetchUser: async () => ({ githubLogin: 'newbie', githubId: '55555' }),
    dispatch: async () => { dispatched.push(1); return true; },
    limiter: async ({ prefix }) => (prefix === 'rl:enroll:' ? { allowed: false } : { allowed: true }),
  };
  const r = await membershipAuthor(req(goodBody), { ...env, REGATE_DISPATCH_TOKEN: 'dtok' }, d);
  assert.equal(r.status, 409);
  assert.equal(r.body.provisioning, false);
  assert.equal(dispatched.length, 0, 'no dispatch when rate-limited');
});

// ---- sow-183: a SUPERADMIN caller may target house/ or another member's folder (content authorship
// reassignment). authorizeSuper is called with the SAME deps as the paid gate, so it reads env.SIGNUP_KV
// directly (membership-admin.mjs's resolveCaller, unlike resolveEffective, is not deps.kv-injectable) --
// these tests give env a real-shaped fake mirror rather than faking authorizeSuper itself, so the actual
// role-resolution wiring is exercised end to end, not just stubbed away.
const freshMirror = (overrides = {}) => ({
  generatedAt: new Date().toISOString(),
  roles: { superadmins: [], admins: [], moderators: [] },
  bans: { bans: [] },
  ...overrides,
});

// sow-195: the source is members/gbtilabs/ rather than house/, because the network's content is an ordinary
// member folder now and house/ is refused outright for a hosted content write.
test('sow-183: a superadmin reassigns a network item to another member\'s folder (write new + delete old)', async () => {
  const rec = [];
  const superMirror = freshMirror({ roles: { superadmins: [{ github_id: '2002207' }], admins: [], moderators: [] } });
  const envSuper = { ...env, SIGNUP_KV: { get: async () => superMirror } };
  const fetchImpl = async (url, init = {}) => {
    const method = init.method || 'GET';
    if (/\/contents\/members\/gbtilabs\/posts\/reassigned-post\/index\.md\?ref=/.test(url) && method === 'GET') {
      return { ok: true, status: 200, async json() { return { sha: 'oldsha' }; } };
    }
    return ghFetch(rec)(url, init);
  };
  const body = {
    itemId: 'reassigned-post', title: 'Reassigned post',
    files: [
      { path: 'members/rfilipo/posts/reassigned-post/index.md', content: '---\ntitle: x\nauthor: rfilipo\n---\nbody' },
      { path: 'members/gbtilabs/posts/reassigned-post/index.md', content: null },
    ],
  };
  const r = await membershipAuthor(req(body), envSuper, { ...deps(rec), fetchImpl });
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(r.body.branch, 'hosted/2002207/reassigned-post', 'branch stays keyed to the ACTING superadmin, not the target folder');
  const put = rec.find((c) => c.method === 'PUT' && /\/contents\/members\/rfilipo\/posts\/reassigned-post\/index\.md$/.test(c.url));
  assert.ok(put, 'the new-location file is committed to ANOTHER member\'s folder');
  const del = rec.find((c) => c.method === 'DELETE' && /\/contents\/members\/gbtilabs\/posts\/reassigned-post\/index\.md$/.test(c.url));
  assert.ok(del, 'the old network-folder file is deleted');
});

test('sow-183: a plain member (mirror present, no superadmin grant) is still rejected out-of-folder', async () => {
  const rec = [];
  const envMember = { ...env, SIGNUP_KV: { get: async () => freshMirror() } }; // '2002207' is in no role list
  const r = await membershipAuthor(req({ ...goodBody, files: [{ path: 'house/posts/x/index.md', content: 'x' }] }), envMember, deps(rec));
  assert.equal(r.status, 400, 'a present-but-non-superadmin mirror must not relax the own-folder rule');
  assert.equal(rec.length, 0);
});

test('sow-183: a BANNED superadmin does not get allowAnyFolder (ban overrides staff, same as authorizeAdmin)', async () => {
  const rec = [];
  const envBanned = { ...env, SIGNUP_KV: { get: async () => freshMirror({ roles: { superadmins: [{ github_id: '2002207' }], admins: [], moderators: [] }, bans: { bans: [{ github_id: '2002207' }] } }) } };
  const r = await membershipAuthor(req({ ...goodBody, files: [{ path: 'house/posts/x/index.md', content: 'x' }] }), envBanned, deps(rec));
  assert.equal(r.status, 400);
  assert.equal(rec.length, 0);
});

test('sow-158 Phase 3a: a website (cookie) caller publishes with NO bearer re-check', async () => {
  // authorizePaid resolves the cookie session (via:'cookie') and carries the HMAC-verified github_id; the
  // endpoint must skip the fetchUser(bearer) re-check (the cookie holds no token) and still open the hosted PR.
  const rec = [];
  const paidCookie = async () => ({ ok: true, githubId: '2002207', via: 'cookie', tier: 'creator' }); // sow-301: this test PUBLISHES
  let fetchUserCalled = false;
  const fetchUserSpy = async () => { fetchUserCalled = true; return { githubLogin: 'atwellpub', githubId: '2002207' }; };
  const reqNoBearer = { headers: { get: () => null }, json: async () => goodBody }; // no Authorization header
  // sow-508: an ARTICLE from a website session is now refused (the agent publishes those), so this drives a share,
  // which a website session still posts, to keep proving the cookie path skips the bearer re-check.
  const shareBody = { itemId: 'share-20261215101500-a-link', title: 'Share', files: [{ path: 'members/atwellpub/shares/20261215101500-a-link.md', content: '---\ntype: share\nid: 20261215101500-a-link\nauthor: atwellpub\nurl: https://example.com/\ntitle: A link\nstatus: published\nvisibility: public\ncreatedAt: 2026-12-15T10:15:00.000Z\n---\n\nWorth a read.\n' }] };
  const reqShare = { headers: { get: () => null }, json: async () => shareBody };
  const r = await membershipAuthor(reqShare, env, { kv: fakeKv(), fetchImpl: ghFetch(rec), signJwt, authorize: paidCookie, fetchUser: fetchUserSpy, limiter: allow });
  assert.notEqual(r.body?.error, 'agent_only', 'a share is not agent-only');
  assert.equal(fetchUserCalled, false, 'the cookie path does NOT re-verify a bearer token');
  const article = await membershipAuthor(reqNoBearer, env, { kv: fakeKv(), fetchImpl: ghFetch(rec), signJwt, authorize: paidCookie, fetchUser: fetchUserSpy, limiter: allow });
  assert.equal(article.status, 403);
  assert.equal(article.body.error, 'agent_only');
  assert.match(article.body.message, /published through your AI agent/);
});

// ---- sow-508: a website session does not write articles, projects or prompts; Unpublish still works ----

const LIVE_PATH = 'members/atwellpub/posts/my-first-post/index.md';
const LIVE_TEXT = '---\ntitle: My first post\nslug: my-first-post\nauthor: atwellpub\nstatus: published\n---\n\nhello\n';
const withMain = (rec, text) => async (url, init = {}) => {
  if (url.includes(`/contents/${LIVE_PATH}?ref=main`)) return { ok: true, status: 200, async json() { return { content: b64(text) }; } };
  return ghFetch(rec)(url, init);
};
const cookiePaid = async () => ({ ok: true, githubId: '2002207', via: 'cookie' });
const asCookie = (body) => ({ headers: { get: () => null }, json: async () => body });

test('sow-508: Unpublish from the website passes, verified as the file on main with only its status changed', async () => {
  const { flipContentStatus } = await import('../client/src/content-ops.mjs');
  const flip = flipContentStatus(LIVE_TEXT, 'draft').content;
  const r = await membershipAuthor(asCookie({ itemId: 'my-first-post', title: 'Unpublish', files: [{ path: LIVE_PATH, content: flip }] }), env,
    { kv: fakeKv(), fetchImpl: withMain([], LIVE_TEXT), signJwt, authorize: cookiePaid, fetchUser: userMe, limiter: allow });
  assert.notEqual(r.body?.error, 'agent_only', 'a genuine flip is allowed');
});

test('sow-508: a website request that calls itself a flip but changes anything else is refused', async () => {
  const { flipContentStatus } = await import('../client/src/content-ops.mjs');
  const sneaky = flipContentStatus(LIVE_TEXT, 'draft').content.replace('hello', 'hello, and a quiet edit');
  const r = await membershipAuthor(asCookie({ itemId: 'my-first-post', title: 'Unpublish', files: [{ path: LIVE_PATH, content: sneaky }] }), env,
    { kv: fakeKv(), fetchImpl: withMain([], LIVE_TEXT), signJwt, authorize: cookiePaid, fetchUser: userMe, limiter: allow });
  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'agent_only');
  const two = await membershipAuthor(asCookie({ itemId: 'my-first-post', title: 'x', files: [{ path: LIVE_PATH, content: flipContentStatus(LIVE_TEXT, 'draft').content }, { path: 'members/atwellpub/posts/my-first-post/images/a.png', contentBase64: 'iVBORw0KGgo=' }] }), env,
    { kv: fakeKv(), fetchImpl: withMain([], LIVE_TEXT), signJwt, authorize: cookiePaid, fetchUser: userMe, limiter: allow });
  assert.equal(two.body.error, 'agent_only', 'a flip carries one file and nothing else');
});

test('sow-508: a legacy single-file item can be unpublished from the website too', async () => {
  const { flipContentStatus } = await import('../client/src/content-ops.mjs');
  const flat = 'members/atwellpub/posts/my-first-post.md';
  const fetchFlat = async (url, init = {}) => url.includes(`/contents/${flat}?ref=main`)
    ? { ok: true, status: 200, async json() { return { content: b64(LIVE_TEXT) }; } } : ghFetch([])(url, init);
  const r = await membershipAuthor(asCookie({ itemId: 'my-first-post', title: 'Unpublish', files: [{ path: flat, content: flipContentStatus(LIVE_TEXT, 'draft').content }] }), env,
    { kv: fakeKv(), fetchImpl: fetchFlat, signJwt, authorize: cookiePaid, fetchUser: userMe, limiter: allow });
  assert.notEqual(r.body?.error, 'agent_only');
});

test('sow-508: the agent (a bearer request) still publishes an article', async () => {
  const rec = [];
  const r = await membershipAuthor(req(goodBody), env, deps(rec));
  assert.equal(r.status, 200, 'the bearer path is the agent, and it is unchanged');
});

// ---- sow-183: GET /membership/author/targets -- the Author-reassignment picker source (superadmin-only) ----

test('membershipAuthorTargets: a superadmin gets the live members-index, sorted by username', async () => {
  const rec = [];
  const superMirror = freshMirror({ roles: { superadmins: [{ github_id: '2002207' }], admins: [], moderators: [] } });
  const envSuper = { ...env, SIGNUP_KV: { get: async () => superMirror } };
  const r = await membershipAuthorTargets(req(null), envSuper, { fetchImpl: ghFetch(rec), fetchUser: userMe, signJwt, kv: fakeKv() });
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.deepEqual(r.body.members, [
    { githubId: '2002207', username: 'atwellpub' },
    { githubId: '225425', username: 'rfilipo' },
  ]);
});

test('membershipAuthorTargets: a non-superadmin is forbidden before any GitHub read', async () => {
  const rec = [];
  const r = await membershipAuthorTargets(req(null), { ...env, SIGNUP_KV: { get: async () => freshMirror() } }, { fetchImpl: ghFetch(rec), fetchUser: userMe });
  assert.equal(r.status, 403);
  assert.equal(rec.length, 0, 'no GitHub call is made for a non-superadmin');
});

test('membershipAuthorTargets: flag off is a hard 403 before any authorization check', async () => {
  const r = await membershipAuthorTargets(req(null), { ...env, MEMBERSHIP_AUTHOR_ENABLED: 'false' }, { fetchUser: userMe });
  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'author_disabled');
});

test('membershipAuthorTargets: no token is 401, before the mirror is ever read', async () => {
  const r = await membershipAuthorTargets({ headers: { get: () => null } }, env, { fetchUser: userMe });
  assert.equal(r.status, 401);
});

// ---------------------------------------------------------------------------------------------------------
// sow-301: commenting is a MEMBER right; publishing stays creator-gated. Both ride POST /membership/author,
// so the route decides from the RESOLVED FILE PATHS. Owner ruling 2026-09-01.
//
// 22 grandfathered accounts (every entry in house/grandfathered.yml carries `tier: member`) were denied
// commenting because this route was creator-gated wholesale.
// ---------------------------------------------------------------------------------------------------------

const commentBody = {
  itemId: 'comment-abc123',
  title: 'Comment on post',
  files: [{ path: 'members/atwellpub/comments/abc123.md', content: '---\nid: abc123\n---\nhi\n' }],
};

test('sow-301: a paid NETWORK MEMBER may post a comment', async () => {
  const rec = [];
  const r = await membershipAuthor(req(commentBody), env, { ...deps(rec), authorize: memberOk });
  assert.equal(r.status, 200, `a paid member was denied a comment: ${JSON.stringify(r.body)}`);
});

// sow-458 (owner, 2026-10-16): "It is published when the person publishes it." Until then a paid member's PUBLIC item
// was refused here for review (sow-323), and a comment- itemId or a mixed set could not smuggle an article past that
// stricter gate. There is no stricter gate any more: an article and a comment publish alike for a paid member, so the
// escalation these cases guarded no longer exists. What they pin now is the opposite direction, plus the one thing
// the publish still reports: which items are NEW, for the owner's email.
test('sow-458: a paid member publishes a PUBLIC item straight away, and it is reported as new', async () => {
  const rec = [];
  const r = await membershipAuthor(req(goodBody), env, { ...deps(rec), authorize: memberOk });
  assert.equal(r.status, 200, `a paid member's public article was refused: ${JSON.stringify(r.body)}`);
  assert.equal(r.body?.error, undefined);
  assert.ok(rec.some((c) => c.method === 'POST' && /\/pulls$/.test(c.url)), 'the pull request opened');
  assert.deepEqual(r.created.map((c) => [c.type, c.slug, c.login]), [['post', 'my-first-post', 'atwellpub']], 'the owner is told about the new article');
});

test('sow-458: a mixed set (a comment plus an article) publishes, and only the article is a new item', async () => {
  const mixed = {
    itemId: 'comment-mixed',
    files: [
      { path: 'members/atwellpub/comments/abc123.md', content: '---\nid: abc123\n---\nhi\n' },
      { path: 'members/atwellpub/posts/smuggled/index.md', content: '---\ntitle: Smuggled\n---\ny' },
    ],
  };
  const r = await membershipAuthor(req(mixed), env, { ...deps([]), authorize: memberOk });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.created.map((c) => c.path), ['members/atwellpub/posts/smuggled/index.md']);
});

test('sow-301: isCommentOnly fails closed on every degenerate input', () => {
  assert.equal(isCommentOnly([{ path: 'members/bob/comments/a.md' }], 'bob'), true);
  // Control: the true case above must hold, or every false below is meaningless.
  assert.equal(isCommentOnly([], 'bob'), false, 'an EMPTY set must not read as comment-only');
  assert.equal(isCommentOnly(null, 'bob'), false);
  assert.equal(isCommentOnly(undefined, 'bob'), false);
  assert.equal(isCommentOnly([{ path: 'members/bob/posts/a.md' }], 'bob'), false);
  assert.equal(isCommentOnly([{ path: 'members/eve/comments/a.md' }], 'bob'), false, 'another member\'s folder');
  assert.equal(isCommentOnly([{ path: 'members/bob/comments/../posts/a.md' }], 'bob'), false, 'traversal');
  assert.equal(isCommentOnly([{ path: 'house/comments/a.md' }], 'bob'), false);
  assert.equal(isCommentOnly([{ nopath: 1 }], 'bob'), false);
  assert.equal(isCommentOnly([{ path: 'members/bob/comments/a.md' }], ''), false, 'no resolved folder');
  assert.equal(isCommentOnly([{ path: 'members/bob/comments/a.md' }], null), false);
  // A prefix-collision folder must not slip through: members/bobby is not members/bob.
  assert.equal(isCommentOnly([{ path: 'members/bobby/comments/a.md' }], 'bob'), false, 'prefix collision');
});

// 2026-11-03: a project whose licence is off house/licenses.yml is refused BEFORE anything is committed. Driven
// through the real handler (the sow-203 lesson above): the list is read from main by the route, not handed in.
const LICENSES_YML = 'licenses:\n  MIT: { url: https://spdx.org/licenses/MIT.html }\n  GPL-2.0-or-later: { url: https://spdx.org/licenses/GPL-2.0-or-later.html }\n';
const projectBody = (license) => ({
  itemId: 'project-plugin', title: 'Publish project: Plugin',
  files: [{ path: 'members/atwellpub/projects/plugin/index.md', content: `---\ntitle: Plugin\nlicense: ${license}\n---\nbody` }],
});
const withLicenses = (rec, { status = 200 } = {}) => async (url, init = {}) => {
  if (/\/contents\/house\/licenses\.yml\?ref=main$/.test(url)) {
    return status === 200 ? { ok: true, status, async json() { return { content: b64(LICENSES_YML) }; } } : { ok: false, status, async json() { return {}; } };
  }
  return ghFetch(rec)(url, init);
};

test('licence at publish: an unlisted licence is a 400 naming the choices, and nothing is committed', async () => {
  const rec = [];
  const r = await membershipAuthor(req(projectBody('GPL-9.0')), env, { ...deps(rec), fetchImpl: withLicenses(rec) });
  assert.equal(r.status, 400);
  assert.match(r.body.message, /The license "GPL-9\.0" is not on the network's list of licenses\. Choose one of: MIT, GPL-2\.0-or-later\./);
  assert.equal(rec.length, 0, 'no branch, file or pull request');
});

test('licence at publish: a listed licence publishes', async () => {
  const rec = [];
  const r = await membershipAuthor(req(projectBody('GPL-2.0-or-later')), env, { ...deps(rec), fetchImpl: withLicenses(rec) });
  assert.equal(r.status, 200);
  assert.ok(rec.some((c) => c.method === 'PUT'), 'the project is committed');
});

test('licence at publish: an unreadable list does not block publishing (CI is the backstop)', async () => {
  const rec = [];
  const r = await membershipAuthor(req(projectBody('GPL-9.0')), env, { ...deps(rec), fetchImpl: withLicenses(rec, { status: 500 }) });
  assert.equal(r.status, 200);
});

// sow-511: an agent (bearer) write passes the acceptance gate before anything is committed, and the acceptance it used
// is spent only after the commit lands. The gate's own rules are in test/draft-acceptance.test.mjs.
test('sow-511: the acceptance gate runs before the commit; its refusal commits nothing', async () => {
  const rec = [];
  const seen = [];
  const refuse = async (args) => { seen.push(args); return { ok: false, status: 409, body: { error: 'acceptance_required', message: 'Nothing was published.' } }; };
  const r = await membershipAuthor(req(goodBody), env, { ...deps(rec), checkAcceptance: refuse });
  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'acceptance_required');
  assert.equal(seen.length, 1, 'the gate saw the request');
  assert.equal(seen[0].folder, 'atwellpub', 'with the folder from the live members index, never the payload');
  assert.equal(rec.filter((c) => c.method === 'PUT' || /\/pulls$/.test(c.url)).length, 0, 'nothing was written');
});

test('sow-511: a passing gate spends its acceptance only after the commit lands', async () => {
  const rec = [];
  const order = [];
  const pass = async () => ({ ok: true, consume: async () => { order.push(`consume after ${rec.filter((c) => /\/pulls$/.test(c.url)).length} PR`); } });
  const r = await membershipAuthor(req(goodBody), env, { ...deps(rec), checkAcceptance: pass });
  assert.equal(r.status, 200);
  assert.deepEqual(order, ['consume after 1 PR']);
});

test('sow-511: a website session never reaches the acceptance gate (it cannot write agent content at all)', async () => {
  const rec = [];
  let called = 0;
  const share = { itemId: 'share-s1', title: 's', files: [{ path: 'members/atwellpub/shares/s1.md', content: '---\nid: s1\n---\nhi' }] };
  await membershipAuthor(req(share), env, { ...deps(rec), authorize: async () => ({ ok: true, githubId: '2002207', via: 'cookie', tier: 'creator' }), checkAcceptance: async () => { called += 1; return { ok: true }; } });
  assert.equal(called, 0);
});
