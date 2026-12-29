// SOW-119, reworked by sow-510 phase 1: AN INVITATION ACCEPTED AT SIGN-IN, and the grant it writes.
//
// Owner, 2026-12-28: "Personal links only." Membership is for life and is given to somebody who was accepted, so the
// ONLY thing that grants it here is an invitation issued to one person (`invite:<CODE>`, single use). The shared
// campaign codes (one public string anybody could use, no limit) grant nothing any more. A campaign is a LABEL now: it
// says where somebody came from. It carries no length, no limit and no authority, so a campaign that is switched off,
// or a registry that cannot be read, never voids an invitation already in somebody's inbox.
//
// A successful redemption writes:
//   coupon-grant:<githubId>              { code, campaign, redeemedAt, life: true }  what makes them a member at once
//   redemption:<CODE>:<githubId>         the same record, keyed per code: the history, and what the daily job folds
//   redemptions:<CAMPAIGN>               a counter of the people each campaign brought in
// Everything FAILS CLOSED: an unknown, used, revoked or expired invitation, or any KV error, means no grant, and the
// sign-in carries on as a free account.
//
// THE FIELD NAMES STILL SAY COUPON, and the records do too, because they are live data with readers in the daily job,
// the erasure tool, the backups and the Admin screens. "Coupon" in this file means an invitation.

import { redemptionKey, redemptionCountKey, COUPONS_MIRROR_KEY, couponTier, normalizeCouponCode } from '../../membership/coupons.mjs';
import { inviteIsRedeemable, markInviteRedeemed, bindingRefuses } from '../../membership/invites.mjs'; // sow-231 Phase 2; sow-427 binding
import { memberGrantLive } from '../../membership/member-grant.mjs';
import { readInviteOrThrow, writeInvite } from './invites-store.mjs';
// The same 48h freshness bound the overrides mirror uses (a local constant, not an import from
// membership-content: that module imports THIS one for the fast-path grant, and a cycle helps nobody).
const MAX_COUPONS_CONFIG_AGE_MS = 48 * 60 * 60 * 1000;

export const COUPON_GRANT_PREFIX = 'coupon-grant:';
export const couponGrantKey = (githubId) => `${COUPON_GRANT_PREFIX}${String(githubId)}`;

/** The campaign labels (`coupons:config`), freshness-guarded: stale or absent answers null. */
export async function readCouponsConfig(kv, now = new Date()) {
  try {
    const mirror = await kv?.get(COUPONS_MIRROR_KEY, 'json');
    if (!mirror || !mirror.generatedAt) return null;
    const ageMs = now.getTime() - new Date(mirror.generatedAt).getTime();
    if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > MAX_COUPONS_CONFIG_AGE_MS) return null;
    return mirror;
  } catch {
    return null;
  }
}

/**
 * The invitation this code opens, when it can still be accepted, else null. A shared campaign code is never one. A KV error
 * THROWS, so no caller can read an outage as "this invitation has closed".
 */
export async function resolveRedeemable(kv, code, now = new Date()) {
  if (!code) return null;
  const invite = await readInviteOrThrow(kv, code);
  return invite && inviteIsRedeemable(invite, now) ? invite : null;
}

/** Validate a ?coupon= param for the signed state: the invitation's code when it can be accepted NOW, else ''. */
export async function validateCouponParam(kv, code, now = new Date()) {
  try { return (await resolveRedeemable(kv, code, now))?.code ?? ''; } catch { return ''; }
}

/**
 * sow-427 (amendment 6): every reason an invitation would grant nothing, by name. redeemCoupon and the claim page both
 * decide from these, so the page can never say "sign in to accept" for something the sign-in would then refuse.
 *
 * GONE WITH THE FREE YEAR (sow-510): a used-up year, the lock that outlived an erasure so nobody could take a second
 * free year, and the campaign's cap. Somebody whose earlier grant ended, or who erased their account, can be invited
 * again like anybody else.
 */
export const COUPON_REFUSAL = Object.freeze({
  grantActive: 'grant_active', // already a member through an earlier invitation (handed back; nothing new)
  notRedeemable: 'not_redeemable', // unknown, used, revoked or expired, or a shared code
  boundElsewhere: 'bound_elsewhere', // sow-427: the invitation is tied to another account
  unreadable: 'unreadable', // a KV read failed: fail closed
});

/**
 * WHY a redemption would grant nothing, or null when it would make this account a member. PURE over the two records
 * redeemCoupon reads, and redeemCoupon decides through it, so the two cannot disagree. The live grant is asked about
 * first: it is what makes the sign-in safe to repeat (GitHub, then the later Discord link, run it twice).
 */
export function couponRefusalReason({ existing = null, invite = null, githubId = null, now = new Date() } = {}) {
  if (memberGrantLive(existing, now)) return COUPON_REFUSAL.grantActive;
  if (!invite) return COUPON_REFUSAL.notRedeemable;
  // A refused account leaves the invitation unused, so the person it was tied to can still accept it.
  if (bindingRefuses(invite, githubId)) return COUPON_REFUSAL.boundElsewhere;
  return null;
}

