// The daily job's half of an accepted invitation: copy each redemption the Worker recorded in KV into the member list every
// gate reads (`overrides:mirror`, section `grandfathered`), so the member no longer depends on the Worker's own grant.
// Reads the edge store via the Cloudflare KV REST API (creds-gated, a reported no-op without them).
//
// sow-510: WHAT IT WRITES HAS NO END DATE, whatever the redemption says. Redemptions made before 2026-12-29 carry a
// one-year `until`, and this job rebuilds the list from them, so copying that date would hand 28 members for life their
// old year back the first time an entry went missing. A redemption is proof somebody was accepted; that is all it is.
//
// AND IT NEVER TOUCHES SOMEBODY WHO IS ALREADY A MEMBER. It used to replace a permanent entry with a one-year one, because
// redeeming an invitation meant taking the "free year, then pay" deal.

import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import { grandfathersFromParsed, grandfatherActive } from '../../membership/overrides-core.mjs';
import { memberGrantLive } from '../../membership/member-grant.mjs';
import { PAID_GRANT_TIERS } from '../../membership/tier-gate.mjs'; // sow-185: the paid tiers a grant may carry
import { couponTier } from '../../membership/coupons.mjs'; // sow-185: the tier a coupon confers
import { writeOverrideToKvRest } from './kv-mirror.mjs'; // sow-213 Step 3: the fold writes grants to the KV mirror, not a git PR

export const COUPONS_PATH = 'house/coupons.yml';
export const COUPON_REASON_PREFIX = 'coupon:';

const KEY_RE = /^redemption:([A-Z0-9]{3,32}):(\d+)$/;

