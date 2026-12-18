// sow-511 (owner, 2026-12-17): "make sure all publishing goes from draft -> preview -> review -> acceptance + publishing
// with all conditions filled". This module is the one statement of those conditions and of the version an author
// accepts. It is node-free on purpose: the signup Worker imports it (it already bundles content-ops.mjs), so the agent
// tools, the preview page and the server all judge a draft by the same rules.
//
// The conditions, every one required before a draft can be accepted (and so before it can publish):
//   valid         the fields validate and every component block is well formed
//   images        every image the item refers to is attached (staged, or already on the site) and passes its rules
//   basics        a summary, at least one category, and a cover or featured image, on every item
//   house-writing for the network's own content only: no long dashes and no curly quotes outside code
//
// The version is a fingerprint of exactly what would publish. An acceptance records one; any change to the draft gives
// a different version, so the acceptance no longer matches and the author is asked again.

import { buildContentFile, parseContentFile, NETWORK_CONTENT_OWNER } from './content-ops.mjs';
import { checkComponentBlocks } from './content-blocks.mjs';
import { checkImage } from './image-requirements.mjs';
import { imageInfo } from './image-dims.mjs';
import { splitMemberMarkdown, MEMBER_MARKER } from './member-content.mjs';
import { stripTrackingParamsInText } from './url-normalize.mjs';
import { referencedImages, bodyImageRefs, IMAGE_FIELD_KEYS } from '../../src/lib/workbench-client-core.mjs';

/** The types that go through review (sow-511 scope: articles, projects, prompts). `product` is the old name of a project. */
export const REVIEWED_TYPES = Object.freeze(['post', 'project', 'product', 'prompt']);
export const isReviewedType = (type) => REVIEWED_TYPES.includes(String(type ?? ''));
/** One name per reviewed type, used in acceptance keys and links. */
export const reviewType = (type) => (type === 'product' ? 'project' : String(type ?? ''));

/** Where each type keeps its summary and its picture. Prompts gain a required picture through this rule (owner). */
export const LISTING_BASICS = Object.freeze({
  post: { summary: 'excerpt', summaryLabel: 'an excerpt', image: 'coverImage', imageLabel: 'a cover image' },
  project: { summary: 'shortDescription', summaryLabel: 'a short description', image: 'featuredImage', imageLabel: 'a featured image' },
  prompt: { summary: 'shortDescription', summaryLabel: 'a short description', image: 'image', imageLabel: 'an image' },
});

const LONG_DASH_RE = /[–—]/;
const CURLY_QUOTE_RE = /[‘’“”]/;

