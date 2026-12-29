// sow-509: a member's images through the agent tools, the per-type image requirements, and Stefano's other points
// (the author note on a draft, whoami, a draft that read as published, unknown fields, the review link, video). The
// operations run for real against a fake network that keeps the draft store and the draft image store, as
// test/draft-ops.test.mjs does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { authorContent, publishDraft, validateContent, whoami, agentDraftView } from '../client/src/operations.mjs';
import { imageInfo, base64ToBytes } from '../client/src/image-dims.mjs';
import { IMAGE_RULES, IMAGE_FILE_RULES, checkImage, imageRulesText } from '../client/src/image-requirements.mjs';
import { readImagesArg } from '../client/src/agent-images.mjs';
import { IMAGE_FIELD_KEYS, IMAGE_LIST_FIELD } from '../src/lib/workbench-client-core.mjs';
import { TOOLS } from '../client/src/mcp-tools.mjs';
import { REVIEW_PATH, readyReview } from './lib/review-ready.mjs'; // sow-511

// ---- image bytes with real headers --------------------------------------------------------------------------------
const u32be = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const png = (w, h) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...u32be(w), ...u32be(h), 8, 2, 0, 0, 0, 1, 2, 3, 4]);
const gif = (w, h) => new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, w & 255, w >> 8, h & 255, h >> 8, 0, 0, 0]);
const jpeg = (w, h) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0,
  0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
const riff = (chunk, payload) => new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, ...[...chunk].map((c) => c.charCodeAt(0)), ...payload]);
const webpVp8x = (w, h) => riff('VP8X', [10, 0, 0, 0, 0, 0, 0, 0, (w - 1) & 255, ((w - 1) >> 8) & 255, ((w - 1) >> 16) & 255, (h - 1) & 255, ((h - 1) >> 8) & 255, ((h - 1) >> 16) & 255, 0, 0]);
// VP8: chunk size (4), frame tag (3), start code 9d 01 2a (3), then width and height (14 bits each, little endian) at 26.
const webpVp8 = (w, h) => riff('VP8 ', [0, 0, 0, 0, 0, 0, 0, 0x9d, 0x01, 0x2a, w & 255, (w >> 8) & 0x3f, h & 255, (h >> 8) & 0x3f]);
const b64 = (bytes) => Buffer.from(bytes).toString('base64');

test('image sizes are read from the file header for png, gif, jpeg and webp', () => {
  assert.deepEqual(imageInfo(png(1280, 800)), { kind: 'png', width: 1280, height: 800 });
  assert.deepEqual(imageInfo(gif(300, 200)), { kind: 'gif', width: 300, height: 200 });
  assert.deepEqual(imageInfo(jpeg(1600, 1000)), { kind: 'jpeg', width: 1600, height: 1000 });
  assert.deepEqual(imageInfo(webpVp8x(1200, 400)), { kind: 'webp', width: 1200, height: 400 });
  assert.deepEqual(imageInfo(webpVp8(256, 256)), { kind: 'webp', width: 256, height: 256 });
  assert.equal(imageInfo(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13])), null, 'not an image: not measured');
  assert.deepEqual(imageInfo(base64ToBytes(`data:image/png;base64,${b64(png(10, 20))}`)), { kind: 'png', width: 10, height: 20 });
});

