// Owner, 2026-12-11, after a review of the invitation flow: prepare_listing could not be used for real invitations.
// It took images only as typed base64 (which breaks past about 7,000 characters) and saved straight after staging, so
// the save often hit a KV read that had not caught up ("Upload these images again before saving"). Every invitation
// needed a hand-written stage, poll and save script. These tests pin the fix:
// - `{ name, path }` images, read through the Node host's ctx.readLocalImage, which uploads images and nothing else;
// - the save waits until every staged image reads back, and saves nothing if one never does;
// - a tied listing is read back so the caller can check the account number;
// - a new listing with no header choice gets the plain dark header.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { prepareListingOp, } from '../client/src/operations.mjs';
import { STAGED_READ_TRIES, STAGED_READ_WAIT_MS } from '../client/src/operations-admin.mjs';
import { readLocalImage, imageKindOf } from '../client/src/local-image.mjs';
import { buildContext } from '../client/src/context.mjs';

const ROLES = "superadmins:\n  - github_id: '1'\n";
const LISTING_ID = '23456789ABCDEFGH';
const CODE = 'SHWCASE5JRF4TEST01';
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const GIF = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
const WEBP = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prepared-files-'));
const write = (name, bytes) => { const p = path.join(dir, name); fs.writeFileSync(p, bytes); return p; };
const pngPath = write('cover.png', PNG);
const jpegPath = write('photo.jpg', JPEG);
const textPath = write('notes.txt', Buffer.from('not an image'));
const bigPath = write('big.png', Buffer.concat([Buffer.from(PNG), Buffer.alloc(1_048_577)]));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

/** A Worker that answers every call; `readsBeforeReady` misses each staged image that many times before it is there. */
function worker({ readsBeforeReady = 0, readStatus = null, readBackFails = false } = {}) {
  const misses = new Map();
  return (c) => {
    if (c.path === '/membership/draft-image' && c.method === 'POST') return [200, { ok: true }];
    if (c.path === '/membership/draft-image' && c.method === 'GET') {
      if (readStatus) return [readStatus, { error: 'nope' }];
      const n = misses.get(c.search) ?? 0;
      misses.set(c.search, n + 1);
      return n < readsBeforeReady ? [404, { error: 'not_found' }] : [200, {}];
    }
    if (c.path === '/membership/admin/prepared' && c.method === 'GET') {
      return readBackFails ? [500, { error: 'boom' }] : [200, { ok: true, listing: { id: LISTING_ID, boundLogin: 'sam-dev', boundGithubId: 4242 } }];
    }
    if (c.path === '/membership/admin/prepared') {
      return [200, { ok: true, code: CODE, listing: { id: LISTING_ID, state: 'prepared', bound: !!c.body?.githubLogin } }];
    }
    return [404, {}];
  };
}

function ctxFor({ responder = worker(), files = true } = {}) {
  const calls = [];
  const sleeps = [];
  const ctx = {
    identity: () => ({ login: 'owner', githubId: '1', username: 'owner' }),
    reader: { readFile: async (p) => (p === 'house/roles.yml' ? ROLES : null) },
    store: { get: (k) => (k === 'githubToken' ? 'tok' : null) },
    sleep: async (ms) => { sleeps.push(ms); },
    fetch: async (url, init = {}) => {
      const u = new URL(String(url));
      const c = { path: u.pathname, search: u.search, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null };
      calls.push(c);
      const [status, data] = responder(c);
      return { ok: status < 400, status, json: async () => data };
    },
    ...(files ? { readLocalImage: (p) => readLocalImage(p) } : {}),
  };
  return { ctx, calls, sleeps };
}

const args = (over = {}) => ({
  input: { title: 'T', slug: 'demo', shortDescription: 'S', icon: './images/cover.png', featuredImage: './images/cover.png' },
  body: 'B', recipientName: 'Sam', message: 'M', campaign: 'PUBLICCODE', githubLogin: 'sam-dev',
  images: [{ name: 'cover.png', path: pngPath }],
  ...over,
});
const puts = (calls) => calls.filter((c) => c.method === 'POST' && c.path === '/membership/draft-image');
const saves = (calls) => calls.filter((c) => c.method === 'POST' && c.path === '/membership/admin/prepared');

// ---- the file reader -----------------------------------------------------------------------------------------------

test('readLocalImage reads the four image kinds and refuses everything else', () => {
  assert.deepEqual(readLocalImage(pngPath), { dataBase64: Buffer.from(PNG).toString('base64'), kind: 'png' });
  assert.equal(readLocalImage(jpegPath).kind, 'jpeg');
  assert.equal(imageKindOf(GIF), 'gif');
  assert.equal(imageKindOf(WEBP), 'webp');
  assert.equal(imageKindOf(Buffer.from('%PDF-1.7')), null);
  assert.throws(() => readLocalImage(textPath), /not a PNG, JPEG, GIF or WebP image/);
  assert.throws(() => readLocalImage(bigPath), /over 1 MB/);
  assert.throws(() => readLocalImage(dir), /is not a file/);
  assert.throws(() => readLocalImage(path.join(dir, 'missing.png')), /no file at/);
  assert.throws(() => readLocalImage(''), /empty/);
  assert.equal(readLocalImage('cover.png', { cwd: dir }).kind, 'png', 'a relative path resolves against the working folder');
});

