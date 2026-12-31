// sow-510 phase 3: the submission routes, for a project, a prompt, a skill or an article. The rules and the words are in
// membership/project-submission.mjs; finding a skill's file is submission-skill.mjs; accepting an article is
// submission-article.mjs.
//
//   POST /submission           anonymous. A maker sends their work. Rate limited, trap field, Turnstile; stored with
//                              the address encrypted; the maker and the owner are emailed.
//   POST /submission/preview   anonymous. What a page says about itself (a project, an article) or what a skill's own
//                              file says, so the form can fill it in. Rate limited; the fetch cannot reach a private
//                              address.
//   POST /submission/status    anonymous. Where one submission stands, for whoever holds its private link. A POST so
//                              the token travels in the body: an address is written to request logs.
//   GET  /membership/admin/submissions            superadmin. Everything received, newest first.
//   GET  /membership/admin/submissions?id=<id>    superadmin. One, with the prepared editor's starting point.
//   POST /membership/admin/submissions { op, id } superadmin. 'invite' | 'decline'.
//
// ACCEPTING IS NOT AN OP HERE, except for an article, which has no page: 'invite' on one accepts it (inviteAuthor). Every
// other submission is accepted by saving the page written for it, inside that save
// (membership-prepared-admin.mjs calls submissionForPage, then tiePage). As a second request it would have had to read
// back the listing the first one had just written, and KV may not show that for up to a minute (sow-507 was exactly this).
//
// A WILDCARD ORIGIN IS SAFE ON THE ANONYMOUS ROUTES, as it is on /sponsorship/inquiry: none of them reads a cookie or
// a bearer, so a page elsewhere has no credential to ride. The admin routes go through the credentialed CORS of their
// router and the superadmin gate.
//
// THE RECORD IS THE PRODUCT HERE, the reverse of the sponsorship form, whose product is the mail: a maker is owed an
// answer, and the queue is where the answer is given. So a submission that could not be STORED is refused, whatever
// happened to the mail. A mail that fails after the write is not an error for the maker.
//
// A DECISION IS MAILED FIRST AND RECORDED SECOND. Recording first and failing to mail would leave a maker marked
// answered who was never told. The other way round, a retry sends the same letter twice, which is the smaller harm.
//
// Nothing here logs. A submission is a person's name and address, and a claim link is a bearer secret.

import { rateLimit, verifyTurnstile } from './abuse.mjs';
import { authorizeSuperadmin } from './membership-admin.mjs';
import { safeFetchTarget } from './membership-og.mjs';
import { readListing, writeListing } from './prepared-store.mjs';
import { readInvite } from './invites-store.mjs';
import { couponRedemptionCheck, COUPON_REFUSAL } from './coupons.mjs';
import { checkMaker, githubRepoCard } from './submission-maker.mjs';
import { findSkill } from './submission-skill.mjs';
import { inviteAuthor, closeInvitation } from './submission-article.mjs';
import { scrapeOgPreview, tagsOf } from '../lib/og-scrape.mjs';
import { decodeHtmlEntities } from '../../membership/html-entities.mjs';
import { createResendClient } from '../../clients/resend.mjs';
import { mailHash } from '../../membership/mail-suppress.mjs';
import { encryptEmail, decryptEmail } from '../../membership/mail-address.mjs';
import { claimLink, listingMarkSent, listingState, publicReadable, LISTING_STATE } from '../../membership/prepared-listings.mjs';
import {
  SUBMISSION_PREFIX, SUBMISSION_STATE, DECIDED_TTL_SECONDS, submissionProblems, buildSubmission, submissionKey,
  submissionState, isSubmissionId, cleanUrl, hostOf, REPO_HOSTS, oneLine, publicStatus, adminSubmission, submissionDraft,
  acceptSubmission, inviteSubmission, declineSubmission, keptUntilJoined, receivedMail, invitationMail, declinedMail, submissionNotice,
  SUBMISSION_LIMITS, SKILL_LINK_SAYS, kindOf, trim, skillFacts, skillTitle, skillPathOf, shortened,
} from '../../membership/project-submission.mjs';

