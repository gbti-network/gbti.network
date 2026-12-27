// sow-510 phase 3: a maker submits their own project from /submit-project/. The pure half: what a submission may hold,
// what is wrong with one, how it moves from received to accepted or declined, and the words in each email.
//
// THREE STATES. `received` waits for a superadmin. `accepted` names the prepared listing written for it, and carries
// `invitedAt` once the claim link has been emailed. `declined` may carry a note to the maker. A decision starts the
// clock: the record is kept DECIDED_TTL_SECONDS after it, and an undecided one is kept until somebody decides.
//
// NO RAW ADDRESS EVER REACHES THE STORE, exactly as membership/sponsor-inquiry.mjs: the address is encrypted under
// MAIL_EMAIL_KEY bound to its hash, and a record written while the keys are unset says so rather than holding it.
//
// THE STATUS LINK IS A SECRET, SO ONLY ITS HASH IS STORED. Whoever holds the link may read the state of that one
// submission and nothing else (publicStatus). A backup or a KV read therefore cannot be used to open one.
//
// WHAT AN EMAIL TO THE SUBMITTED ADDRESS MAY SAY. The form is anonymous, so anybody can type anybody's address. The
// "received" email therefore repeats NOTHING the sender typed except the project's host name: otherwise the form
// would be a way to mail strangers words of your choosing from our address. The two decision emails go out only after
// a superadmin has read the submission, so they may name the project and the person.
//
// Node-free and pure: the Worker, the page and the tests all run this.

import { isEmailShape } from './sponsor-inquiry.mjs';

export const SUBMISSION_PREFIX = 'submission:';
/** Kept this long after a decision: long enough for a maker to come back to the link, short enough not to accrete. */
export const DECIDED_TTL_SECONDS = 180 * 24 * 60 * 60;

export const SUBMISSION_STATE = Object.freeze({ received: 'received', accepted: 'accepted', declined: 'declined' });

/** Bounds on a public endpoint, not editorial judgement. */
export const SUBMISSION_LIMITS = Object.freeze({
  url: 300, name: 100, description: 300, image: 600, why: 1000, person: 100, email: 254, github: 39, note: 1000,
});

