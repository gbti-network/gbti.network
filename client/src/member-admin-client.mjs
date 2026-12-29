// SOW-038 P2: the client read path for the admin per-member Stripe-status map, via the signup Worker's
// GET /membership/admin/statuses. Mirrors member-follows-client.mjs: a thin, injectable-fetch wrapper that sends
// the GitHub bearer token. The Worker is the authority (admin-gated, fail-closed); this just relays. Unit-tested
// with a fake fetch (no network). sow-427 adds the prepared-listing transport (preparedAdminRequest).

const trimBase = (signupBase) => String(signupBase || '').replace(/\/$/, '');

export class AdminClientError extends Error {}

/**
 * The Stripe roster maps for the superadmin dashboard. Admin-only (the Worker enforces it). Returns
 * { statuses: { github_id -> stripe status }, tiers: { github_id -> tier }, logins: { github_id -> github_login },
 * pendingGrants: { github_id -> { code, until, tier } } }. `logins` feeds the SOW-091 username fallback;
 * `tiers` is the live Stripe tier (sow-229); `pendingGrants` are coupon redemptions in KV that reconcile has
 * not yet folded into git (sow-229, a display annotation only).
 */
export async function getRosterStatuses({ token, signupBase, fetch = globalThis.fetch }) {
  if (!token || !signupBase) throw new AdminClientError('not signed in');
  const res = await fetch(trimBase(signupBase) + '/membership/admin/statuses', {
    method: 'GET',
    headers: { Authorization: 'Bearer ' + token },
  });
  let data = null;
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) throw new AdminClientError(data?.message || data?.error || `admin statuses request failed (${res.status})`);
  return { statuses: data?.statuses ?? {}, tiers: data?.tiers ?? {}, logins: data?.logins ?? {}, pendingGrants: data?.pendingGrants ?? {} };
}

/**
 * sow-213 R3: the effective bans + grandfather grants from the KV overrides mirror (admin-gated at the Worker),
 * because house/bans.yml + house/grandfathered.yml have left the public repo. THROWS on any failure: these are
 * the AUTHORITATIVE part of the roster, so getOverridesRoster must fail closed/loud (show "overrides
 * unavailable") rather than render a false "nobody banned". `grandfathered` is the full parsed object; `bans`
 * carries per-member github_id + login only (the moderation reason is stripped server-side). Both are in the
 * parsed-YAML shape buildRoster consumes.
 */
export async function getOverridesMaps({ token, signupBase, fetch = globalThis.fetch }) {
  if (!token || !signupBase) throw new AdminClientError('not signed in');
  const res = await fetch(trimBase(signupBase) + '/membership/admin/overrides', {
    method: 'GET',
    headers: { Authorization: 'Bearer ' + token },
  });
  let data = null;
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) throw new AdminClientError(data?.message || data?.error || `admin overrides request failed (${res.status})`);
  return { bans: data?.bans ?? { bans: [] }, grandfathered: data?.grandfathered ?? { grandfathered: [] } };
}

/** sow-403: the members a SUPERADMIN may post a share as (sow-183's Author picker), read from the Worker's
 *  member index. Superadmin-only; the Worker re-verifies the caller, so a refusal throws here. */
export async function getAuthorTargets({ token, signupBase, fetch = globalThis.fetch }) {
  if (!token || !signupBase) throw new AdminClientError('not signed in');
  const res = await fetch(trimBase(signupBase) + '/membership/author/targets', {
    method: 'GET',
    headers: { Authorization: 'Bearer ' + token },
  });
  let data = null;
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) throw new AdminClientError(data?.message || data?.error || `author targets request failed (${res.status})`);
  return Array.isArray(data?.members) ? data.members : [];
}

/** SOW-100: the guild's Discord channels (id, name, type, parentId) for the categories workspace.
 *  Admin-only (the Worker enforces it; KV-cached an hour server-side). */
export async function getDiscordChannels({ token, signupBase, fetch = globalThis.fetch }) {
  if (!token || !signupBase) throw new AdminClientError('not signed in');
  const res = await fetch(trimBase(signupBase) + '/membership/discord-channels', {
    method: 'GET',
    headers: { Authorization: 'Bearer ' + token },
  });
  let data = null;
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) throw new AdminClientError(data?.message || data?.error || `discord channels request failed (${res.status})`);
  return data?.channels ?? [];
}

/** SOW-038 P3: trigger an allow-listed superadmin operation (reconcile / e2e) via the Worker's
 *  POST /membership/admin/ops. Admin-only (the Worker re-checks + holds the dispatch token). Returns
 *  { ok, triggered } or throws AdminClientError. */