const str = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...CORS },
});
/**
 * Where a maker's reply goes. A CONSTANT, not the alert address: ADMIN_ALERT_EMAIL may be set to somebody's own inbox
 * (wrangler.toml offers that), and a reply-to is shown to a stranger. This one is already public on the contact page.
 */
export const MAKER_REPLY_TO = 'opportunities@gbti.network';
const siteOf = (env) => str(env?.SITE_BASE_URL).trim().replace(/\/+$/, '') || 'https://gbti.network';

const hex = (bytes) => [...bytes].map((n) => n.toString(16).padStart(2, '0')).join('');
const randomHex = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
/**
 * A submission id: 24 hex characters, the first twelve counting DOWN from the time it arrived. KV lists keys in name
 * order, so the queue's one bounded page is always the newest submissions, however many there are. An id is not a
 * secret (the status token is).
 */
export const newSubmissionId = (now) => (0xffffffffffff - Number(now)).toString(16).padStart(12, '0') + randomHex(6);
/** SHA-256 of the status token, as hex. The token itself is only ever in the maker's email and address bar. */
export async function tokenHashOf(token) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str(token)))));
}

const FIELDS = ['kind', 'url', 'name', 'description', 'image', 'why', 'text', 'skillFile', 'skillPath', 'published', 'summary', 'intent', 'maker', 'person', 'email', 'github', 'company'];
/** The largest body read. A prompt or a skill file is the longest thing sent; anything past this is not one of ours. */
export const MAX_BODY_BYTES = 512 * 1024;

/** The form as JSON or as a plain post, so the page works with or without scripting. */
async function readInput(request) {
  const ct = (request.headers.get('content-type') || '').toLowerCase();
  const out = {};
  try {
    if (ct.includes('application/json')) {
      const b = await request.json();
      for (const k of [...FIELDS, 'tools']) out[k] = b?.[k];
      out.turnstileToken = b?.turnstileToken || b?.['cf-turnstile-response'];
    } else {
      const f = await request.formData();
      for (const k of FIELDS) out[k] = f.get(k);
      out.tools = f.getAll('tools');
      out.turnstileToken = f.get('cf-turnstile-response') || f.get('turnstileToken');
    }
  } catch { /* an unreadable body has no fields, and the checks say which are missing */ }
  return out;
}

function mailer(env, sendEmail) {
  const from = str(env?.MAIL_FROM || env?.RESEND_FROM).trim();
  const apiKey = str(env?.RESEND_API_KEY).trim();
  const send = sendEmail || (apiKey ? createResendClient({ apiKey }).sendEmail : null);
  return from && send ? (msg) => send({ from, ...msg }) : null;
}

/**
 * POST /submission. Gates, cheapest and most abusable first: the rate limit, the trap field, the shape, then
 * Turnstile, which costs a round trip and is not worth spending on a form that will be refused for an empty name.
 */
