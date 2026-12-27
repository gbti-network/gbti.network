// sow-510: the decisions behind <gbti-submissions>, the superadmin's queue of projects makers sent through
// /submit-project/. DOM-free, so which lane a row sits in and what it offers are unit tests.

import { isListingId } from '../../membership/prepared-listings-shared.mjs';
export { makerCheckText } from '../../membership/project-submission.mjs';

const isId = (id) => /^[0-9a-f]{24}$/.test(String(id || ''));

/** Opens the prepared editor filled in from this submission. Saving it there is what accepts the submission. */
export const acceptHref = (row) => (isId(row?.id) ? `/workbench/#new=project&prepare=1&submission=${row.id}` : null);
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

/** A link only when it is an ordinary web address: the value came from an anonymous form. */
export function safeHref(url) {
  try { const u = new URL(String(url || '')); return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null; } catch { return null; }
}
