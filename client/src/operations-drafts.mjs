// Operations, DRAFT staging (SOW-006 + SOW-082 + SOW-157): a draft is staged in the member's private, erasable
// store on the network, never in the canonical repo. authorContent lives here because it dispatches between
// saveDraft and publish, and putting it here keeps operations-publish.mjs free of a back-edge to this module.
//
// sow-274 Part 2: drafts used to be staged on a per-item branch of the member's own copy of the repository when
// the member was in fork mode. That mode is retired, so the private store is the only place a draft lives. The
// SOW-011 trial invariant survives the change of mechanism: nothing staged here ever reaches the canonical repo.
//
// Split out of operations.mjs, which re-exports the public surface unchanged.

import { buildContentFile, parseContentFile, contentPath, ContentValidationError } from './content-ops.mjs';
import { branchName } from './hosted-publish.mjs';
import { canStageDrafts, isBlockedFromPublishing } from './membership.mjs';
import { decryptViaWorker, MemberContentLockedError } from './member-content.mjs';
import { SIGNUP_BASE } from './signup-base.mjs';
import { workerListDrafts, workerPutDraft, workerDeleteDraft, workerDraftAcceptance } from './drafts-client.mjs';
import { workerListRepoDrafts } from './repo-drafts-client.mjs';
import { mergeRepoDrafts } from './repo-drafts-core.mjs';
import { OperationError, membershipOf, requireIdentity, requireRepo, isNetworkContentPath, requireSuperadminForHouse } from './operations-core.mjs';
import { publish, renameOriginOf, setOwnContentStatus } from './operations-publish.mjs';
import { skillFileBesideItem } from './operations-read.mjs';
import { readImagesArg, checkImagesForItem, stageItemImages } from './agent-images.mjs'; // sow-509
import { SITE_BASE } from './account-ops.mjs';
import { isReviewedType, reviewType } from './publish-conditions.mjs'; // sow-511

/**
 * sow-509: where a member reviews a staged draft (the WorkBench preview reads it with their website session).
 * sow-511: a draft committed to the network as a draft opens its committed copy, as the WorkBench links it.
 */
export const draftPreviewUrl = (type, slug, { store, path, title } = {}) => {
  const base = `${SITE_BASE}/workbench/preview/?type=${encodeURIComponent(type === 'product' ? 'project' : type)}&slug=${encodeURIComponent(slug)}`;
  return withPreviewTitle(store === 'repo' && path ? `${base}&store=repo&path=${encodeURIComponent(path)}` : base, title);
};

/**
 * sow-512: a preview link carries the draft's title, so the page can show it while the draft loads (the owner's pick,
 * option C). Also applied to the link the Worker builds for a review, which knows no title. A link that already has
 * one, or a title that is empty, is left as it is. The page cleans what it shows and caps it at 140 characters.
 */
export function withPreviewTitle(url, title) {
  const t = typeof title === 'string' ? title.replace(/\s+/g, ' ').trim().slice(0, 140) : '';
  if (!url || !t || /[?&]title=/.test(String(url))) return url;
  return `${url}&title=${encodeURIComponent(t)}`;
}

/** The title a draft row or a review carries: a row's own, its frontmatter's, or the reviewed file's. */
function draftTitleOf(x) {
  if (!x || typeof x !== 'object') return '';
  if (typeof x.title === 'string' && x.title) return x.title;
  const fm = x.frontmatter || x.record?.frontmatter;
  if (typeof fm?.title === 'string' && fm.title) return fm.title;
  if (typeof x.markdown === 'string') { try { return String(parseContentFile(x.markdown)?.frontmatter?.title || ''); } catch { return ''; } }
  return '';
}

/**
 * sow-509 (Stefano, point 6): a staged draft's frontmatter says `status: published` on purpose (SOW-106: it is ready to
 * publish), and the agent read that as "live". Agent-facing rows say what the draft IS instead: never live, and what
 * status it would publish with. The operations keep `status` for the hosts that classify rows by it.
 */
