// sow-510: the decisions behind <gbti-submissions>, the superadmin's queue of what makers sent through /submit/: a
// project, a prompt, a skill or an article. DOM-free, so which lane a row sits in and what it offers are unit tests.

import { isListingId } from '../../membership/prepared-listings-shared.mjs';
import { KIND_WORDS, kindOf } from '../../membership/submission-kinds.mjs';
import { skillNameFrom } from '../../membership/skill-install.mjs';
export { makerCheckText } from '../../membership/submission-kinds.mjs';

const isId = (id) => /^[0-9a-f]{24}$/.test(String(id || ''));

/** What a row is: a row from before the kinds is a project, and one this build does not know is '' (its card says so). */
export const rowKind = (row) => kindOf(row?.kind);
export const kindLabel = (row) => KIND_WORDS[rowKind(row)]?.label || 'Unknown';

/** Opens the prepared editor filled in from this submission. Saving it there is what accepts the submission. An article
 *  has no page, so it has no such link: its button invites the author. */
export function acceptHref(row) {
  const kind = rowKind(row);
  if (!isId(row?.id) || !kind || kind === 'article') return null;
  return `/workbench/#new=${kind === 'project' ? 'project' : 'prompt'}&prepare=1&submission=${row.id}`;
}
/** Reopens the page prepared for an accepted submission. */
export const pageHref = (row) => (isListingId(row?.listingId) ? `/workbench/#prepare=${row.listingId}` : null);

/** One load per client, and a failed load waits to be asked (sow-334): render() never starts the next attempt. */
export function submissionsLoadPlan({ status = null, loadedFor = null, client = null } = {}) {
  const available = typeof client?.submissionList === 'function';
  if (!available) return { available, reset: false, load: false };
  const reset = loadedFor !== client;
  return { available, reset, load: (reset ? 'idle' : (status || 'idle')) === 'idle' };
}

/**
 * Who the invitation will open for, as `{ warn, text }`, or null while there is no page. It comes from the PAGE, because the
 * claim does too. A difference from what the maker typed is a warning: the account they expect to use would be refused.
 */
export function reservedText(row) {
  if (rowKind(row) === 'article') {
    if (row?.invitedAt) return null;
    return { warn: false, text: row?.github ? `The invitation will be reserved for ${row.github}.` : 'They gave no GitHub account, so the invitation opens for whoever uses it first.' };
  }
  if (!row?.page) return null;
  const tied = row.page.boundLogin || '';
  const typed = row.github || '';
  if (!tied) return { warn: false, text: 'The invitation is not reserved: whoever opens the link first can claim it.' };
  if (typed && typed.toLowerCase() !== tied.toLowerCase()) return { warn: true, text: `The invitation is reserved for ${tied}, but the maker gave ${typed}. Only ${tied} can claim it.` };
  return { warn: false, text: `The invitation is reserved for ${tied}.` };
}

/** 'waiting' for a decision, 'ready' with a page and no invitation yet, or 'answered'. A page that was deleted puts the
 *  submission back in front of a person. Unknown states are waiting,
 *  so a row this build does not understand stays in front of a person. */
export function submissionLane(row) {
  if (row?.state === 'declined' || row?.invitedAt) return 'answered';
  return row?.state === 'accepted' && isListingId(row?.listingId) && row.page !== null ? 'ready' : 'waiting';
}

export function submissionLanes(rows) {
  const out = { waiting: [], ready: [], answered: [] };
  for (const r of Array.isArray(rows) ? rows : []) out[submissionLane(r)].push(r);
  return out;
}

export function submissionSummary(lanes, unreadable = 0, older = false) {
  const n = lanes.waiting.length;
  const parts = [n ? `${n} waiting for an answer` : 'Nothing is waiting for an answer'];
  if (lanes.ready.length) parts.push(`${lanes.ready.length} ready to invite`);
  if (unreadable) parts.push(`${unreadable} could not be read`);
  if (older) parts.push('only the newest are shown');
  return parts.join(' · ');
}

/** The tools they ticked, as the start of the meta line, or ''. */
export function toolsText(row) {
  const tools = Array.isArray(row?.tools) ? row.tools.filter((t) => typeof t === 'string' && t) : [];
  return tools.length ? `${rowKind(row) === 'skill' ? 'Made for' : 'Works with'} ${tools.join(', ')}` : '';
}

/** What a reviewer should know about a skill's file: a missing name the editor will ask for, and the files we do not take. */
export function skillNotes(row) {
  if (rowKind(row) !== 'skill') return [];
  const out = [];
  if (!skillNameFrom(row.skillFile)) out.push({ warn: true, text: 'Its SKILL.md has no usable name: line, so you will need to add one in the editor.' });
  const n = Number(row.skillExtras) || 0;
  if (n > 0) out.push({ warn: false, text: `Its folder has ${n} other ${n === 1 ? 'file' : 'files'}, which a page here does not hold. The page links to the repository for them.` });
  return out;
}

/** The first word of a name, for a sentence about them. */
const firstName = (row) => String(row?.person || '').trim().split(/\s+/)[0] || 'The author';

/** Where an invited article stands, as `{ lead, rest }`, or null for anything else. `day` formats a date. */
export function articleProgress(row, day = (v) => String(v || '').slice(0, 10)) {
  if (rowKind(row) !== 'article' || !row?.invitedAt) return null;
  const lead = `Invited ${day(row.invitedAt)}.`;
  const who = firstName(row);
  if (row.memberAlready) return { lead, rest: `${who} is a member already. The draft we started is in their WorkBench.` };
  if (row.joinedAt) return { lead, rest: `${who} joined on ${day(row.joinedAt)}. The draft we started is in their WorkBench.` };
  return { lead, rest: `${who} has the invitation and publishes the article from their own AI tools.` };
}

/** A link only when it is an ordinary web address: the value came from an anonymous form. */
export function safeHref(url) {
  try { const u = new URL(String(url || '')); return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null; } catch { return null; }
}