test('every image field the site renders has a requirement row, and the text names each one', () => {
  const ruled = new Set(Object.values(IMAGE_RULES).flat().map((r) => r.field));
  for (const k of [...IMAGE_FIELD_KEYS, IMAGE_LIST_FIELD]) assert.ok(ruled.has(k), `${k} has no image requirement`);
  const project = imageRulesText('project');
  for (const s of ['icon (required)', 'featuredImage (required): 16:10', 'gallery (optional)', 'caption', 'at most 1 MB', 'Video files are never accepted']) {
    assert.ok(project.includes(s), `project rules say "${s}"`);
  }
  assert.ok(imageRulesText('prompt').includes('4:3'));
  assert.ok(imageRulesText('post').includes('coverAlt'));
  const all = project + imageRulesText('post') + imageRulesText('prompt');
  assert.doesNotMatch(all, /[–—]/, 'shipped copy: no dashes');
  assert.doesNotMatch(all, /\b(?:\w+n't|it's|that's|there's|you're|we're|they're|i'm|you'll|we'll|it'll)\b/i, 'shipped copy: no contractions');
});

test('checkImage: size and format stop; a short long edge stops a publish; an off shape only warns', () => {
  const ok = checkImage({ type: 'project', field: 'featuredImage', name: 'cover.png', bytes: 2000, info: { kind: 'png', width: 1280, height: 800 } });
  assert.deepEqual(ok, { errors: [], publishErrors: [], warnings: [] });
  const small = checkImage({ type: 'project', field: 'featuredImage', name: 'cover.png', bytes: 2000, info: { kind: 'png', width: 640, height: 400 } });
  assert.match(small.publishErrors[0], /640x400; it needs at least 1000 px/);
  const shape = checkImage({ type: 'project', field: 'icon', name: 'icon.png', bytes: 100, info: { kind: 'png', width: 300, height: 200 } });
  assert.match(shape.warnings.join(' '), /1:1/);
  assert.equal(shape.errors.length + shape.publishErrors.length, 0);
  const heavy = checkImage({ type: 'post', field: 'coverImage', name: 'c.jpg', bytes: IMAGE_FILE_RULES.maxBytes + 1, info: { kind: 'jpeg', width: 10, height: 10 } });
  assert.match(heavy.errors[0], /limit is 1 MB/);
  const lying = checkImage({ type: 'post', field: 'coverImage', name: 'c.jpg', bytes: 10, info: { kind: 'png', width: 10, height: 10 } });
  assert.match(lying.errors[0], /named \.jpg but the file is PNG/);
});

test('the images argument: a video, a duplicate, a bad name and an oversize file are refused before anything is sent', () => {
  const ctx = {};
  assert.throws(() => readImagesArg(ctx, [{ name: 'demo.mp4', dataBase64: 'AAAA' }]), /is a video\. Video files are never committed/);
  assert.throws(() => readImagesArg(ctx, [{ name: 'a.png', dataBase64: b64(png(1, 1)) }, { name: 'a.png', dataBase64: b64(png(1, 1)) }]), /listed twice/);
  assert.throws(() => readImagesArg(ctx, [{ name: 'Cover.PNG', dataBase64: b64(png(1, 1)) }]), /lowercase/);
  assert.throws(() => readImagesArg(ctx, [{ name: 'big.png', dataBase64: b64(new Uint8Array(IMAGE_FILE_RULES.maxBytes + 1)) }]), /limit is 1 MB/);
  assert.throws(() => readImagesArg(ctx, [{ name: 'a.png', path: '/tmp/a.png' }]), /only in the local agent server/);
  const [one] = readImagesArg(ctx, [{ name: './images/cover.png', dataBase64: `data:image/png;base64,${b64(png(1280, 800))}` }]);
  assert.deepEqual([one.name, one.info.width, one.info.height], ['cover.png', 1280, 800]);
});

// ---- the fake network -----------------------------------------------------------------------------------------------
function world({ membership = 'paid', onMain = new Set(), drafts = [] } = {}) {
  const calls = [];
  const images = new Map(); // `${item}|${name}` -> base64
  const draftStore = new Map(drafts.map((d) => [`${d.type}:${d.slug}`, d]));
  const json = (status, data) => ({ ok: status < 400, status, json: async () => data, text: async () => JSON.stringify(data) });
  const ctx = {
    calls, images,
    store: { get: (k) => (k === 'githubToken' ? 'tok' : null), set() {} },
    identity: () => ({ login: 'alice', githubId: '1', username: 'alice' }),
    membership: () => membership,
    reader: { readFile: async () => null },
    sleep: async () => {},
    getRepoClient: () => ({
      upstream: 'gbti-network/gbti.network',
      getFileContent: async () => null,
      fileExists: async (p) => onMain.has(p),
      getFileBase64: async () => null,
    }),
    fetch: async (url, init = {}) => {
      const u = new URL(String(url));
      const method = init.method || 'GET';
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({ method, path: u.pathname, body, query: Object.fromEntries(u.searchParams) });
      if (u.pathname === '/membership/draft-image') {
        if (method === 'GET') {
          const v = images.get(`${u.searchParams.get('item')}|${u.searchParams.get('name')}`);
          return v ? json(200, { ok: true, dataBase64: v }) : json(404, { error: 'not_found' });
        }
        if (body.op === 'put') { images.set(`${body.item}|${body.name}`, body.dataBase64); return json(200, { ok: true, name: body.name }); }
        if (body.op === 'delete') { images.delete(`${body.item}|${body.name}`); return json(200, { ok: true }); }
      }
      if (u.pathname === '/membership/drafts') {
        if (method === 'GET') return json(200, { ok: true, drafts: [...draftStore.values()] });
        if (body?.op === 'put') { draftStore.set(`${body.draft.type}:${body.draft.slug}`, body.draft); return json(200, { ok: true }); }
        if (body?.op === 'delete') { draftStore.delete(`${body.type}:${body.slug}`); return json(200, { ok: true }); }
      }
      if (u.pathname === '/membership/repo-drafts') return json(200, { ok: true, items: [], sha: 'c0ffee' });
      if (u.pathname === REVIEW_PATH) return readyReview(String(url));
      if (u.pathname === '/membership/author') return json(200, { ok: true, branch: `hosted/1/${body.itemId}`, number: 7, html_url: 'pr-url' });
      return json(404, { error: 'not_found' });
    },
  };
  return { ctx, calls, images, draftStore };
}
const PROJECT = { title: 'Sprite Sheet Packer', slug: 'sprite-sheet-packer', shortDescription: 'Packs sprites into one sheet.', icon: './images/icon.png', featuredImage: './images/cover.png', gallery: [{ src: './images/shot.webp', caption: 'The packed sheet' }] };
const IMAGES = [
  { name: 'icon.png', dataBase64: b64(png(256, 256)) },
  { name: 'cover.png', dataBase64: b64(png(1280, 800)) },
  { name: 'shot.webp', dataBase64: b64(webpVp8x(1600, 1000)) },
];
const to = (calls, path) => calls.filter((c) => c.path === path);

test('a draft with images: each is staged for the item and read back, the note is kept, and the reply says where to review it', async () => {
  const { ctx, calls, images, draftStore } = world();
  const r = await authorContent(ctx, { type: 'project', status: 'draft', input: PROJECT, body: 'What it does.', authorNote: 'I built this for game jams.', images: IMAGES });
  assert.deepEqual([...images.keys()].sort(), ['project:sprite-sheet-packer|cover.png', 'project:sprite-sheet-packer|icon.png', 'project:sprite-sheet-packer|shot.webp']);
  const puts = to(calls, '/membership/draft-image').filter((c) => c.method === 'POST');
  const reads = to(calls, '/membership/draft-image').filter((c) => c.method === 'GET');
  assert.equal(puts.length, 3);
  assert.equal(reads.length, 3, 'each staged image is read back before the save');
  const firstSave = calls.findIndex((c) => c.path === '/membership/drafts' && c.method === 'POST');
  assert.ok(firstSave > calls.lastIndexOf(reads.at(-1)), 'the draft is saved only after the images read back');
  assert.equal(draftStore.get('project:sprite-sheet-packer').authorNote, 'I built this for game jams.', 'Stefano point 3: the note is kept');
  assert.equal(r.live, false);
  assert.equal(r.previewUrl, 'https://gbti.network/workbench/preview/?type=project&slug=sprite-sheet-packer&title=Sprite%20Sheet%20Packer', 'sow-512: the title rides in the link');
  assert.deepEqual(r.images.map((i) => [i.ref, i.width, i.height]), [['./images/icon.png', 256, 256], ['./images/cover.png', 1280, 800], ['./images/shot.webp', 1600, 1000]]);
  assert.equal(to(calls, '/membership/author').length, 0, 'a draft opens no pull request');
});

test('publishing the draft carries the staged images and the saved note, then clears the staged copies', async () => {
  const { ctx, calls, images } = world();
  await authorContent(ctx, { type: 'project', status: 'draft', input: PROJECT, body: 'What it does.', authorNote: 'I built this for game jams.', images: IMAGES });
  const r = await publishDraft(ctx, { type: 'project', slug: 'sprite-sheet-packer' });
  const [author] = to(calls, '/membership/author');
  const paths = author.body.files.map((f) => f.path);
  for (const n of ['icon.png', 'cover.png', 'shot.webp']) {
    const f = author.body.files.find((x) => x.path === `members/alice/projects/sprite-sheet-packer/images/${n}`);
    assert.ok(f?.contentBase64, `${n} is committed into the item's own images folder`);
  }
  assert.ok(paths.includes('members/alice/comments/intro-sprite-sheet-packer.md'), 'the note saved with the draft publishes with it');
  assert.equal(images.size, 0, 'staged copies are cleared once committed');
  assert.equal(r.liveUrl, 'https://gbti.network/projects/sprite-sheet-packer/');
});

test('a publish refuses an image that is neither staged nor on the network, and skips one already there', async () => {
  const missing = world();
  await assert.rejects(authorContent(missing.ctx, { type: 'project', status: 'published', input: PROJECT, body: 'x' }), (err) => {
    assert.match(err.message, /neither staged nor already published: .*\. Send them in the images argument/);
    for (const n of ['icon.png', 'cover.png', 'shot.webp']) assert.ok(err.message.includes(n), `names ${n}`);
    return true;
  });
  assert.equal(to(missing.calls, '/membership/author').length, 0, 'no pull request opens');
  const dir = 'members/alice/projects/sprite-sheet-packer/images/';
  const present = world({ onMain: new Set(['icon.png', 'cover.png', 'shot.webp'].map((n) => dir + n)) });
  await authorContent(present.ctx, { type: 'project', status: 'published', input: PROJECT, body: 'x' });
  const [author] = to(present.calls, '/membership/author');
  assert.equal(author.body.files.filter((f) => f.contentBase64).length, 0, 'images already committed are not sent again');
});

test('a too-small cover stops a publish but only warns on a draft; an unused image is a warning', async () => {
  const small = [{ name: 'icon.png', dataBase64: b64(png(256, 256)) }, { name: 'cover.png', dataBase64: b64(png(640, 400)) }, { name: 'shot.webp', dataBase64: b64(webpVp8x(1600, 1000)) }, { name: 'spare.png', dataBase64: b64(png(10, 10)) }];
  const pub = world();
  await assert.rejects(authorContent(pub.ctx, { type: 'project', status: 'published', input: PROJECT, body: 'x', images: small }), /Nothing was saved\. featuredImage cover\.png is 640x400/);
  assert.equal(pub.images.size, 0, 'nothing staged when it stops');
  const draft = world();
  const r = await authorContent(draft.ctx, { type: 'project', status: 'draft', input: PROJECT, body: 'x', images: small });
  assert.match(r.imageWarnings.join(' '), /Before publishing: featuredImage cover\.png is 640x400/);
  assert.match(r.imageWarnings.join(' '), /spare\.png is not used/);
});

test('whoami: a membership it cannot read is unknown, not "no"', async () => {
  const unknown = await whoami({ store: { get: () => null }, identity: () => ({ login: 'alice', githubId: '1' }), membership: () => 'unknown', membershipResolved: async () => 'unknown' });
  assert.equal(unknown.canStageDrafts, null);
  assert.equal(unknown.canPublish, null);
  assert.match(unknown.note, /try the action/);
  let cached = 'unknown';
  const healed = await whoami({ store: { get: () => null }, identity: () => ({ login: 'alice', githubId: '1' }), membership: () => cached, membershipResolved: async () => { cached = 'paid'; return 'paid'; } });
  assert.equal(healed.membership, 'paid', 'it asks the network before answering');
  assert.equal(healed.canPublish, true);
  assert.equal(healed.canStageDrafts, true);
});

test('a draft reads as a draft: never live, and the frontmatter status is only what it publishes as', () => {
  const v = agentDraftView({ type: 'project', slug: 'sprite-sheet-packer', title: 'Sprite Sheet Packer', status: 'published', store: 'kv', valid: true });
  assert.equal('status' in v, false);
  assert.equal(v.live, false);
  assert.match(v.state, /^draft, not live/);
  assert.equal(v.previewUrl, 'https://gbti.network/workbench/preview/?type=project&slug=sprite-sheet-packer&title=Sprite%20Sheet%20Packer', 'sow-512: the title rides in the link');
});

test('validate_content: unknown fields warn, video stops, a raw <video> warns, a missing required image names its rule', () => {
  const ctx = { identity: () => ({ login: 'alice', githubId: '1', username: 'alice' }) };
  const typo = validateContent(ctx, { type: 'project', input: { ...PROJECT, sidebarPositon: 'left' }, body: 'x' });
  assert.equal(typo.valid, true);
  assert.match(typo.warnings.find((w) => w.field === 'sidebarPositon').message, /not a field for a project, so it would be dropped/);
  const vid = validateContent(ctx, { type: 'project', input: { ...PROJECT, featuredImage: './images/demo.mp4' }, body: 'x' });
  assert.equal(vid.valid, false);
  assert.match(vid.error, /featuredImage is a video file/);
  const tag = validateContent(ctx, { type: 'post', input: { title: 'A post', slug: 'a-post' }, body: 'Look:\n\n<video src="a.mp4"></video>' });
  assert.match(tag.warnings.find((w) => w.field === 'body').message, /<video> tag is removed/);
  const { icon, ...noIcon } = PROJECT;
  const miss = validateContent(ctx, { type: 'project', input: noIcon, body: 'x' });
  assert.equal(miss.valid, false);
  assert.match(miss.hints.join(' '), /icon \(required\): square, 1:1/);
  const tooSmall = validateContent(ctx, { type: 'project', input: PROJECT, body: 'x', images: [{ name: 'cover.png', dataBase64: b64(png(640, 400)) }] });
  assert.equal(tooSmall.valid, false);
  assert.match(tooSmall.error, /cover\.png is 640x400/);
});

test('the tool descriptions list every field and the image rules, and the note is optional', () => {
  const desc = (n) => TOOLS.find((t) => t.name === n).description;
  const project = desc('add_product');
  for (const f of ['requires', 'platforms', 'version', 'iconLarge', 'bannerPreset', 'sidebarPosition', 'gallery', 'links']) assert.ok(project.includes(f), `add_product names ${f}`);
  assert.match(project, /featuredImage \(required\): 16:10/);
  assert.doesNotMatch(project, /needs a from-the-author intro|Attach images via the repo first/, 'the stale lines are gone');
  for (const n of ['add_post', 'add_product', 'add_prompt', 'publish_content', 'validate_content']) {
    assert.ok(TOOLS.find((t) => t.name === n).inputSchema.properties.images, `${n} takes images`);
  }
  const lf = TOOLS.find((t) => t.name === 'list_fields').handler({}, { type: 'project' });
  assert.ok(lf.types.project.fields.some((f) => f.name === 'sidebarPosition'));
  assert.deepEqual(lf.types.project.images.find((i) => i.field === 'featuredImage'), { field: 'featuredImage', required: true, ratio: '16:10', minLongEdge: 1000, rule: IMAGE_RULES.project.find((r) => r.field === 'featuredImage').text });
});

test('one publish carries at most 4 MB of new images, and says so before a pull request opens', async () => {
  // sow-517: the padding sits inside a chunk, so the file reads block by block like a real one (publishing rebuilds
  // every image's metadata and refuses one it cannot walk); the size is what this test measures.
  const big = (w, h) => {
    const head = png(w, h);
    const b = new Uint8Array(900_000);
    b.set(head);
    b.set([...u32be(900_000 - head.length - 12), 0x49, 0x44, 0x41, 0x54], head.length);
    return b64(b);
  };
  const shots = Array.from({ length: 4 }, (_, i) => ({ name: `shot-${i}.png`, dataBase64: big(1600, 1000) }));
  const input = { ...PROJECT, gallery: shots.map((s) => ({ src: `./images/${s.name}`, caption: 'A screen' })) };
  const { ctx, calls } = world();
  await assert.rejects(
    authorContent(ctx, { type: 'project', status: 'published', input, body: 'x', images: [{ name: 'icon.png', dataBase64: b64(png(256, 256)) }, { name: 'cover.png', dataBase64: big(1280, 800) }, ...shots] }),
    /carries 4\.\d MB of new images; one publish can carry 4 MB/,
  );
  assert.equal(to(calls, '/membership/author').length, 0);
});