export function agentDraftView(row) {
  if (!row || typeof row !== 'object') return row;
  const { status, ...rest } = row;
  const committed = row.store === 'repo';
  return {
    ...rest,
    state: committed ? 'draft, not live (committed to the network as a draft)' : 'draft, not live (saved privately)',
    live: false,
    publishesAs: 'published',
    ...(row.slug && row.type ? { previewUrl: draftPreviewUrl(row.type, row.slug, { ...row, title: draftTitleOf(row) }) } : {}),
    ...(row.slug && isReviewedType(row.type) ? { review: 'call check_draft for its conditions and whether its author has accepted it' } : {}),
  };
}

/**
 * SOW-106: the MCP author entry. The caller MUST declare intent via `status`: "published" publishes (merge into
 * the network repo, which is public) and "draft" stages it privately for review. The status is the INTENT
 * and is NOT written into the content input (publish/saveDraft set the content status themselves, defaulting to
 * published), so nothing silently drafts. Throws `status-required` if the caller omits or mis-spells it.
 *
 * sow-193: `path` and `scope` are FORWARDED now. Before this they were simply absent from the signature while
 * publish() accepted both, and the three consequences were all silent:
 *   - a RENAME was impossible. publish() derives one from `path` via renameOriginOf, so with `path` undefined
 *     an agent re-publishing under a changed slug created a SECOND item and left the old page live.
 *   - `redirectFrom` was dropped, because the merge only happens inside the `if (oldFm)` branch that `path`
 *     unlocks, so the old URL never got its 301.
 *   - `scope: 'house'` could not be expressed at all from this entry point.
 * saveDraft takes `path` too (it stages a pending rename on the item's own branch) but has no house scope by
 * design (sow-145: house content publishes directly), so `scope` is only meaningful on the publish arm.
 */
export async function authorContent(ctx, { type, input, body, status, title, authorNote, path, scope, skillFile, images } = {}) {
  if (status !== 'draft' && status !== 'published') {
    throw new OperationError('status-required', 'Specify status: "published" to publish (merge and go live on the network) or "draft" to save it privately for review before publishing.');
  }
  // sow-509: a member's images ride in the same call. Read and check them BEFORE anything is staged or saved, so a bad
  // image costs nothing; then stage them for this item so the publish (now, or a later publish_draft) can carry them.
  const read = readImagesArg(ctx, images);
  let imageReply = {};
  if (read.length) {
    const slug = typeof input?.slug === 'string' ? input.slug.trim() : '';
    if (!slug) throw new OperationError('bad-request', 'input.slug is required when sending images (they are kept for that item until it is published).');
    const checks = checkImagesForItem(type, input, body, read);
    const stops = status === 'published' ? [...checks.errors, ...checks.publishErrors] : checks.errors;
    if (stops.length) throw new OperationError('invalid-content', `Nothing was saved. ${stops.join(' ')}`);
    const warnings = status === 'published' ? checks.warnings : [...checks.publishErrors.map((m) => `Before publishing: ${m}`), ...checks.warnings];
    const staged = await stageItemImages(ctx, { type, slug, images: read });
    imageReply = { images: staged, ...(warnings.length ? { imageWarnings: warnings } : {}) };
  }
  if (status === 'draft') return { ...(await saveDraft(ctx, { type, input, body, path, scope, skillFile, authorNote })), ...imageReply };
  // sow-511 (owner, 2026-12-17): an article, project or prompt goes draft, preview, the author's review and Accept, then
  // publish. "published" SUBMITS it: it is saved as a draft and published here only when it is already ready (every
  // condition met, and accepted by its author when the network requires acceptance). Otherwise the reply carries the
  // preview link to give the author, and publish_draft publishes it once they accept.
  if (isReviewedType(type)) {
    requireRepo(ctx); // a submission is a publish request: a caller who could never publish learns that first
    const saved = await saveDraft(ctx, { type, input, body, path, scope, skillFile, authorNote });
    const target = { type: saved.type, slug: saved.renamed ? saved.renamed.from : saved.slug, path: saved.path };
    const review = await reviewOf(ctx, target);
    if (review?.ready) return { ...(await publishDraft(ctx, { ...target, title, review })), ...imageReply };
    return { ...saved, ...submittedReply(saved, review), ...imageReply };
  }
  return { ...(await publish(ctx, { type, input, body, title, authorNote, path, scope, skillFile })), ...imageReply };
}

