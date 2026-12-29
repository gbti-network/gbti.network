// sow-185 phase 3a: resolve a member's effective TIER for the publish gates, and build the price -> tier map
// from the Worker / CI env. PURE, node-free, Worker+CI-safe (like membership/tiers.mjs and checkout-prices.mjs).
//
// The STATUS axis (paid / trialing / banned / ...) is resolved by membership/overrides-core.mjs effectiveStatus,
// which folds ban > staff > member grant. This module adds ONLY the tier axis, and it resolves the tier from that
// SAME effectiveStatus { status, source }, so the two can never disagree. Fail closed to TIER.none everywhere.
import { TIER, isTier, buildPriceTierMap } from './tiers.mjs';
import { PRICE_ENV, BILLING_PERIODS } from './checkout-prices.mjs';

// The paid tiers a grandfather grant may name. A grant is a PAID comp, so `none` is NOT a grant tier
// (free = no grant; deplatform = a ban). Shared with scripts/validate-content.mjs.
export const PAID_GRANT_TIERS = Object.freeze([TIER.member, TIER.creator]);

/**
 * Build the priceId -> tier Map that tiers.mjs tierForPrice / deriveMembership consume, from the injected env.
 * Each configured PRICE_ENV[tier][period] var maps its price id to that tier; the legacy STRIPE_PRICE_ID is
 * seeded as MEMBER (via buildPriceTierMap; owner ruling 2026-09-02). Reuses checkout-prices PRICE_ENV so the naming has one
 * source. An empty env yields an empty map, and since 2026-08-11 tierForPrice FAILS CLOSED on that: every
 * price resolves to `none` rather than to creator. An unprovisioned env therefore grants no tier at all,
 * which is the safe direction; it used to grant the highest one.
 */
export function buildEnvPriceTierMap(env = {}) {
  const priceTiers = {};
  for (const tier of [TIER.member, TIER.creator]) {
    for (const period of BILLING_PERIODS) {
      const id = env[PRICE_ENV[tier][period]];
      if (typeof id === 'string' && id) priceTiers[id] = tier;
    }
  }
  const legacy = typeof env.STRIPE_PRICE_ID === 'string' && env.STRIPE_PRICE_ID ? env.STRIPE_PRICE_ID : null;
  return buildPriceTierMap({ priceTiers, legacyPriceId: legacy });
}

/**
 * The tier a grandfather grant confers. The optional `tier` field lets a superadmin (admin+) set any account to
 * a specific paid tier by editing house/grandfathered.yml (superadmin auto-merged per SOW-108). A grant with no
 * tier (every legacy flat grant) or an unrecognized one defaults to MEMBER. The owner flipped this default from
 * creator to member on 2026-08-18 (owner-questions.md Q15), with the consequence stated in the chosen option:
 * the fifteen tierless co-op comps drop to Network Member. They keep everything already published (only a ban
 * drafts content), but classify-pr rejects their next content PR as rejected-not-creator and reconcile drops
 * their Content Creator Discord badge. The escape hatch is an explicit `tier: creator` on any single entry, so
 * anyone who should keep full access is restored by hand without reversing the default.
 */
export function grantTier(grant) {
  const t = grant?.tier;
  return isTier(t) && t !== TIER.none ? t : TIER.member;
}

/**
 * Resolve the effective TIER from effectiveStatus's { source } plus the grant behind it:
 *   staff                  -> creator (admins / superadmins hold full access; the owner path folds roles into source)
 *   grandfather or coupon  -> the grant's tier (default member; owner Q15 2026-08-18)
 *   ban, none, unknown     -> none
 * sow-510: a Stripe price no longer confers a tier, because nothing bought is a membership.
 */
export function resolveEffectiveTier({ source, grant = null } = {}) {
  if (source === 'staff') return TIER.creator;
  if (source === 'grandfather' || source === 'coupon') return grantTier(grant);
  return TIER.none;
}
