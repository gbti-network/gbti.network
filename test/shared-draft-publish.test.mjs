// A superadmin's agent sees the network's shared drafts (sow-489: members/gbtilabs/... drafts live in the network
// account's store, and every superadmin lists and edits that one copy). Publishing one through publish_draft must
// publish it as network content, under members/gbtilabs/, and never as the superadmin's own item.
//
// The defect this file was written for: publishDraft looked the record up by type and slug, then handed publish()
// the record's path only during a pending rename. publish() decides "network content" from that path alone, so a
// shared draft was built into the CALLER's folder under the caller's name, and the shared draft was then deleted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publishDraft, readDraft, discardDraft } from '../client/src/operations.mjs';
import { dispatch } from '../client/src/mcp-tools.mjs';
import { REVIEW_PATH, readyReview } from './lib/review-ready.mjs'; // sow-511

const ROLES = 'superadmins:\n  - github_id: "1"\n';
const SHARED = { type: 'post', slug: 'launch-notes', path: 'members/gbtilabs/posts/launch-notes/index.md', shared: true,
  frontmatter: { title: 'Launch notes', slug: 'launch-notes', author: 'gbtilabs', status: 'published' }, body: 'Network body', updatedAt: '2026-12-15T10:00:00Z' };
const OWN = { type: 'post', slug: 'launch-notes', path: 'members/alice/posts/launch-notes/index.md',
  frontmatter: { title: 'My launch notes', slug: 'launch-notes', author: 'alice', status: 'published' }, body: 'My body', updatedAt: '2026-12-15T11:00:00Z' };

