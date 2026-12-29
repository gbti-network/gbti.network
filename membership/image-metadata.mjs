// sow-517: no image we publish may say it came from an image generator, and every image says where it is published.
//
// Owner, 2026-12-28: "we should not have any image gen meta in ANY of our articles ... Image meta should be rebuilt for
// each article and point back to the article or the network when possible and leave credits if downloaded/sourced from
// other locations." What breaks without this: the build copies an article's full-size original unprocessed and uses it
// as the share image, so a generator's C2PA record rode along with every share of the T1 settlement article, and the
// same bytes were served from the public repo and jsDelivr (stripped by hand in 73994b25).
//
// This module decides WHAT an image's metadata is; membership/image-containers.mjs knows how each format stores it.
// Every write path runs prepareImageForCommit: the Worker's commit step (agent publishes, listings, admin writes), the
// share-covers workflow and `npm run images:metadata`. scripts/check-media.mjs refuses a committed image that still
// carries a generation record. Pure and node-free, so the Worker, the scripts and the tests share it.

import { readContainers, rebuildImage, imageKind, tiffStrings, orientationTiff } from './image-containers.mjs';

export const SITE_URL = 'https://gbti.network';
export const PUBLISHER = 'GBTI Network';
/** The per-image cap the publish path and check-media enforce. A record never pushes an image over it. */
export const IMAGE_MAX_BYTES = 1_048_576;
export const CREDIT_MAX = 200;
export const SOURCE_MAX = 500;

// ---- where an image is published ---------------------------------------------------------------------------------

const ITEM_ROUTE = { posts: 'articles', projects: 'projects', products: 'projects', prompts: 'prompts' };
const SEG = '[a-z0-9][a-z0-9-]*';
const ITEM_IMAGE_RE = new RegExp(`^members/(${SEG})/(posts|projects|products|prompts)/(${SEG})/images/[^/]+$`);
const SHARE_IMAGE_RE = new RegExp(`^members/(${SEG})/shares/images/(${SEG})-[0-9a-f]{8}\\.webp$`);
const PROFILE_IMAGE_RE = new RegExp(`^members/(${SEG})/images/[^/]+$`);

/**
 * The page an image in the repository is published on: an article, project or prompt image points at its item (the
 * folder name is the item's slug, which validate-content holds true for every item), a share cover at its share page,
 * a profile image at the profile, and anything else at the network itself.
 */
export function pageUrlForImagePath(repoPath) {
  const p = String(repoPath ?? '').replace(/^\/+/, '');
  let m = ITEM_IMAGE_RE.exec(p);
  if (m) return `${SITE_URL}/${ITEM_ROUTE[m[2]]}/${m[3]}/`;
  m = SHARE_IMAGE_RE.exec(p);
  if (m) return `${SITE_URL}/shares/${m[1]}/${m[2]}/`;
  m = PROFILE_IMAGE_RE.exec(p);
  if (m) return `${SITE_URL}/members/${m[1]}/`;
  return `${SITE_URL}/`;
}

// Images another rule holds to no metadata at all. A call-to-action card image is refused if it carries any XMP
// (membership/cta-image.mjs, sow-337: served as committed, so it must carry nothing), so it is stripped and gets no
// record. Relaxing that rule to admit our record would give the cards one too.
const BARE_RE = [/^house\/images\/ctas\/[^/]+$/];
/** True for an image path that must carry no metadata at all, our record included. */
export const isBareImagePath = (p) => BARE_RE.some((re) => re.test(String(p ?? '').replace(/^\/+/, '')));

/** True for a path whose extension is one of the raster formats this module rewrites. */
export const isRewritableImagePath = (p) => /\.(png|jpe?g|webp|gif)$/i.test(String(p ?? ''));

// ---- credits ---------------------------------------------------------------------------------------------------

const CONTROL_RE = /[\u0000-\u001f\u007f]/;

/**
 * An image's credit fields, validated: `{ ok: true, credit, source }` (either may be null) or `{ ok: false, message }`.
 * `credit` is the credit line a reader would print ("Photo by Jane Doe on Pexels"); `source` is the https page the
 * image was downloaded from. Both are optional: an image the author made needs neither.
 */
