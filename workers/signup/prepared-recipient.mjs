// sow-480: is the account a prepared invitation is TIED to already a member?
//
// Somebody who is a member already is not made one by the invitation, so the claim page leaves out the line that says it
// will. The admin route asks this once, when a tied listing is saved, and stores the answer on the listing.
//
// THE SAME RULE AS THE GATES (sow-510: the member list plus the account's own grant, and never Stripe). signup.mjs
// imports readFreshOverrides from here, so the two answers cannot drift apart.
//
// THREE ANSWERS, NEVER A THROW: true (a member), false (not one), null (could not tell). Nothing here logs: the answer
// is about a person.

import { effectiveStatus } from '../../membership/overrides-core.mjs';
import { overridesFromMirror } from '../../membership/usage-bucket.mjs';
import { GITHUB_ID_RE } from '../../membership/prepared-listings-shared.mjs';
import { readCouponGrant } from './coupons.mjs';
import { OVERRIDES_KV_KEY, MAX_OVERRIDES_AGE_MS } from './membership-content.mjs';

/**
 * The overrides mirror folded for effectiveStatus, or null when it is absent, stale or malformed. A KV error THROWS,
 * so each caller keeps its own failure answer (resolveSignupRole's catch answers `locked`).
 */
export async function readFreshOverrides(kv, now) {
  const mirror = await kv?.get(OVERRIDES_KV_KEY, 'json');
  if (!mirror?.generatedAt) return null;
  const ageMs = now.getTime() - new Date(mirror.generatedAt).getTime();
  if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > MAX_OVERRIDES_AGE_MS) return null;
  return overridesFromMirror(mirror);
}

/** true when `githubId` is a member now, false when the list was read and says not (or banned), null when it was not. */
export async function recipientIsMember({ env = {}, kv = env?.SIGNUP_KV, githubId, now = new Date() } = {}) {
  const id = String(githubId ?? '');
  if (!GITHUB_ID_RE.test(id)) return null;
  let overrides = null;
  try { overrides = await readFreshOverrides(kv, now); } catch { overrides = null; }
  if (!overrides) return null;
  return effectiveStatus(id, await readCouponGrant(kv, id, now), overrides, now).status === 'paid';
}
