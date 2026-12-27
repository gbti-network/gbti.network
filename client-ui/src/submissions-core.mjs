// sow-510: the decisions behind <gbti-submissions>, the superadmin's queue of projects makers sent through
// /submit-project/. DOM-free, so which lane a row sits in and what it offers are unit tests.

import { isListingId } from '../../membership/prepared-listings-shared.mjs';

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

/** 'waiting' for a decision, 'ready' with a page and no invitation yet, or 'answered'. Unknown states are waiting,
 *  so a row this build does not understand stays in front of a person. */
export function submissionLane(row) {
  if (row?.state === 'declined' || row?.invitedAt) return 'answered';
  return row?.state === 'accepted' && isListingId(row?.listingId) ? 'ready' : 'waiting';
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