export async function handleSubmission(request, env, deps = {}) {
  const {
    kv = env?.SIGNUP_KV, rateLimitFn = rateLimit, verifyTurnstileFn = verifyTurnstile, sendEmail,
    newId = newSubmissionId, newToken = () => randomHex(24), now = Date.now,
    makerCheckFn = (who) => checkMaker(env, who, { kv }), findSkillFn = (at) => findSkill(env, at, { kv }),
  } = deps;
  const method = str(request.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (method !== 'POST') return json({ ok: false, error: 'method_not_allowed' }, 405);

  const ip = request.headers.get('CF-Connecting-IP') || '';
  // A limiter that cannot answer is not fatal: Turnstile still stands behind it, and a broken store must not turn
  // makers away. The write below refuses on its own if the store is really gone.
  try {
    const rl = await rateLimitFn({ kv, ip, limit: 5, windowSeconds: 900, prefix: 'rl:submission:' });
    if (rl && rl.allowed === false && rl.count > 0) return json({ ok: false, error: 'rate_limited' }, 429);
  } catch { /* non-fatal */ }

  if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) return json({ ok: false, error: 'too_large' }, 413);
  const input = await readInput(request);
  // The trap: a field no person sees. Answer as if it worked, so a bot learns nothing from the reply.
  if (str(input.company).trim()) return json({ ok: true, reference: newId(now()) });

  const problems = submissionProblems(input);
  if (problems.length) return json({ ok: false, error: 'invalid', problems }, 400);

  const tsSecret = str(env?.TURNSTILE_SECRET_KEY).trim();
  if (tsSecret) {
    const ok = await verifyTurnstileFn({ token: input.turnstileToken, secret: tsSecret, remoteIp: ip });
    if (!ok) return json({ ok: false, error: 'challenge_failed' }, 403);
  }

  // A skill given as a link: read its file now, so what we keep is the file as it was when it was sent. Asked again here
  // rather than taken from the page, because the page is not ours to trust. A pasted file is used as it is.
  if (kindOf(input.kind) === 'skill' && !trim(input.skillFile)) {
    let got = null;
    try { got = await findSkillFn({ url: cleanUrl(input.url), skillPath: skillPathOf(input.skillPath) }); } catch { got = null; }
    if (got?.status !== 'found') {
      const problem = got?.status === 'several' ? { field: 'skillPath', message: SKILL_LINK_SAYS.choose } : { field: 'url', message: SKILL_LINK_SAYS[got?.status] || SKILL_LINK_SAYS.failed };
      return json({ ok: false, error: 'invalid', problems: [problem], ...(got?.skills ? { skills: got.skills } : {}) }, 400);
    }
    Object.assign(input, { skillFile: got.text, skillPath: got.path, skillExtras: got.extras });
  }

  const email = str(input.email).trim();
  let emailHash = '';
  let emailEnvelope = null;
  try {
    const suppressSecret = str(env?.MAIL_SUPPRESS_KEY).trim();
    const emailKey = str(env?.MAIL_EMAIL_KEY).trim();
    if (suppressSecret && emailKey) {
      emailHash = await mailHash(suppressSecret, email);
      emailEnvelope = await encryptEmail({ key: emailKey, hash: emailHash, email });
      if (!emailEnvelope) emailHash = '';
    }
  } catch { emailHash = ''; emailEnvelope = null; }

  // One address may be written to three times a day through this form. The form is anonymous, so without this a script
  // that passes the human check could use it to fill a stranger's inbox. Over the limit the submission is still taken;
  // only the letter is held back.
  let mayMailMaker = true;
  if (emailHash) {
    try {
      const rl = await rateLimitFn({ kv, id: emailHash, limit: 3, windowSeconds: 86400, prefix: 'rl:submissionmail:' });
      mayMailMaker = !(rl && rl.allowed === false);
    } catch { mayMailMaker = false; }
  }

  const token = newToken();
  const id = newId(now());
  const draft = { ...input, id, at: new Date(now()), tokenHash: await tokenHashOf(token), emailHash, emailEnvelope };
  let makerCheck = null;
  try { const r = buildSubmission(draft); makerCheck = await makerCheckFn({ url: r.url, github: r.github }); } catch { makerCheck = null; }
  const record = buildSubmission({ ...draft, makerCheck });
  const key = submissionKey(record.id);
  try {
    if (!kv || !key) throw new Error('no store');
    await kv.put(key, JSON.stringify(record));
  } catch { return json({ ok: false, error: 'unavailable' }, 503); }

  const site = siteOf(env);
  const status = `${site}/submit-project/#status=${record.id}.${token}`; // a fragment: it reaches no log and no Referer
  const send = mailer(env, sendEmail);
  const owner = str(env?.ADMIN_ALERT_EMAIL || env?.COUPON_ALERT_EMAIL).trim();
  if (send) {
    const jobs = [];
    if (mayMailMaker) jobs.push(send({ to: email, ...receivedMail(record, { statusUrl: status }), replyTo: MAKER_REPLY_TO }));
    if (owner) jobs.push(send({ to: owner, ...submissionNotice(record, { email, adminUrl: `${site}/admin/#tab=submissions` }), replyTo: email }));
    await Promise.allSettled(jobs); // fail-soft: the record is stored, and the queue is where it is answered
  }
  return json({ ok: true, reference: record.id, status });
}