/** The draft's review state from the Worker, or `{ unavailable }` when it cannot be read (never a guess). */
async function reviewOf(ctx, { type, slug, store, path } = {}) {
  try {
    return await workerDraftAcceptance({
      type: reviewType(type), slug, ...(store === 'repo' ? { store } : {}), ...(path ? { path } : {}),
      token: ctx.store?.get?.('githubToken'), signupBase: SIGNUP_BASE, fetch: ctx.fetch ?? globalThis.fetch,
    });
  } catch (err) {
    return { unavailable: true, message: err?.message || 'the review state could not be read' };
  }
}

/** What to do next, in one sentence an agent can repeat to the author. */
export function nextStep(review, previewUrl) {
  if (!review || review.unavailable) return `The review state could not be read right now (${review?.message || 'no answer'}). Try check_draft again in a minute; nothing was published.`;
  const unmet = (review.conditions || []).filter((c) => !c.ok);
  if (unmet.length) return `Before it can be accepted: ${unmet.map((c) => c.detail).join(' ')} Fix these and save the draft again, then give the author the preview link.`;
  if (review.state === 'published') return 'It is already published.';
  if (review.ready) return 'It is ready: call publish_draft to publish it.';
  if (review.state === 'changed') return `The draft changed after the author accepted it, so they need to review it again. Ask them to open ${previewUrl || review.previewUrl}, check it, and press Accept while signed in on gbti.network. Then call publish_draft.`;
  return `Ask the author to open ${previewUrl || review.previewUrl}, review it, and press Accept while signed in on gbti.network. Then call publish_draft.`;
}

function submittedReply(saved, review) {
  const previewUrl = review?.previewUrl || saved.previewUrl;
  return {
    submitted: true, published: false, live: false, previewUrl,
    acceptance: review?.unavailable ? 'unknown' : review?.state === 'accepted' ? 'accepted' : review?.state === 'changed' ? 'changed since accepted' : 'awaiting the author',
    ...(Array.isArray(review?.conditions) ? { conditions: review.conditions.map(({ id, label, ok, detail }) => ({ id, label, ok, detail })) } : {}),
    next: nextStep(review, previewUrl),
  };
}

/**
 * sow-511: a draft's review: its preview link, each publishing condition, and whether its author has accepted the
 * current version. `ready: true` means publish_draft will publish it.
 */
export async function checkDraft(ctx, { type, slug, store, path } = {}) {
  requireIdentity(ctx);
  if (!type || !slug) throw new OperationError('bad-request', 'type and slug are required');
  if (!isReviewedType(type)) return { type, slug, ready: true, review: 'not reviewed: this type publishes at once' };
  const review = await reviewOf(ctx, { type, slug, store, path });
  const previewUrl = withPreviewTitle(review?.previewUrl || draftPreviewUrl(type, slug, { store, path }), draftTitleOf(review));
  if (review?.unavailable) return { type, slug, ready: false, previewUrl, acceptance: 'unknown', next: nextStep(review, previewUrl) };
  return {
    type: review.type, slug: review.slug, ...(review.path ? { path: review.path } : {}), store: review.store,
    ready: review.ready === true, acceptanceRequired: review.required === true,
    acceptance: review.state === 'accepted' ? 'accepted' : review.state === 'changed' ? 'changed since accepted' : review.state === 'published' ? 'published' : 'awaiting the author',
    ...(review.acceptedAt ? { acceptedAt: review.acceptedAt } : {}),
    conditions: (review.conditions || []).map(({ id, label, ok, detail }) => ({ id, label, ok, detail })),
    previewUrl, next: nextStep(review, previewUrl),
  };
}


/** Save (stage) a content draft in the member's private store on the network, WITHOUT opening a PR. Trial + paid
 *  may stage (canStageDrafts); 'unknown' fails open (the store is the member's own and private). The body is
 *  stored plain: encryption of a members-only body happens at PUBLISH time through the normal plan. */
