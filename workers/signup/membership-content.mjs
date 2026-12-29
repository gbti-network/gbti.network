// SOW-016: server-side member-content crypto. The AES-256-GCM epoch key NEVER leaves the Worker (this
// SUPERSEDES SOW-015's GET /membership/key handout). Two endpoints, both gated to an EFFECTIVE-PAID caller:
//   POST /membership/decrypt  body: a .enc envelope          -> { ok, text } (the plaintext markdown)
//   POST /membership/encrypt  body: { plaintext, assetId }   -> { ok, envelope } to commit as <assetId>.enc
//
// authorizePaid() applies ban > staff > member grant SERVER-SIDE from the SIGNUP_KV overrides mirror, FAIL CLOSED:
// missing/unverifiable token, missing/stale/incomplete mirror, a ban, or anybody who is not a member -> 4xx, never a
// decrypt/encrypt. sow-510: 'paid' means member, and Stripe is not asked.
//
// HONEST CAVEAT: obfuscation for perks, not absolute secrecy. An authorized member can still copy the
// plaintext they open; the public ciphertext is permanent (bounded by key-destroying rotation). See SOW-016.

import { githubFetchUser } from './oauth.mjs';
import { resolveIdentity } from './identity.mjs'; // sow-158 Phase 1b: bearer-or-cookie identity choke point
import { effectiveStatus, bansFromParsed, rolesFromParsed, grandfathersFromParsed } from '../../membership/overrides-core.mjs';
import { resolveEffectiveTier } from '../../membership/tier-gate.mjs'; // sow-185: the tier behind the status
import { decryptAssetText, encryptAsset } from '../../client/src/crypto-assets.mjs';
import { readCouponGrant } from './coupons.mjs'; // a grant the daily job has not copied into the mirror yet

export const OVERRIDES_KV_KEY = 'overrides:mirror';
// The mirror must be fresher than this or we fail closed (a stale mirror could serve a since-banned member).
export const MAX_OVERRIDES_AGE_MS = 48 * 60 * 60 * 1000;

const deny = (message) => ({ ok: false, status: 403, body: { error: 'forbidden', message } });

/**
 * Resolve the caller's EFFECTIVE membership status from their GitHub bearer token, fail-closed. Returns
 * { ok: true, githubId, status, source, tier } (status is 'paid', meaning a member, or 'none' or 'banned') or
 * { ok: false, status, body }. Pure over injected deps (no network/secrets in tests). Identity comes ONLY from the
 * verified token; ban > staff > member grant is applied here. The caller decides which statuses it accepts.
 */
export async function resolveEffective(request, env, { fetchImpl = globalThis.fetch, fetchUser = githubFetchUser, verifyCookie, now = new Date(), allowCookie = false, needToken = false, kv = env?.SIGNUP_KV } = {}) {
  // sow-158 Phase 1b: identity now comes from EITHER a bearer token OR (only when the route opts in with
  // allowCookie) the signed gbti_session cookie. resolveIdentity preserves the exact bearer-path messages, so
  // a bearer caller is unaffected. Everything below runs on the resolved githubId regardless.
  const id = await resolveIdentity(request, env, { fetchImpl, fetchUser, ...(verifyCookie ? { verifyCookie } : {}), now, allowCookie, needToken });
  if (!id.ok) return id;
  const githubId = id.githubId;
  const login = id.login;

  let mirror = null;
  try {
    mirror = await kv?.get(OVERRIDES_KV_KEY, 'json');
  } catch {
    mirror = null;
  }
  if (!mirror || !mirror.generatedAt) return deny('member overrides are unavailable right now');
  const ageMs = now.getTime() - new Date(mirror.generatedAt).getTime();
  if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > MAX_OVERRIDES_AGE_MS) return deny('member overrides are stale right now');
  // Each section must be a non-array object ({ bans: [...] } etc). A malformed/wrong-shaped section (e.g. bans
  // written as a bare array) would silently parse to ZERO bans, dropping the ban tier, so it must fail closed.
  const isSection = (x) => x != null && typeof x === 'object' && !Array.isArray(x);
  if (!isSection(mirror.bans) || !isSection(mirror.roles) || !isSection(mirror.grandfathered)) return deny('member overrides are incomplete right now');

  const overrides = {
    bans: bansFromParsed(mirror.bans),
    roles: rolesFromParsed(mirror.roles),
    grandfathers: grandfathersFromParsed(mirror.grandfathered),
  };
  let grant = null;
  let effective = effectiveStatus(githubId, null, overrides, now);
  // Somebody who accepted an invitation a minute ago is a member already; the daily job copies their grant into the
  // mirror later. Read only when the mirror alone says "not a member", so a member or a banned account costs no read.
  if (effective.status === 'none') {
    grant = await readCouponGrant(kv, githubId, now);
    effective = effectiveStatus(githubId, grant, overrides, now);
  }
  const tier = resolveEffectiveTier({ source: effective.source, grant: grant ?? overrides.grandfathers.get(String(githubId)) });
  return { ok: true, githubId, login, via: id.via, status: effective.status, source: effective.source, tier };
}