// ---- the prefill --------------------------------------------------------------------------------------------------

const PREVIEW_TIMEOUT_MS = 6000;
const PREVIEW_MAX_BYTES = 200000;
const PREVIEW_MAX_HOPS = 4;

/** At most `max` bytes of a body as text, then stop reading: a page of any size costs the same. */
async function readCapped(res, max) {
  const reader = res.body?.getReader?.();
  if (!reader) return str(await res.text()).slice(0, max);
  const chunks = [];
  let size = 0;
  while (size < max) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
  }
  try { await reader.cancel(); } catch { /* already finished */ }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  return new TextDecoder().decode(all.subarray(0, max));
}

/**
 * Fetch a page, checking EVERY hop. `redirect: 'follow'` would check only the address the visitor typed, and a public
 * page that answers with a redirect to an internal one would be followed there. This route is anonymous, so that
 * matters more here than on the signed-in preview it borrows its address check from.
 */
async function fetchPublicPage(url, { fetchImpl, signal }) {
  let at = url;
  for (let hop = 0; hop < PREVIEW_MAX_HOPS; hop += 1) {
    const target = safeFetchTarget(at);
    if (!target.ok) return null;
    const res = await fetchImpl(target.url, {
      signal, redirect: 'manual',
      headers: { 'User-Agent': 'gbti-link-preview/0.1 (+https://gbti.network)', Accept: 'text/html,application/xhtml+xml' },
    });
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers?.get?.('location');
      if (!next) return null;
      try { at = new URL(next, target.url).toString(); } catch { return null; }
      continue;
    }
    if (!res.ok || !/html|xml/i.test(res.headers?.get?.('content-type') || '')) return null;
    return { html: await readCapped(res, PREVIEW_MAX_BYTES), url: target.url };
  }
  return null;
}

/** A name somebody would call the project, from a page title. A repository page is named after its repository. */
export function projectNameFrom(title, url) {
  let u;
  try { u = new URL(url); } catch { return ''; }
  const parts = u.pathname.split('/').filter(Boolean);
  if (REPO_HOSTS.has(hostOf(url)) && parts.length >= 2) return parts[1].replace(/\.git$/, '').slice(0, 100);
  // "Name | what it does", "Name - what it does": the name is the first part, when that part is short enough to be one.
  const t = oneLine(title);
  const first = t.split(/\s+[|\u2013\u2014\u00b7:-]\s+/)[0];
  return (first.length <= 60 ? first : t).slice(0, 100);
}

/** An article's title from its page: without the site's own name, when the page puts one after it. */
export function articleTitleFrom(title, siteName) {
  const t = oneLine(title).slice(0, SUBMISSION_LIMITS.title * 4); // bounded before the pattern below, which is not linear
  const site = oneLine(siteName).toLowerCase();
  const m = /^(.+)\s+[|\u2013\u2014\u00b7-]\s+([^|\u2013\u2014\u00b7]+)$/.exec(t);
  return (m && site && m[2].trim().toLowerCase() === site ? m[1].trim() : t).slice(0, SUBMISSION_LIMITS.title);
}