export async function saveDraft(ctx, { type, input, body, path, scope, skillFile, authorNote } = {}) {
  const id = requireIdentity(ctx);
  // sow-511: the network's own content is drafted too (it publishes only after acceptance), into the shared network
  // store the superadmins share (sow-489). Superadmin-only, re-checked like a network publish.
  const house = scope === 'house' || isNetworkContentPath(path);
  if (house) await requireSuperadminForHouse(ctx);
  const membership = await membershipOf(ctx);
  if (membership !== 'unknown' && !canStageDrafts(membership)) {
    throw new OperationError('forbidden', 'Saving drafts requires an active trial or paid membership.', { membership });
  }
  let built;
  try {
    // SOW-106: a staged draft carries status: published (it is ready to publish; "draft" is where it is kept,
    // not a field). status: draft is reserved for the unpublish/disable state in the canonical repo.
    built = buildContentFile({ type, username: id.username, input: { ...(input ?? {}), status: (input && input.status) || 'published' }, body, scope: house ? 'house' : 'member' });
  } catch (err) {
    throw new OperationError('invalid-content', err.message, err instanceof ContentValidationError ? err.issues : undefined);
  }
  // SOW-112 v2: a permalink change stages under the item's OLD identity (the frontmatter slug is the pending new
  // value; the path names what the item still is). The publish event performs the actual move.
  const origin = house ? null : renameOriginOf({ path, username: id.username, type: built.type });
  const staging = origin && built.slug !== origin.oldSlug ? origin : null;
  const branch = branchName(built.type, staging ? staging.oldSlug : built.slug);
  let fm = {};
  try { fm = parseContentFile(built.markdown).frontmatter ?? {}; } catch { fm = {}; }
  // sow-109: the draft records only the kind the author chose. The file builder writes the default (prompt) when none
  // was sent, and a draft of an existing skill carrying that default would turn it into a prompt when published.
  if (built.type === 'prompt' && (input?.kind === undefined || input?.kind === null || input?.kind === '')) delete fm.kind;
  await workerPutDraft({
    draft: {
      type: built.type, slug: staging ? staging.oldSlug : built.slug,
      pendingSlug: staging ? built.slug : null,
      path: staging ? staging.oldPath : built.path, frontmatter: fm, body,
      ...(typeof skillFile === 'string' ? { skillFile } : {}), // sow-109: a skill's SKILL.md text
      // sow-509 (Stefano, point 3): the author note was accepted and dropped on a draft. The record keeps it on the
      // store's own terms (absent keeps what is stored, an empty string clears it) and publish_draft publishes it.
      ...(typeof authorNote === 'string' ? { authorNote } : {}),
    },
    token: ctx.store?.get?.('githubToken'), signupBase: SIGNUP_BASE, fetch: ctx.fetch ?? globalThis.fetch,
  });
  // sow-509 (Stefano, point 8): say where to review it. A staged draft is never live, whatever its frontmatter says.
  const draftSlug = staging ? staging.oldSlug : built.slug;
  return {
    ok: true, branch, type: built.type, slug: built.slug ?? null, path: staging ? staging.oldPath : built.path, state: 'staged', live: false, hosted: true,
    ...(draftSlug ? { previewUrl: draftPreviewUrl(built.type, draftSlug, { title: fm.title }) } : {}),
    ...(staging ? { renamed: { from: staging.oldSlug, to: built.slug } } : {}),
  };
}


/**
 * sow-194: fetch the caller's committed repo drafts (status:draft items in the public repo) and merge them into
 * the fork/KV draft rows. FAIL-SOFT: a repo-drafts error (route down, not signed in) must NOT blank the Drafts
 * list, so a member still sees their fork/KV drafts. mergeRepoDrafts drops a repo row whose (type,slug) already
 * has a fork/KV draft (the editable copy wins) and filters repo rows to `type` when one is given.
 */
export async function foldRepoDrafts(ctx, drafts, type) {
  let items = [];
  // sow-315: the same envelope carries the CONTENT COMMIT the index was built from. It rides back to the UI
  // so the editors can pin their image URLs to a commit instead of to `main`, whose URLs are cached (a replaced
  // image would keep showing the old picture for a while). Null when
  // unavailable, which leaves the old `main` behaviour rather than half-pinning.
  let contentRef = null;
  try {
    const token = ctx.store?.get?.('githubToken');
    const r = await workerListRepoDrafts({ token, signupBase: SIGNUP_BASE, fetch: ctx.fetch ?? globalThis.fetch });
    items = Array.isArray(r?.items) ? r.items : [];
    contentRef = typeof r?.sha === 'string' ? r.sha : null;
  } catch { items = []; }
  return { drafts: mergeRepoDrafts(drafts, items, { type }), contentRef };
}