export async function triggerAdminOp({ token, signupBase, fetch = globalThis.fetch, action, params }) {
  if (!token || !signupBase) throw new AdminClientError('not signed in');
  const res = await fetch(trimBase(signupBase) + '/membership/admin/ops', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(params ? { action, params } : { action }), // SOW-055: category-migrate carries params
  });
  let data = null;
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) throw new AdminClientError(data?.message || data?.error || `operation failed (${res.status})`);
  return data;
}

/**
 * sow-213 Phase 2b: a GOVERNANCE mutation (ban / unban / grandfather / ungrandfather / role) via the Worker's
 * POST /membership/admin/author.
 *
 * WHY THIS EXISTS RATHER THAN THE LOCAL WRITER. The local path (client/src/admin-ops.mjs) holds a GitHub token
 * and nothing else, so it can write the git half of a governance record and CANNOT write the KV half at all.
 * Through the sow-213 transition every ban and grant must land in both. The Worker holds SIGNUP_KV, so routing
 * these five actions through it makes both halves land in one action, and it is also the only path that can
 * write the private moderation log. Owner decision 2026-08-29.
 *
 * The Worker re-checks the caller's rank server-side; this only relays. Returns the Worker body as-is.
 */
export async function postAdminGovernance({ token, signupBase, fetch = globalThis.fetch, action, payload = {} }) {
  if (!token || !signupBase) throw new AdminClientError('not signed in');
  const res = await fetch(trimBase(signupBase) + '/membership/admin/author', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...payload, action }),
  });
  let data = null;
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) throw new AdminClientError(data?.message || data?.error || `governance action failed (${res.status})`);
  return data ?? {};
}

/** SOW-119: per-coupon usage (counts + redemption records), admin-gated. Sharing needs no server state
 *  since the 2026-07-18 QA feedback: the share URL is the plain visible /codeable-invite/?coupon=<CODE>. */
export async function getCouponUsage({ token, signupBase, fetch = globalThis.fetch }) {
  if (!token || !signupBase) throw new AdminClientError('not signed in');
  const res = await fetch(trimBase(signupBase) + '/membership/admin/coupon-usage', {
    method: 'GET',
    headers: { Authorization: 'Bearer ' + token },
  });
  let data = null;
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) throw new AdminClientError(data?.message || data?.error || `coupon usage request failed (${res.status})`);
  return { usage: data?.usage ?? {}, configFresh: data?.configFresh ?? false };
}

/** sow-291 Phase 2: the coupon POOL (the registry itself, incl. inactive). The registry moved off git into KV
 *  coupons:config, so the manager reads it through the Worker instead of the local checkout, exactly as coupon
 *  usage already does. The Worker gates admin and reads the RAW blob (not freshness-gated), so a stale sync does
 *  not blank the manager. */
export async function getCouponPool({ token, signupBase, fetch = globalThis.fetch }) {
  if (!token || !signupBase) throw new AdminClientError('not signed in');
  const res = await fetch(trimBase(signupBase) + '/membership/admin/coupon-pool', {
    method: 'GET',
    headers: { Authorization: 'Bearer ' + token },
  });
  let data = null;
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) throw new AdminClientError(data?.message || data?.error || `coupon pool request failed (${res.status})`);
  return { coupons: Array.isArray(data?.coupons) ? data.coupons : [] };
}

/** sow-266 Phase 4: the sponsorship inquiries. KV-backed like the coupon pool above, so the client hosts read
 *  them through the Worker rather than from the checkout: there is nothing in git to read. Superadmin-gated at
 *  the Worker, which is the boundary; the host's own role check is convenience. */
export async function getSponsorInquiries({ token, signupBase, fetch = globalThis.fetch }) {
  if (!token || !signupBase) throw new AdminClientError('not signed in');
  const res = await fetch(trimBase(signupBase) + '/membership/admin/sponsor-inquiries', {
    method: 'GET',
    headers: { Authorization: 'Bearer ' + token },
  });
  let data = null;
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) throw new AdminClientError(data?.message || data?.error || `sponsor inquiry request failed (${res.status})`);
  return { ok: true, inquiries: Array.isArray(data?.inquiries) ? data.inquiries : [] };
}

/**
 * sow-231 Phase 3: issued invites, over the bearer token (the extension and npm hosts). The website uses
 * the cookie session against the same routes; the Worker accepts both (`allowCookie`).
 *
 * One function for all three verbs because they share a URL, a gate and an error shape, and splitting them
 * would mean three copies of the same 6 lines drifting apart.
 */
