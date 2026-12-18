// sow-511 (owner, 2026-12-17): an agent's article, project or prompt publishes only after its author accepts it.
//
//   GET  /membership/draft-acceptance?type&slug[&store=repo&path]   -> the draft's review state (agent or website)
//   POST /membership/draft-acceptance { op:'accept'|'withdraw', type, slug, store?, path?, version }
//                                                                 -> accept or withdraw (WEBSITE SESSION ONLY)
//
// The author accepts on the draft's preview page, signed in on gbti.network. An agent holds a bearer token and never
// the website session, so an agent cannot accept its own work: that is the whole point of the route being cookie-only.
// An acceptance records the VERSION the author saw (client/src/publish-conditions.mjs): any later change to the draft
// gives a different version, the acceptance stops matching, and the author is asked again.
//
// checkPublishAcceptance() is the other half. /membership/author calls it before committing a bearer (agent) write,
// while ACCEPTANCE_REQUIRED is "true": a write that leaves an article, project or prompt published must name an
// accepted draft whose version is still current, and must BE that draft (the same file, the same members-only part,
// the same images, the same note). The Worker enforces it, so an agent server started before this shipped is refused
// too, with a message saying what to do.
//
// Records live in KV as `acceptance:<owner github_id>:<type>:<slug>`: per-person state, erasable
// (eraseMemberAcceptances, the SOW-024 runbook). The owner is the store the draft lives in: the member's own, or the
// network account's for the network's own content (sow-489), which either superadmin may accept.

import { authorizeMember, resolveEpochKey } from './membership-content.mjs';
import { mirrorRole } from './membership-admin.mjs';
import { getInstallationToken } from './github-app.mjs';
import { GH_HEADERS, readMembersIndexFolder } from './hosted-commit.mjs';
import { loadRawFile } from './membership-admin-files.mjs';
import { DRAFTS_KEY } from './membership-drafts.mjs';
import { draftImagePrefix } from '../../membership/draft-images.mjs';
import { normalizeDrafts, draftKeyOf, isNetworkDraftPath } from '../../membership/member-drafts.mjs';
import { AGENT_CONTENT_RE, isGenuineStatusFlip } from '../../membership/agent-only.mjs';
import { NETWORK_CONTENT_OWNER, NETWORK_CONTENT_OWNER_ID, parseContentFile, flipContentStatus } from '../../client/src/content-ops.mjs';
import { b64ToBytes, decryptAssetText } from '../../client/src/crypto-assets.mjs';
import {
  publishConditions, conditionsMet, draftVersion, repoVersion, sha256Hex, reviewType, isReviewedType,
  matchesAcceptedDraft, expectedAuthorNote, normalizedText,
} from '../../client/src/publish-conditions.mjs';

const GH = 'https://api.github.com';
const SITE = 'https://gbti.network';
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const REPO_ITEM_RE = /^members\/([a-z0-9][a-z0-9-]*)\/(posts|projects|products|prompts)\/([a-z0-9][a-z0-9-]*)\/index\.md$/;

export const ACCEPTANCE_KEY = (ownerId, type, slug) => `acceptance:${ownerId}:${reviewType(type)}:${slug}`;
export const acceptancePrefix = (ownerId) => `acceptance:${ownerId}:`;
/** Enforcement is switched on by the Worker variable, only once the Accept control is live on the preview page. */
export const acceptanceRequired = (env) => env?.ACCEPTANCE_REQUIRED === 'true';

/** Where the author reviews a draft. The repo form names the committed copy, as the WorkBench links it. */
export function previewUrlFor({ type, slug, store, path } = {}) {
  const base = `${SITE}/workbench/preview/?type=${encodeURIComponent(reviewType(type))}&slug=${encodeURIComponent(String(slug ?? ''))}`;
  return store === 'repo' && path ? `${base}&store=repo&path=${encodeURIComponent(path)}` : base;
}

