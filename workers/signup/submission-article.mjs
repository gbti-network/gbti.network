// sow-510 phase 3b: accepting an article, and the draft that waits for its author.
//
// AN ARTICLE HAS NO PAGE FOR US TO PREPARE, because we never take its text. So accepting one is a single step: a personal
// invitation is made for the author and mailed to them, and when they join, a draft with the title, their summary and the
// original address is put in their WorkBench. That draft is how the address reaches the published page without anybody
// having to remember it.
//
// ONE SUBMISSION, ONE INVITATION. Its code is kept on the submission BEFORE the letter goes, so an answer that could not be
// recorded afterwards is pressed again with the same link. Accepting again is refused, a deliberate second send reuses the
// link, and a link that was used or revoked after the letter went is never replaced from here. Two presses in the same
// second are the button's to stop (gbti-submissions.mjs): this store has no lock.
//
// SOMEBODY WHO IS A MEMBER ALREADY needs no invitation. The draft is put in their WorkBench at once and the letter says so.
//
// Nothing here logs: an invitation code is a bearer secret, and a submission is about a person.

import { readInvite, readInviteOrThrow, writeInvite } from './invites-store.mjs';
import { mintUniqueInvite } from './membership-invites-admin.mjs';
import { readCouponsConfig } from './coupons.mjs';
import { recipientIsMember } from './prepared-recipient.mjs';
import { githubUserByLogin } from './github-user-lookup.mjs';
import { DRAFTS_KEY } from './membership-drafts.mjs';
import { applyDraftPut, draftKeyOf, normalizeDrafts } from '../../membership/member-drafts.mjs';
import { newInvite, revokeInvite, inviteState, bindingRefuses, INVITE_STATE } from '../../membership/invites.mjs';
import { roleLoginsFromParsed } from '../../membership/overrides-core.mjs';
import {
  DECIDED_TTL_SECONDS, SUBMISSION_STATE, acceptArticle, articleDraft, articleInvitationMail, kindOf, submissionKey, submissionState,
} from '../../membership/project-submission.mjs';

/** What these invitations are recorded under: where the person came from. A label, like any campaign's name. */
export const ARTICLE_CAMPAIGN = 'SUBMITTED';

const no = (status, error, message) => ({ ok: false, res: { status, body: { ok: false, error, message } } });
const loginOf = (auth) => { try { return roleLoginsFromParsed(auth?.mirror?.roles).get(String(auth?.githubId)) ?? null; } catch { return null; } };

/** The page a personal invitation opens (the member tier's lander, membership/invites.mjs LANDER_BY_TIER). */
export const inviteLink = (site, code) => `${site}/member-invite/?coupon=${encodeURIComponent(code)}`;

/** Close an invitation nobody has used. False when it was used, and when the store could not say or could not be written. */
export async function closeInvitation(kv, code, { by, now }) {
  let invite;
  try { invite = await readInviteOrThrow(kv, code); } catch { return false; } // "could not look" is not "nothing there"
  if (!invite || invite.revokedAt) return true;
  const r = revokeInvite(invite, { by, now });
  return r.changed === true && (await writeInvite(kv, r.next)) === true;
}

/** Put the started draft in `githubId`'s store unless they already have one under that name. Throws when the store fails. */
async function putStartedDraft(kv, rec, githubId, now) {
  const draft = articleDraft(rec);
  const state = normalizeDrafts(await kv.get(DRAFTS_KEY(githubId), 'json'));
  if (state.items[draftKeyOf(draft.type, draft.slug)]) return;
  await kv.put(DRAFTS_KEY(githubId), JSON.stringify(applyDraftPut(state, draft, { now: () => now.toISOString() })));
}

/**
 * Accept an article: `{ ok: true, next }` with the record to store, or `{ ok: false, res }` with nothing sent and no open
 * link left behind. `letterTo(to, letter)` answers a refusal or null; it is asked BEFORE anything is minted whether it could
 * send at all (`letterTo(to, null)`). `save(rec)` stores the submission and answers whether it did.
 */