/** A superadmin (alice, github id 1) whose draft list is `drafts`; every call to the network is recorded. */
function ctxWith(drafts) {
  const list = [...drafts];
  const net = [];
  const ctx = {
    net,
    store: { get: (k) => (k === 'githubToken' ? 'tok' : null), set() {} },
    identity: () => ({ login: 'alice', githubId: '1', username: 'alice' }),
    membership: () => 'paid',
    reader: { readFile: async (p) => (p === 'house/roles.yml' ? ROLES : null) },
    getRepoClient: () => ({ upstream: 'gbti-network/gbti.network', getFileContent: async () => null, fileExists: async () => false }),
    fetch: async (url, init = {}) => {
      const path = new URL(String(url)).pathname;
      const method = init.method || 'GET';
      const body = init.body ? JSON.parse(init.body) : null;
      net.push({ method, path, body });
      const json = (status, data) => ({ ok: status < 400, status, json: async () => data });
      if (path === '/membership/drafts' && method === 'GET') return json(200, { ok: true, drafts: list });
      if (path === '/membership/drafts' && body?.op === 'delete') {
        const i = list.findIndex((r) => r.type === body.type && r.slug === body.slug && (!body.path || r.path === body.path));
        if (i >= 0) list.splice(i, 1);
        return json(200, { ok: true });
      }
      if (path === '/membership/repo-drafts') return json(200, { ok: true, items: [], sha: 'c0ffee' });
      if (path === '/membership/status') return json(200, { ok: true, status: 'paid', effectiveStatus: 'paid', role: 'superadmin' });
      if (path === REVIEW_PATH) return readyReview(String(url));
      if (path === '/membership/author') return json(200, { ok: true, branch: `hosted/1/${body.itemId}`, number: 7, html_url: 'pr' });
      return json(404, { error: 'not_found' });
    },
  };
  return ctx;
}
const authorPaths = (ctx) => ctx.net.filter((c) => c.path === '/membership/author').flatMap((c) => (c.body?.files || []).map((f) => f.path));
/** True when something was published and every published file sits under `prefix` (never vacuously true). */
const allUnder = (ctx, prefix) => { const p = authorPaths(ctx); return p.length > 0 && p.every((x) => x.startsWith(prefix)); };
/** One MCP tools/call through the real dispatcher; returns the tool result ({ content, isError? }). */
async function call(ctx, name, args) {
  const res = await dispatch({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, ctx);
  assert.ok(res?.result, `no result from ${name}: ${JSON.stringify(res)}`);
  return res.result;
}

test('a shared network draft publishes under members/gbtilabs, never into the superadmin\'s own folder', async () => {
  const ctx = ctxWith([SHARED]);
  await publishDraft(ctx, { type: 'post', slug: 'launch-notes' });
  const paths = authorPaths(ctx);
  assert.ok(allUnder(ctx, 'members/gbtilabs/'), `published outside the network folder: ${paths.join(', ') || 'nothing'}`);
  const md = ctx.net.find((c) => c.path === '/membership/author').body.files.find((f) => f.path.endsWith('index.md'));
  assert.match(md.content, /\nauthor: gbtilabs\n/, 'the network item keeps the network author');
  const dels = ctx.net.filter((c) => c.path === '/membership/drafts' && c.body?.op === 'delete');
  assert.ok(dels.length > 0, 'the shared draft is cleared');
  for (const d of dels) assert.equal(d.body.path, SHARED.path, `every cleanup names the network path: ${JSON.stringify(d.body)}`);
});

test("publishing the network's draft leaves the superadmin's own draft of the same slug alone", async () => {
  const ctx = ctxWith([OWN, SHARED]);
  await publishDraft(ctx, { type: 'post', slug: 'launch-notes', path: SHARED.path });
  const dels = ctx.net.filter((c) => c.path === '/membership/drafts' && c.body?.op === 'delete');
  assert.ok(dels.length > 0);
  assert.ok(dels.every((d) => d.body.path === SHARED.path), `a cleanup reached the own draft: ${JSON.stringify(dels.map((d) => d.body))}`);
});

test('the publish_draft tool publishes a shared draft as network content', async () => {
  const ctx = ctxWith([SHARED]);
  const res = await call(ctx, 'publish_draft', { type: 'post', slug: 'launch-notes' });
  assert.notEqual(res.isError, true, JSON.stringify(res));
  assert.ok(allUnder(ctx, 'members/gbtilabs/'), authorPaths(ctx).join(', ') || 'nothing published');
});

test('an own draft and a shared draft with the same slug: the path picks one, and without it the tools refuse', async () => {
  const both = () => ctxWith([OWN, SHARED]);
  const own = both();
  await publishDraft(own, { type: 'post', slug: 'launch-notes', path: OWN.path });
  assert.ok(allUnder(own, 'members/alice/'), authorPaths(own).join(', ') || 'nothing published');
  const net = both();
  await publishDraft(net, { type: 'post', slug: 'launch-notes', path: SHARED.path });
  assert.ok(allUnder(net, 'members/gbtilabs/'), authorPaths(net).join(', ') || 'nothing published');
  const read = await readDraft(both(), { type: 'post', slug: 'launch-notes', path: SHARED.path });
  assert.equal(read.body, 'Network body', 'read_draft reads the record the path names');

  await assert.rejects(publishDraft(both(), { type: 'post', slug: 'launch-notes' }), (e) => e.code === 'ambiguous' && e.message.includes(SHARED.path) && e.message.includes(OWN.path));
  const refused = both();
  const tool = await call(refused, 'publish_draft', { type: 'post', slug: 'launch-notes' });
  assert.equal(tool.isError, true, 'the tool refuses an ambiguous draft');
  assert.equal(authorPaths(refused).length, 0, 'nothing is published on a refusal');
  assert.match(JSON.stringify(tool), /members\/gbtilabs\/posts\/launch-notes/);
  const viaPath = both();
  const ok = await call(viaPath, 'publish_draft', { type: 'post', slug: 'launch-notes', path: SHARED.path });
  assert.notEqual(ok.isError, true, JSON.stringify(ok));
  assert.ok(allUnder(viaPath, 'members/gbtilabs/'), authorPaths(viaPath).join(', ') || 'nothing published');
  const gone = ctxWith([OWN, SHARED]);
  await call(gone, 'discard_draft', { type: 'post', slug: 'launch-notes', path: OWN.path });
  const del = gone.net.find((c) => c.path === '/membership/drafts' && c.body?.op === 'delete');
  assert.equal(del?.body?.path, OWN.path, 'discard_draft deletes the record the path names');
});
