// sow-427: the FILES a prepared-listing claim commits, built from the stored record and nothing else. Pure and
// node-free, so the Worker's claim route, the save-time size check and the tests all build the same set.
//
// ONE PULL REQUEST, UP TO FOUR KINDS OF FILE, and each one is load-bearing:
//   - the project, published and public under the claimant's folder, byte for byte what the superadmin prepared
//     apart from what the claim itself decides (author, status, visibility, the claim date);
//   - the claimant's own author note, in the SAME pull request, because the post-publish remediation job drafts a
//     published project without its note within minutes (trap 3, measured on SurfacedBy, 2026-09-28);
//   - a skill's own SKILL.md beside its index.md, exactly as stored: the content check drafts a published skill that has
//     none, and its page would have no install box (sow-510);
//   - a basic profile when the member has none (owner decision 7), so the byline links to a real page.
// Plus the project's images, co-located at `projects/<slug>/images/<name>`, which is where the Astro build resolves
// `./images/<name>` from the project's index.md.
//
// THE FOLDER IS NEVER THE LOGIN. It is the members-index entry for the verified account number (sow-428: a GBTI
// name can differ from the GitHub login), and the caller resolves it; this module only checks its shape.
//
// No logging anywhere in this module: the note is someone's own words and the title is about them.

import { buildContentFile, buildCommentFile, ContentValidationError } from '../client/src/content-ops.mjs';
import { skillPathFor } from '../client/src/skill-file.mjs';
import { validateHostedRequest } from './hosted-author.mjs';
import { nodeAt } from './taxonomy-edits.mjs';
import { licenseProblems, licenseEntries } from './licenses.mjs';
import { aiToolEntries, targetProblems } from './ai-tools.mjs';
import { claimProjectInput, isListingImageName, listingNoun, PLACEHOLDER_FOLDER, PREPARABLE_TYPES, validatePreparedDraft } from './prepared-listings.mjs';
import { insertContributor } from './contributor-credit.mjs';

/** The longest author note the claim accepts. */
export const MAX_CLAIM_NOTE = 2000;
const FOLDER_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const isPlainObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * The claimant's author note. It is markdown in their own voice, so line breaks are kept; a tab becomes a space;
 * every other control character is removed; runs of blank lines collapse; trimmed and capped at MAX_CLAIM_NOTE.
 */
export function sanitizeClaimNote(s) {
  if (typeof s !== 'string') return '';
  return s
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x09\x0b-\x1f\x7f]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_CLAIM_NOTE)
    .trim();
}

/**
 * Why `categories` is not a valid path in the parsed house/taxonomy.yml, or null when it is. Reuses nodeAt
 * (membership/taxonomy-edits.mjs), the same walk the category manager uses, and agrees with validate-content's
 * rule: absent or empty is allowed (uncategorized), anything else must resolve node by node. FAILS CLOSED: a
 * taxonomy that could not be read refuses any non-empty path rather than admitting it.
 */
export function categoryPathProblem(categories, taxonomy) {
  if (categories === undefined || categories === null) return null;
  if (!Array.isArray(categories)) return 'categories must be a list naming one place in the category tree.';
  if (categories.length === 0) return null;
  if (!categories.every((c) => typeof c === 'string' && c)) return 'categories must be a list of category keys.';
  if (!isPlainObject(taxonomy?.tree)) return 'The category tree could not be read, so the category cannot be checked. Try again shortly.';
  if (!nodeAt(taxonomy, categories)) return `The category ${categories.join(' > ')} is not in the category tree.`;
  return null;
}

/**
 * The checks that need the house lists, as sentences for the superadmin (or []). Run at preparation and again at
 * the claim, because any list can change in between. `taxonomy`, `licenses` and `aiTools` are the PARSED
 * house/taxonomy.yml, house/licenses.yml and house/ai-tools.yml (the Worker reads them with loadHouseYaml). A value set
 * on the item while its list cannot be read is refused, never waved through.
 *
 * A prompt's `targets` are written as the LABELS of house/ai-tools.yml ("Claude Code", not claude-code), and the refusal
 * names the spelling that works. Without this check a wrong name saved here published at the claim and was taken down
 * minutes later by the content check.
 */