/**
 * Authorize a MEMBER (publishing, encrypt, decrypt and every member perk). Anything other than effective 'paid' is
 * denied (banned -> a distinct message). The refusal below still says "paid membership" because installed extensions
 * match on those words; no page shows them.
 */
export async function authorizePaid(request, env, deps = {}) {
  const r = await resolveEffective(request, env, deps);
  if (!r.ok) return r;
  if (r.status !== 'paid') {
    return deny(r.status === 'banned' ? 'this account is not permitted' : 'an active paid membership is required');
  }
  // sow-301: `tier` is reported so a caller can apply a STRICTER tier rule to part of its work without a
  // second authorization round-trip. membershipAuthor uses it to keep publishing creator-gated while letting a
  // paid Network Member post a comment.
  return { ok: true, githubId: r.githubId, login: r.login, source: r.source, status: r.status, tier: r.tier, via: r.via }; // SOW-061 tier; sow-158 P3a via
}

// sow-458: authorizeCreator (the trusted-author publish gate, sow-185/sow-323) is retired with editorial review. It had
// no callers since sow-323; a paid member publishes public directly now.

/**
 * SOW-060: authorize any SIGNED-IN, non-banned caller (the FREE / member tier). Thin wrapper over resolveEffective:
 * a verified token + a fresh, well-shaped overrides mirror is enough, and only a ban is denied (so it inherits the
 * 401-no-token, 401-bad-token, and 403-stale/incomplete-mirror fail-closed behavior verbatim). Used for the FREE
 * perks that carry NO member-only content body: NEWS browse/follow, the follow graph, and news/category prefs.
 * Member-only CONTENT (decrypt/encrypt, Shares, publishing, Discord side effects) stays on authorizePaid.
 */
export async function authorizeMember(request, env, deps = {}) {
  const r = await resolveEffective(request, env, deps);
  if (!r.ok) return r;
  if (r.status === 'banned') return deny('this account is not permitted');
  return { ok: true, githubId: r.githubId, login: r.login, source: r.source, status: r.status, via: r.via }; // SOW-061 tier; sow-158 P3a via
}

/**
 * SOW-077: authorize ANY signed-in caller, INCLUDING a banned account, for a READ-only, non-KV perk (the news feed).
 * Identical to authorizeMember EXCEPT it does NOT deny banned: a ban is a COMMUNITY ban, so a banned account keeps the
 * non-KV reads (it still gets ZERO KV via the activity/follows/prefs gates, which stay on authorizeMember). Keeps the
 * fail-closed token + mirror checks and reports the real `status`, so news analytics stay per-tier.
 */
export async function authorizeSignedIn(request, env, deps = {}) {
  const r = await resolveEffective(request, env, deps);
  if (!r.ok) return r;
  return { ok: true, githubId: r.githubId, login: r.login, source: r.source, status: r.status }; // banned is allowed to read
}

/**
 * SOW-078's cheaper twin of authorizeMember, from when that one asked Stripe. Nothing asks Stripe now (sow-510), so they
 * are one rule under two names, and the callers keep the name they have.
 */
export const authorizeMemberCheap = authorizeMember;

/**
 * Resolve the base64 key for an epoch id (prototype-safe). The current epoch is the MEMBER_CONTENT_KEY secret;
 * retired epochs (during a rotation overlap) live in the optional MEMBER_CONTENT_KEYS JSON map. Returns null
 * for an unknown epoch so the caller fails with a 500 (never a 200 carrying a junk key).
 */
export function resolveEpochKey(env, kid) {
  const currentKid = String(env.MEMBER_CONTENT_KID || '1');
  if (kid === currentKid && env.MEMBER_CONTENT_KEY) return String(env.MEMBER_CONTENT_KEY);
  if (env.MEMBER_CONTENT_KEYS) {
    try {
      const keys = Object.assign(Object.create(null), JSON.parse(env.MEMBER_CONTENT_KEYS));
      if (Object.prototype.hasOwnProperty.call(keys, kid) && typeof keys[kid] === 'string') return keys[kid];
    } catch { /* fall through */ }
  }
  return null;
}

