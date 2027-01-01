// sow-518: drives ClaimPublished.astro. The claim page tells it where the claim stands; it asks the published address
// itself whether the page opens yet, and offers the link only then. The words and the timing are claim-live-core.mjs.
import {
  publishedView, waitRows, shareLine, shortName, livePath, titleFromPage,
  LIVE_CHECK_MS, LIVE_GIVE_UP_MS,
} from './claim-live-core.mjs';
import { safeHref } from './claim-core.mjs';
import { hasWebSessionCookie, readMemberSignal, currentIdentity, onMemberSignal } from './member-signal';

const TICK_MS = 5000;
const CHECK_TIMEOUT_MS = 8000;
/** A brand new account whose steps are not known by now is offered the welcome steps as a whole. */
const STEPS_WAIT_MS = 6000;

export interface PublishedState {
  /** The pull request merged, so the address is known and worth asking. False while it is still on its way in. */
  accepted: boolean;
  projectUrl: string | null;
  title: string;
  icon: string;
  byline: string;
  noun: string;
  /** The claim page stopped asking for the merge on its own. */
  stopped: boolean;
}

async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { window.prompt('Copy this', text); return false; }
}

export function createPublishedPanel(doc: Document, { signupBase, welcome, onRecheck }: { signupBase: string; welcome: boolean; onRecheck: () => void }) {
  const el = doc.querySelector('[data-claim-published]') as HTMLElement | null;
  const $ = <T extends Element = HTMLElement>(sel: string) => (el?.querySelector(sel) ?? null) as T | null;
  const setText = (n: Element | null, t: string) => { if (n && n.textContent !== t) n.textContent = t; };
  const show = (n: HTMLElement | null, on: boolean) => { if (n) n.hidden = !on; };

  let s: PublishedState | null = null;
  let startedAt = 0;
  let sawWait = false; // this visit watched the publish, so the first check is not a return to an old link
  let live = false;
  let checked = false;
  let checksStopped = false;
  let checking = false;
  let tickTimer = 0;
  let checkTimer = 0;
  let progress: any = null;
  let progressAsked = false;
  let stepsSettled = false;

  const flash = (btn: HTMLElement, done: string) => {
    const was = btn.dataset.label || btn.textContent || '';
    btn.dataset.label = was;
    btn.textContent = done;
    window.setTimeout(() => { btn.textContent = was; }, 2000);
  };

  function renderRows(heading: string): void {
    const list = $('[data-clp-rows]');
    if (!list || !s) return;
    const line = shareLine({ name: shortName(s.title), title: s.title, noun: s.noun, url: s.projectUrl ?? '' });
    const rows = waitRows({ progress, welcome: welcome && stepsSettled, canShare: Boolean(line) });
    setText($('[data-clp-next-title]'), heading);
    show($('[data-clp-next]'), rows.length > 0);
    const key = JSON.stringify([rows, line]);
    if (list.dataset.key === key) return; // a rebuilt row would drop the focus and a "Copied" label
    list.dataset.key = key;
    list.replaceChildren(...rows.map((r: any) => {
      const li = doc.createElement('li');
      li.className = 'clp-row';
      const words = doc.createElement('div');
      words.className = 'clp-row-words';
      const t = doc.createElement('p'); t.className = 'clp-row-title'; t.textContent = r.title;
      const d = doc.createElement('p'); d.className = 'clp-row-text'; d.textContent = r.text;
      words.append(t, d);
      let act: HTMLElement;
      if (r.kind === 'link') {
        const a = doc.createElement('a');
        a.href = r.href; // a fixed /welcome/ path from claim-live-core
        a.target = '_blank';
        a.rel = 'noopener';
        act = a;
      } else {
        const b = doc.createElement('button');
        b.type = 'button';
        b.addEventListener('click', async () => { if (await copyText(line)) flash(b, 'Copied'); });
        act = b;
      }
      act.className = 'btn btn-ghost';
      act.textContent = r.label;
      li.append(words, act);
      return li;
    }));
  }

  function render(): void {
    if (!el || !s) return;
    const phase = live ? 'live' : s.accepted && !sawWait && !checked ? 'checking' : 'waiting';
    const v = publishedView({ phase, elapsedMs: Date.now() - startedAt, name: shortName(s.title), noun: s.noun, stopped: s.stopped || checksStopped });
    setText($('[data-clp-title]'), v.title);
    setText($('[data-clp-status]'), v.status);
    show($('[data-clp-spin]'), v.busy);
    const track = $('[data-clp-track]');
    show(track, v.progress !== null);
    track?.toggleAttribute('data-slow', v.slow);
    const fill = $('[data-clp-fill]');
    if (fill && v.progress !== null) fill.style.width = `${v.progress}%`;
    const href = safeHref(s.projectUrl);
    const open = $<HTMLAnchorElement>('[data-clp-open]');
    if (open && v.live && href) open.href = href;
    show($('[data-clp-acts]'), v.live && Boolean(href));
    show($('[data-clp-recheck]'), v.recheck);

    show($('[data-clp-card]'), Boolean(s.title));
    setText($('[data-clp-card-title]'), s.title);
    setText($('[data-clp-card-by]'), s.byline ? `By ${s.byline}` : '');
    const icon = $<HTMLImageElement>('[data-clp-icon]');
    if (icon && s.icon && icon.getAttribute('src') !== s.icon) icon.src = s.icon;
    show(icon, Boolean(s.icon));
    renderRows(v.todo);
  }

  // ---- is the page live yet: the address itself is asked ------------------------------------------------------
  function scheduleCheck(ms: number): void {
    window.clearTimeout(checkTimer);
    if (live || checksStopped || !s?.accepted) return;
    checkTimer = window.setTimeout(() => { void check(); }, ms);
  }
  async function check(): Promise<void> {
    const path = livePath(s?.projectUrl);
    if (!s?.accepted || live || checking || !path) return;
    checking = true;
    let ok = false;
    try {
      const res = await fetch(path, { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) });
      ok = res.ok;
      // Someone who returns after the claim has no listing to read, so the page they published names itself.
      if (ok && !s.title) s.title = titleFromPage(await (await fetch(path, { cache: 'no-store', signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) })).text());
    } catch { /* no answer is not an answer: ask again */ }
    checking = false;
    checked = true;
    if (ok) { live = true; window.clearInterval(tickTimer); } else if (Date.now() - startedAt >= LIVE_GIVE_UP_MS) checksStopped = true;
    render();
    scheduleCheck(LIVE_CHECK_MS);
  }

  // ---- the setup steps this member has left -------------------------------------------------------------------
  async function loadSteps(): Promise<void> {
    const sig = currentIdentity(readMemberSignal());
    if (progressAsked || !s || !sig?.login || !hasWebSessionCookie()) return;
    progressAsked = true;
    try {
      const [{ createWorkbenchClient }, { loadProgress }] = await Promise.all([
        import('./workbench-client'), import('../../client-ui/src/onboarding-card-core.mjs'),
      ]);
      progress = await loadProgress(createWorkbenchClient({
        signupBase, login: String(sig.login), username: String((sig as any).username || sig.login),
        githubId: (sig as any).githubId != null ? String((sig as any).githubId) : null,
      }));
    } catch { progress = null; } // no rows: a wrong to-do list is worse than none
    stepsSettled = true;
    render();
  }

  $('[data-clp-copy-link]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget as HTMLElement;
    const href = safeHref(s?.projectUrl);
    if (href && (await copyText(href))) flash(btn, 'Copied');
  });
  $('[data-clp-recheck-go]')?.addEventListener('click', () => {
    if (!s) return;
    if (!s.accepted) { onRecheck(); return; }
    checksStopped = false;
    void check();
  });
  // A phone that slept through the wait asks the moment it is looked at again.
  doc.addEventListener('visibilitychange', () => { if (!doc.hidden && s?.accepted && !live) void check(); });
  onMemberSignal(() => { void loadSteps(); });

  return {
    show(next: PublishedState): void {
      const first = !s;
      const newlyAccepted = next.accepted && !s?.accepted;
      s = { ...next, title: next.title || s?.title || '' };
      if (!next.accepted) sawWait = true;
      if (!startedAt) startedAt = Date.now();
      show(el, true);
      render();
      if (first) {
        window.scrollTo(0, 0);
        $('[data-clp-title]')?.focus({ preventScroll: true });
        window.clearInterval(tickTimer);
        tickTimer = window.setInterval(render, TICK_MS);
        window.setTimeout(() => { stepsSettled = true; render(); }, STEPS_WAIT_MS);
      }
      if (newlyAccepted) void check();
      void loadSteps();
    },
    hide(): void {
      if (!s) return;
      show(el, false);
      window.clearInterval(tickTimer);
      window.clearTimeout(checkTimer);
      s = null; startedAt = 0; sawWait = false; live = false; checked = false; checksStopped = false;
    },
  };
}
