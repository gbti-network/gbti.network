// sow-511 phase 5: what the preview bar's Accept control shows, as plain data. Node-free and DOM-free so the
// states the owner picked on the design canvas (.data/design/accept-on-preview-2026-12-17, option A) are unit
// tested here, and preview-accept.ts only paints what this returns.
//
// The review object is the Worker's GET /membership/draft-acceptance answer (reviewState in
// workers/signup/membership-draft-acceptance.mjs): { state, conditions, conditionsMet, version, canAccept,
// acceptedAt?, markdownSha? }.

/** The query string for one draft's review: a committed draft names its store and path, a saved one does not. */
export function acceptanceQuery({ type, slug, store, path } = {}) {
  const q = new URLSearchParams({ type: String(type ?? ''), slug: String(slug ?? '') });
  if (store === 'repo' && path) { q.set('store', 'repo'); q.set('path', String(path)); }
  return q.toString();
}

const plural = (n, one, many) => (n === 1 ? one : many);

/**
 * The bar's content for one review.
 *
 * @param review    the Worker's review answer, or null when it could not be read
 * @param opts.authorName  the author's display name, for the viewer who cannot accept
 * @param opts.fmtTime     formats an ISO time for "Accepted at ..."; injected so tests stay independent of the clock
 * @param opts.stale       true when the page is showing an older copy than the one the review describes
 * @returns null to leave the bar as it is (no review, or the item is already published), else
 *   { tone, lead, leadTone, rest, version, chip, rows, footer, panelOpen, action }
 *   action: null | { kind: 'accept', disabled } | { kind: 'withdraw' }
 */
export function acceptView(review, { authorName = 'the author', fmtTime = (iso) => String(iso ?? ''), stale = false } = {}) {
  if (!review || review.ok === false || review.state === 'published') return null;
  const conditions = Array.isArray(review.conditions) ? review.conditions : [];
  const total = conditions.length;
  const unmet = conditions.filter((c) => !c?.ok).length;
  const met = unmet === 0 && review.conditionsMet !== false;
  const rows = conditions.map((c) => ({ ok: !!c?.ok, label: String(c?.label ?? ''), detail: String(c?.detail ?? '') }));
  const chip = met
    ? { ok: true, long: `${total} of ${total} conditions met`, short: `${total} of ${total} met` }
    : { ok: false, long: `${unmet} ${plural(unmet, 'condition', 'conditions')} unmet`, short: `${unmet} unmet` };
  const version = review.version ? String(review.version) : null;
  const base = { rows, chip, version };

  if (stale) {
    return {
      ...base, tone: 'stale', lead: 'This page shows an older copy of the draft.', leadTone: 'amber',
      rest: 'Reload it to review the latest version.', version: null, panelOpen: false, action: null,
      footer: 'Accept appears once the page shows the same version your agent would publish.',
    };
  }
  if (!review.canAccept) {
    return {
      ...base, tone: 'cannot', lead: null, leadTone: null, rest: `Only the author, ${authorName}, can accept this draft.`,
      version: null, panelOpen: false, action: null,
      footer: 'The author reviews and accepts this draft on this page before it can publish.',
    };
  }
  if (!met) {
    return {
      ...base, tone: 'unmet', lead: null, leadTone: null, rest: 'Not ready yet.', panelOpen: true,
      action: { kind: 'accept', disabled: true },
      footer: 'Accept opens once every condition is met. Ask your agent to fix the draft, then reload this page.',
    };
  }
  if (review.state === 'accepted') {
    return {
      ...base, tone: 'accepted', lead: `Accepted at ${fmtTime(review.acceptedAt)}.`, leadTone: 'mint',
      rest: 'Your agent can publish it now.', version: null, panelOpen: false, action: { kind: 'withdraw' },
      footer: `You accepted version ${version}. If your agent changes the draft, it needs a new Accept.`,
    };
  }
  if (review.state === 'changed') {
    return {
      ...base, tone: 'changed', lead: 'Changed since you accepted it.', leadTone: 'amber', rest: '',
      panelOpen: false, action: { kind: 'accept', disabled: false },
      footer: `Accepting covers version ${version} only. If your agent changes the draft afterwards, it needs a new Accept.`,
    };
  }
  return {
    ...base, tone: 'ready', lead: null, leadTone: null, rest: 'Ready for your review.', panelOpen: false,
    action: { kind: 'accept', disabled: false },
    footer: `Accepting covers version ${version} only. If your agent changes the draft afterwards, it needs a new Accept.`,
  };
}

/** The sentence for a refused Accept or Withdraw, from the Worker's error code. */
export function acceptErrorText(status, body) {
  const code = body?.error;
  if (code === 'changed') return 'The draft changed after this page loaded. Reload to review the latest version.';
  if (code === 'conditions_unmet') return 'A condition is no longer met. Reload to see what changed.';
  if (code === 'already_published') return 'This item is already published.';
  if (code === 'forbidden') return 'Only the author can accept this draft.';
  if (status === 401) return 'Your session ended. Sign in again, then accept.';
  if (status === 403) return 'The site refused that request. Reload the page and try again.';
  return 'That did not go through. Try again in a moment.';
}