export function listingHouseProblems(frontmatter, { taxonomy = null, licenses = null, aiTools = null } = {}) {
  const fm = isPlainObject(frontmatter) ? frontmatter : {};
  const out = [];
  const cat = categoryPathProblem(fm.categories, taxonomy);
  if (cat) out.push(cat);
  const hasLicense = (fm.license !== undefined && fm.license !== null && fm.license !== '')
    || (fm.licenseUrl !== undefined && fm.licenseUrl !== null && fm.licenseUrl !== '');
  if (hasLicense) {
    if (!licenseEntries(licenses).length) out.push('The licence list could not be read, so the licence cannot be checked. Try again shortly.');
    else out.push(...licenseProblems({ license: fm.license, licenseUrl: fm.licenseUrl }, licenses));
  }
  if (Array.isArray(fm.targets) && fm.targets.length) {
    if (!aiToolEntries(aiTools).length) out.push('The list of AI tools could not be read, so the tools cannot be checked. Try again shortly.');
    else out.push(...targetProblems(fm.targets, aiTools).map((p) => `${p[0].toUpperCase()}${p.slice(1)}.`.replace(/\.\.$/, '.')));
  }
  return out;
}

/** Which house lists an item's fields need. Both routes read only these. */
export function houseListsFor(frontmatter) {
  const fm = isPlainObject(frontmatter) ? frontmatter : {};
  const blank = (v) => v === undefined || v === null || (typeof v === 'string' && !v.trim());
  return {
    taxonomy: Array.isArray(fm.categories) && fm.categories.length > 0,
    licenses: !blank(fm.license) || !blank(fm.licenseUrl),
    aiTools: Array.isArray(fm.targets) && fm.targets.length > 0,
  };
}

/** `images` as a Map of name to base64, from a Map, a plain object, or an array of `{ name, dataBase64 }`. */
function imageMap(images) {
  if (images instanceof Map) return images;
  const m = new Map();
  if (Array.isArray(images)) {
    for (const i of images) if (i && typeof i.name === 'string') m.set(i.name, i.dataBase64 ?? i.contentBase64);
  } else if (isPlainObject(images)) {
    for (const [k, v] of Object.entries(images)) m.set(k, v);
  }
  return m;
}

const fail = (error, message) => ({ ok: false, error, message });

/**
 * Build the claim's file set.
 *
 * @param listing  the stored listing record (its frontmatter, body, slug and images are what is published)
 * @param folder   the claimant's members-index folder (never their login, never a request value)
 * @param note     the claimant's author note (required)
 * @param profile  `{ displayName }` when the member has no profile.md on main, else null. The avatar is left out on
 *                 purpose: the site draws it from the member's account number at /avatar/<folder> (sow-428), and a
 *                 login-derived picture address would show whoever holds that name on GitHub.
 * @param images   the listing's image bytes (Map, object, or `[{ name, dataBase64 }]`); every name the listing
 *                 records must be present
 * @param credits  optional Map of image name to `{ credit?, source? }` (sow-517): carried on that image's file entry,
 *                 so the commit writes them into its metadata beside the page address
 * @param now      the claim time, which becomes the project's publishedAt and the note's createdAt
 * @returns `{ ok: true, itemId, title, projectPath, notePath, profilePath, files }` where `files` is the
 *          `/membership/author`-shaped list (`{ path, content }` for text, `{ path, contentBase64 }` for images),
 *          or `{ ok: false, error, message }` with error one of 'bad_folder', 'note_required', 'invalid',
 *          'image_missing'.
 */