export function imageCreditOf({ credit, source } = {}) {
  const c = credit == null ? '' : String(credit).trim();
  const s = source == null ? '' : String(source).trim();
  if (c.length > CREDIT_MAX) return { ok: false, message: `an image credit is at most ${CREDIT_MAX} characters` };
  if (CONTROL_RE.test(c)) return { ok: false, message: 'an image credit is one line of plain text' };
  if (s) {
    if (s.length > SOURCE_MAX) return { ok: false, message: `an image source is at most ${SOURCE_MAX} characters` };
    let u = null;
    try { u = new URL(s); } catch { u = null; }
    if (!u || u.protocol !== 'https:' || CONTROL_RE.test(s)) return { ok: false, message: 'an image source must be an https:// address' };
  }
  return { ok: true, credit: c || null, source: s || null };
}

// ---- the record we write -----------------------------------------------------------------------------------------

const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The XMP packet for one image: where it is published (dc:source), the publisher, and a credit line and source when
 * the image came from elsewhere (photoshop:Credit and photoshop:Source, the IPTC "Credit Line" and "Source" fields
 * image search engines read). Nothing about how the image was made.
 */
export function buildImageXmp({ pageUrl, credit = null, source = null } = {}) {
  const attrs = [
    'xmlns:dc="http://purl.org/dc/elements/1.1/"',
    'xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/"',
  ];
  if (credit) attrs.push(`photoshop:Credit="${xmlEsc(credit)}"`);
  if (source) attrs.push(`photoshop:Source="${xmlEsc(source)}"`);
  return '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>\n'
    + '<x:xmpmeta xmlns:x="adobe:ns:meta/">\n'
    + ' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n'
    + `  <rdf:Description rdf:about="" ${attrs.join(' ')}>\n`
    + `   <dc:source>${xmlEsc(pageUrl)}</dc:source>\n`
    + `   <dc:publisher><rdf:Bag><rdf:li>${xmlEsc(PUBLISHER)}</rdf:li></rdf:Bag></dc:publisher>\n`
    + '  </rdf:Description>\n'
    + ' </rdf:RDF>\n'
    + '</x:xmpmeta>\n'
    + '<?xpacket end="w"?>';
}

const attrOrElement = (xmp, name) => {
  const a = new RegExp(`${name}="([^"]*)"`).exec(xmp);
  if (a) return a[1];
  const e = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xmp);
  return e ? e[1].replace(/<[^>]+>/g, '').trim() : null;
};
const xmlUnesc = (s) => (s == null ? null : String(s).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));

/** The record an image carries now: `{ pageUrl, credit, source }` read from its XMP (each null when absent). */
export function readImageRecord(bytes) {
  const c = readContainers(bytes);
  const xmp = c?.xmp || '';
  return {
    pageUrl: xmlUnesc(attrOrElement(xmp, 'dc:source')),
    credit: xmlUnesc(attrOrElement(xmp, 'photoshop:Credit')),
    source: xmlUnesc(attrOrElement(xmp, 'photoshop:Source')),
  };
}

// ---- what counts as an image-generation record -------------------------------------------------------------------

// Each pattern is matched against METADATA blocks only, never the image data, so a run of compressed pixels that
// happens to spell a name cannot trip it (a scan of whole files flagged "fLUx" inside a PNG's pixel data).
const GENERATOR_RES = [
  [/c2pa|contentauth|jumbf/i, 'a C2PA provenance record'],
  [/trainedAlgorithmicMedia|compositeWithTrainedAlgorithmicMedia|algorithmicMedia|compositeSynthetic/i, 'an AI digital source type'],
  [/\bopen\s?ai\b|dall[\s·.\-_]?e/i, 'OpenAI or DALL-E'],
  [/midjourney/i, 'Midjourney'],
  [/stable[\s_-]?diffusion|\bsdxl\b|comfyui|automatic1111|invokeai|novelai/i, 'a Stable Diffusion tool'],
  [/firefly/i, 'Adobe Firefly'],
  [/\bimagen\b|gemini|nano[\s-]?banana|synthid/i, 'a Google image model'],
  [/\bflux(\.1|[\s-](dev|pro|schnell|kontext))\b|black[\s-]?forest[\s-]?labs/i, 'FLUX'],
  [/ideogram|leonardo\.ai|recraft|\bgrok\b|aurora[\s-]?xai|runway(ml)?\b|\bsora\b|bing image creator|designer\.microsoft/i, 'an image generator'],
];
// PNG text keys that only generators write (A1111 "parameters", ComfyUI "prompt"/"workflow", InvokeAI, NovelAI).
const GENERATOR_PNG_KEYS = new Set(['parameters', 'prompt', 'workflow', 'negative_prompt', 'sd-metadata', 'invokeai_metadata', 'dream', 'comment-novelai']);
const PROVENANCE_LABELS = new Set(['C2PA', 'JUMBF', 'caBX']);
// Blocks we keep because they change how the image looks. Their bytes are binary tables, so they are never searched
// for names (a short name can occur by chance in a colour profile).
const KEPT_LABELS = new Set(['JFIF', 'Adobe', 'ICC', 'MPF']);