/** List the member's staged drafts from the private store, plus their committed repo drafts (sow-194). Each row
 *  carries enough to render a row and open the editor. Drafts never open a pull request, so `pull` is null. */
export async function listDrafts(ctx, { type } = {}) {
  const id = requireIdentity(ctx);
  const opts = { token: ctx.store?.get?.('githubToken'), signupBase: SIGNUP_BASE, fetch: ctx.fetch ?? globalThis.fetch };
  const { drafts: recs } = await workerListDrafts(opts);
  const drafts = [];
  for (const r of recs ?? []) {
    if (type && r.type !== type) continue;
    // SOW-106 Phase C: schema-drift check. A draft saved under an older schema may no longer validate; surface
    // that on the row instead of failing at publish time. Never throws the listing.
    let valid = true;
    let invalidReason = null;
    try {
      buildContentFile({ type: r.type, username: id.username, input: r.frontmatter ?? {}, body: r.body ?? '' });
    } catch (err) {
      valid = false;
      invalidReason = err?.message || 'this draft no longer matches the current schema';
    }
    let rowPath = r.path;
    if (!rowPath) { try { rowPath = contentPath(r.type, id.username, r.slug); } catch { rowPath = null; } }
    drafts.push({
      type: r.type, slug: r.slug, branch: branchName(r.type, r.slug), path: rowPath,
      pendingSlug: r.pendingSlug ?? null,
      title: r.frontmatter?.title || r.frontmatter?.displayName || r.slug || r.type,
      visibility: r.frontmatter?.visibility || 'public',
      status: r.frontmatter?.status || 'draft',
      valid, invalidReason, pull: null,
      store: 'kv', // sow-194: the store discriminator, so a repo draft never collides with a staged one
    });
  }
  return foldRepoDrafts(ctx, drafts, type); // sow-315: { drafts, contentRef }
}


/**
 * The stored draft a request means. A superadmin's list holds their own drafts AND the network's shared ones
 * (sow-489, members/gbtilabs/...), so one type and slug can name two records. `path` decides; without it, two
 * matches are refused rather than guessed, because a guess can publish the wrong item or file it in the wrong
 * folder. A record saved without a path is the member's own, at its usual path.
 */
export function pickDraftRecord(recs, { type, slug, path } = {}, username) {
  const same = (recs ?? []).filter((r) => r?.type === type && r?.slug === slug);
  const pathOf = (r) => { if (r.path) return r.path; try { return contentPath(r.type, username, r.slug); } catch { return null; } };
  if (path) return same.find((r) => pathOf(r) === path) ?? null;
  if (same.length > 1) {
    throw new OperationError('ambiguous', `Two drafts are saved as ${type}/${slug}: ${same.map(pathOf).join(' and ')}. Pass the path of the one you mean.`);
  }
  return same[0] ?? null;
}


/** Read one draft (frontmatter + body) for the editor prefill: a staged draft from the private store, or a
 *  committed repo draft, whose members-only body is decrypted so a re-save never replaces it with a stub. */
