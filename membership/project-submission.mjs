// sow-510 phase 3: a maker submits their own work from /submit/. The record: what is stored, how it moves from received to
// accepted or declined, and what each reader may see of it. The four kinds and their checks are in submission-kinds.mjs,
// the letters in submission-mail.mjs, and both are re-exported here.
//
// THREE STATES. `received` waits for a superadmin. `accepted` names the prepared listing written for it (an article has
// none: it names its invitation instead), and carries `invitedAt` once the maker has been told. `declined` may carry a
// note to the maker. A decision starts the clock: the record is kept DECIDED_TTL_SECONDS after it, and an undecided one
// is kept until somebody decides. One exception: an invited article is kept until its author joins (keptUntilJoined).
//
// NO RAW ADDRESS EVER REACHES THE STORE, exactly as membership/sponsor-inquiry.mjs: the address is encrypted under
// MAIL_EMAIL_KEY bound to its hash, and a record written while the keys are unset says so rather than holding it.
//
// THE STATUS LINK IS A SECRET, SO ONLY ITS HASH IS STORED. Whoever holds the link may read the state of that one
// submission and nothing else (publicStatus). A backup or a KV read therefore cannot be used to open one.
//
// A PROMPT AND A SKILL FILE ARE A STRANGER'S INSTRUCTIONS TO AN AI. They are stored and shown as text, never run and
// never given to an agent as anything but data.
//
// Node-free and pure: the Worker, the page and the tests all run this.

import { isEmailShape } from './sponsor-inquiry.mjs';
import { slugFromTitle } from './item-id.mjs';
import {
  SUBMISSION_LIMITS, REPO_HOSTS, hostOf, kindOf, kindFields, normalizeMakerCheck, asMessage, githubLoginFrom, oneLine, shortened, str, trim,
} from './submission-kinds.mjs';

export * from './submission-kinds.mjs';
export * from './submission-mail.mjs';

export const SUBMISSION_PREFIX = 'submission:';
/** Kept this long after a decision: long enough for a maker to come back to the link, short enough not to accrete. */
export const DECIDED_TTL_SECONDS = 180 * 24 * 60 * 60;

export const SUBMISSION_STATE = Object.freeze({ received: 'received', accepted: 'accepted', declined: 'declined' });

const iso = (v) => {
  const d = v instanceof Date ? v : new Date(v ?? NaN);
  return Number.isNaN(d.getTime()) ? new Date(0).toISOString() : d.toISOString();
};
const HEX64 = /^[0-9a-f]{64}$/;

/** The stored record. The caller owns the keys, the id and the token; see the header for what is left out and why. */
export function buildSubmission(input = {}) {
  const email = trim(input.email);
  return {
    v: 1,
    id: oneLine(input.id),
    state: SUBMISSION_STATE.received,
    at: iso(input.at),
    tokenHash: HEX64.test(str(input.tokenHash)) ? input.tokenHash : '',
    ...kindFields(input),
    person: oneLine(input.person).slice(0, SUBMISSION_LIMITS.person),
    github: githubLoginFrom(input.github),
    emailDomain: isEmailShape(email) ? email.slice(email.indexOf('@') + 1).toLowerCase() : '',
    emailHash: HEX64.test(str(input.emailHash)) ? input.emailHash : '',
    emailEnvelope: input.emailEnvelope && typeof input.emailEnvelope === 'object' ? input.emailEnvelope : null,
    makerCheck: normalizeMakerCheck(input.makerCheck),
    listingId: null,
    invitedAt: null,
    decidedAt: null,
    decidedBy: null,
    note: '',
  };
}

export const isSubmissionId = (id) => /^[0-9a-f]{24}$/.test(str(id));
/** Where one submission lives, or '' for an unusable id, so a caller can never build a key from nothing. */
export const submissionKey = (id) => (isSubmissionId(id) ? `${SUBMISSION_PREFIX}${id}` : '');

/** The state of a stored record, or null when it is not one. Fails closed: an unknown state is not `received`, and a kind
 *  this build does not know is not a project. */
