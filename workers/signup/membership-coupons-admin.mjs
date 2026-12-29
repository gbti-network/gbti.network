// Admin-gated: who came in under each campaign. The campaigns themselves are `coupons:config`; this module serves the
// history beside them. authorizeAdmin runs FIRST (token -> github_id -> role from the fresh KV overrides mirror, fail
// closed).
//
// THE COUNT IS PER CAMPAIGN AND THE RECORDS ARE PER CODE: a personal invitation is recorded under its own code, so each
// record is listed under the campaign it names (sow-510), or under its code when it names none.
//
// KV: redemption:<CODE>:<githubId>, one record per person, written at sign-in.

import { authorizeAdmin } from './membership-admin.mjs';
import { readCouponsConfig } from './coupons.mjs';
import { normalizeCouponCode } from '../../membership/coupons.mjs';

/** GET /membership/admin/coupon-usage -> { ok, usage: { CODE: { count, redemptions: [...] } } } */
export async function membershipCouponUsage(request, env, { authorize = authorizeAdmin, now = new Date(), ...deps } = {}) {
  const auth = await authorize(request, env, deps);
  if (!auth.ok) return { status: auth.status, body: auth.body };
  const kv = env.SIGNUP_KV;

  const config = await readCouponsConfig(kv, now);
  const codes = (config?.coupons ?? []).map((c) => c.code);
  const usage = {};

  // Redemption records: one list sweep over the redemption: prefix (complete + cheap at this scale).
  const byCampaign = new Map();
  let cursor;
  do {
    const page = await kv.list({ prefix: 'redemption:', cursor });
    for (const k of page.keys ?? []) {
      const m = /^redemption:([A-Z0-9]{3,32}):(\d+)$/.exec(k.name);
      if (!m) continue;
      let rec = null;
      try { rec = await kv.get(k.name, 'json'); } catch { rec = null; } // one bad record never hides the rest
      if (!rec) continue;
      const campaign = normalizeCouponCode(rec.campaign || m[1]);
      if (!byCampaign.has(campaign)) byCampaign.set(campaign, []);
      byCampaign.get(campaign).push({ githubId: m[2], login: rec.login ?? null, redeemedAt: rec.redeemedAt ?? null, removed: Boolean(rec.revokedAt) });
    }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);

  for (const code of new Set([...codes, ...byCampaign.keys()])) {
    const campaign = (config?.coupons ?? []).find((c) => c.code === code) || null;
    const redemptions = (byCampaign.get(code) ?? []).sort((a, b) => String(b.redeemedAt).localeCompare(String(a.redeemedAt)));
    usage[code] = { count: redemptions.length, active: campaign?.active ?? null, redemptions };
  }

  return { status: 200, body: { ok: true, usage, configFresh: Boolean(config) } };
}
