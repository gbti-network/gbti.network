// sow-518: "this address was published a moment ago". The site builds a page about three minutes after its pull request
// merges, and someone can open the address before that. The site's 404 page asks here, so they read that the page is on
// its way instead of that it does not exist.
//
// The record is the address and a time, nothing about a person, and it deletes itself. Public content only: an item for
// members has no page to wait for, and saying so would tell a stranger that it exists.
import { itemPath } from '../../membership/item-path.mjs';
import { TYPE_FOLDERS } from '../../membership/prepared-listings.mjs';

export const JUST_PUBLISHED_TTL_SECONDS = 15 * 60;
const PREFIX = 'just-published:';

/** Remember the address of an item whose pull request just opened. Best-effort: a failed write costs only the nicer page. */
export async function markJustPublished(kv, { type, slug, visibility = 'public', now = new Date() } = {}) {
  const path = visibility === 'public' ? itemPath(`/${TYPE_FOLDERS[type] ?? ''}/${slug}/`) : '';
  if (!kv || !path) return false;
  try { await kv.put(`${PREFIX}${path}`, JSON.stringify({ at: now.toISOString() }), { expirationTtl: JUST_PUBLISHED_TTL_SECONDS }); return true; } catch { return false; }
}

/**
 * GET /publishing?path=/projects/x/ -> { ok, publishing, at }. Anonymous. One KV read for a well-formed address and none
 * for anything else, so it takes no per-visitor counter: the counter itself would cost a write on every missing page.
 */
export async function publishingRead(request, env, { kv = env?.SIGNUP_KV } = {}) {
  const path = itemPath(new URL(request.url).searchParams.get('path'));
  let rec = null;
  if (kv && path) { try { rec = await kv.get(`${PREFIX}${path}`, { type: 'json' }); } catch { rec = null; } }
  return { status: 200, body: rec?.at ? { ok: true, publishing: true, at: String(rec.at) } : { ok: true, publishing: false } };
}
