// sow-279: the owner-facing coupon-redemption notice. Two PURE helpers, node-free (no fetch, no KV), so the
// decision ("did a NEW grant happen, and what does the owner read") is unit-tested without a network.
//
// WHY THIS EXISTS. An accepted invitation makes somebody a member for life the moment they sign in, with nobody looking at
// it first. This email is how the owner sees each one, in time to take it back. The Worker fires the notice; these
// helpers own the two decisions it must get right.
//
// FIRE EXACTLY ONCE PER MEMBER. redeemCoupon returns { ...record, already } and is idempotent: the signup
// chain runs it twice (the GitHub leg, then the deferred Discord leg), and the second run returns
// `already: true` against the grant the first wrote. newRedemptionRecord returns a record ONLY for a
// genuinely new grant, so the caller notifies on the GitHub leg and never on the Discord re-run.
//
// THE HTML BODY (2026-08-26) is built from the shared operational layout in membership/mail-ops.mjs rather
// than hand-rolled here, so this notice looks like every other ops email the owner receives and inherits the
// escaping and the dark-mode-safe colours from one place. That module is node-free, which is what lets this
// helper keep running inside the Worker. The PLAIN TEXT body is untouched: it is the fallback, it is already
// correct, and the two parts must carry the same facts in the same order, because an email whose halves
// disagree is worse than either half alone.

import { opsEmail } from './mail-ops.mjs';
import { memberGrantLive } from './member-grant.mjs';

/**
 * The record to notify on, or null when there is nothing new to announce.
 * @param couponGrant the redeemCoupon result: `{ code, campaign?, tier?, life, redeemedAt, login?, already }`,
 *                    or null when no redemption happened.
 * @param identity    `{ githubId, login? }` from the signup, so the notice can name the member even when the
 *                    grant record omitted the login.
 * @returns `{ code, campaign, tier, redeemedAt, login, githubId, redemptionCount }` for a NEW grant, else null.
 */
export function newRedemptionRecord(couponGrant, { githubId, login = null } = {}) {
  // Null (no redemption) or an idempotent re-run (already === true) is nothing to announce. Anything else is a
  // grant written in THIS run.
  if (!couponGrant || couponGrant.already === true || !memberGrantLive(couponGrant)) return null;
  return {
    code: couponGrant.code ? String(couponGrant.code) : '',
    campaign: couponGrant.campaign ? String(couponGrant.campaign) : (couponGrant.code ? String(couponGrant.code) : ''),
    tier: couponGrant.tier ? String(couponGrant.tier) : 'member',
    redeemedAt: couponGrant.redeemedAt ? String(couponGrant.redeemedAt) : '',
    login: couponGrant.login ? String(couponGrant.login) : (login ? String(login) : ''),
    githubId: githubId === undefined || githubId === null ? '' : String(githubId),
    // sow-279: the running per-code total INCLUDING this redemption, supplied by redeemCoupon which already
    // holds it. 0 means "not supplied" rather than "zero redemptions", since a record only exists because one
    // just happened; the notice therefore omits the line rather than printing a number it cannot stand behind.
    redemptionCount: Number(couponGrant.redemptionCount) > 0 ? Number(couponGrant.redemptionCount) : 0,
  };
}

/**
 * The owner-facing email for one new redemption. Pure projection of a record from newRedemptionRecord.
 * Carries no secret and no member email: only the public grant facts the owner needs to spot abuse.
 *
 * sow-279 `selfTest`: the weekly credential-health probe sends a real email through this same helper, so that
 * what is exercised weekly is the path a real redemption takes rather than a copy of it. The flag exists only
 * to make that email UNMISTAKABLE. A weekly notice that reads like a redemption would train the owner to
 * ignore the one line this control exists to make them read, which would break the alarm more thoroughly than
 * leaving it untested. Nothing else branches on it.
 * @returns `{ subject, text, html }`. The text body is the fallback and stays authoritative on the facts.
 */
