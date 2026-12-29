// sow-517: every path that commits an image rebuilds its metadata. These follow real bytes through each one: the
// Worker's two commit functions, the staged-image store, the agent's publish planning, the share-covers copy and the
// command-line tool, and assert on the bytes that would be committed rather than on any flag along the way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { applyFile as hostedApplyFile } from '../workers/signup/hosted-commit.mjs';
import { applyFile as adminApplyFile } from '../workers/signup/membership-admin-files.mjs';
import { handleDraftImage } from '../workers/signup/membership-draft-images.mjs';
import { readImageArg, imageFilesForPublish } from '../client/src/agent-images.mjs';
import { validateHostedRequest } from '../membership/hosted-author.mjs';
import { withShareRecord } from '../scripts/share-covers.mjs';
import { rebuildImages } from '../scripts/images-metadata.mjs';
import { generationRecords, readImageRecord, SITE_URL } from '../membership/image-metadata.mjs';

const ai = () => sharp({ create: { width: 24, height: 16, channels: 3, background: '#3a6' } })
  .jpeg().withExif({ IFD0: { Software: 'DALL-E 3' } }).toBuffer();
const bytesOf = (b64) => new Uint8Array(Buffer.from(b64, 'base64'));

// A GitHub Contents API that has no file yet and records what is PUT.
function fakeGithub() {
  const puts = [];
  const fetchImpl = async (url, init = {}) => {
    if (!init.method || init.method === 'GET') return new Response('{}', { status: 404 });
    puts.push({ url, body: JSON.parse(init.body) });
    return new Response('{}', { status: 201 });
  };
  return { puts, fetchImpl };
}

for (const [name, applyFile] of [['the member publish path (hosted-commit)', hostedApplyFile], ['the admin write path', adminApplyFile]]) {
  test(`${name} commits an image with its generation record gone and its page and credit written in`, async () => {
    const gh = fakeGithub();
    const p = 'members/gbtilabs/posts/the-art-styles-of-the-animatrix/images/cover.jpg';
    const r = await applyFile(gh.fetchImpl, 'token', 'gbti-network/gbti.network', 'hosted/1/x', {
      path: p, contentBase64: (await ai()).toString('base64'), credit: 'Photo by Jane Doe on Pexels', source: 'https://www.pexels.com/photo/1/',
    });
    assert.equal(r.ok, true);
    assert.equal(gh.puts.length, 1);
    const sent = bytesOf(gh.puts[0].body.content);
    assert.deepEqual(generationRecords(sent), []);
    assert.deepEqual(readImageRecord(sent), {
      pageUrl: `${SITE_URL}/articles/the-art-styles-of-the-animatrix/`, credit: 'Photo by Jane Doe on Pexels', source: 'https://www.pexels.com/photo/1/',
    });
    // A text file is written exactly as given.
    await applyFile(gh.fetchImpl, 'token', 'gbti-network/gbti.network', 'hosted/1/x', { path: 'members/gbtilabs/posts/x/index.md', content: 'hello' });
    assert.equal(Buffer.from(gh.puts[1].body.content, 'base64').toString(), 'hello');
  });
}

test('publish validation refuses a bad credit and an image it cannot read, naming the image', async () => {
  const files = (extra) => [{ path: 'members/alice/posts/hi/index.md', content: '---\ntitle: Hi\n---\n' },
    { path: 'members/alice/posts/hi/images/c.jpg', contentBase64: 'placeholder', ...extra }];
  const good = (await ai()).toString('base64');
  assert.equal(validateHostedRequest({ files: files({ contentBase64: good, credit: 'Photo by Jane' }), itemId: 'hi', folder: 'alice' }).ok, true);
  const bad = validateHostedRequest({ files: files({ contentBase64: good, source: 'ftp://x' }), itemId: 'hi', folder: 'alice' });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /^the image c\.jpg: an image source must be an https:\/\/ address$/);
  const cut = validateHostedRequest({ files: files({ contentBase64: Buffer.from(await ai()).subarray(0, 30).toString('base64') }), itemId: 'hi', folder: 'alice' });
  assert.match(cut.error, /the image c\.jpg could not be read block by block/);
});

test('the staged-image store keeps an image\'s credit and source and hands them back; a bad source is refused', async () => {
  const store = new Map();
  const kv = {
    async get(k, t) { const v = store.get(k); return v == null ? null : (t === 'json' ? JSON.parse(v) : v); },
    async put(k, v) { store.set(k, v); }, async delete(k) { store.delete(k); },
    async list({ prefix }) { return { keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name, metadata: {} })), list_complete: true }; },
  };
  const deps = { kv, authorize: async () => ({ ok: true, githubId: '10', login: 'alice', status: 'active' }) };
  const POST = (body) => new Request('https://signup.gbti.network/membership/draft-image', { method: 'POST', body: JSON.stringify(body) });
  const dataBase64 = (await ai()).toString('base64');
  const put = await handleDraftImage(POST({ op: 'put', item: 'post:hi', name: 'c.jpg', dataBase64, credit: 'Photo by Jane', source: 'https://www.pexels.com/photo/1/' }), {}, deps);
  assert.equal(put.status, 200);
  const got = await handleDraftImage(new Request('https://signup.gbti.network/membership/draft-image?name=c.jpg&item=post%3Ahi'), {}, deps);
  assert.equal(got.body.credit, 'Photo by Jane');
  assert.equal(got.body.source, 'https://www.pexels.com/photo/1/');
  const refused = await handleDraftImage(POST({ op: 'put', item: 'post:hi', name: 'd.jpg', dataBase64, source: 'http://x' }), {}, deps);
  assert.equal(refused.status, 400);
  assert.match(refused.body.message, /https/);
  // Without a credit, the stored value carries none (no empty strings for the publish to write).
  await handleDraftImage(POST({ op: 'put', item: 'post:hi', name: 'e.jpg', dataBase64 }), {}, deps);
  const plain = await handleDraftImage(new Request('https://signup.gbti.network/membership/draft-image?name=e.jpg&item=post%3Ahi'), {}, deps);
  assert.equal('credit' in plain.body, false);
});

