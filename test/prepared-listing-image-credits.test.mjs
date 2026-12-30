// sow-517 follow-up: an image sent with prepare_listing may carry a credit and a source, like an article's. They are
// staged with the image, copied into the listing's own image record when the listing is saved, kept when the image
// is replaced without one, returned by the superadmin's image read, and carried onto the claim's file entry, where the
// commit step writes them into the image beside the address of the project page. Each step is tested where it runs:
// the agent operation (fake Worker), the Worker save (membershipPreparedPost over a fake KV) and the claim
// (membershipClaimPost over the claim fixtures, whose GitHub double records every committed file).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';

import { prepareListingOp } from '../client/src/operations.mjs';
import { membershipPreparedPost, membershipPreparedGet } from '../workers/signup/membership-prepared-admin.mjs';
import { membershipClaimPost } from '../workers/signup/membership-claim.mjs';
import { draftImageKey } from '../membership/draft-images.mjs';
import { listingImageKey } from '../membership/prepared-listings.mjs';
import { readImageRecord } from '../membership/image-metadata.mjs';
import * as F from './prepared-claim-fixtures.mjs';

const ME = '2002207';
const NOW = new Date('2026-10-01T12:00:00.000Z');
const LATER = new Date('2026-10-02T12:00:00.000Z');
const CREDIT = 'Screenshot of the SurfacedBy site';
const SOURCE = 'https://surfacedby.example/';
const b64 = (n, fill = 3) => Buffer.alloc(n, fill).toString('base64');

// ---- the agent operation --------------------------------------------------------------------------------------

const ROLES = "superadmins:\n  - github_id: '1'\n";
function agentCtx() {
  const calls = [];
  const ctx = {
    identity: () => ({ login: 'owner', githubId: '1', username: 'owner' }),
    reader: { readFile: async (p) => (p === 'house/roles.yml' ? ROLES : null) },
    store: { get: (k) => (k === 'githubToken' ? 'tok' : null) },
    fetch: async (url, init = {}) => {
      const u = new URL(String(url));
      const c = { path: u.pathname, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null };
      calls.push(c);
      const data = c.path === '/membership/draft-image'
        ? { ok: true, name: c.body?.name, bytes: 3 }
        : { ok: true, created: true, changed: true, code: 'SPRING26X7K2M9Q4TR', listing: { id: '23456789ABCDEFGH', type: 'project', slug: 'surfacedby', state: 'prepared', bound: false } };
      return { ok: true, status: 200, json: async () => data };
    },
  };
  return { ctx, calls };
}
const agentArgs = (images) => ({
  input: { title: 'SurfacedBy', slug: 'surfacedby', shortDescription: 'Finds where a page is cited.', icon: './images/icon.png', featuredImage: './images/cover.webp' },
  body: 'SurfacedBy finds where a page is cited.', recipientName: 'Sam', message: 'I put your project together.', campaign: 'SPRING26',
  images,
});

test('prepare_listing: a credit and source on an image are staged with it; an image without them is staged bare', async () => {
  const { ctx, calls } = agentCtx();
  await prepareListingOp(ctx, agentArgs([
    { name: 'icon.png', dataBase64: 'iVBORw0KGgo=' },
    { name: 'cover.webp', dataBase64: 'UklGRg==', credit: ` ${CREDIT} `, source: SOURCE },
  ]));
  const puts = calls.filter((c) => c.path === '/membership/draft-image' && c.method === 'POST' && c.body?.op === 'put');
  const cover = puts.find((c) => c.body.name === 'cover.webp');
  const icon = puts.find((c) => c.body.name === 'icon.png');
  assert.equal(cover.body.credit, CREDIT, 'trimmed by the shared rule');
  assert.equal(cover.body.source, SOURCE);
  assert.equal('credit' in icon.body || 'source' in icon.body, false);
});

test('prepare_listing: a bad credit or an http source is refused, naming the image, before anything is sent', async () => {
  for (const bad of [{ credit: 'two\nlines' }, { source: 'http://surfacedby.example/' }, { credit: 'x'.repeat(201) }]) {
    const { ctx, calls } = agentCtx();
    await assert.rejects(prepareListingOp(ctx, agentArgs([{ name: 'cover.webp', dataBase64: 'UklGRg==', ...bad }])),
      (err) => err.code === 'bad-request' && /images\[0\] \(cover\.webp\)/.test(err.message));
    assert.equal(calls.length, 0, 'nothing staged, nothing saved');
  }
});

// ---- the Worker save ------------------------------------------------------------------------------------------