export function buildClaimFiles({ listing, folder, note, profile = null, images = null, credits = null, now = new Date() } = {}) {
  if (!FOLDER_RE.test(String(folder ?? ''))) return fail('bad_folder', 'No member folder is set up for this account yet.');
  const text = sanitizeClaimNote(note);
  if (!text) return fail('note_required', `Write a short note about the ${listingNoun(listing)} in your own words.`);
  // sow-475: the type comes from the record and must be one this build understands. Fail closed on anything
  // else, so a record written by a future build cannot be published by this one.
  if (!isPlainObject(listing) || !PREPARABLE_TYPES.includes(listing.type) || !isPlainObject(listing.frontmatter)) {
    return fail('invalid', 'This listing cannot be published.');
  }
  const type = listing.type;
  // The stored item is validated AGAIN, exactly as at preparation, so a record edited by hand in KV (or written
  // before a rule existed) cannot reach the repository by skipping the checks.
  const check = validatePreparedDraft({ type, slug: listing.slug, frontmatter: listing.frontmatter, body: listing.body ?? '', skillFile: listing.skillFile });
  if (!check.ok) return fail('invalid', check.issues.join(' '));
  const { slug, frontmatter, body } = check.draft;
  const at = (now instanceof Date ? now : new Date(now)).toISOString();

  const files = [];
  let project;
  try {
    project = buildContentFile({ type, username: folder, input: claimProjectInput(frontmatter, { slug, publishedAt: at }), body });
  } catch (e) {
    return fail('invalid', e instanceof ContentValidationError ? e.message : `The ${type} could not be built.`);
  }

  // sow-475: the preparer's contributor credit, when the invitation was prepared with it.
  //
  // It is added HERE, from the STORED RECORD, and never from the draft: `contributors` is in SERVER_FIELDS and
  // claimProjectInput strips it, so a submitted payload cannot assert its own credit.
  //
  // It is a text edit on the built markdown rather than an input field, because `contributors` is SYSTEM_MANAGED
  // (client/src/schemas.mjs) and buildContentFile drops it from any input. Passing it as a field looked tidier
  // and produced NO credit at all, silently; the test is what caught it. insertContributor returns its input
  // unchanged when it finds no frontmatter to edit, so the result is compared rather than trusted: a credit that
  // was asked for and did not land fails the claim instead of publishing a file that quietly lacks it.
  // No `class`: the enum is grammar/correction/addition and none of them describes authoring the item.
  let markdown = project.markdown;
  if (listing.creditPreparer === true && listing.preparedByLogin) {
    markdown = insertContributor(markdown, { login: String(listing.preparedByLogin), at });
    if (markdown === project.markdown) return fail('invalid', 'The contributor credit could not be written into this item.');
  }
  files.push({ path: project.path, content: markdown });
  if (typeof check.draft.skillFile === 'string') files.push({ path: skillPathFor(project.path), content: check.draft.skillFile });

  let intro;
  try {
    intro = buildCommentFile({
      username: folder,
      input: {
        id: `intro-${slug}`, targetType: type, targetSlug: slug, createdAt: at, // sow-475: the item's own type
        status: 'published', visibility: 'public', authorNote: true,
      },
      body: text,
    });
  } catch (e) {
    return fail('invalid', e instanceof ContentValidationError ? e.message : 'The note could not be built.');
  }
  files.push({ path: intro.path, content: intro.markdown });

  let profilePath = null;
  if (profile) {
    // eslint-disable-next-line no-control-regex
    const displayName = String(profile.displayName ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, 100) || folder;
    let prof;
    try { prof = buildContentFile({ type: 'profile', username: folder, input: { displayName } }); }
    catch { return fail('invalid', 'The profile could not be built.'); }
    files.push({ path: prof.path, content: prof.markdown });
    profilePath = prof.path;
  }

  // The images the project references are exactly the ones it carries: the validated draft's list, not the
  // stored list, so a name recorded but no longer used is never committed.
  const bytes = imageMap(images);
  const dir = project.path.replace(/\/index\.md$/, '/images');
  for (const name of check.draft.images) {
    if (!isListingImageName(name)) return fail('invalid', 'An image name is not valid.');
    const b64 = bytes.get(name);
    if (typeof b64 !== 'string' || !b64) return fail('image_missing', `The image ${name} is missing. Upload it again.`);
    const cr = credits instanceof Map ? credits.get(name) : null;
    const extra = { ...(cr?.credit ? { credit: cr.credit } : {}), ...(cr?.source ? { source: cr.source } : {}) };
    files.push({ path: `${dir}/${name}`, contentBase64: b64, ...extra });
  }

  return {
    ok: true,
    itemId: `${type}-${slug}`, // sow-475: the item's own type, so a prompt is not announced as a project
    title: String(frontmatter.title ?? '').trim(),
    projectPath: project.path,
    notePath: intro.path,
    profilePath,
    files,
  };
}

/**
 * Amendment 9: the SIZE DRY RUN at preparation. Builds the claim's files for a placeholder folder, with a note of
 * the longest length a claimant may write and a profile, then applies the hosted request rules the claim will
 * meet (validateHostedRequest: the file count, the per-file and total text caps, the per-image and total image
 * caps). The limits live in membership/hosted-author.mjs and are not restated here. Returns null when a claim
 * would fit, else `{ status, error, message }`, so a listing that could never be claimed is refused when it is
 * saved rather than at every claim.
 *
 * @param listing a record-shaped object: `{ type, slug, frontmatter, body, skillFile? }`
 * @param images  the image bytes, as buildClaimFiles takes them
 */
export function preparedSizeProblem({ listing, images = null } = {}) {
  const built = buildClaimFiles({
    listing, folder: PLACEHOLDER_FOLDER, note: 'x'.repeat(MAX_CLAIM_NOTE), profile: { displayName: 'x'.repeat(100) }, images,
  });
  if (!built.ok) return { status: 400, error: built.error, message: built.message };
  const v = validateHostedRequest({ files: built.files, itemId: built.itemId, folder: PLACEHOLDER_FOLDER, allowAnyFolder: false });
  if (!v.ok) {
    return /exceeds|too many/.test(String(v.error))
      ? { status: 413, error: 'too_large', message: `This listing would be too large to publish: ${v.error}.` }
      : { status: 400, error: 'invalid', message: `This listing could not be published as it stands: ${v.error}.` };
  }
  return null;
}