/**
 * The generation records an image carries, as short reasons (empty when clean), or null when the file cannot be read
 * as one of the four formats. A record is any C2PA or JUMBF block, an AI digital source type, a generator's name in a
 * metadata block, or a PNG text key only generators write.
 */
export function generationRecords(bytes) {
  const c = readContainers(bytes);
  if (!c) return null;
  const found = new Set();
  for (const b of c.blocks) {
    if (PROVENANCE_LABELS.has(b.label)) found.add('a C2PA provenance record');
    if (KEPT_LABELS.has(b.label)) continue;
    if (b.key && GENERATOR_PNG_KEYS.has(String(b.key).toLowerCase())) found.add(`a generator's "${b.key}" text`);
    // Our own record names the page an image is published on and where it was downloaded from. Those are addresses,
    // not a record of how the image was made, and an article about Midjourney has "midjourney" in its address.
    const text = b.label === 'XMP' ? withoutOurAddresses(b.text) : b.text;
    for (const [re, why] of GENERATOR_RES) if (re.test(text)) found.add(why);
  }
  if (c.exif) {
    for (const v of Object.values(tiffStrings(c.exif))) for (const [re, why] of GENERATOR_RES) if (re.test(v)) found.add(why);
  }
  return [...found];
}

const withoutOurAddresses = (xmp) => String(xmp).replace(/<dc:source>[\s\S]*?<\/dc:source>/g, '').replace(/photoshop:Source="[^"]*"/g, '');

const sameBytes = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * The metadata blocks an image carries besides the ones we keep (colour, an orientation-only EXIF) and our own record,
 * as labels. Empty for a file prepareImageForCommit wrote; null when the file cannot be read.
 */
export function strayMetadata(bytes) {
  const c = readContainers(bytes);
  if (!c) return null;
  const ours = Boolean(readImageRecord(bytes).pageUrl);
  const orientationOnly = c.exif && c.orientation && sameBytes(c.exif, orientationTiff(c.orientation));
  return c.blocks.map((b) => b.label).filter((l) => !KEPT_LABELS.has(l) && !(l === 'XMP' && ours) && !(l === 'EXIF' && orientationOnly));
}

// ---- the one call every write path makes -------------------------------------------------------------------------

/**
 * An image rebuilt for commit: every metadata block removed (colour profiles, orientation and animation kept, pixels
 * copied byte for byte), then a record of where it is published and its credit written in. Returns `{ ok: true, bytes,
 * changed, record, pointer }` or `{ ok: false, reason }` when the file is not a readable png, jpeg, webp or gif.
 *
 * `pointer` is false only when writing the record would push the image over the 1 MB cap; the image is then stripped
 * without one, which check-media accepts for an image that close to the cap.
 */