/** List every redemption:<CODE>:<githubId> record from KV. Creds absent -> { available:false }. */
export async function listCouponRedemptions({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const accountId = env.CF_ACCOUNT_ID;
  const namespaceId = env.CF_KV_NAMESPACE_ID;
  const apiToken = env.CF_API_TOKEN;
  if (!accountId || !namespaceId || !apiToken) {
    return { available: false, reason: 'CF credentials not set (CF_ACCOUNT_ID / CF_KV_NAMESPACE_ID / CF_API_TOKEN)' };
  }
  const apiBase = `https://api.cloudflare.com/client/v4/accounts/${accountId}/storage/kv/namespaces/${namespaceId}`;
  const headers = { Authorization: `Bearer ${apiToken}` };

  const names = [];
  let cursor = '';
  do {
    const url = `${apiBase}/keys?prefix=${encodeURIComponent('redemption:')}&limit=1000${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const res = await fetchImpl(url, { headers });
    if (!res?.ok) return { available: false, reason: `KV key list failed (${res?.status})` };
    const data = await res.json();
    for (const k of data?.result ?? []) names.push(k.name);
    cursor = data?.result_info?.cursor || '';
  } while (cursor);

  const redemptions = [];
  // Keys whose VALUE could not be read. The key list above is fail-closed (a failed page aborts the sweep) but a
  // per-record read failure cannot abort it, so it is COUNTED and reported instead of vanishing. It matters
  // because the two consumers differ: the reconcile fold recomputes from redemptions every run and self-heals,
  // while erasure is a ONE-SHOT operator action nobody re-runs, so a record dropped there survives permanently.
  let unreadable = 0;
  // Every key whose SHAPE identifies a redemption, independent of whether its value could be read or parsed.
  // The code and the github_id are both in the key, so a consumer that needs only those (erasure) can work from
  // this and is immune to every value-side failure below. A consumer that needs the record's CONTENT (the grant
  // fold, which reads `life`/`until`/`tier`/`login`) must keep using `redemptions`.
  const matches = [];
  let unmatchedKeys = 0;   // under the redemption: prefix but not this shape: we cannot tell whose they are
  for (const name of names) {
    const m = KEY_RE.exec(name);
    if (!m) { unmatchedKeys++; continue; }
    matches.push({ key: name, code: m[1], githubId: m[2] });
    try {
      const res = await fetchImpl(`${apiBase}/values/${encodeURIComponent(name)}`, { headers });
      if (!res?.ok) { unreadable++; continue; }
      const value = await res.json().catch(() => null);
      if (!value || value.revokedAt) continue; // a superadmin took this membership back (forgetMemberGrant)
      if (value.life !== true && !value.until) continue; // damaged: it does not say anybody was accepted
      // sow-185: `tier` is present only on records written after the Worker began stamping it. An older
      // record carries none and falls back to the registry lookup in planCouponGrants.
      redemptions.push({ code: m[1], githubId: m[2], login: value.login ?? null, redeemedAt: value.redeemedAt ?? null, ...(value.life === true ? { life: true } : { until: value.until }), campaign: value.campaign ?? null, tier: value.tier ?? null });
    } catch {
      // one bad record never aborts the sweep, but it is not silent either
      unreadable++;
    }
  }
  return { available: true, redemptions, unreadable, matches, unmatchedKeys };
}

/**
 * Pure: which redemptions still need an entry on the member list. Per account:
 *   - a live entry of any kind   -> SKIP: they are a member, and nothing about them changes
 *   - no entry, or one that ended -> ADD a membership with no end date
 * A redemption whose own year had already run out, a malformed record and a second one for the same account are dropped.
 *
 * sow-185, owner ruling "TIER IS EXPLICIT, NOT INHERITED": every grant NAMES its tier when it can be known: a tier set by
 * hand on an ended entry, then the one stamped on the redemption, then its campaign's. With none, grantTier's default
 * (`member`) applies when it is read.
 */
export function planCouponGrants({ redemptions = [], grandfatheredParsed = null, couponsParsed = null, now = new Date() } = {}) {
  const existing = grandfathersFromParsed(grandfatheredParsed);
  const grants = [];
  const seen = new Set();
  for (const r of redemptions) {
    const githubId = String(r?.githubId ?? '');
    if (!githubId || !r?.code || seen.has(githubId) || !memberGrantLive(r, now)) continue;
    if (grandfatherActive(githubId, existing, now)) continue;
    seen.add(githubId);
    const tier = [existing.get(githubId)?.tier, r?.tier, couponTier(couponsParsed, r.campaign), couponTier(couponsParsed, r.code)]
      .find((t) => PAID_GRANT_TIERS.includes(t)) ?? null;
    grants.push({
      githubId,
      login: typeof r.login === 'string' && /^[a-z0-9-]+$/i.test(r.login) ? r.login.toLowerCase() : null,
      code: r.code,
      ...(tier ? { tier } : {}),
    });
  }
  grants.sort((a, b) => a.githubId.localeCompare(b.githubId));
  return { grants };
}

/** The entry one planned grant becomes. No `until`: on this list, that is what "for life" has always looked like. */
export const grantEntry = (g) => ({
  ...(g.login ? { login: g.login } : {}),
  reason: `${COUPON_REASON_PREFIX}${g.code}`,
  ...(g.tier ? { tier: g.tier } : {}),
});

/**
 * sow-185: read the coupon registry (parsed) from disk, for the fold's tier lookup. Returns null rather
 * than throwing when the file is missing or unparseable: a coupon registry we cannot read must not abort
 * the fold, it just costs the registry fallback, and the grant then folds exactly as it did before this
 * field existed. Fails toward the OLD behaviour, never toward a wrong tier.
 */
export function readCouponsFromDisk(root) {
  try {
    return yaml.load(fs.readFileSync(path.join(root, COUPONS_PATH), 'utf8'));
  } catch {
    return null;
  }
}

/** The sync: list the redemptions, plan the entries that are missing, and write each one to the member list in KV. */
export async function syncCouponGrants({
  env = process.env,
  fetchImpl = globalThis.fetch,
  now = new Date(),
  listRedemptions = listCouponRedemptions,
  readGrandfathered = null,
  readCoupons = null,
  writeGrant = null,
} = {}) {
  const kv = await listRedemptions({ env, fetchImpl });
  if (!kv.available) return { synced: false, reason: kv.reason };
  if (!kv.redemptions?.length) return { synced: false, reason: 'no redemptions in KV' };

  // sow-213 Step 3: the grants source is the KV mirror now (house/grandfathered.yml is deleted). readGrandfathered
  // is injected to return { parsed: { grandfathered: [...] } } read from the mirror. A NULL result (creds missing
  // or a read error) SKIPS LOUDLY rather than fabricating an empty grants set that would re-grant everyone.
  const current = readGrandfathered ? await readGrandfathered() : null;
  if (!current?.parsed) {
    // LOUD ON PURPOSE. A silent skip here means a member redeems a coupon and never receives the grant, with
    // nothing anywhere saying so, which is exactly the class of failure this repository keeps being bitten by.
    return {
      synced: false,
      reason:
        'cannot read the grants source (the overrides:mirror in KV). ' +
        `${kv.redemptions.length} redemption(s) exist; how many still NEED a grant cannot be determined.`,
      redemptions: kv.redemptions.length,
    };
  }

  // sow-185: an unreadable coupon registry is NOT fatal here (see readCouponsFromDisk). It costs the
  // registry step of the tier precedence, not the fold.
  const couponsParsed = readCoupons ? await readCoupons() : null;

  const { grants } = planCouponGrants({ redemptions: kv.redemptions, grandfatheredParsed: current.parsed, couponsParsed, now });
  if (!grants.length) return { synced: false, reason: 'all redemptions already granted', redemptions: kv.redemptions.length };

  // Write each planned grant straight to the KV mirror (read-before-write per entry, refuse on an absent mirror,
  // mark source:'kv'). No house PR: person-keyed grant state is deletable edge state now, not public git. All
  // mirror writers share the `overrides-writers` concurrency group so no two read-modify-writes overlap. The
  // entry is grantEntry's; `github_id` + `source` are stamped by applyKvOverride.
  const write = writeGrant || ((args) => writeOverrideToKvRest({ env, fetchImpl, ...args }));
  let written = 0;
  const errors = [];
  for (const g of grants) {
    const r = await write({ section: 'grandfathered', githubId: g.githubId, entry: grantEntry(g), remove: false });
    if (r.written) written += 1;
    else errors.push(`${g.githubId}: ${r.reason}`);
  }
  if (errors.length) {
    // Fail LOUD: a member who redeemed a coupon and did not get their grant is exactly the silent failure this
    // fold exists to prevent, so the reason names every id that did not land.
    return { synced: written > 0, additions: written, errors, reason: `grant write failed for: ${errors.join('; ')}` };
  }
  return { synced: true, additions: written };
}