/** The address a page names as its original (rel="canonical"), or '' when it names none we could use. */
export function canonicalFrom(html, pageUrl) {
  const head = str(html).slice(0, PREVIEW_MAX_BYTES);
  const tag = tagsOf(head, 'link').map((t) => t.tag).find((t) => /\srel\s*=\s*["']?canonical["'\s>/]/i.test(t));
  const href = tag ? decodeHtmlEntities((/\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag) || []).slice(1).find(Boolean) || '') : '';
  if (!href) return '';
  try { return cleanUrl(new URL(href, pageUrl).toString()); } catch { return ''; }
}

/** What the form fills in for a skill: its name and what it does, or which ones there are, or why nothing was found. */
async function skillPreview(got) {
  if (got.status === 'several') return { ok: true, found: false, skills: got.skills };
  if (got.status !== 'found') return { ok: true, found: false, reason: got.status };
  const facts = skillFacts(got.text);
  return {
    ok: true, found: true, name: skillTitle(facts.name).slice(0, SUBMISSION_LIMITS.name), description: shortened(facts.description, SUBMISSION_LIMITS.description),
    path: got.path, extras: got.extras, scripts: got.scripts,
  };
}

/** POST /submission/preview { url, kind?, skillPath? }. Never an error for a page that could not be read: the maker types
 *  instead. */
export async function handleSubmissionPreview(request, env, deps = {}) {
  const { kv = env?.SIGNUP_KV, rateLimitFn = rateLimit, fetchImpl = globalThis.fetch, timeoutMs = PREVIEW_TIMEOUT_MS, repoCard = githubRepoCard, findSkillFn = (at) => findSkill(env, at, { kv, fetchImpl }) } = deps;
  const method = str(request.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (method !== 'POST') return json({ ok: false, error: 'method_not_allowed' }, 405);
  const empty = { ok: true, found: false, name: '', description: '', image: '' };

  // Fails CLOSED, unlike the submission itself: an open fetch route is worth more to an abuser than a prefilled
  // field is to a maker, who can type it.
  let allowed = false;
  try {
    const rl = await rateLimitFn({ kv, ip: request.headers.get('CF-Connecting-IP') || '', limit: 15, windowSeconds: 600, prefix: 'rl:submissionpreview:' });
    allowed = rl?.allowed === true;
  } catch { allowed = false; }
  if (!allowed) return json({ ok: false, error: 'rate_limited' }, 429);

  let asked = null;
  try { asked = await request.json(); } catch { asked = null; }
  const url = cleanUrl(asked?.url);
  const kind = kindOf(asked?.kind);
  if (!url) return json({ ok: false, error: 'invalid_url' }, 400);
  if (kind === 'skill') {
    try { return json(await skillPreview(await findSkillFn({ url, skillPath: skillPathOf(asked?.skillPath) }))); } catch { return json({ ok: true, found: false, reason: 'failed' }); }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const card = kind === 'article' ? null : await repoCard(env, url, { fetchImpl, kv, signal: controller.signal });
    if (card) return json({ ok: true, found: true, name: card.name.slice(0, 100), description: oneLine(card.description).slice(0, 300), image: card.image });
    const page = await fetchPublicPage(url, { fetchImpl, signal: controller.signal });
    if (!page) return json(empty);
    const og = scrapeOgPreview(page.html, page.url);
    if (kind === 'article') {
      const name = articleTitleFrom(og.title, og.siteName);
      return name ? json({ ok: true, found: true, name, original: canonicalFrom(page.html, page.url) || url }) : json(empty);
    }
    let description = oneLine(og.description);
    // GitHub appends its own invitation to every repository description.
    if (hostOf(page.url) === 'github.com') description = description.replace(/\s*(?:-\s*[\w.-]+\/[\w.-]+|Contribute to .+ by creating an account on GitHub\.?)\s*$/i, '').trim();
    const image = cleanUrl(og.image, 600);
    return json({
      ok: true, found: true,
      name: projectNameFrom(og.title, page.url),
      description: description.slice(0, 300),
      image: image.startsWith('https://') ? image : '',
    });
  } catch { return json(empty); } finally { clearTimeout(timer); }
}

// ---- the status link ---------------------------------------------------------------------------------------------

/** POST /submission/status { id, t }. One answer for an unknown id and a wrong token, so an id alone confirms nothing. */
export async function handleSubmissionStatus(request, env, { kv = env?.SIGNUP_KV } = {}) {
  const method = str(request.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (method !== 'POST') return json({ ok: false, error: 'method_not_allowed' }, 405);
  let q = null;
  try { q = await request.json(); } catch { q = null; }
  const missing = () => json({ ok: false, error: 'not_found' }, 404);
  const key = submissionKey(q?.id);
  const token = str(q?.t);
  if (!key || !/^[0-9a-f]{48}$/.test(token)) return missing();
  let rec;
  try { rec = await kv.get(key, 'json'); } catch { return json({ ok: false, error: 'unavailable' }, 503); }
  if (!rec?.tokenHash || rec.tokenHash !== await tokenHashOf(token)) return missing();
  const view = publicStatus(rec);
  return view ? json({ ok: true, ...view }) : missing();
}

// ---- superadmin -------------------------------------------------------------------------------------------------

const bad = (status, error, message) => ({ status, body: { ok: false, error, message } });

async function addressOf(env, rec) {
  const key = str(env?.MAIL_EMAIL_KEY).trim();
  if (!key || !rec?.emailEnvelope || !rec?.emailHash) return '';
  try { return (await decryptEmail({ key, hash: rec.emailHash, envelope: rec.emailEnvelope })) || ''; } catch { return ''; }
}

/**
 * The prepared page a submission was accepted into, as the reviewer needs to see it: null when it no longer exists, and
 * undefined when there is none yet. `boundLogin` is who the claim will accept, whatever the form said.
 */
async function pageOf(kv, rec) {
  if (!rec.listingId) return undefined;
  const l = await readListing(kv, rec.listingId);
  return l ? { state: listingState(l), boundLogin: l.boundLogin ?? null, sentAt: l.sentAt ?? null } : null;
}

/**
 * Whether a page may be saved for this submission. Called BEFORE the save, so a refusal costs nothing. `listing` is the
 * page being edited, or null for a new one. Returns `{ ok: true, rec }` or `{ ok: false, res }`.
 */
export async function submissionForPage(kv, submissionId, listing = null) {
  const no = (status, error, message) => ({ ok: false, res: bad(status, error, message) });
  if (!isSubmissionId(submissionId)) return no(400, 'bad_request', 'The submission id is not valid.');
  let rec;
  try { rec = await kv.get(submissionKey(submissionId), 'json'); } catch { return no(503, 'unavailable', 'The submission could not be read. Try again shortly.'); }
  if (!submissionState(rec)) return no(404, 'not_found', 'No submission has that id.');
  const mine = Boolean(listing) && listing.submissionId === submissionId;
  if (listing && listing.submissionId && !mine) return no(409, 'page_taken', 'That page was written for another submission.');
  // A page somebody already holds the link to would hand this maker the other person's invitation.
  if (listing && !mine && (listing.sentAt || listing.sentAtLaunch === true)) return no(409, 'page_sent', 'That page has already been sent to somebody. Write a new one for this submission.');
  if (rec.listingId && rec.listingId !== listing?.id && (await readListing(kv, rec.listingId))) {
    return no(409, 'has_page', 'This submission already has a page. Edit that one, or delete it in Invitations first.');
  }
  const r = acceptSubmission(rec, { listingId: listing?.id || 'new' });
  return r.ok ? { ok: true, rec } : no(409, r.error, r.message);
}

/** Record that `rec` was accepted into a page that is now saved. Returns whether it was written. */
export async function tiePage(kv, rec, { listingId, by, now }) {
  const r = acceptSubmission(rec, { listingId, by, now });
  if (!r.ok) return false;
  if (!r.changed) return true;
  // Accepting is not the answer yet, so the record gets no end date.
  try { await kv.put(submissionKey(rec.id), JSON.stringify(r.next)); return true; } catch { return false; }
}

/**
 * Why the link on this page would refuse the maker, as a response, or null when it would not. It asks what the claim
 * page itself asks (publicReadable, then couponRedemptionCheck), so a link we send is one that works when it is sent.
 */
async function linkProblem(env, kv, listing, now) {
  const invite = await readInvite(kv, listing.code);
  const holder = listing.boundGithubId ? String(listing.boundGithubId) : null;
  if (!publicReadable(invite, listing, now) || (invite.redeemedBy && String(invite.redeemedBy) !== holder)) {
    return bad(409, 'link_inactive', 'The link for this page no longer works: it was revoked, or another account has used it. Check the Invitations tab.');
  }
  if (listing.recipientMember === true || invite.redeemedBy) return null;
  // An untied page is asked about as an account that holds nothing, which is what a new maker is.
  const { reason } = await couponRedemptionCheck({ kv, code: listing.code, githubId: holder ?? '0', now });
  // An active grant is not a problem: that account is already a member, and a member claims with the same link.
  if (reason === null || reason === COUPON_REFUSAL.grantActive) return null;
  if (reason === COUPON_REFUSAL.unreadable) return bad(503, 'unavailable', 'The invitation could not be checked, so nothing was sent. Try again shortly.');
  return bad(409, 'link_refused', 'The invitation on this page cannot be used right now. Check the Invitations tab.');
}

export async function membershipSubmissionsGet(request, env, { authorize = authorizeSuperadmin, kv = env?.SIGNUP_KV, limit = 200, ...deps } = {}) {
  const auth = await authorize(request, env, deps);
  if (!auth.ok) return { status: auth.status, body: auth.body };
  if (!kv) return bad(503, 'unavailable', 'The submission store is not configured.');
  const id = new URL(request.url).searchParams.get('id');
  if (id !== null) {
    if (!isSubmissionId(id)) return bad(400, 'bad_request', 'The submission id is not valid.');
    let rec;
    try { rec = await kv.get(submissionKey(id), 'json'); } catch { return bad(503, 'unavailable', 'The submission could not be read. Try again shortly.'); }
    if (!submissionState(rec)) return bad(404, 'not_found', 'No submission has that id.');
    return { status: 200, body: { ok: true, submission: { ...adminSubmission(rec, await addressOf(env, rec)), page: await pageOf(kv, rec) }, draft: submissionDraft(rec) } };
  }
  let keys;
  let older = false; // more than one page: these are the newest (newSubmissionId), and the queue says there are others
  try {
    const page = await kv.list({ prefix: SUBMISSION_PREFIX, limit });
    keys = page?.keys || [];
    older = page?.list_complete === false;
  } catch { return bad(503, 'unavailable', 'The submissions could not be read. Try again shortly.'); }
  // A record that cannot be read is COUNTED, not skipped: "could not look" must never read as "nothing there".
  let unreadable = 0;
  const rows = [];
  for (const k of keys) {
    let rec = null;
    try { rec = await kv.get(k.name, 'json'); } catch { rec = null; }
    if (!submissionState(rec)) { unreadable += 1; continue; }
    rows.push({ ...adminSubmission(rec, await addressOf(env, rec)), page: await pageOf(kv, rec) });
  }
  rows.sort((a, b) => str(b.at).localeCompare(str(a.at)));
  return { status: 200, body: { ok: true, submissions: rows, unreadable, older } };
}

export async function membershipSubmissionsPost(request, env, { authorize = authorizeSuperadmin, kv = env?.SIGNUP_KV, now = new Date(), sendEmail, lookupUser, recipientMember, randomBytes, ...deps } = {}) {
  const auth = await authorize(request, env, deps);
  if (!auth.ok) return { status: auth.status, body: auth.body };
  if (!kv) return bad(503, 'unavailable', 'The submission store is not configured.');
  let body;
  try { body = await request.json(); } catch { body = null; }
  if (!body || typeof body !== 'object') return bad(400, 'bad_request', 'A JSON body is required.');
  if (!isSubmissionId(body.id)) return bad(400, 'bad_request', 'The submission id is not valid.');
  const key = submissionKey(body.id);
  let rec;
  try { rec = await kv.get(key, 'json'); } catch { return bad(503, 'unavailable', 'The submission could not be read. Try again shortly.'); }
  if (!submissionState(rec)) return bad(404, 'not_found', 'No submission has that id.');

  const refuse = (r) => bad(r.error === 'bad_request' || r.error === 'note_too_long' ? 400 : 409, r.error, r.message);
  const write = async (next) => { // an answer starts the clock, except where somebody still has an invitation to use
    const end = keptUntilJoined(next) || submissionState(next) === SUBMISSION_STATE.received ? {} : { expirationTtl: DECIDED_TTL_SECONDS };
    try { await kv.put(key, JSON.stringify(next), end); return true; } catch { return false; }
  };
  const done = async (next, extra = {}) => ({ status: 200, body: { ok: true, submission: { ...adminSubmission(next, await addressOf(env, next)), page: await pageOf(kv, next) }, ...extra } });
  const send = mailer(env, sendEmail);
  const letterTo = async (to, letter) => { // with no letter it only says whether one could be sent
    if (!send) return bad(503, 'mail_unconfigured', 'Email is not configured, so nothing was sent or changed.');
    if (!to) return bad(409, 'no_address', 'The address on this submission cannot be read, so nothing was sent or changed.');
    if (!letter) return null;
    try { await send({ to, ...letter, replyTo: MAKER_REPLY_TO }); return null; } catch { return bad(502, 'mail_failed', 'The email could not be sent, so nothing was changed. Try again shortly.'); }
  };

  if (body.op === 'invite' && kindOf(rec.kind) === 'article') {
    const r = await inviteAuthor({ env, kv, rec, body, auth, now, site: siteOf(env), to: await addressOf(env, rec), letterTo, save: write, lookupUser, recipientMember, randomBytes });
    if (!r.ok) return r.res;
    if (!(await write(r.next))) return bad(503, 'unavailable', 'The invitation was sent, but that could not be recorded. You can press it again: the same link goes out, never a second one.');
    return done(r.next);
  }

  if (body.op === 'invite') {
    if (rec.invitedAt && body.again !== true) return bad(409, 'already_invited', 'The invitation for this submission has already been sent.');
    const r = inviteSubmission(rec, { now });
    if (!r.ok) return refuse(r);
    const listing = await readListing(kv, rec.listingId);
    if (!listing || listingState(listing) !== LISTING_STATE.prepared) return bad(409, 'no_listing', 'The prepared page for this submission is not waiting to be claimed. Check the Invitations tab.');
    if (listing.submissionId !== rec.id) return bad(409, 'page_taken', 'That page was written for another submission.');
    const problem = await linkProblem(env, kv, listing, now);
    if (problem) return problem;
    const failed = await letterTo(await addressOf(env, rec), invitationMail(rec, { link: claimLink(siteOf(env), listing.code), reservedFor: listing.boundGithubId ? listing.boundLogin : null }));
    if (failed) return failed;
    if (!(await write(r.next))) return bad(503, 'unavailable', 'The invitation was sent, but that could not be recorded. Do not send it again.');
    // The Invitations tab reads "sent" from the listing. Best effort, from a fresh read: the maker already has the link.
    try {
      const m = listingMarkSent((await readListing(kv, rec.listingId)) || listing, { by: auth.githubId, now });
      if (m.ok && m.changed) await writeListing(kv, m.next);
    } catch { /* the lane is wrong until someone presses Mark sent */ }
    return done(r.next);
  }

  if (body.op === 'decline') {
    const r = declineSubmission(rec, { note: body.note, by: auth.githubId, now });
    if (!r.ok) return refuse(r);
    // A link that went out, or may have, without being recorded: declining closes it first, and cannot when it was used.
    if (rec.inviteCode && !(await closeInvitation(kv, rec.inviteCode, { by: auth.githubId, now }))) return bad(409, 'invited', 'The invitation for this article may have been used already. Reload, and look for it in Campaigns.');
    const failed = await letterTo(await addressOf(env, rec), declinedMail(r.next));
    if (failed) return failed;
    if (!(await write(r.next))) return bad(503, 'unavailable', 'The email was sent, but the answer could not be recorded. Do not send it again.');
    return done(r.next);
  }
  return bad(400, 'bad_request', "op must be 'invite' or 'decline'. A project, a prompt or a skill is accepted by saving the page written for it.");
}

export { SUBMISSION_STATE };