export async function readDraft(ctx, { type, slug, store, path: repoPath } = {}) {
  const id = requireIdentity(ctx);
  if (!type) throw new OperationError('bad-request', 'type is required');
  // sow-194: a repo draft is a committed status:draft item at its canonical path in the PUBLIC repo. Read it via
  // the reader (upstream/canonical, not the private store), decrypting a members-only body. Route it first so a
  // repo draft never reads the wrong record.
  if (store === 'repo') {
    let rel = repoPath;
    if (!rel) { try { rel = contentPath(type, id.username, slug); } catch { rel = null; } }
    if (!rel) throw new OperationError('bad-request', 'a repo draft needs its path');
    let text = null;
    try { text = await ctx.reader?.readFile?.(rel); } catch { text = null; }
    if (text == null) throw new OperationError('not-found', `could not read the repo draft: ${rel}`);
    const { frontmatter, body } = parseContentFile(text);
    const skill = await skillFileBesideItem(ctx, rel, frontmatter); // sow-109
    if (frontmatter?.encryptedBody) {
      try {
        const { text: plain } = await decryptMemberAsset(ctx, { encPath: frontmatter.encryptedBody });
        return { path: rel, branch: null, store: 'repo', frontmatter, body: plain, ...skill };
      } catch { /* the decrypt is unavailable (not paid): fall through to the public part */ }
    }
    return { path: rel, branch: null, store: 'repo', frontmatter, body, ...skill };
  }
  // SOW-157: a staged draft's restore state (frontmatter + plain body) comes straight from the store record.
  const opts = { token: ctx.store?.get?.('githubToken'), signupBase: SIGNUP_BASE, fetch: ctx.fetch ?? globalThis.fetch };
  const { drafts: recs } = await workerListDrafts(opts);
  const rec = pickDraftRecord(recs, { type, slug, path: repoPath }, id.username);
  if (!rec) throw new OperationError('not-found', 'no such draft');
  let recPath = rec.path;
  if (!recPath) { try { recPath = contentPath(type, id.username, slug); } catch { recPath = null; } }
  return {
    path: recPath, branch: branchName(type, slug), frontmatter: rec.frontmatter ?? {}, body: rec.body ?? '',
    ...(typeof rec.skillFile === 'string' ? { skillFile: rec.skillFile } : {}),
    ...(typeof rec.authorNote === 'string' ? { authorNote: rec.authorNote } : {}), // sow-509: kept with the draft
  };
}


/** Discard a staged draft (delete its record from the private store; idempotent, no pull request to strand). */
export async function discardDraft(ctx, { type, slug, store, path } = {}) {
  requireIdentity(ctx);
  if (!type) throw new OperationError('bad-request', 'type is required');
  // sow-194: a repo draft is committed to the public repo; discarding it is a delete request, not a from-here
  // action. Refuse with a recognizable code (never a silent no-op, and never a delete of the wrong record).
  if (store === 'repo') throw new OperationError('unsupported', 'This draft is committed to the network and cannot be discarded here. Publish it, or open a removal request.');
  await workerDeleteDraft({ type, slug, ...(path ? { path } : {}), token: ctx.store?.get?.('githubToken'), signupBase: SIGNUP_BASE, fetch: ctx.fetch ?? globalThis.fetch });
  return { ok: true, branch: branchName(type, slug), hosted: true };
}


/** Publish a staged draft to the network through the normal publish op (validation, member-content encryption,
 *  the network commit), then drop the staged record. Paid-only; the gate stays the backstop. */
