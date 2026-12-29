// sow-517: no published image may record that an image generator made it, and each one records where it is published.
// The fixtures are real files written by sharp with real EXIF, XMP and colour profiles, plus the blocks generators
// add (a C2PA chunk, an A1111 "parameters" text, a comment in a GIF), so each detector is shown firing on the kind of
// file it guards against, and the rebuild is shown keeping every pixel, the orientation and the colour profile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';
import yaml from 'js-yaml';
import {
  pageUrlForImagePath, imageCreditOf, buildImageXmp, readImageRecord, generationRecords, strayMetadata,
  prepareImageForCommit, prepareImageEntry, imageEntryProblem, tooCloseToCapForRecord, IMAGE_MAX_BYTES, SITE_URL,
} from '../membership/image-metadata.mjs';
import { readContainers, rebuildImage, imageKind } from '../membership/image-containers.mjs';
import { imageRecordProblems, isRecordCheckedImage } from '../scripts/lib/image-record-check.mjs';

const POST = 'members/gbtilabs/posts/the-art-styles-of-the-animatrix/images/osiris-crew.webp';
const AI_XMP = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
  + '<rdf:Description rdf:about="" xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" '
  + 'Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia"/>'
  + '</rdf:RDF></x:xmpmeta>';
const base = (w = 40, h = 30) => sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 40, b: 90 } } });
const bytesOf = (buf) => new Uint8Array(buf);
const pixels = async (b) => {
  const { data, info } = await sharp(Buffer.from(b), { pages: -1, animated: true }).raw().toBuffer({ resolveWithObject: true });
  return `${crypto.createHash('sha1').update(data).digest('hex')}:${info.width}x${info.height}x${info.channels}`;
};