export async function inviteAdminRequest({ token, signupBase, method = 'GET', body = null, fetch = globalThis.fetch }) {
  if (!token || !signupBase) throw new AdminClientError('not signed in');
  const res = await fetch(trimBase(signupBase) + '/membership/admin/invites', {
    method,
    headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let data = null;
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) throw new AdminClientError(data?.message || data?.error || `invite request failed (${res.status})`);
  return data;
}


/**
 * sow-427: a refusal from the prepared-listing routes. Unlike the AdminClientError the transports above throw, it
 * keeps the HTTP `status`, the Worker's `code` (its `error` field) and any list the Worker attached (`details`:
 * `issues`, `missing` or `names`). The agent tool needs all three: a 403 means "you are not a superadmin" and must
 * surface as `forbidden`, while a 400 or 409 is about the listing itself, and the message alone cannot say which.
 */
export class PreparedAdminError extends AdminClientError {
  constructor(message, { status = 0, code = null, details } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function preparedCall(url, { token, method, body, fetch }, what) {
  const res = await fetch(url, {
    method,
    headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let data = null;
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) {
    const list = [data?.issues, data?.missing, data?.names].find(Array.isArray);
    throw new PreparedAdminError(data?.message || data?.error || `${what} failed (${res.status})`,
      { status: res.status, code: typeof data?.error === 'string' ? data.error : null, details: list });
  }
  return data;
}

/**
 * sow-427: the prepared project listings, over the bearer token (the agent server and the extension). The website
 * uses the cookie session against the same route. The Worker gates every verb at authorizeSuperadmin and is the
 * boundary; this only relays. `query` is a plain object of search params (`{ id }`, `{ id, image }`); null and
 * undefined values are left out.
 */
export async function preparedAdminRequest({ token, signupBase, method = 'GET', body = null, query = null, fetch = globalThis.fetch }) {
  if (!token || !signupBase) throw new PreparedAdminError('not signed in', { status: 401, code: 'unauthorized' });
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) if (v !== null && v !== undefined) params.set(k, String(v));
  const qs = params.toString();
  return preparedCall(trimBase(signupBase) + '/membership/admin/prepared' + (qs ? '?' + qs : ''), { token, method, body, fetch }, 'prepared listing request');
}

/** sow-510: the submissions queue over the bearer token. The Worker gates every verb at authorizeSuperadmin. */
export async function submissionsAdminRequest({ token, signupBase, method = 'GET', body = null, fetch = globalThis.fetch }) {
  if (!token || !signupBase) throw new PreparedAdminError('not signed in', { status: 401, code: 'unauthorized' });
  return preparedCall(trimBase(signupBase) + '/membership/admin/submissions', { token, method, body, fetch }, 'submissions request');
}

/**
 * sow-427: stage one image for a prepared listing in the CALLER's own draft image store (the ordinary
 * `POST /membership/draft-image` put, keyed by the caller's account number and `item`). The prepared save then
 * copies it into the listing and deletes the staged copy, so the bytes never have to ride inside the save body.
 */
export async function stagePreparedImage({ token, signupBase, item, name, dataBase64, credit, source, fetch = globalThis.fetch }) {
  if (!token || !signupBase) throw new PreparedAdminError('not signed in', { status: 401, code: 'unauthorized' });
  // sow-517: an image's credit and source, when given, are staged with it and written into its metadata on publish.
  const credits = { ...(credit ? { credit } : {}), ...(source ? { source } : {}) };
  return preparedCall(trimBase(signupBase) + '/membership/draft-image',
    { token, method: 'POST', body: { op: 'put', item, name, dataBase64, ...credits }, fetch }, 'image staging');
}

/**
 * True once a staged image reads back from the caller's draft image store, false while it does not yet. KV is
 * eventually consistent, so an image put a moment ago can be missing from the next Worker invocation, and the prepared
 * save reads the staged images in exactly such an invocation ("Upload these images again before saving"). A 401 or
 * 403 is a sign-in problem rather than a wait, so it throws.
 */
export async function stagedImageReadable({ token, signupBase, item, name, fetch = globalThis.fetch }) {
  if (!token || !signupBase) throw new PreparedAdminError('not signed in', { status: 401, code: 'unauthorized' });
  const q = new URLSearchParams({ name: String(name ?? ''), item: String(item ?? '') });
  const res = await fetch(trimBase(signupBase) + '/membership/draft-image?' + q.toString(), { method: 'GET', headers: { Authorization: 'Bearer ' + token } });
  if (res.status === 401 || res.status === 403) {
    throw new PreparedAdminError(`reading a staged image failed (${res.status})`, { status: res.status, code: res.status === 401 ? 'unauthorized' : 'forbidden' });
  }
  return res.status === 200;
}

/** SOW-058: the superadmin syndication queue (admin-gated read) -> { pending, sent, cancelled, failed }. */
export async function getSyndicationQueue({ token, signupBase, fetch = globalThis.fetch }) {
  if (!token || !signupBase) throw new AdminClientError('not signed in');
  const res = await fetch(trimBase(signupBase) + '/membership/syndication', { method: 'GET', headers: { Authorization: 'Bearer ' + token } });
  let data = null;
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) throw new AdminClientError(data?.message || data?.error || `syndication queue request failed (${res.status})`);
  return data;
}

/** SOW-088: the Manually Syndicate readiness read (destinations + templates + channel map; SUPERADMIN only). */
export async function getSyndicateNow({ token, signupBase, fetch = globalThis.fetch }) {
  if (!token || !signupBase) throw new AdminClientError('not signed in');
  const res = await fetch(trimBase(signupBase) + '/membership/syndicate-now', { method: 'GET', headers: { Authorization: 'Bearer ' + token } });
  let data = null;
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) throw new AdminClientError(data?.message || data?.error || `syndicate-now info failed (${res.status})`);
  return data;
}

/** SOW-088: post one item to one destination NOW (SUPERADMIN only; the Worker renders + sanitizes the template). */
export async function syndicateNow({ destination, item, template, channelId, forwardChannelId, redditKind, bodyTemplate, commentTemplate, devtoIntroTemplate, devtoFooterTemplate, devtoStubTemplate, devtoDraft, token, signupBase, fetch = globalThis.fetch }) {
  if (!token || !signupBase) throw new AdminClientError('not signed in');
  const res = await fetch(trimBase(signupBase) + '/membership/syndicate-now', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ destination, item, template, channelId, forwardChannelId, redditKind, bodyTemplate, commentTemplate, devtoIntroTemplate, devtoFooterTemplate, devtoStubTemplate, devtoDraft }),
  });
  let data = null;
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) throw new AdminClientError(data?.message || data?.error || `syndicate-now failed (${res.status})`);
  return data;
}