export const NEXT_STEPS = 'Save it as a draft (status: "draft"), give the author its preview link, wait for them to press Accept on the preview while signed in on gbti.network, then call publish_draft. If your GBTI tools do not mention acceptance, restart your GBTI agent server so it updates.';

const otherTypeName = (type) => (type === 'project' ? 'product' : type === 'product' ? 'project' : type);
const itemDirOf = (path) => String(path ?? '').replace(/\/index\.md$/, '');
const folderOf = (path) => (/^members\/([^/]+)\//.exec(String(path ?? '')) || [])[1] || null;

/** The images a member staged for one draft: `[{ name, bytes, sha }]`. Read by the member's own id, never a payload's. */
export async function stagedImagesFor(kv, githubId, type, slug) {
  const out = [];
  for (const t of new Set([type, otherTypeName(type)])) {
    const prefix = `${draftImagePrefix(githubId)}${t}:${slug}:`;
    let cursor;
    for (;;) {
      let res;
      try { res = await kv.list({ prefix, cursor }); } catch { break; }
      for (const k of res?.keys || []) {
        const name = String(k.name).slice(prefix.length);
        if (!name || out.some((i) => i.name === name)) continue;
        let stored = null;
        try { stored = await kv.get(String(k.name), 'json'); } catch { stored = null; }
        if (typeof stored?.dataBase64 !== 'string') continue;
        let bytes;
        try { bytes = b64ToBytes(stored.dataBase64); } catch { continue; }
        out.push({ name, bytes, sha: await sha256Hex(bytes) });
      }
      if (res?.list_complete || !res?.cursor) break;
      cursor = res.cursor;
    }
  }
  return out;
}

/** The files in an item's images folder on main, `[{ name, sha }]`; [] when there is none, null when it cannot be read. */
export async function siteImagesFor({ fetchImpl, instToken, upstream, dir }) {
  if (!instToken || !dir) return null;
  try {
    const res = await fetchImpl(`${GH}/repos/${upstream}/contents/${dir}/images?ref=main`, { headers: GH_HEADERS(instToken) });
    if (res.status === 404) return [];
    if (!res.ok) return null;
    const list = await res.json().catch(() => null);
    return Array.isArray(list) ? list.filter((f) => f?.type === 'file').map((f) => ({ name: String(f.name), sha: String(f.sha) })) : null;
  } catch {
    return null;
  }
}

async function isSuperadmin(env, kv, githubId, roleOf) {
  try { const r = await roleOf({ ...env, SIGNUP_KV: kv }, String(githubId)); return r?.ok === true && r.role === 'superadmin'; } catch { return false; }
}

/**
 * Everything about one draft's review, read for `callerId`: where it lives, who may see and accept it, its version,
 * its conditions and its acceptance. `{ ok:false, status, body }` when the request names no draft the caller may see.
 */
export async function resolveReview({ kv, env, callerId, isSuper, params, fetchImpl, instToken, upstream, callerFolder }) {
  // The caller's own folder, from the live members index (never from the request). Read once, only when needed.
  let ownFolder = callerFolder;
  const myFolder = async () => {
    if (ownFolder === undefined) {
      const r = await readMembersIndexFolder({ fetchImpl, instToken, upstream, githubId: callerId }).catch(() => null);
      ownFolder = r?.ok ? r.folder : null;
    }
    return ownFolder;
  };
  const type = String(params?.type ?? '');
  const slug = String(params?.slug ?? '');
  const store = params?.store === 'repo' ? 'repo' : 'kv';
  const path = typeof params?.path === 'string' && params.path ? params.path : null;
  if (!isReviewedType(type)) return { ok: false, status: 400, body: { error: 'bad_request', message: 'type must be post, project or prompt' } };
  if (!SLUG_RE.test(slug)) return { ok: false, status: 400, body: { error: 'bad_request', message: 'a valid slug is required' } };

  if (store === 'repo') {
    const m = REPO_ITEM_RE.exec(String(path ?? ''));
    if (!m || m[3] !== slug) return { ok: false, status: 400, body: { error: 'bad_request', message: 'a committed draft needs its path, members/<folder>/<type>s/<slug>/index.md' } };
    const folder = m[1];
    const network = folder === NETWORK_CONTENT_OWNER;
    const own = !network && folder === await myFolder();
    const ownerId = network ? NETWORK_CONTENT_OWNER_ID : own ? String(callerId) : `folder-${folder}`;
    const canAccept = own || (network && (isSuper || String(callerId) === NETWORK_CONTENT_OWNER_ID));
    if (!canAccept && !isSuper) return { ok: false, status: 404, body: { error: 'not_found', message: 'no such draft' } };
    const file = await loadRawFile(fetchImpl, instToken, upstream, path).catch(() => ({ ok: false }));
    if (!file?.ok) return { ok: false, status: 502, body: { error: 'read_failed', message: 'the draft could not be read from the site right now' } };
    if (file.raw == null) return { ok: false, status: 404, body: { error: 'not_found', message: 'no such draft' } };
    const { frontmatter, body } = parseContentFile(file.raw);
    const images = await siteImagesFor({ fetchImpl, instToken, upstream, dir: itemDirOf(path) });
    const version = await repoVersion({ markdown: file.raw, images: images ?? [] });
    const conditions = publishConditions({ type, frontmatter, body, folder, stagedImages: [], siteImages: images ? new Set(images.map((i) => i.name)) : null });
    const published = (frontmatter?.status ?? 'published') !== 'draft';
    // markdownSha lets the preview page prove it shows this exact file. The page reads the file at the content commit
    // its images are pinned to, which lags main for about a minute after a commit; without the hash, an author could
    // press Accept on the older text while the version accepted is the newer one.
    const markdownSha = await sha256Hex(file.raw);
    return { ok: true, store, type: reviewType(type), slug, path, folder, ownerId, canAccept, version, conditions, published, markdown: file.raw, markdownSha, previewUrl: previewUrlFor({ type, slug, store, path }) };
  }

  // A draft saved privately: the caller's own store, or the network's shared one for the network's content.
  const wantsNetwork = isNetworkDraftPath(path);
  const mayNetwork = isSuper || String(callerId) === NETWORK_CONTENT_OWNER_ID;
  const stores = wantsNetwork && mayNetwork ? [NETWORK_CONTENT_OWNER_ID] : (mayNetwork && !path ? [String(callerId), NETWORK_CONTENT_OWNER_ID] : [String(callerId)]);
  let record = null;
  let ownerId = null;
  for (const id of stores) {
    const state = normalizeDrafts(await kv.get(DRAFTS_KEY(id), 'json'));
    const rec = state.items[draftKeyOf(type, slug)] ?? state.items[draftKeyOf(otherTypeName(type), slug)];
    if (rec && (!path || !rec.path || rec.path === path)) { record = rec; ownerId = id; break; }
  }
  if (!record) return { ok: false, status: 404, body: { error: 'not_found', message: 'no such draft' } };
  const canAccept = ownerId === String(callerId) || (ownerId === NETWORK_CONTENT_OWNER_ID && isSuper);
  const folder = folderOf(record.path) || (ownerId === NETWORK_CONTENT_OWNER_ID ? NETWORK_CONTENT_OWNER : await myFolder());
  const staged = await stagedImagesFor(kv, callerId, record.type, record.slug);
  const site = record.path ? await siteImagesFor({ fetchImpl, instToken, upstream, dir: itemDirOf(record.path) }) : [];
  const version = await draftVersion({
    type: record.type, slug: record.slug, pendingSlug: record.pendingSlug, frontmatter: record.frontmatter, body: record.body,
    authorNote: record.authorNote, skillFile: record.skillFile, images: staged.map(({ name, sha }) => ({ name, sha })),
  });
  const conditions = publishConditions({
    type: record.type, frontmatter: record.frontmatter, body: record.body, authorNote: record.authorNote, folder,
    stagedImages: staged, siteImages: site ? new Set(site.map((i) => i.name)) : null,
  });
  return { ok: true, store, type: reviewType(record.type), slug: record.slug, path: record.path ?? null, folder, ownerId, canAccept, version, conditions, published: false, record, staged, previewUrl: previewUrlFor({ type: record.type, slug: record.slug }) };
}

/** The state a review is in, from its current version and the stored acceptance. */
export function reviewState(review, acceptance, env) {
  const required = acceptanceRequired(env);
  const met = conditionsMet(review.conditions);
  const state = review.published ? 'published'
    : acceptance && acceptance.version === review.version ? 'accepted'
    : acceptance ? 'changed' : 'awaiting';
  return {
    ok: true, required, state, ready: met && (state === 'accepted' || !required),
    conditionsMet: met, conditions: review.conditions, version: review.version, canAccept: review.canAccept,
    ...(acceptance ? { acceptedAt: acceptance.at, acceptedVersion: acceptance.version } : {}),
    type: review.type, slug: review.slug, store: review.store, ...(review.path ? { path: review.path } : {}),
    ...(review.markdownSha ? { markdownSha: review.markdownSha } : {}), previewUrl: review.previewUrl,
  };
}

export async function handleDraftAcceptance(request, env, deps = {}) {
  const {
    kv = env?.SIGNUP_KV, authorize = authorizeMember, roleOf = mirrorRole, now = () => new Date().toISOString(),
    fetchImpl = globalThis.fetch, upstream = env?.UPSTREAM_REPO || 'gbti-network/gbti.network', getToken = getInstallationToken,
  } = deps;
  if (!kv) return { status: 500, body: { error: 'misconfigured', message: 'the draft store is not configured' } };
  const method = request.method;
  if (method !== 'GET' && method !== 'POST') return { status: 405, body: { error: 'method_not_allowed' } };
  const auth = await authorize(request, env, { ...deps, allowCookie: true }); // a cookie POST passes the CSRF gate in resolveIdentity
  if (!auth.ok) return { status: auth.status, body: auth.body };
  const callerId = String(auth.githubId);

  let params;
  if (method === 'GET') {
    const q = new URL(request.url).searchParams;
    params = { type: q.get('type'), slug: q.get('slug'), store: q.get('store'), path: q.get('path') };
  } else {
    try { params = await request.json(); } catch { return { status: 400, body: { error: 'bad_request', message: 'a JSON body is required' } }; }
    // The one rule this route exists for: an agent's bearer token never accepts. The author does, on the website.
    if (auth.via !== 'cookie') {
      return { status: 403, body: { error: 'accept_on_the_website', message: 'A draft is accepted by its author on its preview page, signed in on gbti.network. Give the author the preview link.' } };
    }
  }
  const isSuper = await isSuperadmin(env, kv, callerId, roleOf);
  let instToken = null;
  try { instToken = await getToken(env, deps); } catch { instToken = null; }
  const review = await resolveReview({ kv, env, callerId, isSuper, params, fetchImpl, instToken, upstream });
  if (!review.ok) return { status: review.status, body: review.body };
  const key = ACCEPTANCE_KEY(review.ownerId, review.type, review.slug);
  const stored = await kv.get(key, 'json').catch(() => null);

  if (method === 'GET') return { status: 200, body: reviewState(review, stored, env) };

  if (!review.canAccept) return { status: 403, body: { error: 'forbidden', message: 'Only the author can accept this draft.' } };
  if (review.published) return { status: 409, body: { error: 'already_published', message: 'This item is already published.' } };
  if (params?.op === 'withdraw') {
    await kv.delete(key);
    return { status: 200, body: reviewState(review, null, env) };
  }
  if (params?.op !== 'accept') return { status: 400, body: { error: 'bad_request', message: 'op must be accept or withdraw' } };
  if (!conditionsMet(review.conditions)) {
    return { status: 422, body: { error: 'conditions_unmet', message: 'This draft cannot be accepted until every condition is met.', ...reviewState(review, stored, env) } };
  }
  if (String(params?.version ?? '') !== review.version) {
    return { status: 409, body: { error: 'changed', message: 'The draft changed after this page loaded. Reload the preview and review it again.', ...reviewState(review, stored, env) } };
  }
  const record = { version: review.version, at: now(), by: callerId, store: review.store, ...(review.path ? { path: review.path } : {}) };
  await kv.put(key, JSON.stringify(record));
  return { status: 200, body: reviewState(review, record, env) };
}

/** SOW-024 right-to-erasure: hard-delete every acceptance a member holds. */
export async function eraseMemberAcceptances(env, githubId, { kv = env?.SIGNUP_KV } = {}) {
  if (!kv) return { ok: false, error: 'the acceptance store is not configured' };
  const prefix = acceptancePrefix(String(githubId));
  let cursor;
  let deleted = 0;
  for (;;) {
    const res = await kv.list({ prefix, cursor });
    for (const k of res?.keys || []) { await kv.delete(String(k.name)); deleted += 1; }
    if (res?.list_complete || !res?.cursor) break;
    cursor = res.cursor;
  }
  return { ok: true, deleted };
}

// ---- the publish gate -------------------------------------------------------------------------------------------

const SINGLE_FILE_ITEM_RE = /^members\/[^/]+\/(?:posts|projects|products|prompts)\/[^/]+\.md$/;
const isItemFile = (p) => /\/index\.md$/.test(p) || SINGLE_FILE_ITEM_RE.test(p);
const statusOf = (text) => { try { return parseContentFile(text).frontmatter?.status ?? 'published'; } catch { return 'published'; } };

/** Which agent-content writes in a request leave an item published (and so need an acceptance). */
export function itemsPublishedBy(files) {
  const agent = (Array.isArray(files) ? files : []).filter((f) => AGENT_CONTENT_RE.test(String(f?.path ?? '')));
  const items = agent.filter((f) => isItemFile(String(f.path)) && typeof f.content === 'string');
  const publishing = items.filter((f) => statusOf(f.content) !== 'draft');
  // A write into an item that carries no item file (images alone, say) cannot show its status: it is held to the rule.
  const orphan = items.length === 0 && agent.some((f) => (f.content !== null && f.content !== undefined) || f.contentBase64 !== undefined);
  return { agent, publishing, needsAcceptance: publishing.length > 0 || orphan };
}

const refuse = (status, error, message, previewUrl) => ({ ok: false, status, body: { error, message, ...(previewUrl ? { previewUrl } : {}) } });

async function decryptMemberPart(env, files, encPath) {
  const f = (Array.isArray(files) ? files : []).find((x) => x?.path === encPath && typeof x.content === 'string');
  if (!f) return { ok: false };
  try {
    const envelope = JSON.parse(f.content);
    const key = resolveEpochKey(env, String(envelope?.kid ?? env?.MEMBER_CONTENT_KID ?? '1'));
    if (!key) return { ok: false };
    return { ok: true, text: await decryptAssetText({ envelope, key }) };
  } catch {
    return { ok: false };
  }
}

/**
 * The publish gate for /membership/author. Returns `{ ok:true, consume }` (consume deletes the acceptance once the commit
 * lands) or `{ ok:false, status, body }`. A no-op unless ACCEPTANCE_REQUIRED is "true" and the write publishes an
 * article, project or prompt. `folder` is the caller's own folder from the live members index; `allowAnyFolder` is
 * the superadmin re-check the author route already made.
 */
export async function checkPublishAcceptance({ payload, env, kv, githubId, folder, allowAnyFolder, fetchImpl = globalThis.fetch, instToken, upstream, roleOf = mirrorRole }) {
  const files = Array.isArray(payload?.files) ? payload.files : [];
  if (!acceptanceRequired(env)) return { ok: true };
  const { publishing, needsAcceptance } = itemsPublishedBy(files);
  if (!needsAcceptance) return { ok: true };
  if (publishing.length > 1) return refuse(400, 'bad_request', 'One article, project or prompt is published at a time, each after its own acceptance.');
  const acc = payload?.acceptance;
  if (!acc || typeof acc !== 'object' || !acc.type || !acc.slug) {
    return refuse(409, 'acceptance_required', `Nothing was published. Articles, projects and prompts publish only after their author accepts them. ${NEXT_STEPS}`);
  }
  if (!kv) return refuse(500, 'misconfigured', 'the acceptance store is not configured');
  const isSuper = Boolean(allowAnyFolder) || await isSuperadmin(env, kv, githubId, roleOf);
  const review = await resolveReview({ kv, env, callerId: String(githubId), isSuper, params: acc, fetchImpl, instToken, upstream, callerFolder: folder ?? undefined });
  if (!review.ok) return refuse(review.status === 404 ? 409 : review.status, 'acceptance_required', `Nothing was published: ${review.body?.message || 'the draft was not found'}. ${NEXT_STEPS}`);
  if (!review.canAccept) return refuse(403, 'forbidden', 'Only the author\'s own drafts, or the network\'s for a superadmin, publish through this route.');
  const key = ACCEPTANCE_KEY(review.ownerId, review.type, review.slug);
  const stored = await kv.get(key, 'json').catch(() => null);
  if (!stored) return refuse(409, 'acceptance_required', `Nothing was published: the author has not accepted this draft yet. Give them the preview link: ${review.previewUrl}`, review.previewUrl);
  if (stored.version !== review.version) return refuse(409, 'acceptance_required', `Nothing was published: the draft changed after the author accepted it, so they need to review it again: ${review.previewUrl}`, review.previewUrl);
  if (!conditionsMet(review.conditions)) return refuse(409, 'conditions_unmet', `Nothing was published: ${review.conditions.filter((c) => !c.ok).map((c) => c.detail).join(' ')}`, review.previewUrl);

  // The write must BE the accepted draft.
  const mismatch = (problem) => refuse(409, 'not_the_accepted_draft', `Nothing was published: ${problem}. Publish the accepted draft with publish_draft, or save the change as a draft for the author to accept.`, review.previewUrl);
  if (review.store === 'repo') {
    if (files.length !== 1 || files[0]?.path !== review.path) return mismatch('a committed draft publishes by changing its status alone');
    if (!isGenuineStatusFlip(files, review.markdown, flipContentStatus) || statusOf(files[0].content) === 'draft') return mismatch('it changes more than the status of the committed draft');
  } else {
    const item = publishing[0];
    if (!item) return mismatch('it does not write the draft\'s article file');
    const sentFm = (() => { try { return parseContentFile(item.content).frontmatter ?? {}; } catch { return {}; } })();
    let member = null;
    if (typeof sentFm.encryptedBody === 'string' && sentFm.encryptedBody) {
      const d = await decryptMemberPart(env, files, sentFm.encryptedBody);
      if (!d.ok) return mismatch('its members-only part could not be checked');
      member = d.text;
    }
    const same = matchesAcceptedDraft({ record: review.record, folder: review.folder, committedPath: item.path, committedMarkdown: item.content, committedMember: member });
    if (!same.ok) return mismatch(same.problem);
    const staged = new Map((review.staged ?? []).map((i) => [i.name, i.sha]));
    for (const f of files) {
      if (typeof f?.contentBase64 !== 'string' || !AGENT_CONTENT_RE.test(String(f.path))) continue;
      const name = String(f.path).split('/').pop();
      let sha = null;
      try { sha = await sha256Hex(b64ToBytes(f.contentBase64)); } catch { sha = null; }
      if (!sha || staged.get(name) !== sha) return mismatch(`the image ${name} is not one the author accepted`);
    }
    const intro = files.find((f) => /\/comments\/intro-[^/]+\.md$/.test(String(f?.path ?? '')) && typeof f.content === 'string');
    if (intro) {
      let noteBody = '';
      try { noteBody = parseContentFile(intro.content).body; } catch { noteBody = ''; }
      if (normalizedText(noteBody) !== expectedAuthorNote(review.record)) return mismatch('its note from the author differs from the accepted one');
    }
  }
  return { ok: true, consume: () => kv.delete(key) };
}
