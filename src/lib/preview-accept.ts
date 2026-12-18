// sow-511 phase 5: the Accept control in the preview bar (design round accept-on-preview-2026-12-17, option A,
// picked by the owner with Withdraw kept). The author reviews the draft on /workbench/preview/ and presses Accept;
// the Worker records the exact version, and only then may an agent publish it.
//
// What the bar shows is decided in preview-accept-core.mjs; this file reads the review, paints it, and sends Accept
// and Withdraw with the website session (the Worker refuses an agent's bearer token on that route).
//
// Ordering matters for what an Accept means. preview-page.ts fetches the saved draft's review BEFORE it fetches
// the draft to render, so anything the page shows is at least as new as the version this control will send. A
// change in between makes the Worker answer `changed` instead of recording an Accept for text nobody saw. A
// committed draft is read at the content commit its images are pinned to, which can lag main, so there the page
// compares the file's hash with the one the review was computed from.
import { acceptanceQuery, acceptView, acceptErrorText } from './preview-accept-core.mjs';

export type AcceptTarget = { type: string; slug: string; store: 'repo' | 'kv'; path: string };

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

const TICK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const CROSS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg>';
const CHEV = '<svg class="pv-acc-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';

/** Reads one draft's review. Null when it cannot be read: the bar then keeps its plain preview note. */
export async function fetchReview(base: string, target: Partial<AcceptTarget>): Promise<any | null> {
  try {
    const res = await fetch(`${base}/membership/draft-acceptance?${acceptanceQuery(target)}`, { credentials: 'include' });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/** SHA-256 of a text, hex, matching the Worker's sha256Hex. */
export async function textSha(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The bar grows a row on a phone and with the control; keep the sticky item bar under it, not behind it. */
export function trackBarHeight(root: HTMLElement) {
  const bar = root.querySelector('.pv-bar') as HTMLElement | null;
  if (!bar || typeof ResizeObserver === 'undefined') return;
  const set = () => root.style.setProperty('--pv-bar', `${Math.round(bar.getBoundingClientRect().height)}px`);
  new ResizeObserver(set).observe(bar);
  set();
}

function fmtTime(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'an earlier visit';
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`;
}

export function initPreviewAccept(opts: {
  root: HTMLElement; base: string; target: AcceptTarget; review: any; authorName: string;
  readCsrf: () => string | null; renderedSha?: string | null;
}) {
  const { root, base, target, authorName, readCsrf } = opts;
  const $ = (s: string) => root.querySelector(s) as HTMLElement | null;
  const wrap = $('[data-pv-acc]');
  const chip = $('[data-pv-acc-chip]') as HTMLButtonElement | null;
  const panel = $('[data-pv-acc-panel]');
  const act = $('[data-pv-acc-act]') as HTMLButtonElement | null;
  const note = $('[data-pv-note]');
  if (!wrap || !chip || !panel || !act || !note) return;

  let review = opts.review;
  let busy = false;
  let mustReload = false;
  const stale = () => target.store === 'repo' && !!review?.markdownSha && !!opts.renderedSha && review.markdownSha !== opts.renderedSha;

  const setOpen = (open: boolean) => {
    panel.hidden = !open;
    chip.setAttribute('aria-expanded', open ? 'true' : 'false');
  };

  const paint = (error?: string) => {
    const view = acceptView(review, { authorName, fmtTime, stale: stale() });
    if (!view) { wrap.hidden = true; act.hidden = true; return; }
    const lead = error
      ? `<span class="pv-acc-lead is-amber">${esc(error)}</span> `
      : view.lead ? `<span class="pv-acc-lead is-${view.leadTone}">${esc(view.lead)}</span> ` : '';
    const ver = view.version && !error ? ` <span class="pv-acc-ver">Version ${esc(view.version)}</span>` : '';
    note.innerHTML = `${lead}${error ? '' : esc(view.rest)}${ver}`;

    chip.classList.toggle('is-unmet', !view.chip.ok);
    chip.innerHTML = `${view.chip.ok ? TICK : CROSS}<span class="pv-acc-long">${esc(view.chip.long)}</span><span class="pv-acc-short">${esc(view.chip.short)}</span>${CHEV}`;
    panel.innerHTML = `<p class="pv-acc-eyebrow">Before it can publish</p><ul class="pv-acc-rows">${view.rows.map((r: any) =>
      `<li class="${r.ok ? 'is-ok' : 'is-unmet'}"><span class="pv-acc-dot">${r.ok ? TICK : CROSS}</span><div><p class="pv-acc-label">${esc(r.label)}</p>${
        r.detail ? `<p class="pv-acc-detail">${esc(r.detail)}</p>` : ''}</div></li>`).join('')}</ul><p class="pv-acc-foot">${esc(view.footer)}</p>`;
    wrap.hidden = false;
    if (view.panelOpen) setOpen(true);

    if (!view.action || mustReload) { act.hidden = true; return; }
    act.hidden = false;
    const withdraw = view.action.kind === 'withdraw';
    act.textContent = withdraw ? 'Withdraw acceptance' : 'Accept this version';
    act.classList.toggle('is-withdraw', withdraw);
    act.disabled = busy || (!withdraw && !!view.action.disabled);
    act.dataset.op = withdraw ? 'withdraw' : 'accept';
  };

  chip.addEventListener('click', () => setOpen(panel.hidden));
  document.addEventListener('click', (e) => {
    if (!panel.hidden && !wrap.contains(e.target as Node)) setOpen(false);
  });
  wrap.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden) { setOpen(false); chip.focus(); }
  });

  act.addEventListener('click', async () => {
    if (busy || act.disabled) return;
    busy = true;
    act.disabled = true;
    const op = act.dataset.op === 'withdraw' ? 'withdraw' : 'accept';
    const csrf = readCsrf();
    let error: string | undefined;
    try {
      const res = await fetch(`${base}/membership/draft-acceptance`, {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...(csrf ? { 'X-GBTI-CSRF': csrf } : {}) },
        body: JSON.stringify({
          op, type: target.type, slug: target.slug, version: review?.version,
          ...(target.store === 'repo' ? { store: 'repo', path: target.path } : {}),
        }),
      });
      const body = await res.json().catch(() => null);
      if (res.ok && body?.ok) {
        review = body;
      } else {
        error = acceptErrorText(res.status, body);
        // The draft moved on since this page loaded. The newer version is not what this page shows, so it is never
        // offered for acceptance here: the button goes away until the author reloads and reviews it.
        if (body?.error === 'changed' || body?.error === 'conditions_unmet') mustReload = true;
      }
    } catch {
      error = acceptErrorText(0, null);
    }
    busy = false;
    paint(error);
  });

  paint();
}
