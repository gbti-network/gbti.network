// sow-509: images through the agent tools. Before this a member could write a whole project through the MCP but not its
// icon, cover or gallery (Stefano, 2026-12-15: "A member cannot attach images through the MCP"), and publishing is
// becoming MCP-only (sow-508), so this is the only way a member's images can reach the network.
//
// Nothing here is new on the server. The website editor already stages a member's image in the Worker's draft image
// store (POST /membership/draft-image, any signed-in member, keyed by account and item) and carries the bytes into the
// publish as `{ path: <item>/images/<name>, contentBase64 }` entries. This module does the same two halves for the agent:
//   stage:   the `images` argument of add_post / add_product / add_prompt -> the draft image store, read back before the
//            save so a publish in the next Worker invocation never races KV (the prepare_listing lesson, sow-427);
//   publish: every ./images/<name> the item references -> committed already (skip), staged (commit the bytes), or
//            neither (refuse, naming the image). The decision rule is the website's own (src/lib/workbench-client-core.mjs
//            planPublishImageFiles), imported rather than copied, so the two hosts cannot disagree.
import { OperationError } from './operations-core.mjs';
import { SIGNUP_BASE } from './signup-base.mjs';
import { stagePreparedImage, stagedImageReadable } from './member-admin-client.mjs';
import { STAGED_READ_TRIES, STAGED_READ_WAIT_MS } from './operations-admin.mjs';
import { isListingImageName } from '../../membership/prepared-listings-shared.mjs';
import { IMAGE_FIELD_KEYS, IMAGE_LIST_FIELD, referencedImages, bodyImageRefs, planImageRefs, planPublishImageFiles, base64Bytes } from '../../src/lib/workbench-client-core.mjs';
import { imageInfo, base64ToBytes } from './image-dims.mjs';
import { checkImage, IMAGE_FILE_RULES } from './image-requirements.mjs';
import { imageCreditOf } from '../../membership/image-metadata.mjs'; // sow-517
import { imageKind, readContainers } from '../../membership/image-containers.mjs';

const bad = (message) => new OperationError('bad-request', message);
const VIDEO_RE = /\.(mp4|webm|mov|m4v|avi|mkv|mpg|mpeg|ogv)$/i;
const IMAGE_EXT_KIND = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', gif: 'gif', webp: 'webp' };
const VIDEO_ADVICE = 'Video files are never committed: use the embed block in the body, or a project\'s video field, with a YouTube, Vimeo, TikTok or Rumble link.';

/** True for a file name or path that is a video. */
export const isVideoName = (s) => VIDEO_RE.test(String(s ?? '').trim());

/** The draft image store's item token for a type and slug (a product is a project). */
export const imageItem = (type, slug) => `${type === 'product' ? 'project' : type}:${slug}`;

/**
 * One `images[i]` argument, normalized and read: `{ name, dataBase64, bytes, info }`. A `./images/` prefix and a data URL
 * header are accepted. `path` reads a local file through the host (the agent server only); it is preferred, because the
 * local HTTP transport drops a request body over 2,000,000 characters and long inline base64 has broken agent calls.
 */