function fakeKv(seed = {}) {
  const store = new Map(Object.entries(seed));
  return {
    store,
    async get(key, type) { const v = store.get(key); if (v === undefined) return null; return type === 'json' || type?.type === 'json' ? JSON.parse(v) : v; },
    async put(key, value) { store.set(key, value); },
    async delete(key) { store.delete(key); },
    async list({ prefix }) { return { keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; },
  };
}
const COUPONS = JSON.stringify({ generatedAt: NOW.toISOString(), coupons: [{ code: 'CODEABLEYEAR', freeDays: 365, active: true, tier: 'member' }] });
const staged = (name, value) => [draftImageKey(ME, 'project:surfacedby', name), JSON.stringify(value)];
const DRAFT = () => ({
  type: 'project', slug: 'surfacedby', body: 'It watches the web.\n\n![The dashboard](./images/shot-1.png)',
  frontmatter: { title: 'SurfacedBy', shortDescription: 'x', icon: './images/icon.png', featuredImage: './images/cover.webp', categories: ['devops'] },
});
function seqBytes() { let call = 0; return (n) => { call += 1; return Uint8Array.from({ length: n }, (_, i) => (call * 13 + i * 5) % 240); }; }
const deps = {
  authorize: async () => ({ ok: true, githubId: ME, role: 'superadmin', mirror: { roles: { superadmins: [{ github_id: ME, login: 'atwellpub' }] } } }),
  now: NOW, getToken: async () => 'tok', siteBase: 'https://gbti.network',
  lookupUser: async () => ({ ok: false, status: 404, error: 'unknown_github_login', message: 'none' }),
  readTree: async () => ({ content: [], shares: [] }), loadHouse: async () => ({ ok: true, parsed: { tree: { devops: { label: 'DevOps' } } } }),
};
const post = (kv, body, over = {}) => membershipPreparedPost(
  new Request('https://x/membership/admin/prepared', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  { SIGNUP_KV: kv }, { ...deps, ...over });
const stored = (kv, id, name) => JSON.parse(kv.store.get(listingImageKey(id, name)));

test('saving a listing copies each staged credit into the listing image; the superadmin image read returns it', async () => {
  const kv = fakeKv({
    'coupons:config': COUPONS,
    ...Object.fromEntries([
      staged('icon.png', { dataBase64: b64(40) }),
      staged('cover.webp', { dataBase64: b64(40, 4), credit: CREDIT, source: SOURCE }),
      staged('shot-1.png', { dataBase64: b64(40, 5), credit: 'Screenshot from the SurfacedBy README' }),
    ]),
  });
  const rand = seqBytes();
  const r = await post(kv, { op: 'save', campaign: 'CODEABLEYEAR', recipientName: 'Sam', message: 'Hello Sam.', draft: DRAFT(), stagedItem: 'project:surfacedby' }, { randomBytes: rand });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const id = r.body.listing.id;
  assert.deepEqual([stored(kv, id, 'cover.webp').credit, stored(kv, id, 'cover.webp').source], [CREDIT, SOURCE]);
  assert.equal(stored(kv, id, 'shot-1.png').credit, 'Screenshot from the SurfacedBy README');
  assert.equal('source' in stored(kv, id, 'shot-1.png'), false);
  assert.equal('credit' in stored(kv, id, 'icon.png'), false, 'an image without a credit stores none');

  const g = await membershipPreparedGet(new Request(`https://x/membership/admin/prepared?id=${id}&image=cover.webp`), { SIGNUP_KV: kv }, deps);
  assert.equal(g.status, 200, JSON.stringify(g.body));
  assert.deepEqual([g.body.credit, g.body.source], [CREDIT, SOURCE]);

  // An edit that replaces the cover WITHOUT a credit keeps the one it had; one that sends a new credit replaces it.
  kv.store.set(...staged('cover.webp', { dataBase64: b64(40, 8) }));
  const e1 = await post(kv, { op: 'save', id, draft: DRAFT(), stagedItem: 'project:surfacedby' }, { now: LATER, randomBytes: rand });
  assert.equal(e1.status, 200, JSON.stringify(e1.body));
  assert.equal(stored(kv, id, 'cover.webp').dataBase64, b64(40, 8), 'the bytes were replaced');
  assert.deepEqual([stored(kv, id, 'cover.webp').credit, stored(kv, id, 'cover.webp').source], [CREDIT, SOURCE], 'the credit was kept');
  kv.store.set(...staged('cover.webp', { dataBase64: b64(40, 9), credit: 'A new credit' }));
  const e2 = await post(kv, { op: 'save', id, draft: DRAFT(), stagedItem: 'project:surfacedby' }, { now: LATER, randomBytes: rand });
  assert.equal(e2.status, 200, JSON.stringify(e2.body));
  assert.equal(stored(kv, id, 'cover.webp').credit, 'A new credit');
  assert.equal('source' in stored(kv, id, 'cover.webp'), false, 'a new credit replaces the old pair whole');
});

// ---- the claim ------------------------------------------------------------------------------------------------

test('the claim commits a credited listing image with the project address and its credit written in', async () => {
  const { kv } = F.seed();
  const cover = (await sharp({ create: { width: 30, height: 20, channels: 3, background: '#1f9e5f' } }).webp()
    .withExif({ IFD0: { Software: 'Midjourney v7' } }).toBuffer()).toString('base64');
  const icon = (await sharp({ create: { width: 16, height: 16, channels: 3, background: '#25232b' } }).png().toBuffer()).toString('base64');
  await kv.put(listingImageKey(F.LISTING_ID, 'cover.webp'), JSON.stringify({ dataBase64: cover, contentType: 'image/webp', bytes: 10, at: 0, credit: CREDIT, source: SOURCE }));
  await kv.put(listingImageKey(F.LISTING_ID, 'icon.png'), JSON.stringify({ dataBase64: icon, contentType: 'image/png', bytes: 10, at: 0 }));
  const rec = [];
  const r = await membershipClaimPost(F.postReq({ code: F.CODE, note: 'I built SurfacedBy to find where people talk about my work.' }), F.env(),
    F.claimDeps({ kv, fetchImpl: F.ghFake(rec) }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const committed = (name) => new Uint8Array(Buffer.from(rec.find((c) => c.method === 'PUT' && c.url.endsWith(`/images/${name}`)).body.content, 'base64'));

  const c = readImageRecord(committed('cover.webp'));
  assert.equal(c.pageUrl, 'https://gbti.network/projects/surfacedby/');
  assert.equal(c.credit, CREDIT);
  assert.equal(c.source, SOURCE);
  assert.doesNotMatch(Buffer.from(committed('cover.webp')).toString('latin1'), /Midjourney/, 'the generator name is gone');

  const i = readImageRecord(committed('icon.png'));
  assert.equal(i.pageUrl, 'https://gbti.network/projects/surfacedby/', 'an image without a credit still gets its page');
  assert.equal(i.credit, null);
});
