// sow-518: the 15 minute note that an address was just published, and the public question the 404 page asks about it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handleMemberRoutes } from '../workers/signup/member-routes.mjs';
import { markJustPublished, publishingRead, JUST_PUBLISHED_TTL_SECONDS } from '../workers/signup/just-published.mjs';

const NOW = new Date('2027-01-01T12:00:00Z');
function kvFake({ failPut = false, failGet = false } = {}) {
  const store = new Map(); const gets = [];
  return { store, gets,
    async get(k) { gets.push(k); if (failGet) throw new Error('down'); const v = store.get(k); return v ? JSON.parse(v.value) : null; },
    async put(k, value, opts) { if (failPut) throw new Error('down'); store.set(k, { value, opts }); } };
}
const ask = (kv, path) => publishingRead(new Request(`https://signup.gbti.network/publishing?path=${encodeURIComponent(path)}`), {}, { kv });

test('a marked address reads as publishing, with or without its last slash, and every other address does not', async () => {
  const kv = kvFake();
  assert.equal(await markJustPublished(kv, { type: 'project', slug: 'ascited', now: NOW }), true);
  for (const p of ['/projects/ascited/', '/projects/ascited']) assert.deepEqual((await ask(kv, p)).body, { ok: true, publishing: true, at: NOW.toISOString() });
  for (const p of ['/projects/other/', '/prompts/ascited/']) assert.deepEqual((await ask(kv, p)).body, { ok: true, publishing: false });
});

test('the record is an address and a time, and deletes itself', async () => {
  const kv = kvFake();
  await markJustPublished(kv, { type: 'prompt', slug: 'x', now: NOW });
  const [[key, { value, opts }]] = [...kv.store];
  assert.equal(key, 'just-published:/prompts/x/');
  assert.deepEqual(Object.keys(JSON.parse(value)), ['at']);
  assert.deepEqual(opts, { expirationTtl: JUST_PUBLISHED_TTL_SECONDS });
  assert.equal(JUST_PUBLISHED_TTL_SECONDS, 900);
});

test('a members-only item, an unknown type and a bad slug are never marked', async () => {
  const kv = kvFake();
  for (const over of [{ visibility: 'members' }, { visibility: null }, { type: 'share' }, { type: 'constructor' }, { slug: '../admin' }, { slug: '' }]) {
    assert.equal(await markJustPublished(kv, { type: 'project', slug: 'x', now: NOW, ...over }), false, JSON.stringify(over));
  }
  assert.equal(kv.store.size, 0);
});

test('junk costs no read, and a store that is down answers "not publishing" and never fails the claim', async () => {
  const kv = kvFake();
  for (const p of ['', '/', '/admin/', '/projects/', '/projects/a/b/', 'https://evil.example/projects/x/']) assert.equal((await ask(kv, p)).body.publishing, false, p);
  assert.deepEqual(kv.gets, []);
  assert.deepEqual((await ask(kvFake({ failGet: true }), '/projects/x/')).body, { ok: true, publishing: false });
  assert.equal(await markJustPublished(kvFake({ failPut: true }), { type: 'project', slug: 'x', now: NOW }), false);
  assert.equal(await markJustPublished(null, { type: 'project', slug: 'x', now: NOW }), false);
});

test('the 404 page keeps its plain words without a yes, and asks the address before it opens it', () => {
  const src = readFileSync(new URL('../src/pages/404.astro', import.meta.url), 'utf8');
  assert.match(src, /data-early hidden>/, 'the early words start hidden, so a browser without script reads the plain page');
  assert.match(src, /if \(!j\?\.publishing\) \{ settle\(\); return; \}/);
  assert.match(src, /\.catch\(settle\);/);
  assert.match(src, /if \(\(await fetch\(path, \{ method: 'HEAD', cache: 'no-store' \}\)\)\.ok\)/);
});

test('the route answers anyone, never from a cache, and only to a GET', async () => {
  const kv = kvFake();
  await markJustPublished(kv, { type: 'project', slug: 'ascited', now: NOW });
  const call = (method) => { const request = new Request('https://signup.gbti.network/publishing?path=/projects/ascited/', { method }); return handleMemberRoutes(request, { SIGNUP_KV: kv }, { waitUntil() {} }, { pathname: '/publishing', method }); };
  const r = await call('GET');
  assert.equal(r.status, 200);
  assert.equal((await r.json()).publishing, true);
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), '*');
  assert.equal(r.headers.get('Cache-Control'), 'no-store');
  assert.equal((await call('OPTIONS')).status, 204);
});