export function readImageArg(ctx, img, i) {
  const name = String(img?.name ?? '').trim().replace(/^\.\/images\//, '');
  if (isVideoName(name) || isVideoName(img?.path)) throw bad(`images[${i}] (${name || img?.path}) is a video. ${VIDEO_ADVICE}`);
  if (!isListingImageName(name)) {
    throw bad(`images[${i}].name must be a lowercase png, jpg, webp or gif file name (letters, digits, dots, dashes, underscores), as referenced by ./images/<name>.`);
  }
  const hasPath = typeof img?.path === 'string' && img.path.trim() !== '';
  if (hasPath && img?.dataBase64 !== undefined) throw bad(`images[${i}] (${name}) has both dataBase64 and path. Send one.`);
  let dataBase64;
  if (hasPath) {
    if (typeof ctx.readLocalImage !== 'function') throw bad(`Image paths work only in the local agent server. Send ${name} as dataBase64 here.`);
    let got;
    try { got = ctx.readLocalImage(img.path.trim()); } catch (err) { throw bad(`The image ${name} could not be read: ${err?.message || 'unreadable'}.`); }
    const want = IMAGE_EXT_KIND[name.split('.').pop()];
    if (want && got?.kind && got.kind !== want) throw bad(`The image ${name} is named .${name.split('.').pop()} but the file is ${got.kind.toUpperCase()}. Rename it to match.`);
    dataBase64 = got?.dataBase64;
  } else {
    dataBase64 = String(img?.dataBase64 ?? '').replace(/^data:[^,]*;base64,/i, '').replace(/\s+/g, '');
  }
  if (!dataBase64) throw bad(`images[${i}] (${name}) has no dataBase64 or path.`);
  const raw = base64ToBytes(dataBase64);
  if (!raw) throw bad(`images[${i}] (${name}) is not valid base64.`);
  if (raw.length > IMAGE_FILE_RULES.maxBytes) {
    throw bad(`The image ${name} is ${(raw.length / 1_048_576).toFixed(1)} MB; the limit is 1 MB per image. Export it smaller, for example as webp.`);
  }
  // sow-517: publishing rebuilds every image's metadata, which needs the file to read block by block.
  if (imageKind(raw) && !readContainers(raw)) throw bad(`The image ${name} could not be read block by block. Export it again (webp is safest).`);
  const cr = imageCreditOf({ credit: img?.credit, source: img?.source });
  if (!cr.ok) throw bad(`images[${i}] (${name}): ${cr.message}.`);
  return { name, dataBase64, bytes: raw.length, info: imageInfo(raw), ...(cr.credit ? { credit: cr.credit } : {}), ...(cr.source ? { source: cr.source } : {}) };
}

/** Every `images` argument read, or a bad-request. Duplicate names are refused (the second would silently replace the first). */
export function readImagesArg(ctx, images) {
  if (images == null) return [];
  if (!Array.isArray(images)) throw bad('images is a list of { name, path } or { name, dataBase64 }.');
  if (images.length > IMAGE_FILE_RULES.stagedMaxCount) throw bad(`Up to ${IMAGE_FILE_RULES.stagedMaxCount} images at a time.`);
  const out = images.map((img, i) => readImageArg(ctx, img, i));
  const seen = new Set();
  for (const img of out) {
    if (seen.has(img.name)) throw bad(`The image ${img.name} is listed twice. Give each image its own name.`);
    seen.add(img.name);
  }
  return out;
}

/** The field each image name is used in, from the frontmatter and the body: Map<name, field>. A name in a field wins. */
export function fieldsUsingImages(input, body) {
  const out = new Map();
  for (const r of bodyImageRefs(body)) out.set(r.name, 'body');
  for (const r of referencedImages(input ?? {})) out.set(r.name, r.field);
  return out;
}

/**
 * Check read images against the rules for the fields that use them: `{ errors, warnings }` as sentences. An image no
 * field or body line refers to is a warning (it would be staged and never published).
 */
export function checkImagesForItem(type, input, body, images) {
  const used = fieldsUsingImages(input, body);
  const errors = [];
  const publishErrors = [];
  const warnings = [];
  for (const img of images) {
    const field = used.get(img.name);
    if (!field) warnings.push(`${img.name} is not used: refer to it as ./images/${img.name} in a field or the body, or it will not be published.`);
    const r = checkImage({ type, field: field === 'body' ? null : field, name: img.name, bytes: img.bytes, info: img.info });
    errors.push(...r.errors);
    publishErrors.push(...r.publishErrors);
    warnings.push(...r.warnings);
  }
  return { errors, publishErrors, warnings };
}

/** Wait until every staged image reads back (KV is eventually consistent). Refuses, saving nothing, if one never does. */
async function waitUntilReadable(ctx, { token, item, names, fetch }) {
  const sleep = typeof ctx.sleep === 'function' ? ctx.sleep : (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  for (const name of names) {
    let ready = false;
    for (let i = 0; i < STAGED_READ_TRIES && !ready; i++) {
      try { ready = await stagedImageReadable({ token, signupBase: SIGNUP_BASE, item, name, fetch }); } catch (err) {
        throw new OperationError(err?.status === 401 ? 'auth-required' : 'forbidden', `The image ${name} could not be checked: ${err?.message || 'refused'}. Sign in again with the login tool.`);
      }
      if (!ready && i < STAGED_READ_TRIES - 1) await sleep(STAGED_READ_WAIT_MS);
    }
    if (!ready) throw new OperationError('unavailable', `The image ${name} was staged but never became readable, so nothing was saved. Run the tool again.`);
  }
}

/**
 * Stage read images for one item in the member's draft image store, then wait until each reads back. Returns
 * `[{ name, ref, bytes, width?, height? }]` for the reply. The bytes stay staged until a publish commits them.
 */
export async function stageItemImages(ctx, { type, slug, images }) {
  if (!images?.length) return [];
  const token = ctx.store?.get?.('githubToken');
  if (!token) throw new OperationError('auth-required', 'Sign in first with the login tool.');
  const fetch = ctx.fetch ?? globalThis.fetch;
  const item = imageItem(type, slug);
  for (const img of images) {
    try {
      await stagePreparedImage({ token, signupBase: SIGNUP_BASE, item, name: img.name, dataBase64: img.dataBase64, credit: img.credit, source: img.source, fetch });
    } catch (err) {
      const msg = err?.body?.message || err?.message || 'refused';
      throw new OperationError(err?.status === 401 ? 'auth-required' : 'bad-request', `The image ${img.name} could not be staged: ${msg}.`);
    }
  }
  await waitUntilReadable(ctx, { token, item, names: images.map((i) => i.name), fetch });
  return images.map((i) => ({
    name: i.name, ref: `./images/${i.name}`, bytes: i.bytes, ...(i.info ? { width: i.info.width, height: i.info.height } : {}),
    ...(i.credit ? { credit: i.credit } : {}), ...(i.source ? { source: i.source } : {}),
  }));
}

/** A staged image as `{ dataBase64, credit?, source? }`, or null when it is not staged (the normal state once it is committed). */
async function readStagedImage(ctx, { item, name }) {
  const token = ctx.store?.get?.('githubToken');
  const fetch = ctx.fetch ?? globalThis.fetch;
  const q = new URLSearchParams({ name, item });
  try {
    const res = await fetch(`${SIGNUP_BASE.replace(/\/$/, '')}/membership/draft-image?${q}`, { method: 'GET', headers: { Authorization: `Bearer ${token}` } });
    if (res.status !== 200) return null;
    const body = await res.json();
    if (typeof body?.dataBase64 !== 'string' || !body.dataBase64) return null;
    return { dataBase64: body.dataBase64, ...(body.credit ? { credit: body.credit } : {}), ...(body.source ? { source: body.source } : {}) };
  } catch {
    return null;
  }
}

/** Drop staged images after a successful publish. Best-effort: a miss only leaves bytes that expire with the quota. */
export async function clearStagedImages(ctx, staged) {
  const token = ctx.store?.get?.('githubToken');
  const fetch = ctx.fetch ?? globalThis.fetch;
  for (const s of staged ?? []) {
    try {
      await fetch(`${SIGNUP_BASE.replace(/\/$/, '')}/membership/draft-image`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'delete', item: s.item, name: s.name }),
      });
    } catch { /* see above */ }
  }
}