/**
 * Read what redeemCoupon decides on, and say whether it would make `githubId` a member right now. Returns
 * `{ reason, existing, invite }`, where `reason` is a COUPON_REFUSAL value or null. Writes nothing. A KV error is
 * `unreadable`, never null.
 */
export async function couponRedemptionCheck({ kv, code, githubId, now = new Date() } = {}) {
  const none = { existing: null, invite: null };
  if (!kv || !code || !githubId) return { reason: COUPON_REFUSAL.notRedeemable, ...none };
  try {
    const existing = await kv.get(couponGrantKey(githubId), 'json');
    if (memberGrantLive(existing, now)) return { reason: COUPON_REFUSAL.grantActive, ...none, existing };
    const invite = await resolveRedeemable(kv, code, now);
    return { reason: couponRefusalReason({ existing, invite, githubId, now }), existing: null, invite };
  } catch {
    return { reason: COUPON_REFUSAL.unreadable, ...none };
  }
}

/** The campaign's tier, best effort: grantTier already reads a record without one as a member. */
async function tierOf(kv, campaign, now) {
  try { return couponTier(await readCouponsConfig(kv, now), campaign); } catch { return null; }
}

/**
 * Accept invitation `code` for `githubId`. Returns the grant plus `already` (true: they held a live one, and nothing
 * was written) or null when nothing was granted.
 */
export async function redeemCoupon({ kv, code, githubId, login = null, now = new Date() } = {}) {
  if (!kv || !code || !githubId) return null;
  try {
    const { reason, existing, invite } = await couponRedemptionCheck({ kv, code, githubId, now });
    if (existing) return { ...existing, already: true };
    if (reason) return null;

    // `code` is the invitation's own, which is the provenance the member list keeps (`reason: coupon:<CODE>`);
    // `campaign` is the label it was issued under, which a code minted for one person does not reveal by itself.
    const campaign = normalizeCouponCode(invite.campaign);
    const tier = await tierOf(kv, campaign, now);
    const record = {
      code: invite.code,
      campaign,
      redeemedAt: now.toISOString(),
      life: true,
      ...(tier ? { tier } : {}),
      ...(login ? { login: String(login) } : {}),
    };
    await kv.put(couponGrantKey(githubId), JSON.stringify(record));
    await kv.put(redemptionKey(invite.code, githubId), JSON.stringify(record));
    // sow-279: how many people this campaign has brought in, this one included, for the owner's notice. NOT ATOMIC, and
    // accepted: two at the same moment can report one number. Nothing is decided from it.
    const redemptionCount = (Number(await kv.get(redemptionCountKey(campaign))) || 0) + 1;
    await kv.put(redemptionCountKey(campaign), String(redemptionCount));

    // MARK THE INVITATION ONLY NOW, AFTER A GRANT WAS WRITTEN. Every early return above leaves it unused on purpose:
    // burning a single-use link for nothing is the worst outcome available, and the sign-in runs this twice. A failed
    // mark does not undo the grant; the worst case is a used invitation that still reads as issued.
    const { next, changed } = markInviteRedeemed(invite, { githubId, login, now });
    if (changed) await writeInvite(kv, next);
    return { ...record, redemptionCount, already: false };
  } catch {
    return null; // a KV hiccup never breaks signup
  }
}

/** This account's own grant record while it is live, else null. A store that cannot be read answers null. */
export async function readCouponGrant(kv, githubId, now = new Date()) {
  try {
    const grant = await kv?.get(couponGrantKey(githubId), 'json');
    return memberGrantLive(grant, now) ? grant : null;
  } catch {
    return null;
  }
}

/**
 * A superadmin removed this person's membership: take back what their invitation gave them, so it stays removed.
 *
 * Without this, "Remove" took them off the member list and nothing else. Their own grant still said "member", and the
 * next daily job read their redemption and put them back on the list. A one-year grant hid that, because the year ran
 * out; a grant for life never does. The redemption is stamped rather than deleted, so the history still says they were
 * here. A later invitation, or a grant by hand, works as it does for anybody. Throws when the store fails: the caller
 * refuses the removal rather than report one that did not happen. Returns whether anything was taken back.
 */
export async function forgetMemberGrant(kv, githubId, now = new Date()) {
  const id = String(githubId);
  let changed = false;
  let cursor;
  do {
    const page = await kv.list({ prefix: 'redemption:', ...(cursor ? { cursor } : {}) });
    for (const k of page?.keys ?? []) {
      if (!k.name.endsWith(`:${id}`)) continue;
      const rec = await kv.get(k.name, 'json');
      if (!rec || rec.revokedAt) continue;
      await kv.put(k.name, JSON.stringify({ ...rec, revokedAt: now.toISOString() }));
      changed = true;
    }
    cursor = page?.list_complete === false ? page.cursor : null;
  } while (cursor);
  if (await kv.get(couponGrantKey(id), 'json')) { await kv.delete(couponGrantKey(id)); changed = true; }
  return changed;
}