export function couponRedemptionNotice(record, { selfTest = false } = {}) {
  const code = record?.code ? String(record.code) : '(unknown code)';
  const campaign = record?.campaign ? String(record.campaign) : '';
  const login = record?.login ? String(record.login) : '(unknown github login)';
  const githubId = record?.githubId ? String(record.githubId) : '?';
  const tier = record?.tier ? String(record.tier) : 'member';
  const redeemedAt = record?.redeemedAt ? String(record.redeemedAt) : '';
  // sow-279: house/coupons.yml asks for the running count so a BURST is legible without counting emails.
  // Omitted rather than guessed when it is absent or unusable: a wrong number here would be read as fact.
  const n = Number(record?.redemptionCount);
  const redemptionCount = Number.isFinite(n) && n > 0 ? n : 0;

  const subject = selfTest
    ? `[alarm self-test] Coupon redemption alarm is reachable (${code})`
    : `Invitation accepted: ${login} is now a member (${code})`;
  const lines = [
    selfTest
      ? 'THIS IS NOT A REDEMPTION. It is the scheduled self-test of the coupon-redemption alarm, and the'
      : 'Somebody just became a member through an invitation.',
    selfTest ? 'values below are synthetic. No grant was written and no member was touched.' : null,
    '',
    `Code:       ${code}`,
    campaign && campaign !== code ? `Campaign:   ${campaign}` : null,
    `Member:     ${login} (github_id ${githubId})`,
    `Tier:       ${tier}`,
    redeemedAt ? `Redeemed:   ${redeemedAt}` : null,
    redemptionCount ? `Total:      ${redemptionCount} members through this campaign, including this one` : null,
    '',
    selfTest ? 'Receiving this means the alarm can still reach you: the key, the sender domain and the address' : null,
    selfTest ? 'all work. Its ABSENCE is the signal, not its arrival, so a silent week is worth checking.' : null,
    !selfTest ? 'This is your standing record of every membership an invitation makes.' : null,
    !selfTest ? 'If this one looks wrong, remove the membership or ban the account in Admin.' : null,
    !selfTest && redemptionCount ? 'The count can lag by one when two people accept at the same moment; the emails are the record.' : null,
  ].filter((line) => line !== null);

  // The same facts as the text above, in the same order, as a label/value block. A row is OMITTED on exactly
  // the conditions the text omits it on (a campaign identical to the code says nothing, an absent count must
  // not be guessed at), so the two bodies never disagree about what is known.
  const rows = [
    ['Code', code],
    campaign && campaign !== code ? ['Campaign', campaign] : null,
    ['Member', `${login} (github_id ${githubId})`],
    ['Tier', tier],
    redeemedAt ? ['Redeemed', redeemedAt] : null,
    redemptionCount ? ['Members through this campaign', `${redemptionCount}, including this one`] : null,
  ].filter((row) => row !== null);

  // The closing guidance. On a real notice it tells the owner what to DO about a redemption that looks wrong.
  // On the self-test it must not: instructions to deactivate a code, in an email about nothing, are how a
  // control gets acted on by mistake. This mirrors the same split in the text body.
  const guidance = selfTest
    ? 'Receiving this means the alarm can still reach you: the key, the sender domain and the address all work. '
      + 'Its ABSENCE is the signal, not its arrival, so a silent week is worth checking.'
    : 'This is your standing record of every membership an invitation makes. '
      + 'If this one looks wrong, remove the membership or ban the account in Admin.'
      + (redemptionCount ? ' The count can lag by one when two people accept at the same moment; the emails are the record.' : '');

  const { html } = opsEmail({
    title: selfTest ? 'Coupon redemption alarm self-test' : 'Invitation accepted',
    // A real notice opens with a plain lead sentence. The self-test does NOT: its warning is the entire point
    // of that email, so it goes in as an alert band instead, where a reader who only glances at the top of the
    // message still cannot mistake it for a redemption. Getting that wrong would train the owner to skim the
    // one notice this control exists to make them read.
    lead: selfTest ? '' : 'Somebody just became a member through an invitation.',
    sections: [
      ...(selfTest
        ? [{
          kind: 'alert',
          text: 'THIS IS NOT A REDEMPTION. It is the scheduled self-test of the coupon-redemption alarm, and the '
            + 'values below are synthetic. No grant was written and no member was touched.',
        }]
        : []),
      { kind: 'fields', rows },
      { kind: 'note', text: guidance },
    ],
    // Which sender this came from is the first thing the owner checks when one arrives unexpectedly, and the
    // two variants genuinely come from different places: the signup Worker, and the weekly credential check.
    footer: selfTest
      ? 'Sent by the weekly credential-health check, not by a signup.'
      : 'Sent by the coupon-redemption alarm on the GBTI Network signup path.',
  });

  return { subject, text: lines.join('\n'), html };
}