const str = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));
const trim = (v) => str(v).trim();
/** One line of text: control characters and runs of whitespace collapse to a space. */
export const oneLine = (v) => trim(v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ');
/** A few paragraphs: newlines survive, other control characters and long blank runs do not. */
export const asMessage = (v) => trim(v)
  .replace(/\r\n?/g, '\n')
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
  .replace(/\n{3,}/g, '\n\n');

/** An http(s) address as the URL parser reads it, without credentials or a fragment, or ''. */
export function cleanUrl(raw, max = SUBMISSION_LIMITS.url) {
  const s = trim(raw);
  if (!s || s.length > max || /\s/.test(s)) return '';
  let u;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`); } catch { return ''; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
  if (u.username || u.password || !u.hostname.includes('.')) return '';
  u.hash = '';
  return u.toString();
}

/** Hosts whose addresses are code repositories, for naming a link and a project. */
export const REPO_HOSTS = new Set(['github.com', 'gitlab.com', 'codeberg.org', 'bitbucket.org']);

export function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

/** A GitHub account name from what somebody typed (a name, an @name, or a profile address), or ''. */
export function githubLoginFrom(raw) {
  const s = trim(raw).replace(/^https?:\/\/(?:www\.)?github\.com\//i, '').replace(/^@/, '').replace(/\/+$/, '');
  return /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i.test(s) ? s : '';
}

/** A ticked box, from JSON (true) or from a plain form post ("on", "yes", "1", "true"). */
export const isTicked = (v) => v === true || /^(?:on|yes|1|true)$/i.test(trim(v));

/**
 * What is wrong, as sentences a person can act on, each with the field it belongs to. All of them at once: a form
 * that reveals its objections one submit at a time is how somebody gives up on the third try.
 */
export function submissionProblems(input = {}) {
  const out = [];
  const add = (field, message) => out.push({ field, message });
  const L = SUBMISSION_LIMITS;
  const over = (v, n) => v.length > n;

  if (!trim(input.url)) add('url', 'Please give a link to your project.');
  else if (!cleanUrl(input.url)) add('url', 'The project link should be a full web address, such as https://example.com.');

  const name = oneLine(input.name);
  if (!name) add('name', 'Please give the name of your project.');
  else if (over(name, L.name)) add('name', `The project name is longer than ${L.name} characters.`);

  const description = oneLine(input.description);
  if (!description) add('description', 'Please describe your project in a sentence.');
  else if (over(description, L.description)) add('description', `The description is longer than ${L.description} characters.`);

  if (over(asMessage(input.why), L.why)) add('why', `What makes it interesting is longer than ${L.why} characters.`);

  if (!isTicked(input.maker)) add('maker', 'Please confirm that you made or maintain this project.');

  const person = oneLine(input.person);
  if (!person) add('person', 'Please give your name.');
  else if (over(person, L.person)) add('person', `Your name is longer than ${L.person} characters.`);

  if (!trim(input.email)) add('email', 'Please give an email address, so we can send you the answer.');
  else if (!isEmailShape(input.email)) add('email', 'That does not look like an email address.');

  if (trim(input.github) && !githubLoginFrom(input.github)) add('github', 'That does not look like a GitHub username.');
  return out;
}

const iso = (v) => {
  const d = v instanceof Date ? v : new Date(v ?? NaN);
  return Number.isNaN(d.getTime()) ? new Date(0).toISOString() : d.toISOString();
};
const HEX64 = /^[0-9a-f]{64}$/;

/** The stored record. The caller owns the keys, the id and the token; see the header for what is left out and why. */
export function buildSubmission(input = {}) {
  const L = SUBMISSION_LIMITS;
  const email = trim(input.email);
  const image = cleanUrl(input.image, L.image);
  return {
    v: 1,
    id: oneLine(input.id),
    state: SUBMISSION_STATE.received,
    at: iso(input.at),
    tokenHash: HEX64.test(str(input.tokenHash)) ? input.tokenHash : '',
    url: cleanUrl(input.url),
    name: oneLine(input.name).slice(0, L.name),
    description: oneLine(input.description).slice(0, L.description),
    image: image.startsWith('https://') ? image : '',
    why: asMessage(input.why).slice(0, L.why),
    person: oneLine(input.person).slice(0, L.person),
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

const MAKER_STATUS = new Set(['owner', 'fork', 'contributor', 'none', 'unchecked']);
const normalizeMakerCheck = (v) => (MAKER_STATUS.has(v?.status) ? { status: v.status, ...(v.why ? { why: String(v.why) } : {}) } : { status: 'unchecked', why: 'failed' });

/**
 * What the GitHub look-up found, for the reviewer (workers/signup/submission-maker.mjs): `{ warn, text }`. `warn` marks
 * the two answers that need a second look. An unchecked one says why, so it is never read as a pass.
 */
export function makerCheckText(rec) {
  const who = rec?.github || 'The account';
  const c = normalizeMakerCheck(rec?.makerCheck);
  switch (c.status) {
    case 'owner': return { warn: false, text: `${who} owns the linked repository.` };
    case 'contributor': return { warn: false, text: `${who} has commits in the linked repository.` };
    case 'fork': return { warn: true, text: `${who} owns the linked repository, but it is a fork of another one. Check who made the original.` };
    case 'none': return { warn: true, text: `${who} does not own the linked repository and has no commits in it. Check who made it before accepting.` };
    default: return {
      warn: false,
      text: `Who made it was not checked: ${{
        not_a_repository: 'the link is not a GitHub repository.', no_account: 'no GitHub account was given.',
        no_repository: 'GitHub has no public repository at the link.',
      }[c.why] || 'GitHub did not answer.'}`,
    };
  }
}

export const isSubmissionId = (id) => /^[0-9a-f]{24}$/.test(str(id));
/** Where one submission lives, or '' for an unusable id, so a caller can never build a key from nothing. */
export const submissionKey = (id) => (isSubmissionId(id) ? `${SUBMISSION_PREFIX}${id}` : '');

/** The state of a stored record, or null when it is not one. Fails closed: an unknown state is not `received`. */
export function submissionState(rec) {
  if (!rec || typeof rec !== 'object' || rec.v !== 1 || !isSubmissionId(rec.id)) return null;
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
    name: rec.name,
    receivedAt: rec.at,
    decidedAt: state === SUBMISSION_STATE.received ? null : (rec.invitedAt || rec.decidedAt),
    note: state === SUBMISSION_STATE.declined ? str(rec.note) : '',
  };
}

/** What the admin tab reads: everything but the secrets. `email` is the decrypted address, or ''. */
export function adminSubmission(rec, email = '') {
  const { tokenHash, emailHash, emailEnvelope, ...rest } = rec;
  return { ...rest, email: str(email), addressStored: !!emailEnvelope };
}

/**
 * The prepared editor's starting point for a submission. The reviewer completes it; nothing here is published as it
 * stands. The maker's reasons go in as their own quoted words, never as ours.
 */
export function submissionDraft(rec) {
  return {
    frontmatter: { title: rec.name, shortDescription: rec.description, links: [{ type: REPO_HOSTS.has(hostOf(rec.url)) ? 'repository' : 'homepage', url: rec.url, visibility: 'public', primary: true }] },
    body: rec.description + (rec.why ? `\n\n> ${rec.why.replace(/\n/g, '\n> ')}` : ''),
    prepared: {
      recipientName: rec.person.slice(0, 60),
      githubLogin: rec.github,
      message: `Thank you for sending us ${rec.name}. This is the page we prepared from what you sent.`,
    },
  };
}

// ---- email -------------------------------------------------------------------------------------------------------

const escHtml = (s) => str(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** One plain layout for the three emails: paragraphs, and at most one button. Text and html say the same thing. */
function letter(subject, paragraphs, button = null) {
  const rows = paragraphs.filter(Boolean);
  const text = [...rows, ...(button ? [`${button.label}: ${button.url}`] : []), 'GBTI Network\nhttps://gbti.network'].join('\n\n');
  const p = (s) => `<p style="margin:0 0 16px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:23px;color:#25232b">${escHtml(s).replace(/\n/g, '<br>')}</p>`;
  const btn = button
    ? `<p style="margin:0 0 20px"><a href="${escHtml(button.url)}" style="display:inline-block;background-color:#178a51;color:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:15px;font-weight:700;line-height:20px;text-decoration:none;padding:12px 20px;border-radius:8px">${escHtml(button.label)}</a></p>`
    : '';
  const html = '<!doctype html><html lang="en"><body style="margin:0;padding:24px;background-color:#ffffff">'
    + `<div style="max-width:560px;margin:0 auto">${rows.map(p).join('')}${btn}`
    + '<p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:20px;color:#6c6976"><a href="https://gbti.network" style="color:#6c6976">GBTI Network</a></p>'
    + '</div></body></html>';
  return { subject, text, html };
}

/** To the address on the form, before anybody has read it. See the header: it repeats only the host name. */
export function receivedMail(rec, { statusUrl }) {
  return letter('We have your project', [
    'Hello,',
    `Thank you for sending us your project at ${hostOf(rec.url)}. We read every submission, and we will write to this address with an answer.`,
    'If you did not send this, you can ignore this email.',
  ], { label: 'See where it stands', url: statusUrl });
}

/**
 * To the maker, once a superadmin sends the invitation. States no length and no price. `reservedFor` is the account the
 * prepared PAGE is tied to, or null, never the name typed on the form: those can differ, and the claim follows the page.
 */
export function invitationMail(rec, { link, reservedFor = null }) {
  return letter(`${rec.name} is accepted on the GBTI Network`, [
    `Hi ${rec.person},`,
    `We would like ${rec.name} on the GBTI Network, and we have prepared its page from what you sent. Nothing is published until you claim it.`,
    'On the page you sign in with GitHub, read what we wrote, add a note of your own if you like, and publish it under your name. You can change anything on it afterwards from your own AI tools, through our MCP server.',
    'Claiming it also makes you a member of the network, so you can publish more of your work, comment, and join our Discord.',
    reservedFor ? `The invitation is reserved for the GitHub account ${reservedFor}, so sign in with that one.` : '',
  ], { label: 'Open your invitation', url: link });
}

export function declinedMail(rec) {
  return letter(`About ${rec.name}`, [
    `Hi ${rec.person},`,
    `Thank you for sending us ${rec.name}. We are not adding it to the network this time.`,
    rec.note,
    'You are welcome to send us another project, or this one again later.',
  ]);
}

/** To the owner, plain text. Reply-To is the maker, so answering it answers them. */
export function submissionNotice(rec, { email = '', adminUrl }) {
  const lines = [
    `${rec.name}: ${rec.description}`, rec.url, '',
    `From: ${rec.person} (${trim(email) || 'address not available'})`,
    `GitHub: ${rec.github || '(not given)'}`,
    makerCheckText(rec).text,
  ];
  if (rec.why) lines.push('', 'What makes it interesting:', rec.why);
  lines.push('', `Accept or decline it: ${adminUrl}`, '', `Received ${rec.at}. Reference ${rec.id}.`);
  return { subject: `Project submission: ${rec.name}`, text: lines.join('\n') };
}