export function prepareImageForCommit(bytes, { path, pageUrl = null, credit = null, source = null } = {}) {
  if (!(bytes instanceof Uint8Array)) return { ok: false, reason: 'not bytes' };
  if (!imageKind(bytes)) return { ok: false, reason: 'not a png, jpeg, webp or gif image' };
  const cr = imageCreditOf({ credit, source });
  if (!cr.ok) return { ok: false, reason: cr.message };
  if (isBareImagePath(path)) {
    // Already bare: committed exactly as sent, so a card image that passed its own check is not touched.
    const gen = generationRecords(bytes);
    const stray = strayMetadata(bytes);
    if (gen && stray && !gen.length && !stray.length && !readContainers(bytes).xmp) return { ok: true, bytes, changed: false, record: null, pointer: false };
    const bare = rebuildImage(bytes, { xmp: null });
    if (!bare) return { ok: false, reason: 'the image could not be read block by block' };
    const changed = bare.length !== bytes.length || bare.some((v, i) => v !== bytes[i]);
    return { ok: true, bytes: bare, changed, record: null, pointer: false };
  }
  // A credit already in the image is kept unless a new one is given: an image moved with a renamed item, or rebuilt by
  // the backfill a second time, must not lose the credit it carries.
  const had = (credit == null || source == null) ? readImageRecord(bytes) : null;
  const record = {
    pageUrl: pageUrl || pageUrlForImagePath(path),
    credit: credit == null ? (had?.credit || null) : cr.credit,
    source: source == null ? (had?.source || null) : cr.source,
  };
  let out = rebuildImage(bytes, { xmp: buildImageXmp(record) });
  let pointer = true;
  if (out && out.length > IMAGE_MAX_BYTES && bytes.length <= IMAGE_MAX_BYTES) {
    out = rebuildImage(bytes, { xmp: null });
    pointer = false;
  }
  if (!out) return { ok: false, reason: 'the image could not be read block by block' };
  const changed = out.length !== bytes.length || out.some((v, i) => v !== bytes[i]);
  return { ok: true, bytes: out, changed, record, pointer };
}

/** True when an image is within the room a record needs of the 1 MB cap, so a missing pointer is expected. */
export const tooCloseToCapForRecord = (size) => Number(size) > IMAGE_MAX_BYTES - 4096;

// ---- base64 helpers for the Worker, which carries images as base64 -----------------------------------------------

export function base64ToBytes(b64) {
  try {
    const bin = atob(String(b64 ?? '').replace(/\s+/g, ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch { return null; }
}

export function bytesToBase64(bytes) {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  return btoa(bin);
}

/**
 * The Worker's form: a `{ path, contentBase64, credit?, source? }` file entry with its image rebuilt, or the entry
 * unchanged when it is not an image (a recording, a text file). A rebuild failure keeps the original bytes and says
 * so in `problem`, because refusing a publish over a block the reader does not understand would block an author over
 * a file check-media has the final word on.
 */
export function prepareImageEntry(entry) {
  if (!entry || typeof entry.contentBase64 !== 'string' || !isRewritableImagePath(entry.path)) return { entry, problem: null };
  const bytes = base64ToBytes(entry.contentBase64);
  if (!bytes) return { entry, problem: 'not base64' };
  // validateHostedRequest refuses a bad credit before anything is written; this is the backstop, and a bad credit never
  // stops the strip, because the strip is the part the rule is about.
  const cr = imageCreditOf({ credit: entry.credit, source: entry.source });
  const r = prepareImageForCommit(bytes, { path: entry.path, credit: cr.ok ? entry.credit : null, source: cr.ok ? entry.source : null });
  const { credit, source, ...rest } = entry;
  if (!r.ok) return { entry: rest, problem: r.reason };
  return { entry: { ...rest, contentBase64: r.changed ? bytesToBase64(r.bytes) : entry.contentBase64 }, problem: null };
}

/**
 * Why a publish must refuse one image entry, or null. A credit or source that is not valid, or an image in one of the
 * four formats that cannot be read block by block (which would leave whatever it carries in place), refuses with copy
 * that names the image. Bytes that are not an image at all are left to the existing checks.
 */
export function imageEntryProblem(entry) {
  const name = String(entry?.path ?? '').split('/').pop();
  if (entry?.credit !== undefined || entry?.source !== undefined) {
    const cr = imageCreditOf({ credit: entry.credit, source: entry.source });
    if (!cr.ok) return `the image ${name}: ${cr.message}`;
  }
  if (isRewritableImagePath(entry?.path)) {
    const bytes = base64ToBytes(entry.contentBase64);
    if (bytes && imageKind(bytes) && !readContainers(bytes)) return `the image ${name} could not be read block by block; export it again (webp is safest)`;
  }
  return null;
}