export async function publishDraft(ctx, { type, slug, title, store, path, review: known } = {}) {
  const id = requireIdentity(ctx);
  // sow-511: an article, project or prompt publishes only when it is ready: every condition met, and accepted by its
  // author when the network requires acceptance. The Worker enforces the same rule; this says so before anything moves.
  let acceptance;
  if (isReviewedType(type)) {
    const review = known ?? await reviewOf(ctx, { type, slug, store, path });
    if (!review?.ready) {
      const previewUrl = withPreviewTitle(review?.previewUrl || draftPreviewUrl(type, slug, { store, path }), title || draftTitleOf(review));
      throw new OperationError('not-ready', `Nothing was published. ${nextStep(review, previewUrl)}`, { previewUrl, ...(Array.isArray(review?.conditions) ? { conditions: review.conditions } : {}) });
    }
    acceptance = { type: review.type, slug: review.slug, store: review.store, ...(review.path ? { path: review.path } : {}) };
  }
  // sow-194: publishing a repo draft is the draft->published status flip on the canonical item. setOwnContentStatus
  // handles member-vs-house scope and the paid gate, so route to it first.
  if (store === 'repo') {
    let rel = path;
    if (!rel) { try { rel = contentPath(type, id.username, slug); } catch { rel = null; } }
    if (!rel) throw new OperationError('bad-request', 'a repo draft needs its path to publish');
    return setOwnContentStatus(ctx, { path: rel, status: 'published', ...(acceptance ? { acceptance } : {}) });
  }
  const membership = await membershipOf(ctx);
  if (isBlockedFromPublishing(membership)) {
    throw new OperationError('membership-required', 'Publishing on gbti.network requires a paid membership. Your draft is saved privately. Upgrade to a paid membership at https://gbti.network, then publish it.', { membership });
  }
  const opts = { token: ctx.store?.get?.('githubToken'), signupBase: SIGNUP_BASE, fetch: ctx.fetch ?? globalThis.fetch };
  const { drafts: recs } = await workerListDrafts(opts);
  const rec = pickDraftRecord(recs, { type, slug, path }, id.username);
  if (!rec) throw new OperationError('not-found', 'no such draft');
  // Publishing IS the publish event, so the status is forced to published. A staged record can carry
  // status: draft (an explicit draft save, or a record written before SOW-106 made published the default), and
  // publish() honours an explicit status, so without this the item would merge as a hidden draft. The removed
  // fork arm did the same for the rename case (the PR #67 fix); the network arm had lost it.
  const r = await publish(ctx, {
    type, input: { ...(rec.frontmatter ?? {}), status: 'published' }, body: rec.body ?? '', title,
    ...(typeof rec.skillFile === 'string' ? { skillFile: rec.skillFile } : {}), // sow-109: a skill's file publishes with it
    ...(typeof rec.authorNote === 'string' && rec.authorNote.trim() ? { authorNote: rec.authorNote } : {}), // sow-509: the note saved with the draft
    // A pending rename applies at the publish event (SOW-112). A network draft (sow-489, shared by the superadmins)
    // always carries its path: publish() reads members/gbtilabs/ from it as network content, and without it the
    // item was built into the CALLER's own folder under their name.
    ...(rec.path && (rec.pendingSlug || isNetworkContentPath(rec.path)) ? { path: rec.path } : {}),
    ...(acceptance ? { acceptance: { ...acceptance, ...(rec.path ? { path: rec.path } : {}) } } : {}),
  });
  try { await workerDeleteDraft({ type, slug, ...(rec.path ? { path: rec.path } : {}), ...opts }); } catch { /* best-effort; a stale staged copy is harmless */ }
  return { ...r, ok: true, hosted: true };
}


/**
 * SOW-016 read path: decrypt a member-only .enc asset for the signed-in member. The host reads the ciphertext
 * via its reader (fs / GitHub Contents API) and asks the Worker to decrypt it; the AES key never reaches the
 * client. Returns { text } (the plaintext markdown). A non-effective-paid member -> membership-required.
 */
// A member-only asset path is ALWAYS members/<owner>/_enc/<name>.enc or house/_enc/<name>.enc (encAssetFor).
// Validate it so the decrypt route cannot be pointed at an arbitrary repo file (a member can hand-edit their
// frontmatter encryptedBody): only an .enc under an _enc/ dir, no traversal. SOW-031 hardening.
export const ENC_PATH_RE = /^(members\/[a-z0-9][a-z0-9-]*|house)\/_enc\/[a-z0-9][a-z0-9._-]*\.enc$/;


export async function decryptMemberAsset(ctx, { encPath } = {}) {
  requireIdentity(ctx);
  if (!encPath || typeof encPath !== 'string') throw new OperationError('bad-request', 'encPath is required');
  if (!ENC_PATH_RE.test(encPath)) throw new OperationError('bad-request', 'invalid encrypted-asset path');
  let raw;
  try {
    raw = await ctx.reader.readFile(encPath);
  } catch {
    throw new OperationError('not-found', `could not read the encrypted asset: ${encPath}`);
  }
  let envelope;
  try { envelope = JSON.parse(raw); } catch { throw new OperationError('bad-request', 'the encrypted asset is not a valid envelope'); }
  const token = ctx.store?.get?.('githubToken');
  try {
    const text = await decryptViaWorker({ envelope, token, signupBase: SIGNUP_BASE, fetch: ctx.fetch ?? globalThis.fetch });
    return { text };
  } catch (err) {
    if (err instanceof MemberContentLockedError) {
      throw new OperationError('membership-required', 'This content is for paid members. Upgrade at https://gbti.network to unlock.');
    }
    throw new OperationError('decrypt-failed', err?.message || 'could not decrypt the asset');
  }
}