/**
 * The image entries one publish carries, and the staged keys to clear after it succeeds. For each image the item uses
 * (frontmatter fields, the gallery and the body): staged bytes are committed into the item's own images/ folder; an
 * image already committed there is skipped; anything else refuses the publish, naming the image. On a rename the
 * frontmatter images move with the item (sow-183), exactly as on the website.
 *
 * `repo` needs `fileExists(path)` and `getFileBase64(path)` (client/src/github-repo.mjs).
 */
export async function imageFilesForPublish(ctx, repo, { type, built, body, origin = null, renaming = false }) {
  const imagesDir = `${built.path.replace(/\/[^/]*$/, '')}/images`;
  const oldImagesDir = renaming && origin ? `${origin.oldPath.replace(/\/[^/]*$/, '')}/images` : null;
  const items = [imageItem(type, built.slug)];
  if (origin?.oldSlug && origin.oldSlug !== built.slug) items.push(imageItem(type, origin.oldSlug));
  const refs = planImageRefs(referencedImages(built.frontmatter ?? {}), bodyImageRefs(body));
  const results = await Promise.all(refs.map(async (ref) => {
    const commitPath = `${imagesDir}/${ref.name}`;
    const oldPath = ref.move && oldImagesDir ? `${oldImagesDir}/${ref.name}` : null;
    const oldBase64 = oldPath && oldPath !== commitPath && typeof repo.getFileBase64 === 'function' ? await repo.getFileBase64(oldPath).catch(() => null) : null;
    let stagedItem = null;
    let credits = null;
    const plan = await planPublishImageFiles({ name: ref.name, commitPath, oldPath, oldBase64 }, {
      fromStore: async (r) => {
        for (const item of items) {
          const got = await readStagedImage(ctx, { item, name: r.name });
          if (got) {
            stagedItem = item;
            credits = { ...(got.credit ? { credit: got.credit } : {}), ...(got.source ? { source: got.source } : {}) };
            return got.dataBase64;
          }
        }
        return null;
      },
      onMain: async (r) => (typeof repo.fileExists === 'function'
        ? repo.fileExists(r.commitPath).catch(() => false)
        : (await repo.getFileContent(r.commitPath).catch(() => null)) != null),
    });
    // sow-517: a staged image's credit travels on its file entry; the Worker writes it into the image's metadata.
    if (plan.action === 'commit' && credits && Object.keys(credits).length) {
      plan.files = plan.files.map((f) => (f.path === commitPath && typeof f.contentBase64 === 'string' ? { ...f, ...credits } : f));
    }
    return { ref, plan, stagedItem };
  }));
  const files = [];
  const staged = [];
  const refusals = [];
  for (const { ref, plan, stagedItem } of results) {
    if (plan.action === 'refuse') { refusals.push(ref.name); continue; }
    files.push(...plan.files);
    if (plan.action === 'commit' && stagedItem) for (const item of items) staged.push({ item, name: ref.name });
  }
  if (refusals.length) {
    throw bad(`${refusals.length === 1 ? 'This image is' : 'These images are'} neither staged nor already published: ${refusals.join(', ')}. `
      + `Send ${refusals.length === 1 ? 'it' : 'them'} in the images argument of the add tool (as { name, path } or { name, dataBase64 }), then publish again.`);
  }
  const total = files.reduce((n, f) => n + (f.contentBase64 ? base64Bytes(f.contentBase64) : 0), 0);
  if (total > IMAGE_FILE_RULES.perPublishBytes) {
    throw bad(`This publish carries ${(total / 1_048_576).toFixed(1)} MB of new images; one publish can carry 4 MB. Publish with fewer new images, then add the rest in a second publish.`);
  }
  return { files, staged };
}

/** The image fields a type's frontmatter can hold, for messages. */
export const IMAGE_FIELDS = Object.freeze([...IMAGE_FIELD_KEYS, IMAGE_LIST_FIELD]);
export { VIDEO_ADVICE };
