// SOW-061: the effective TIER bucket for extension usage analytics, derived with the SAME precedence as the real
// access gate (ban > staff > member grant) via `effectiveStatus`, so an analytics cohort can NEVER drift
// from the access decision. Pure + node-free + PII-FREE: a github_id is used ONLY to look up overrides; the return
// is ONLY a tier string (never an id/login/anything joinable). Consumed by workers/signup/analytics.mjs (P2).

import { memberGrantLive } from './member-grant.mjs';
import { effectiveStatus, bansFromParsed, rolesFromParsed, grandfathersFromParsed } from './overrides-core.mjs';

// The CLOSED analytics event vocabulary. A value outside this set is never recorded (recordUsage drops it), so a
// typo can never create a junk dimension / unbounded cardinality.
export const USAGE_EVENTS = Object.freeze([
  'status_check', 'news_view', 'save', 'follow', 'browse_activity', 'publish_attempt',
]);

// The CLOSED tier vocabulary. 'paid'=member, 'none'=non-member, plus 'banned', 'anonymous' (no/invalid token) and
// 'unknown' (the member list could not be read) so an outage or a ban is never silently miscounted as a real tier.
// 'trialing', 'expired' and 'cancelled' are no longer produced (sow-510: there is nothing to lapse from); they stay in
// the list because older recorded events carry them.
export const USAGE_BUCKETS = Object.freeze([
  'paid', 'trialing', 'expired', 'cancelled', 'none', 'banned', 'anonymous', 'unknown',
]);

const KNOWN_BUCKET = new Set(USAGE_BUCKETS);

/** True iff `e` is in the closed event vocabulary, so recordUsage can drop anything else (no junk dimensions). */
export function isUsageEvent(e) {
  return USAGE_EVENTS.includes(e);
}

/**
 * Build the { bans, roles, grandfathers } override Maps from the reconcile-written overrides mirror, using the EXACT
 * same shape the gate's resolveEffective consumes (mirror.bans / mirror.roles / mirror.grandfathered). Returns null
 * when the mirror is missing or a section is absent, so the caller can say it does not know.
 */
export function overridesFromMirror(mirror) {
  if (!mirror || typeof mirror !== 'object') return null;
  const { bans, roles, grandfathered } = mirror;
  if (bans == null || roles == null || grandfathered == null) return null;
  return {
    bans: bansFromParsed(bans),
    roles: rolesFromParsed(roles),
    grandfathers: grandfathersFromParsed(grandfathered),
  };
}

/**
 * The bucket one account counts in, by the SAME rule the gates use:
 *   - no github_id (anonymous / invalid token)  -> 'anonymous'
 *   - with the member list                      -> effectiveStatus (banned, paid or none)
 *   - without it                                -> 'paid' when the account holds a live grant of its own, else 'unknown'
 */
export function usageBucket({ githubId = null, grant = null, overrides = null, now = new Date() } = {}) {
  if (!githubId) return 'anonymous';
  if (!overrides) return memberGrantLive(grant, now) ? 'paid' : 'unknown';
  const eff = effectiveStatus(githubId, grant, overrides, now);
  return KNOWN_BUCKET.has(eff.status) ? eff.status : 'unknown';
}