/** Text with fenced code blocks and inline code removed, so the house check never flags an example of code. */
export function proseOnly(markdown) {
  return String(markdown ?? '')
    .replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, ' ')
    .replace(/`[^`\n]*`/g, ' ');
}

/** Up to `max` short snippets around each match of `re` in `text`, for a message a person can act on. */
function snippets(text, re, max = 3) {
  const out = [];
  const global = new RegExp(re.source, 'g');
  for (const m of String(text).matchAll(global)) {
    const at = m.index ?? 0;
    out.push(`"${String(text).slice(Math.max(0, at - 24), at + 24).replace(/\s+/g, ' ').trim()}"`);
    if (out.length >= max) break;
  }
  return out;
}

/** True when the item belongs to the network's own folder, the only content the house writing rules cover. */
export const isNetworkFolder = (folder) => String(folder ?? '').toLowerCase() === NETWORK_CONTENT_OWNER;

/**
 * Every condition for one draft, in a fixed order: `[{ id, label, ok, detail }]`.
 *
 * @param {object} p
 * @param {string} p.type          the draft's type (post, project or product, prompt)
 * @param {object} p.frontmatter   the draft's fields
 * @param {string} p.body          the draft's markdown body
 * @param {string} [p.authorNote]  the from-the-author note, when there is one
 * @param {string} p.folder        the member folder the item publishes into (gbtilabs for the network's content)
 * @param {Array}  [p.stagedImages] `[{ name, bytes }]`, bytes a Uint8Array, the images attached to this draft
 * @param {Set|null} [p.siteImages] names already in the item's images folder on the site, or null when unknown
 */
export function publishConditions({ type, frontmatter, body, authorNote, folder, stagedImages = [], siteImages = null } = {}) {
  const fm = frontmatter && typeof frontmatter === 'object' ? frontmatter : {};
  const text = String(body ?? '');
  const out = [];

  // 1. Valid: the same builder the publish uses, then the component blocks.
  const problems = [];
  try {
    buildContentFile({ type, username: folder, input: { ...fm, status: 'published' }, body: text, scope: isNetworkFolder(folder) ? 'house' : 'member' });
  } catch (err) {
    problems.push(String(err?.message || err));
  }
  for (const w of checkComponentBlocks(text)) problems.push(`line ${w.line} (${w.block} block): ${w.message}`);
  out.push({ id: 'valid', label: 'Fields and blocks are valid', ok: problems.length === 0, detail: problems.length ? problems.join(' ') : 'Everything validates.' });

  // 2. Images: every image the item refers to is attached here or already on the site, and passes its rules.
  const staged = new Map((Array.isArray(stagedImages) ? stagedImages : []).map((i) => [i.name, i]));
  // A field may name its picture `images/x` as well as `./images/x` (both build); the shared helper reads only the second.
  const fmRefs = { ...fm };
  for (const k of IMAGE_FIELD_KEYS) if (typeof fmRefs[k] === 'string' && /^images\//.test(fmRefs[k].trim())) fmRefs[k] = `./${fmRefs[k].trim()}`;
  const refs = [...referencedImages(fmRefs), ...bodyImageRefs(text).map((r) => ({ field: 'body', name: r.name }))];
  const seen = new Set();
  const imageProblems = [];
  for (const ref of refs) {
    if (seen.has(ref.name)) continue;
    seen.add(ref.name);
    const img = staged.get(ref.name);
    if (img) {
      const bytes = img.bytes instanceof Uint8Array ? img.bytes : new Uint8Array(0);
      const r = checkImage({ type: reviewType(type), field: ref.field === 'body' ? null : ref.field, name: ref.name, bytes: bytes.length, info: imageInfo(bytes) });
      imageProblems.push(...r.errors, ...r.publishErrors);
    } else if (siteImages instanceof Set) {
      if (!siteImages.has(ref.name)) imageProblems.push(`${ref.name} is not attached: send it with the draft.`);
    } else {
      imageProblems.push(`${ref.name} could not be confirmed on the site right now; try again in a minute.`);
    }
  }
  out.push({ id: 'images', label: 'Images are attached and sized', ok: imageProblems.length === 0, detail: imageProblems.length ? imageProblems.join(' ') : (seen.size ? `All ${seen.size} images are in place.` : 'The item uses no images of its own.') });

  // 3. Listing basics, on every item (owner): summary, category, picture.
  const basics = LISTING_BASICS[reviewType(type)];
  if (basics) {
    const missing = [];
    if (!String(fm[basics.summary] ?? '').trim()) missing.push(basics.summaryLabel);
    if (!Array.isArray(fm.categories) || fm.categories.length === 0) missing.push('a category');
    if (!String(fm[basics.image] ?? '').trim()) missing.push(basics.imageLabel);
    out.push({ id: 'basics', label: 'Summary, category and picture are set', ok: missing.length === 0, detail: missing.length ? `Add ${missing.join(', ')}.` : 'All three are set.' });
  }

  // 4. House writing rules, for the network's own content only.
  if (isNetworkFolder(folder)) {
    const fields = [fm.title, fm.excerpt, fm.shortDescription].filter((v) => typeof v === 'string').join('\n');
    const prose = `${fields}\n${proseOnly(text)}\n${String(authorNote ?? '')}`;
    const found = [];
    if (LONG_DASH_RE.test(prose)) found.push(`a long dash (${snippets(prose, LONG_DASH_RE).join(', ')})`);
    if (CURLY_QUOTE_RE.test(prose)) found.push(`curly quotes (${snippets(prose, CURLY_QUOTE_RE).join(', ')})`);
    out.push({ id: 'house-writing', label: 'House writing rules', ok: found.length === 0, detail: found.length ? `Rewrite to remove ${found.join(' and ')}. Use straight quotes, and commas, colons or full stops instead of long dashes.` : 'No long dashes or curly quotes.' });
  }
  return out;
}

/** True when every condition holds. */
export const conditionsMet = (conditions) => Array.isArray(conditions) && conditions.length > 0 && conditions.every((c) => c?.ok === true);

// ---- the version an author accepts ----------------------------------------------------------------------------

/** JSON with object keys sorted at every level, so two equal values always serialize the same way. */
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).filter((k) => value[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

const te = new TextEncoder();
/** Lowercase hex SHA-256 of a string or bytes (Web Crypto, present in the Worker and in Node). */
export async function sha256Hex(input) {
  const data = typeof input === 'string' ? te.encode(input) : input;
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const imageList = (images) => (Array.isArray(images) ? images : [])
  .map((i) => [String(i.name), String(i.sha)])
  .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

/**
 * The version of a draft saved privately: its fields, text, note and skill file, and the bytes of every image attached
 * to it (`images`: `[{ name, sha }]`, sha the SHA-256 of the bytes). The first 16 hex of a SHA-256.
 */
export async function draftVersion({ type, slug, pendingSlug, frontmatter, body, authorNote, skillFile, images } = {}) {
  const doc = {
    store: 'kv', type: reviewType(type), slug: String(slug ?? ''), pendingSlug: pendingSlug ?? null,
    frontmatter: frontmatter ?? {}, body: String(body ?? ''),
    authorNote: typeof authorNote === 'string' ? authorNote : null,
    skillFile: typeof skillFile === 'string' ? skillFile : null,
    images: imageList(images),
  };
  return (await sha256Hex(canonicalJson(doc))).slice(0, 16);
}

/**
 * The version of a draft committed to the site (status: draft): its file with the status left out, so publishing it
 * (which changes only the status) keeps the version, and every file in its images folder (`[{ name, sha }]`, sha the
 * git blob sha the site reports).
 */
export async function repoVersion({ markdown, images } = {}) {
  const { frontmatter, body } = parseContentFile(String(markdown ?? ''));
  const { status: _ignored, ...rest } = frontmatter ?? {};
  const doc = { store: 'repo', frontmatter: rest, body: String(body ?? ''), images: imageList(images) };
  return (await sha256Hex(canonicalJson(doc))).slice(0, 16);
}

// ---- is the published file the accepted draft? ----------------------------------------------------------------

/** Fields the publish itself sets or carries over, which an accepted draft does not decide. */
export const DERIVED_KEYS = Object.freeze(['status', 'publishedAt', 'updatedAt', 'redirectFrom', 'encryptedBody', 'encryptedSkill']);
/** Fields a publish keeps from the live item when the draft does not set them (client/src/operations-publish.mjs). */
export const INHERITED_KEYS = Object.freeze(['visibility', 'publicStub', 'kind']);

const norm = (s) => String(s ?? '').replace(/\r\n/g, '\n').trim();

/** The public and members-only parts a publish writes for this body, mirroring planMemberFiles. */
export function publicAndMemberParts(visibility, body) {
  const text = String(body ?? '');
  if (visibility === 'members') {
    const split = splitMemberMarkdown(text);
    if (split.memberPart) return { publicPart: split.publicPart, memberPart: split.memberPart };
    const member = text.replace(MEMBER_MARKER, '').trim();
    return member ? { publicPart: '', memberPart: member } : { publicPart: text, memberPart: null };
  }
  const split = splitMemberMarkdown(text);
  if (split.memberPart == null) return { publicPart: text, memberPart: null };
  return split.memberPart ? { publicPart: split.publicPart, memberPart: split.memberPart } : { publicPart: split.publicPart, memberPart: null };
}

/**
 * Compare the article file a publish sends with the accepted draft record. Returns `{ ok: true }` or
 * `{ ok: false, problem }`. `committedMember` is the decrypted members-only part the publish sends, or null.
 */
export function matchesAcceptedDraft({ record, folder, committedPath, committedMarkdown, committedMember = null } = {}) {
  let built;
  try {
    built = buildContentFile({
      type: record?.type, username: folder, input: { ...(record?.frontmatter ?? {}), status: 'published' },
      body: String(record?.body ?? ''), scope: isNetworkFolder(folder) ? 'house' : 'member',
    });
  } catch (err) {
    return { ok: false, problem: `the accepted draft no longer validates (${String(err?.message || err)})` };
  }
  if (committedPath && built.path !== committedPath) return { ok: false, problem: `it writes ${committedPath}, but the accepted draft publishes to ${built.path}` };
  const expected = parseContentFile(built.markdown);
  const sent = parseContentFile(String(committedMarkdown ?? ''));
  const own = record?.frontmatter ?? {};
  const keys = new Set([...Object.keys(expected.frontmatter ?? {}), ...Object.keys(sent.frontmatter ?? {})]);
  for (const k of keys) {
    if (DERIVED_KEYS.includes(k)) continue;
    if (INHERITED_KEYS.includes(k) && own[k] === undefined) continue;
    if (canonicalJson(expected.frontmatter?.[k]) !== canonicalJson(sent.frontmatter?.[k])) return { ok: false, problem: `its ${k} differs from the accepted draft` };
  }
  // The split follows planMemberFiles: the raw draft body, cut at the marker by the item's audience. A body with no
  // marker and no gating is the built body, exactly as the publish serializes it.
  const visibility = sent.frontmatter?.visibility ?? own.visibility ?? expected.frontmatter?.visibility ?? 'public';
  const raw = String(record?.body ?? '');
  const parts = publicAndMemberParts(visibility, raw);
  const expectedPublic = parts.memberPart == null && !raw.includes(MEMBER_MARKER) ? expected.body : parts.publicPart;
  if (norm(expectedPublic) !== norm(sent.body)) return { ok: false, problem: 'its text differs from the accepted draft' };
  if (norm(parts.memberPart) !== norm(committedMember)) return { ok: false, problem: 'its members-only part differs from the accepted draft' };
  return { ok: true };
}

/** The note a publish would write for this record, in the form its comment file carries it. */
export const expectedAuthorNote = (record) => (typeof record?.authorNote === 'string' ? norm(stripTrackingParamsInText(record.authorNote)) : '');
export const normalizedText = norm;