export function submissionState(rec) {
  if (!rec || typeof rec !== 'object' || rec.v !== 1 || !isSubmissionId(rec.id) || !kindOf(rec.kind)) return null;
  return Object.hasOwn(SUBMISSION_STATE, rec.state) ? rec.state : null;
}

const no = (error, message) => ({ ok: false, error, message });
const by = (who) => (who == null ? null : String(who));

/**
 * Tie a prepared listing to a submission: that is what accepting is. Replacing the listing is allowed until its
 * invitation has gone out, because after that the maker holds a link to the first one.
 */
export function acceptSubmission(rec, { listingId, by: who = null, now = new Date() } = {}) {
  const st = submissionState(rec);
  if (!st) return no('unreadable', 'That submission could not be read.');
  if (st === SUBMISSION_STATE.declined) return no('declined', 'This submission was declined. The maker can send it again.');
  if (kindOf(rec.kind) === 'article') return no('article', 'An article has no page for us to prepare. Accept it from Admin, Submissions, which invites its author.');
  if (!listingId) return no('bad_request', 'A prepared page is needed to accept a submission.');
  if (rec.listingId === listingId) return { ok: true, changed: false, next: rec };
  if (rec.invitedAt) return no('invited', 'The invitation for this submission has been sent, so its page cannot be changed for another.');
  return {
    ok: true, changed: true,
    next: { ...rec, state: SUBMISSION_STATE.accepted, listingId: String(listingId), decidedAt: iso(now), decidedBy: by(who) },
  };
}

/** Record that the invitation email went out. */
export function inviteSubmission(rec, { now = new Date() } = {}) {
  const st = submissionState(rec);
  if (st !== SUBMISSION_STATE.accepted || !rec.listingId) return no('not_accepted', 'Prepare a page for this submission first. If you saved one in the last minute, reload and try again.');
  return { ok: true, changed: true, next: { ...rec, invitedAt: iso(now) } };
}

/**
 * Accept an article, which is one step: its author is invited, and there is no page. `code` is the personal invitation
 * minted for them, kept so the same link can be sent again; null when `member`, because a member needs none.
 */
export function acceptArticle(rec, { code = null, member = false, by: who = null, now = new Date() } = {}) {
  const st = submissionState(rec);
  if (!st) return no('unreadable', 'That submission could not be read.');
  if (kindOf(rec.kind) !== 'article') return no('not_an_article', 'Only an article is accepted this way. Prepare a page for this submission.');
  if (st === SUBMISSION_STATE.declined) return no('declined', 'This submission was declined. The author can send it again.');
  if (!code && !member) return no('bad_request', 'An invitation is needed to accept an article.');
  return {
    ok: true, changed: true,
    next: {
      ...rec, state: SUBMISSION_STATE.accepted, inviteCode: code ? String(code) : null, memberAlready: member === true,
      invitedAt: iso(now), decidedAt: rec.decidedAt || iso(now), decidedBy: rec.decidedBy ?? by(who),
    },
  };
}

/**
 * An accepted article whose author has not joined yet. It gets no end date: the draft we promised them is made from this
 * record when they join, and an invitation is not timed (owner, 2026-12-31). Joining or revoking starts the clock.
 */
export const keptUntilJoined = (rec) => submissionState(rec) === SUBMISSION_STATE.accepted && kindOf(rec.kind) === 'article' && Boolean(rec.inviteCode) && !rec.joinedAt;

/** Decline, with an optional note the maker reads. An invited maker cannot be declined: they hold a working link. */
export function declineSubmission(rec, { note = '', by: who = null, now = new Date() } = {}) {
  const st = submissionState(rec);
  if (!st) return no('unreadable', 'That submission could not be read.');
  if (st === SUBMISSION_STATE.declined) return no('declined', 'This submission was already declined.');
  if (rec.invitedAt) return no('invited', 'This maker has been invited. Revoke the invitation instead.');
  const text = asMessage(note);
  if (text.length > SUBMISSION_LIMITS.note) return no('note_too_long', `The note is longer than ${SUBMISSION_LIMITS.note} characters.`);
  return {
    ok: true, changed: true,
    next: { ...rec, state: SUBMISSION_STATE.declined, listingId: null, note: text, decidedAt: iso(now), decidedBy: by(who) },
  };
}