async function readJson(request) {
  try { return await request.json(); } catch { return null; }
}

/**
 * POST /membership/decrypt — body is a v1 .enc envelope. Returns { ok, text } (plaintext markdown) to an
 * effective-paid caller, decrypted with the Worker-held key for the envelope's epoch. The key never leaves.
 */
export async function membershipDecrypt(request, env, deps = {}) {
  // Identity first (a missing/unverifiable token -> 401), then validate the envelope (400), then the
  // authorization decision (403), which depends on the asset type (its AAD).
  const r = await resolveEffective(request, env, deps);
  if (!r.ok) return { status: r.status, body: r.body };

  const envelope = await readJson(request);
  if (!envelope || typeof envelope !== 'object' || typeof envelope.ct !== 'string' || typeof envelope.iv !== 'string') {
    return { status: 400, body: { error: 'bad_request', message: 'a v1 .enc envelope JSON body is required' } };
  }

  // Every member-only asset (an article body, a Share, a comment) opens for a member and for nobody else. The trial that
  // could read Shares and comments ended in 2026.
  if (r.status !== 'paid') {
    const msg = r.status === 'banned' ? 'this account is not permitted' : 'an active paid membership is required';
    // sow-425: "not a member" gets its own code, so a page can say "this is for members" rather than "could not be
    // unlocked right now". A ban and every outage (the deny() cases in resolveEffective) keep `forbidden`, and the
    // status stays 403 either way: nothing here opens anything up.
    return { status: 403, body: { error: r.status === 'banned' ? 'forbidden' : 'membership_required', message: msg } };
  }
  const key = resolveEpochKey(env, String(envelope.kid ?? env.MEMBER_CONTENT_KID ?? '1'));
  if (!key) return { status: 500, body: { error: 'misconfigured', message: 'no member-content key for this epoch' } };
  try {
    const text = await decryptAssetText({ envelope, key });
    return { status: 200, body: { ok: true, text } };
  } catch {
    // AssetAccessError (tamper / wrong key / bad envelope) -> 422, never leak internals or partial data.
    return { status: 422, body: { error: 'undecryptable', message: 'the asset could not be decrypted' } };
  }
}

/**
 * POST /membership/encrypt — body { plaintext, assetId }. Returns { ok, envelope } for a paid author to
 * commit as <assetId>.enc, encrypted under the CURRENT epoch with the Worker-held key.
 *
 * PAID-GATED, and the history matters because the wrong gate here was invisible for nine days. sow-185
 * creator-gated this route (commit 65b867e2) on the reasoning that writing member-only content was a
 * Content-Creator action, which was true while publishing meant Curator. sow-293 then opened members-only
 * sharing to every paid member at the AUTHOR route and left this one creator-gated, so two gates on the same
 * action disagreed and the stricter, earlier one won: a paying Network Member could not publish members-only
 * content OR stage a draft, and the client relabelled the 403 as "an active paid membership is required", so
 * the symptom pointed at billing. sow-323 restores authorizePaid. EVERY members-only publish and every draft
 * save routes through here (planMemberFiles encrypts before the author route is called), so this gate decides
 * whether a paid member can author gated content at all. It is NOT the public-content boundary: what may go
 * PUBLIC is decided in membership-author.mjs, and the trusted-author check there is the only remaining
 * creator-tier gate.
 */
export async function membershipEncrypt(request, env, deps = {}) {
  const auth = await authorizePaid(request, env, deps);
  if (!auth.ok) return { status: auth.status, body: auth.body };

  const body = await readJson(request);
  const plaintext = body?.plaintext;
  const assetId = body?.assetId;
  if (typeof plaintext !== 'string' || !assetId || typeof assetId !== 'string') {
    return { status: 400, body: { error: 'bad_request', message: 'plaintext (string) and assetId (string) are required' } };
  }
  const kid = String(env.MEMBER_CONTENT_KID || '1');
  const key = resolveEpochKey(env, kid);
  if (!key) return { status: 500, body: { error: 'misconfigured', message: 'no member-content key is configured' } };
  const envelope = await encryptAsset({ plaintext, key, assetId, kid });
  return { status: 200, body: { ok: true, envelope } };
}