test('the Node host context provides the reader, so the local agent server can take paths', () => {
  const ctx = buildContext({ get: () => null });
  assert.equal(typeof ctx.readLocalImage, 'function');
  assert.equal(ctx.readLocalImage(pngPath).kind, 'png');
});

// ---- path images ---------------------------------------------------------------------------------------------------

test('a { name, path } image is staged with the bytes of the file', async () => {
  const { ctx, calls } = ctxFor();
  await prepareListingOp(ctx, args());
  assert.deepEqual(puts(calls).map((c) => c.body), [{ op: 'put', item: 'project:demo', name: 'cover.png', dataBase64: Buffer.from(PNG).toString('base64') }]);
});

test('a path is refused, with nothing sent, where the host cannot read files, or when the file is wrong', async () => {
  const cases = [
    [{ files: false }, args(), /Image paths work only in the local agent server/],
    [{}, args({ images: [{ name: 'cover.png', path: textPath }] }), /could not be read: .*not a PNG/],
    [{}, args({ images: [{ name: 'cover.png', path: jpegPath }] }), /named \.png but the file is JPEG/],
    [{}, args({ images: [{ name: 'cover.png', path: pngPath, dataBase64: 'AAAA' }] }), /has both dataBase64 and path/],
  ];
  for (const [opts, a, re] of cases) {
    const { ctx, calls } = ctxFor(opts);
    await assert.rejects(() => prepareListingOp(ctx, a), (err) => err.code === 'bad-request' && re.test(err.message));
    assert.equal(calls.length, 0, `nothing reached the network for ${re}`);
  }
});

// ---- waiting for the staged images ---------------------------------------------------------------------------------

test('the save waits until every staged image reads back', async () => {
  const { ctx, calls, sleeps } = ctxFor({ responder: worker({ readsBeforeReady: 2 }) });
  await prepareListingOp(ctx, args());
  const order = calls.map((c) => `${c.method} ${c.path}`);
  assert.deepEqual(order.slice(0, 5), ['POST /membership/draft-image', 'GET /membership/draft-image', 'GET /membership/draft-image', 'GET /membership/draft-image', 'POST /membership/admin/prepared']);
  assert.deepEqual(sleeps, [STAGED_READ_WAIT_MS, STAGED_READ_WAIT_MS], 'it paused between misses');
});

test('an image that never reads back saves nothing and names the image', async () => {
  const { ctx, calls, sleeps } = ctxFor({ responder: worker({ readsBeforeReady: 999 }) });
  await assert.rejects(() => prepareListingOp(ctx, args()), (err) => err.code === 'admin-op-failed' && /cover\.png was staged but never became readable, so nothing was saved/.test(err.message));
  assert.equal(saves(calls).length, 0, 'no save');
  assert.equal(calls.filter((c) => c.method === 'GET').length, STAGED_READ_TRIES);
  assert.equal(sleeps.length, STAGED_READ_TRIES - 1, 'no pause after the last try');
});

test('a sign-in problem while checking is reported as one, not waited out', async () => {
  const { ctx, calls } = ctxFor({ responder: worker({ readStatus: 401 }) });
  await assert.rejects(() => prepareListingOp(ctx, args()), (err) => err.code === 'not-authenticated');
  assert.equal(saves(calls).length, 0);
});

// ---- the tie, read back --------------------------------------------------------------------------------------------

test('a tied listing returns the account number it is tied to; an untied one makes no read-back', async () => {
  const tied = ctxFor();
  const out = await prepareListingOp(tied.ctx, args());
  assert.equal(out.boundLogin, 'sam-dev');
  assert.equal(out.boundGithubId, '4242', 'as a string, the way GitHub account numbers are compared everywhere else');

  const untied = ctxFor();
  const plain = await prepareListingOp(untied.ctx, args({ githubLogin: undefined }));
  assert.equal(plain.bound, false);
  assert.equal('boundGithubId' in plain, false);
  assert.equal(untied.calls.some((c) => c.method === 'GET' && c.path === '/membership/admin/prepared'), false);
});

test('a failed read-back keeps the saved listing and says so', async () => {
  const { ctx } = ctxFor({ responder: worker({ readBackFails: true }) });
  const out = await prepareListingOp(ctx, args());
  assert.equal(out.id, LISTING_ID);
  assert.equal(out.boundGithubId, null);
  assert.match(out.note, /could not be read back/);
});

// ---- the plain dark header -----------------------------------------------------------------------------------------

test('a new listing with no header choice gets the dark header; an explicit choice or an edit is left alone', async () => {
  const frontmatterOf = async (a) => { const { ctx, calls } = ctxFor(); await prepareListingOp(ctx, a); return saves(calls)[0].body.draft.frontmatter; };
  assert.equal((await frontmatterOf(args())).bannerPreset, 'ink');
  assert.equal((await frontmatterOf(args({ input: { ...args().input, bannerPreset: 'amber' } }))).bannerPreset, 'amber');
  const withBanner = await frontmatterOf(args({ input: { ...args().input, banner: './images/cover.png' } }));
  assert.equal('bannerPreset' in withBanner, false, 'an uploaded banner is not overridden');
  const edited = await frontmatterOf(args({ id: LISTING_ID, images: undefined }));
  assert.equal('bannerPreset' in edited, false, 'an edit never adds it');
});