/**
 * What the holder of a status link reads. An allow-list: the reviewer's identity, the address, the listing id and the
 * maker's own words stay out. "Accepted" is shown only once the invitation has gone, because until then the honest
 * answer to the maker is that we are still working on it.
 */
export function publicStatus(rec) {
  const st = submissionState(rec);
  if (!st) return null;
  const state = st === SUBMISSION_STATE.accepted && !rec.invitedAt ? SUBMISSION_STATE.received : st;
  return {
    state,
    kind: kindOf(rec.kind),
    name: rec.name,
    receivedAt: rec.at,
    decidedAt: state === SUBMISSION_STATE.received ? null : (rec.invitedAt || rec.decidedAt),
    note: state === SUBMISSION_STATE.declined ? str(rec.note) : '',
  };
}

/** What the admin tab reads: everything but the secrets (an invitation code is one). `email` is the decrypted address, or ''. */
export function adminSubmission(rec, email = '') {
  const { tokenHash, emailHash, emailEnvelope, inviteCode, joinedBy, ...rest } = rec;
  return { ...rest, kind: kindOf(rec.kind), email: str(email), addressStored: !!emailEnvelope };
}

/**
 * The prepared editor's starting point for a project, a prompt or a skill. The reviewer completes it; nothing here is
 * published as it stands. The maker's reasons go in as their own quoted words, never as ours: in the body of a project
 * page, and as the suggested note of a prompt or a skill, whose body is the prompt itself or the page text of the skill.
 */
export function submissionDraft(rec) {
  const kind = kindOf(rec.kind);
  const link = (type) => ({ type, url: rec.url, visibility: 'public', primary: true });
  const prepared = {
    recipientName: rec.person.slice(0, 60),
    githubLogin: rec.github,
    message: `Thank you for sending us ${rec.name}. This is the page we prepared from what you sent.`,
  };
  const about = { title: rec.name, shortDescription: rec.description };
  if (kind === 'prompt') {
    return {
      type: 'prompt',
      frontmatter: { ...about, kind: 'prompt', targets: [...(rec.tools || [])], ...(rec.url ? { sourceUrl: rec.url } : {}) },
      body: rec.text || '',
      prepared: { ...prepared, ...(rec.why ? { suggestedNote: rec.why } : {}) },
    };
  }
  if (kind === 'skill') {
    return {
      type: 'prompt',
      frontmatter: { ...about, kind: 'skill', targets: [...(rec.tools || [])], ...(rec.url ? { links: [link(REPO_HOSTS.has(hostOf(rec.url)) ? 'repository' : 'homepage')] } : {}) },
      body: '',
      skillFile: rec.skillFile || '',
      prepared: { ...prepared, ...(rec.why ? { suggestedNote: rec.why } : {}) },
    };
  }
  return {
    type: 'project',
    frontmatter: { ...about, links: [link(REPO_HOSTS.has(hostOf(rec.url)) ? 'repository' : 'homepage')] },
    body: rec.description + (rec.why ? `\n\n> ${rec.why.replace(/\n/g, '\n> ')}` : ''),
    prepared,
  };
}

/** The longest excerpt an article may carry (client/src/schemas.mjs). */
const EXCERPT_MAX = 200;

/**
 * The draft that waits in an accepted author's WorkBench: the title, their own summary, and the original address, so the
 * published page names it even when nobody remembers to. The body says plainly that it is not the article.
 */
export function articleDraft(rec) {
  return {
    type: 'post',
    slug: slugFromTitle(rec.name) || `article-${rec.id.slice(-8)}`,
    path: null,
    frontmatter: {
      title: rec.name,
      excerpt: shortened(rec.summary, EXCERPT_MAX),
      ...(rec.url ? { canonicalUrl: rec.url } : {}),
    },
    body: `Replace this text with your full article. We started this draft from the summary you sent us:\n\n${rec.summary}`,
  };
}
