// SOW-011: the membership-status oracle. The clients (the site, the extension, the npm host) cannot read the member list,
// so they ask the Worker. We authenticate the caller by their GitHub token or session cookie, resolve the immutable
// github_id, and answer with the same rule every gate uses (ban > staff > member grant). The token is used read-only to
// identify the caller and is never stored.
//
// sow-510: Stripe is not asked. Nothing bought is a membership, and no end date is reported, because there is none.
//
// Returns { status, body } so the router can wrap it in json() with CORS headers. Pure over injected
// fetch/clients, so it is unit-tested with fakes (no network, no secrets).

import { githubFetchUser } from './oauth.mjs';
import { resolveIdentity } from './identity.mjs'; // sow-158 Phase 1b: bearer-or-cookie identity
import { rolesFromParsed, roleOf, newsEditorsFromParsed, isNewsEditor, canEditNews, effectiveStatus as effectiveStatusOf } from '../../membership/overrides-core.mjs';
import { OVERRIDES_KV_KEY, MAX_OVERRIDES_AGE_MS } from './membership-content.mjs';
import { recordUsage } from './analytics.mjs'; // SOW-061: usage analytics seam
import { readCouponGrant } from './coupons.mjs'; // a grant the daily job has not copied into the member list yet
import { usageBucket, overridesFromMirror } from '../../membership/usage-bucket.mjs'; // SOW-061: effective tier bucket
import { resolveEffectiveTier } from '../../membership/tier-gate.mjs'; // sow-185: the tier behind the status
import { TIER } from '../../membership/tiers.mjs'; // sow-185: the tier axis (none < member < creator)
import { memberFolderFor } from './member-folder.mjs'; // sow-428: the caller's GBTI name (folder), which can differ from the login

// SOW-046 C: best-effort read of the caller's NEWS-CURATOR capability from the KV overrides mirror. Used ONLY to
// hint the client UI (show the "Add to Discord" action); the Worker re-checks server-side on every publish, so a
// stale/absent mirror just hides the button (fail-closed for the capability, never for the status itself).
// Read + validate the overrides mirror ONCE (present + fresh), reused for the curator hint AND the SOW-061 analytics
// bucket so the status check makes a single KV read. Returns the mirror or null (stale/absent -> null).
async function readFreshMirror(env, now = new Date()) {
  try {
    const mirror = await env.SIGNUP_KV.get(OVERRIDES_KV_KEY, 'json');
    if (!mirror || !mirror.generatedAt) return null;
    const ageMs = now.getTime() - new Date(mirror.generatedAt).getTime();
    if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > MAX_OVERRIDES_AGE_MS) return null;
    return mirror;
  } catch {
    return null;
  }
}

// The caller's NEWS-CURATOR capability from the mirror (UI hint only; the Worker re-checks on every publish, so a
// stale/absent mirror just hides the button, fail-closed for the capability, never for the status itself).
function computeCanCurate(mirror, githubId) {
  if (!mirror || mirror.roles == null || typeof mirror.roles !== 'object' || Array.isArray(mirror.roles)) return false;
  const role = roleOf(githubId, rolesFromParsed(mirror.roles));
  return canEditNews(role, isNewsEditor(githubId, newsEditorsFromParsed(mirror.roles)));
}

export async function membershipStatus(request, env, { fetchImpl = globalThis.fetch, fetchUser = githubFetchUser, verifyCookie, now = new Date(), folderFor = memberFolderFor } = {}) {
  // SOW-061: a status check with no resolvable identity is an 'anonymous' usage event, recorded before the 401.
  const anon = () => recordUsage(env, { tier: 'anonymous', event: 'status_check', request });
  // sow-158 Phase 1b: the oracle also accepts the website session cookie (allowCookie). It is a GET, so there is
  // no CSRF gate; a bearer caller is resolved exactly as before. Any auth failure still records the anon event.
  const id = await resolveIdentity(request, env, { fetchImpl, fetchUser, ...(verifyCookie ? { verifyCookie } : {}), now, allowCookie: true });
  if (!id.ok) { anon(); return { status: id.status, body: id.body }; }
  const githubId = String(id.githubId);
  const login = id.login;

  const mirror = await readFreshMirror(env, now); // one read, reused for the curator hint + the analytics bucket
  const overrides = overridesFromMirror(mirror);
  // Read only when it can matter: a member on the list, or a banned account, is decided without it.
  const listed = overrides ? effectiveStatusOf(githubId, null, overrides, now) : null;
  const grant = listed && listed.status !== 'none' ? null : await readCouponGrant(env.SIGNUP_KV, githubId, now);
  const canCurate = computeCanCurate(mirror, githubId); // SOW-046 C: UI hint only; the Worker re-checks on publish
  // The one answer, reused for the analytics cohort and the response. 'unknown' when the member list cannot be read and
  // the account holds no grant of its own: "could not look", which no client may read as "not a member".
  const effectiveStatus = usageBucket({ githubId, grant, overrides, now });
  const role = roleOf(githubId, overrides?.roles ?? new Map());
  // The tier fails closed to none, and NO fresh mirror -> none: the gate denies on a stale or absent mirror, so the page
  // must not offer what the gate would refuse.
  const eff = overrides ? effectiveStatusOf(githubId, grant, overrides, now) : null;
  const paidTier = eff ? resolveEffectiveTier({ source: eff.source, grant: grant ?? overrides.grandfathers.get(githubId) }) : TIER.none;
  recordUsage(env, { tier: effectiveStatus, event: 'status_check', request });
  // sow-428: `folder` is the caller's GBTI name, members/<folder>/, from the members index. It is what every client
  // uses as "my folder" (paths, own-content lists, self checks); `login` stays the GitHub login. For a member whose
  // name was never changed by hand the two agree, and an index outage falls back to the lowercased login.
  const folder = await folderFor(env, githubId, login, { fetchImpl });
  // `status` was the Stripe half of the answer. It repeats effectiveStatus now, for clients that still read it.
  return { status: 200, body: { ok: true, github_id: githubId, login: login || null, folder, status: effectiveStatus, effectiveStatus, role, canCurate, paidTier } };
}