/** SOW-058: cancel/reject a pending or approved syndication item (SUPERADMIN only; the Worker enforces it). */
export async function cancelSyndication({ id, token, signupBase, fetch = globalThis.fetch }) {
  if (!token || !signupBase) throw new AdminClientError('not signed in');
  const res = await fetch(trimBase(signupBase) + '/membership/syndication/cancel', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id }),
  });
  let data = null;
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) throw new AdminClientError(data?.message || data?.error || `cancel request failed (${res.status})`);
  return data;
}

/** SOW-058: approve a pending syndication item (SUPERADMIN only) so the drain posts it to every enabled channel. */
export async function approveSyndication({ id, token, signupBase, fetch = globalThis.fetch }) {
  if (!token || !signupBase) throw new AdminClientError('not signed in');
  const res = await fetch(trimBase(signupBase) + '/membership/syndication/approve', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id }),
  });
  let data = null;
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) throw new AdminClientError(data?.message || data?.error || `approve request failed (${res.status})`);
  return data;
}

/** SOW-121: the superadmin Social Queue read (manual-assist tasks: pending + done). */
export async function getSocialQueue({ token, signupBase, fetch = globalThis.fetch }) {
  if (!token || !signupBase) throw new AdminClientError('not signed in');
  const res = await fetch(trimBase(signupBase) + '/membership/social-queue', { method: 'GET', headers: { Authorization: 'Bearer ' + token } });
  let data = null;
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) throw new AdminClientError(data?.message || data?.error || `social queue request failed (${res.status})`);
  return data;
}

/** SOW-121: mark a manual-assist task done or delete it (SUPERADMIN only; the Worker enforces). */
export async function socialQueueAction({ action, id, token, signupBase, fetch = globalThis.fetch }) {
  if (!token || !signupBase) throw new AdminClientError('not signed in');
  const res = await fetch(trimBase(signupBase) + '/membership/social-queue', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, id }),
  });
  let data = null;
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) throw new AdminClientError(data?.message || data?.error || `social queue action failed (${res.status})`);
  return data;
}

/**
 * sow-420: remove one news story from the index, or put it back (SUPERADMIN only; the Worker enforces, and it takes a
 * bearer token as well as the website's cookie). The extension's news reader calls this through /api/news-item.
 */
export async function newsItemDecide({ action, guid, token, signupBase, fetch = globalThis.fetch }) {
  if (!token || !signupBase) throw new AdminClientError('not signed in');
  const res = await fetch(trimBase(signupBase) + '/membership/admin/news-item', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, guid }),
  });
  let data = null;
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) throw new AdminClientError(data?.message || data?.error || `news story ${action} failed (${res.status})`);
  return data;
}