export async function inviteAuthor({ env, kv, rec, body = {}, auth, now, site, to, letterTo, save, lookupUser = githubUserByLogin, recipientMember = recipientIsMember, randomBytes = null }) {
  const fits = acceptArticle(rec, { member: true, now });
  if (!fits.ok) return no(409, fits.error, fits.message);
  if (rec.invitedAt && body.again !== true) return no(409, 'already_invited', 'The invitation for this submission has already been sent.');
  const cannot = await letterTo(to, null);
  if (cannot) return { ok: false, res: cannot };

  // The same letter again, never a second invitation.
  if (rec.invitedAt) {
    const invite = rec.inviteCode ? await readInvite(kv, rec.inviteCode) : null;
    if (!rec.memberAlready && inviteState(invite, now) !== INVITE_STATE.issued) return no(409, 'invite_used', 'The invitation for this article was already used or was revoked, so it was not sent again.');
    const failed = await letterTo(to, articleInvitationMail(rec, rec.memberAlready
      ? { link: `${site}/workbench/`, member: true }
      : { link: inviteLink(site, rec.inviteCode), reservedFor: invite.boundLogin || null }));
    return failed ? { ok: false, res: failed } : { ok: true, next: { ...rec, invitedAt: now.toISOString() } };
  }

  let bound = null;
  if (rec.github && body.unreserved !== true) {
    const who = await lookupUser(env, rec.github, { kv });
    if (!who?.ok) {
      return who?.status === 404 || who?.status === 400
        ? no(409, 'unknown_github_login', `GitHub has no personal account named ${rec.github}, so nothing was sent. You can invite them without reserving the invitation.`)
        : no(502, 'lookup_failed', 'GitHub could not be asked about the account, so nothing was sent. Try again shortly.');
    }
    bound = { boundGithubId: String(who.githubId), boundLogin: who.login };
  }

  // An earlier press made an invitation and its answer was not recorded. Used: the letter arrived, so only the record is
  // missing. Still open and for the same account: the same link goes again. Otherwise a new one is made below.
  let invite = null;
  try { if (rec.inviteCode) invite = await readInviteOrThrow(kv, rec.inviteCode); } catch { return no(503, 'unavailable', 'The earlier invitation could not be read, so nothing was sent. Try again shortly.'); }
  if (invite?.redeemedBy) return { ok: true, next: acceptArticle(rec, { code: rec.inviteCode, by: auth.githubId, now }).next };
  if (inviteState(invite, now) !== INVITE_STATE.issued) invite = null;
  else if (String(invite.boundGithubId || '') !== String(bound?.boundGithubId || '')) {
    if (!(await closeInvitation(kv, invite.code, { by: auth.githubId, now }))) return no(503, 'unavailable', 'The earlier invitation could not be closed, so nothing was sent. Try again shortly.');
    invite = null;
  }

  const member = bound ? (await recipientMember({ env, kv, githubId: bound.boundGithubId, now })) === true : false;
  if (member) {
    try { await putStartedDraft(kv, rec, bound.boundGithubId, now); } catch { return no(503, 'unavailable', 'The draft could not be put in their WorkBench, so nothing was sent. Try again shortly.'); }
    const failed = await letterTo(to, articleInvitationMail(rec, { link: `${site}/workbench/`, member: true }));
    if (failed) return { ok: false, res: failed };
    const r = acceptArticle(rec, { member: true, by: auth.githubId, now });
    return { ok: true, next: { ...r.next, joinedAt: now.toISOString(), joinedBy: bound.boundGithubId } };
  }

  const fresh = !invite;
  if (fresh) {
    const config = await readCouponsConfig(kv, now);
    if (!config) return no(503, 'unavailable', 'The invitations could not be read, so nothing was sent. Try again shortly.');
    const minted = await mintUniqueInvite(kv, ARTICLE_CAMPAIGN, randomBytes, { config, now });
    if (!minted.ok) return no(minted.status, minted.error, 'The invitation could not be made, so nothing was sent. Try again.');
    invite = newInvite({
      campaign: ARTICLE_CAMPAIGN, code: minted.code, issuedBy: auth.githubId, issuedByLogin: loginOf(auth),
      note: `Article: ${rec.name}`, submissionId: rec.id, now, ...(bound || {}),
    });
    if (!(await writeInvite(kv, invite))) return no(503, 'unavailable', 'The invitation could not be stored, so nothing was sent. Try again shortly.');
    if (!(await save({ ...rec, inviteCode: invite.code }))) {
      await closeInvitation(kv, invite.code, { by: auth.githubId, now });
      return no(503, 'unavailable', 'The submission could not be stored, so nothing was sent. Try again shortly.');
    }
  }
  const failed = await letterTo(to, articleInvitationMail(rec, { link: inviteLink(site, invite.code), reservedFor: bound?.boundLogin || null }));
  if (failed) {
    // A link nobody was sent must not stay open. One from an earlier press may be in their inbox, so that one stays.
    if (fresh) await closeInvitation(kv, invite.code, { by: auth.githubId, now });
    return { ok: false, res: failed };
  }
  return { ok: true, next: acceptArticle(rec, { code: invite.code, by: auth.githubId, now }).next };
}

/**
 * After a sign-in that carried invitation `code`: put the started draft in this account's WorkBench, once. `joined` is
 * true when this very sign-in accepted the invitation. Without it (a member who opens the link has nothing to accept) the
 * account must be a member, so a banned or a free account is never given anything. Never throws and never blocks a sign-in.
 *
 * A submission still waiting whose own link this is was accepted all the same: the letter went and recording it failed.
 */
export async function startArticleDraft({ env, kv = env?.SIGNUP_KV, code, githubId, joined = false, now = new Date(), recipientMember = recipientIsMember } = {}) {
  try {
    const id = String(githubId ?? '');
    const invite = code && id ? await readInvite(kv, code) : null;
    if (!invite?.submissionId || invite.revokedAt || bindingRefuses(invite, id)) return false;
    if (invite.redeemedBy && String(invite.redeemedBy) !== id) return false;
    const key = submissionKey(invite.submissionId);
    const rec = key ? await kv.get(key, 'json') : null;
    const state = submissionState(rec);
    const sent = state === SUBMISSION_STATE.accepted || (state === SUBMISSION_STATE.received && rec.inviteCode === invite.code);
    if (!sent || kindOf(rec.kind) !== 'article' || rec.joinedAt) return false;
    if (!joined && (await recipientMember({ env, kv, githubId: id, now })) !== true) return false;
    await putStartedDraft(kv, rec, id, now);
    const base = state === SUBMISSION_STATE.accepted ? rec : acceptArticle(rec, { code: invite.code, by: invite.issuedBy, now }).next;
    // Kept until now for this draft, so joining is what starts its clock. `joinedBy` lets an erasure find it.
    await kv.put(key, JSON.stringify({ ...base, joinedAt: now.toISOString(), joinedBy: id }), { expirationTtl: DECIDED_TTL_SECONDS });
    return true;
  } catch { return false; }
}