test('the agent path: a credit in the images argument rides on the file entry the publish sends', async () => {
  const dataBase64 = (await ai()).toString('base64');
  const read = readImageArg({}, { name: 'c.jpg', dataBase64, credit: 'Photo by Jane', source: 'https://www.pexels.com/photo/1/' }, 0);
  assert.equal(read.credit, 'Photo by Jane');
  assert.throws(() => readImageArg({}, { name: 'c.jpg', dataBase64, source: 'http://x' }, 0), /images\[0\] \(c\.jpg\): an image source must be an https/);
  const ctx = {
    store: { get: (k) => (k === 'githubToken' ? 't' : null) },
    fetch: async (url) => (String(url).includes('/membership/draft-image?')
      ? new Response(JSON.stringify({ ok: true, dataBase64, credit: 'Photo by Jane', source: 'https://www.pexels.com/photo/1/' }), { status: 200 })
      : new Response('{}', { status: 404 })),
  };
  const repo = { fileExists: async () => false };
  const built = { path: 'members/alice/posts/hi/index.md', slug: 'hi', frontmatter: {} };
  const { files } = await imageFilesForPublish(ctx, repo, { type: 'post', built, body: '![A cover](./images/c.jpg)' });
  assert.deepEqual(files.map((f) => [f.path, f.credit, f.source]), [['members/alice/posts/hi/images/c.jpg', 'Photo by Jane', 'https://www.pexels.com/photo/1/']]);
});

test('a share cover is recorded before it is hashed: the share page, the site it came from, and only an https source', async () => {
  const webp = await sharp({ create: { width: 30, height: 20, channels: 3, background: '#123' } }).webp().toBuffer();
  const out = withShareRecord(webp, { author: 'alice', id: '20260101-a-link', source: 'https://cdn.example.com/og.png', lookup: 'https://www.example.com/post' });
  assert.deepEqual(readImageRecord(new Uint8Array(out)), {
    pageUrl: `${SITE_URL}/shares/alice/20260101-a-link/`, credit: 'Preview image from example.com', source: 'https://www.example.com/post',
  });
  const insecure = withShareRecord(webp, { author: 'alice', id: 'x', source: 'http://insecure.example/og.png' });
  assert.equal(readImageRecord(new Uint8Array(insecure)).source, null);
  assert.equal(readImageRecord(new Uint8Array(insecure)).credit, 'Preview image from insecure.example');
});

test('images:metadata rewrites in place, applies credits, skips share covers, and writes nothing with --check', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'images-metadata-'));
  const item = 'members/alice/posts/hi/images/c.jpg';
  const cover = 'members/alice/shares/images/20260101-x-0123abcd.webp';
  for (const [rel, buf] of [[item, await ai()], [cover, await sharp({ create: { width: 4, height: 4, channels: 3, background: '#000' } }).webp().toBuffer()]]) {
    fs.mkdirSync(path.join(root, path.dirname(rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), buf);
  }
  const before = fs.readFileSync(path.join(root, item));
  const dry = rebuildImages([item, cover], { root, check: true });
  assert.equal(dry.changed.length, 1);
  assert.deepEqual(dry.changed[0].generation, ['OpenAI or DALL-E']);
  assert.equal(dry.skipped.length, 1);
  assert.deepEqual(fs.readFileSync(path.join(root, item)), before, '--check writes nothing');
  const real = rebuildImages([item], { root, credits: { [item]: { credit: 'Photo by Jane' } } });
  assert.equal(real.changed.length, 1);
  const after = new Uint8Array(fs.readFileSync(path.join(root, item)));
  assert.deepEqual(generationRecords(after), []);
  assert.equal(readImageRecord(after).credit, 'Photo by Jane');
  assert.equal(rebuildImages([item], { root }).changed.length, 0, 'a second run changes nothing and keeps the credit');
  fs.rmSync(root, { recursive: true, force: true });
});

test('a call-to-action card image stays bare: committed byte for byte when clean, stripped with no record otherwise', async () => {
  const { webpInfo } = await import('../membership/cta-image.mjs');
  const { prepareImageForCommit } = await import('../membership/image-metadata.mjs');
  const card = 'house/images/ctas/a-card.webp';
  const clean = new Uint8Array(await sharp({ create: { width: 40, height: 20, channels: 3, background: '#0a0' } }).webp().toBuffer());
  const same = prepareImageForCommit(clean, { path: card });
  assert.equal(same.changed, false);
  assert.equal(same.bytes, clean, 'the card check passed it, so it is committed exactly as sent');
  const withExif = new Uint8Array(await sharp({ create: { width: 40, height: 20, channels: 3, background: '#0a0' } }).webp().withExif({ IFD0: { Software: 'Midjourney' } }).toBuffer());
  assert.equal(webpInfo(withExif).ok, false);
  const stripped = prepareImageForCommit(withExif, { path: card });
  assert.equal(stripped.changed, true);
  assert.equal(webpInfo(stripped.bytes).ok, true, 'the card rule refuses any XMP, so no record is written');
  assert.equal(readImageRecord(stripped.bytes).pageUrl, null);
});