// A PNG chunk, with its CRC, for adding the blocks sharp will not write.
const pngChunk = (type, data) => {
  const t = Buffer.from(type, 'latin1');
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
};
const afterIhdr = (png, ...chunks) => Buffer.concat([png.subarray(0, 33), ...chunks, png.subarray(33)]);
// A WebP chunk appended, with the RIFF size fixed.
const withWebpChunk = (webp, type, data) => {
  const head = Buffer.alloc(8); head.write(type, 0, 'latin1'); head.writeUInt32LE(data.length, 4);
  const out = Buffer.concat([webp, head, data, data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
  out.writeUInt32LE(out.length - 8, 4);
  return out;
};
// A 2x1 GIF with a comment extension, built by hand: sharp writes no GIF comments.
const gifWithComment = (comment) => {
  const c = Buffer.from(comment, 'latin1');
  return Buffer.concat([
    Buffer.from('GIF89a', 'latin1'), Buffer.from([2, 0, 1, 0, 0x80, 0, 0]), Buffer.from([255, 0, 0, 0, 0, 255]),
    Buffer.from([0x21, 0xfe, c.length]), c, Buffer.from([0]),
    Buffer.from([0x2c, 0, 0, 0, 0, 2, 0, 1, 0, 0]), Buffer.from([2, 2, 0x44, 0x01, 0]), Buffer.from([0x3b]),
  ]);
};

test('each image points at the page it is published on, and an item folder is always its slug', () => {
  const cases = {
    'members/gbtilabs/posts/the-art-styles-of-the-animatrix/images/a.webp': `${SITE_URL}/articles/the-art-styles-of-the-animatrix/`,
    'members/djgene01/projects/chiptune-studio/images/cover.png': `${SITE_URL}/projects/chiptune-studio/`,
    'members/old/products/legacy-tool/images/icon.png': `${SITE_URL}/projects/legacy-tool/`,
    'members/atwellpub/prompts/grok-skill-for-claude-code/images/header.webp': `${SITE_URL}/prompts/grok-skill-for-claude-code/`,
    'members/atwellpub/shares/images/20260701192642-github-juliusbrussee-caveman-why-use-many-token--03f40dd3.webp':
      `${SITE_URL}/shares/atwellpub/20260701192642-github-juliusbrussee-caveman-why-use-many-token-/`,
    'members/atwellpub/images/banner-c-columns.webp': `${SITE_URL}/members/atwellpub/`,
    'house/images/ctas/card.webp': `${SITE_URL}/`,
    'public/brand/digest/og-reading.png': `${SITE_URL}/`,
  };
  for (const [p, want] of Object.entries(cases)) assert.equal(pageUrlForImagePath(p), want, p);
  // The page address comes from the folder, which is only right while every item's slug IS its folder name.
  const items = execFileSync('git', ['ls-files', 'members/*/posts/*/index.md', 'members/*/projects/*/index.md', 'members/*/prompts/*/index.md']).toString().trim().split('\n');
  assert.ok(items.length > 50, `expected the repository's items, found ${items.length}`);
  for (const f of items) {
    const fm = yaml.load(/^---\n([\s\S]*?)\n---/.exec(fs.readFileSync(f, 'utf8'))[1]);
    assert.equal(fm.slug, f.split('/').slice(-2)[0], `${f}: its slug must be its folder name, or its images point at the wrong page`);
  }
});

test('a JPEG made by a generator loses its EXIF, XMP source type and name, and keeps its pixels, orientation and colour profile', async () => {
  const src = bytesOf(await base().jpeg({ quality: 90 }).withIccProfile('p3')
    .withExif({ IFD0: { Software: 'DALL-E 3', Artist: 'OpenAI' } }).withXmp(AI_XMP).withMetadata({ orientation: 6 }).toBuffer());
  const found = generationRecords(src);
  assert.ok(found.includes('an AI digital source type'), JSON.stringify(found));
  assert.ok(found.includes('OpenAI or DALL-E'), JSON.stringify(found));
  const r = prepareImageForCommit(src, { path: POST });
  assert.equal(r.ok, true);
  assert.deepEqual(generationRecords(r.bytes), []);
  assert.deepEqual(strayMetadata(r.bytes), []);
  assert.equal(await pixels(r.bytes), await pixels(src));
  const [m0, m1] = await Promise.all([sharp(Buffer.from(src)).metadata(), sharp(Buffer.from(r.bytes)).metadata()]);
  assert.equal(m0.orientation, 6);
  assert.equal(m1.orientation, 6, 'the orientation changes how the photo looks, so it stays');
  assert.ok(m1.icc && m1.icc.length === m0.icc.length, 'the colour profile stays');
  assert.equal(readImageRecord(r.bytes).pageUrl, `${SITE_URL}/articles/the-art-styles-of-the-animatrix/`);
});

test('a PNG with a C2PA block and a Stable Diffusion prompt is caught and rebuilt clean, pixel for pixel', async () => {
  const png = await base().png().toBuffer();
  const dirty = bytesOf(afterIhdr(png,
    pngChunk('tEXt', Buffer.from('parameters\0a duck, Steps: 20, Sampler: Euler', 'latin1')),
    pngChunk('caBX', Buffer.from('jumbc2pa', 'latin1')),
    pngChunk('tIME', Buffer.from([7, 234, 12, 28, 10, 0, 0]))));
  const found = generationRecords(dirty);
  assert.ok(found.includes('a C2PA provenance record'), JSON.stringify(found));
  assert.ok(found.includes('a generator\'s "parameters" text'), JSON.stringify(found));
  const r = prepareImageForCommit(dirty, { path: 'members/a/projects/b/images/c.png', credit: 'Screenshot by GBTI Network' });
  assert.deepEqual(generationRecords(r.bytes), []);
  assert.deepEqual(strayMetadata(r.bytes), [], 'the tIME chunk goes too');
  assert.equal(await pixels(r.bytes), await pixels(png));
  assert.deepEqual(readImageRecord(r.bytes), { pageUrl: `${SITE_URL}/projects/b/`, credit: 'Screenshot by GBTI Network', source: null });
});

test('a WebP with a C2PA chunk is caught; the rebuild keeps alpha and pixels and writes a valid extended header', async () => {
  const webp = await sharp({ create: { width: 33, height: 21, channels: 4, background: { r: 10, g: 200, b: 30, alpha: 0.5 } } }).webp({ quality: 80 }).toBuffer();
  const dirty = bytesOf(withWebpChunk(webp, 'C2PA', Buffer.from('jumb c2pa.claim OpenAI-API', 'latin1')));
  assert.ok(generationRecords(dirty).includes('a C2PA provenance record'));
  const r = prepareImageForCommit(dirty, { path: POST, credit: 'Promotional still', source: 'https://example.com/still' });
  assert.deepEqual(generationRecords(r.bytes), []);
  assert.equal(await pixels(r.bytes), await pixels(webp));
  const m = await sharp(Buffer.from(r.bytes)).metadata();
  assert.equal(m.hasAlpha, true);
  assert.deepEqual([m.width, m.height], [33, 21]);
  assert.equal(readImageRecord(r.bytes).source, 'https://example.com/still');
});

test('a GIF comment naming a generator is removed, and a GIF gets no record (few readers parse GIF XMP)', async () => {
  const gif = bytesOf(gifWithComment('Made with Midjourney v7'));
  assert.equal(imageKind(gif), 'gif');
  assert.deepEqual(generationRecords(gif), ['Midjourney']);
  const r = prepareImageForCommit(gif, { path: 'members/a/posts/b/images/c.gif' });
  assert.deepEqual(generationRecords(r.bytes), []);
  assert.equal(readImageRecord(r.bytes).pageUrl, null);
  assert.equal(await pixels(r.bytes), await pixels(gif));
  assert.deepEqual(imageRecordProblems({ rel: 'members/a/posts/b/images/c.gif', bytes: r.bytes, changed: true }), []);
});

test('our own record is not a generation record, even on an article whose address names a generator', async () => {
  // Found on the first run over the repository: the page address of "image editing with Midjourney and Nano Banana"
  // made every rebuilt image in that article read as a Midjourney record.
  const png = bytesOf(await base().png().toBuffer());
  const rel = 'members/atwellpub/posts/image-editing-with-midjourney-and-nano-banana/images/ducks.webp';
  const r = prepareImageForCommit(png, { path: rel, source: 'https://www.midjourney.com/jobs/1' });
  assert.match(readImageRecord(r.bytes).pageUrl, /midjourney/);
  assert.deepEqual(generationRecords(r.bytes), []);
  // A credit is ours too, but a credit that says a generator made the image is exactly the record the rule forbids.
  const said = prepareImageForCommit(png, { path: rel, credit: 'Made with Midjourney' });
  assert.deepEqual(generationRecords(said.bytes), ['Midjourney']);
});

test('the rebuild is idempotent and keeps a credit already in the image unless a new one is given', async () => {
  const src = bytesOf(await base().webp().toBuffer());
  const first = prepareImageForCommit(src, { path: POST, credit: 'Photo by Jane Doe on Pexels', source: 'https://www.pexels.com/photo/1/' });
  const again = prepareImageForCommit(first.bytes, { path: POST });
  assert.equal(again.changed, false, 'a second pass with nothing new changes nothing');
  const moved = prepareImageForCommit(first.bytes, { path: 'members/gbtilabs/posts/renamed/images/osiris-crew.webp' });
  assert.deepEqual(readImageRecord(moved.bytes), { pageUrl: `${SITE_URL}/articles/renamed/`, credit: 'Photo by Jane Doe on Pexels', source: 'https://www.pexels.com/photo/1/' });
  const recredited = prepareImageForCommit(first.bytes, { path: POST, credit: 'Photo by John Roe on Pexels', source: 'https://www.pexels.com/photo/2/' });
  assert.equal(readImageRecord(recredited.bytes).credit, 'Photo by John Roe on Pexels');
  assert.equal(readImageRecord(buildXmpRoundTrip('A "quoted" <credit> & more')).credit, 'A "quoted" <credit> & more');
});
function buildXmpRoundTrip(credit) {
  const webp = rebuildImage(bytesOf(Buffer.from('UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=', 'base64')), { xmp: buildImageXmp({ pageUrl: SITE_URL, credit }) });
  return webp;
}

test('credits: an https source, one line of at most 200 characters', () => {
  assert.deepEqual(imageCreditOf({}), { ok: true, credit: null, source: null });
  assert.deepEqual(imageCreditOf({ credit: ' Photo by Jane ', source: 'https://www.pexels.com/photo/1/' }), { ok: true, credit: 'Photo by Jane', source: 'https://www.pexels.com/photo/1/' });
  for (const bad of [{ source: 'http://example.com/a' }, { source: 'javascript:alert(1)' }, { source: 'not a url' },
    { credit: 'two\nlines' }, { credit: 'x'.repeat(201) }, { source: `https://e.com/${'a'.repeat(500)}` }]) {
    assert.equal(imageCreditOf(bad).ok, false, JSON.stringify(bad));
  }
});

test('an image the record would push over 1 MB is stripped without one, and the check allows that', () => {
  const size = IMAGE_MAX_BYTES - 300;
  const b = new Uint8Array(size);
  b.set([...Buffer.from('RIFF')]);
  new DataView(b.buffer).setUint32(4, size - 8, true);
  b.set([...Buffer.from('WEBPVP8L')], 8);
  new DataView(b.buffer).setUint32(16, size - 20, true);
  b.set([0x2f, 99, 0xc0, 0x18, 0x00], 20); // a lossless header for a 100x100 canvas
  assert.ok(readContainers(b), 'the fixture walks');
  const r = prepareImageForCommit(b, { path: POST });
  assert.equal(r.ok, true);
  assert.equal(r.pointer, false);
  assert.ok(r.bytes.length <= IMAGE_MAX_BYTES);
  assert.equal(tooCloseToCapForRecord(r.bytes.length), true);
  assert.deepEqual(imageRecordProblems({ rel: POST, bytes: r.bytes, changed: true }), []);
});

test('check-media: a generation record fails anywhere; a missing or wrong record, or stray metadata, fails a changed file', async () => {
  const clean = bytesOf(await base().webp().toBuffer());
  const dirty = bytesOf(withWebpChunk(Buffer.from(clean), 'C2PA', Buffer.from('c2pa', 'latin1')));
  assert.match(imageRecordProblems({ rel: POST, bytes: dirty, changed: false }).join(' '), /C2PA provenance record.*images:metadata/);
  assert.deepEqual(imageRecordProblems({ rel: POST, bytes: clean, changed: false }), [], 'an untouched file needs no record');
  assert.match(imageRecordProblems({ rel: POST, bytes: clean, changed: true }).join(' '), /no record of the page it is published on/);
  const recorded = prepareImageForCommit(clean, { path: POST }).bytes;
  assert.deepEqual(imageRecordProblems({ rel: POST, bytes: recorded, changed: true }), []);
  assert.match(imageRecordProblems({ rel: 'members/gbtilabs/posts/other/images/osiris-crew.webp', bytes: recorded, changed: true }).join(' '), /says it is published at .* but it is at/);
  const exif = bytesOf(await base().webp().withExif({ IFD0: { Make: 'Canon', Model: 'EOS' } }).toBuffer());
  const strayed = prepareImageForCommit(exif, { path: POST }).bytes;
  assert.deepEqual(imageRecordProblems({ rel: POST, bytes: strayed, changed: true }), [], 'the rebuild removes camera EXIF');
  assert.match(imageRecordProblems({ rel: POST, bytes: exif, changed: true }).join(' '), /carries metadata besides its record \(EXIF\)/);
  assert.match(imageRecordProblems({ rel: POST, bytes: new Uint8Array(40), changed: false }).join(' '), /is not a png, jpeg, webp or gif/);
  assert.equal(isRecordCheckedImage('public/extension/icons/i.png'), false);
  assert.equal(isRecordCheckedImage('public/brand/logo.png'), true);
});

test('the Worker form: an image entry is rebuilt and loses its credit fields; anything else passes through untouched', async () => {
  const src = await base().jpeg().withExif({ IFD0: { Software: 'Midjourney' } }).toBuffer();
  const { entry } = prepareImageEntry({ path: POST.replace('.webp', '.jpg'), contentBase64: src.toString('base64'), credit: 'Photo by Jane', source: 'https://e.com/a' });
  assert.deepEqual(Object.keys(entry).sort(), ['contentBase64', 'path']);
  const out = bytesOf(Buffer.from(entry.contentBase64, 'base64'));
  assert.deepEqual(generationRecords(out), []);
  assert.equal(readImageRecord(out).credit, 'Photo by Jane');
  const audio = { path: 'members/a/posts/b/audio/c.mp3', contentBase64: 'SUQz' };
  assert.equal(prepareImageEntry(audio).entry, audio);
  // A bad credit never stops the strip: validateHostedRequest refuses it first, and this is the backstop.
  const bad = prepareImageEntry({ path: POST.replace('.webp', '.jpg'), contentBase64: src.toString('base64'), source: 'http://insecure' });
  assert.deepEqual(generationRecords(bytesOf(Buffer.from(bad.entry.contentBase64, 'base64'))), []);
  assert.match(imageEntryProblem({ path: POST, contentBase64: src.toString('base64'), source: 'http://insecure' }), /the image osiris-crew\.webp: .*https/);
  const broken = Buffer.concat([await base().png().toBuffer(), Buffer.from([1, 2, 3])]);
  assert.equal(imageEntryProblem({ path: 'members/a/posts/b/images/c.png', contentBase64: broken.subarray(0, 50).toString('base64') }),
    'the image c.png could not be read block by block; export it again (webp is safest)');
});
