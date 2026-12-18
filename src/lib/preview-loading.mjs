/**
 * sow-512 (owner pick, 2026-12-18, canvas "Preview loading, round 1", option C "What we know first"): the WorkBench
 * preview's loading layer.
 *
 * The preview page (src/pages/workbench/preview.astro) ships ONE document, the project shell, and fills it at runtime.
 * While the draft loaded (5 to 8 seconds) that empty project shell WAS the loading look for every type: a dark project
 * hero, italic "appears here" notes and three grey dots, which an article does not have, so the whole page jumped when
 * the draft arrived. Not found and sign in were one line of text in the bar.
 *
 * Now the real shell stays hidden (`data-pv-loading` on the root) behind a layer drawn in the shape of the type the
 * link names: an article, a project, or a prompt (a skill is a prompt). It shows only what every item of that type
 * has, so nothing appears that the draft then takes away: the title, the text and the side rail. The title comes from
 * the link (`?title=`, added by every place that builds a preview link) and is set as TEXT, never as markup.
 *
 * The layer has its OWN class names (`pvl-*`) and no `data-pv-*` attributes. The render half queries the real shell
 * by class and attribute (`.pd-hero`, `[data-pv-title]` and many more) while this layer is still in the document, so a
 * shared name would hand it the layer's element instead of the shell's.
 *
 * The string builders are pure and unit-tested (test/preview-loading.test.mjs). The controller at the bottom touches
 * the DOM and runs only in the page.
 */

/** How long a missing draft is looked for again before the page says it is not there. */
export const RECHECK_MS = 20000;
/** The pause between those looks. */
export const RECHECK_EVERY_MS = 2500;
/** After this long, a load still fetching images says it is still working. */
export const SLOW_MS = 10000;
/** The longest title the layer shows from a link. */
export const TITLE_MAX = 140;

export const BAR_LOADING = 'Loading the text and images';
export const SLOW_TEXT = 'Still working. A draft with many images takes longer to open.';

/** Each step, its words beside the title, and how far the line under the bar has run. */
export const STAGES = {
  draft: { text: 'Reading your saved draft', pct: 15 },
  recheck: { text: 'Still looking for your draft', pct: 30 },
  images: { text: 'Loading its images', pct: 45 },
  page: { text: 'Laying out the page', pct: 75 },
};

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,99}$/;

/** The layout a type previews as. A skill is a prompt; anything else is the project shell, as applyPreviewShell does. */
export function loadingShape(type) {
  if (type === 'post') return 'article';
  if (type === 'prompt') return 'prompt';
  return 'project';
}

const TYPE_WORD = { post: 'article', project: 'project', product: 'project', prompt: 'prompt' };

/**
 * A title from a link, made safe to show: control and direction characters become spaces, runs of space collapse,
 * and it stops at TITLE_MAX characters. The caller sets it with textContent, so markup in it stays text.
 */
export function cleanTitle(raw) {
  const flat = String(raw ?? '')
    // C0 and C1 controls, zero-width and direction marks: a link cannot reorder or hide text with them.
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = Array.from(flat);
  return chars.length > TITLE_MAX ? `${chars.slice(0, TITLE_MAX - 1).join('').trimEnd()}…` : flat;
}

/** The words beside the title for a step. The slow message belongs to the steps that fetch and lay out images. */
export function statusText(stage, slow = false) {
  if (slow && (stage === 'images' || stage === 'page')) return SLOW_TEXT;
  return (STAGES[stage] || STAGES.draft).text;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sk = (cls, style = '') => `<span class="pvl-sk${cls ? ` ${cls}` : ''}"${style ? ` style="${style}"` : ''}></span>`;
const lines = (ws) => ws.map((w) => sk('pvl-line', `width:${w}%`)).join('');
const paras = () => [[100, 97, 92, 58], [100, 95, 99, 88, 40], [98, 100, 72]]
  .map((ws) => `<div class="pvl-para">${lines(ws)}</div>`).join('');
const titleSlot = (cls) => `<h1 class="${cls}" data-pvl-title>${sk('pvl-title-sk')}</h1>`;
const status = (cls = '') => `<p class="pvl-status${cls ? ` ${cls}` : ''}"><span class="pvl-spin" aria-hidden="true"></span>`
  + `<span data-pvl-status-text aria-live="polite">${esc(STAGES.draft.text)}</span></p>`;
const railTags = () => `<div class="pvl-block">${sk('', 'width:62%;height:13px')}`
  + `<div class="pvl-tags">${sk('', 'width:66px;height:23px')}${sk('', 'width:38px;height:23px')}${sk('', 'width:58px;height:23px')}</div></div>`;

/**
 * The layer for a shape, with an empty title slot (`[data-pvl-title]`, a grey bar until the controller fills it) and
 * the status line. Built once at build time (the page's first paint, article shape) and again in the page for the
 * other two shapes.
 */
export function loadingHtml(shape) {
  if (shape === 'project') {
    return `<section class="pvl-hero"><div class="pvl-pwrap pvl-hero-in">${sk('pvl-on-ink pvl-mark')}`
      + `<div class="pvl-hero-txt">${sk('pvl-on-ink', 'width:180px;height:10px')}${titleSlot('pvl-ptitle')}${status('pvl-on-ink-text')}</div></div></section>`
      + `<div class="pvl-pbar"><div class="pvl-pwrap pvl-pbar-in"><span class="pvl-pbar-name" data-pvl-barname></span>`
      + `<span class="pvl-pbar-acts">${sk('', 'width:148px;height:34px')}${sk('', 'width:116px;height:34px')}</span></div></div>`
      + `<div class="pvl-pwrap"><div class="pvl-grid pvl-pgrid"><aside class="pvl-rail" aria-hidden="true">`
      + `<span class="pvl-lab">Contents</span>${lines([80, 64, 72, 58]).replaceAll('pvl-line', 'pvl-line pvl-toc')}</aside>`
      + `<div class="pvl-col"><div class="pvl-byline">${sk('', 'width:46%;height:13px')}</div><div aria-hidden="true">${paras()}</div></div></div></div>`;
  }
  if (shape === 'prompt') {
    return `<section class="pvl-band"><div class="pvl-prwrap"><div class="pvl-prhead">${sk('', 'width:220px;height:11px')}`
      + `${titleSlot('pvl-prtitle')}${status()}<div class="pvl-lead" aria-hidden="true">${lines([100, 96, 99, 54])}</div></div>`
      + `<div class="pvl-prgrid"><div aria-hidden="true">${paras()}</div><aside class="pvl-rail" aria-hidden="true">${railTags()}</aside></div></div></section>`;
  }
  return `<div class="pvl-grid pvl-art"><aside class="pvl-rail" aria-hidden="true">${railTags()}</aside>`
    + `<div class="pvl-col"><div class="pvl-byline">${sk('', 'width:46%;height:13px')}</div>`
    + `${titleSlot('pvl-atitle')}${status()}<div aria-hidden="true">${paras()}</div></div></div>`;
}

const GH_ICON = '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><use href="#ico-github" /></svg>';

/** What the bar says once the load has ended without a draft. */
export const END_NOTE = { notfound: 'Draft not found', signin: 'Sign in to continue', noslug: 'No draft named' };

/**
 * The end of a load that found no draft to show. None of these carries the link's title: a link that matched no
 * draft is unverified, and a made-up link must not be able to put its own words on a gbti.network page.
 * @param {'notfound'|'signin'|'noslug'} kind
 * @param {{ type?: string, slug?: string, returnTo?: string }} ctx
 */
export function endHtml(kind, { type = '', slug = '', returnTo = '/' } = {}) {
  const wrap = (body) => `<div class="pvl-end">${body}</div>`;
  if (kind === 'signin') {
    const href = `/login/?return_to=${encodeURIComponent(String(returnTo || '/'))}`;
    return wrap('<h1 class="pvl-end-h">Sign in to open this preview</h1>'
      + '<p>Drafts are private to your account, so the preview opens once you sign in.</p>'
      + `<div class="pvl-acts"><a class="pvl-btn is-primary" href="${esc(href)}">${GH_ICON}Sign in with GitHub</a></div>`);
  }
  if (kind === 'noslug') {
    return wrap('<h1 class="pvl-end-h">This link names no draft</h1>'
      + '<p>Open the preview from the WorkBench, or ask your agent for the draft&#39;s preview link.</p>'
      + '<div class="pvl-acts"><a class="pvl-btn is-primary" href="/workbench/">Open WorkBench</a></div>');
  }
  const named = SLUG_RE.test(String(slug)) ? `<p class="pvl-slug">${esc(TYPE_WORD[type] || 'draft')} / ${esc(slug)}</p>` : '';
  return wrap('<h1 class="pvl-end-h">We could not find this draft</h1>'
    + '<p>Your account has no saved draft at this link. If your agent saved it a moment ago, check again.</p>'
    + named
    + '<div class="pvl-acts"><button type="button" class="pvl-btn is-primary" data-pvl-retry>Check again</button>'
    + '<a class="pvl-btn" href="/workbench/">Open WorkBench</a></div>');
}

/** Show the real page: the shell comes back and the layer goes. Safe to call more than once. */
export function stopLoading(root) {
  if (!root) return;
  root.removeAttribute('data-pv-loading');
  root.querySelector('[data-pv-load]')?.remove();
}

/**
 * Start the layer for one load. `showTitle` is the caller's decision that the link's title may be shown (the page
 * passes true only when the browser holds a signed-in session, so a signed-out visitor never sees a link's words).
 * Returns the three things the page tells it: the next step, done (show the page), and end (no draft to show).
 */
export function startLoading(root, { type = '', title = '', showTitle = false, doc = globalThis.document } = {}) {
  const layer = root?.querySelector('[data-pv-load]');
  const shape = loadingShape(type);
  if (layer && layer.getAttribute('data-shape') !== shape) {
    layer.innerHTML = loadingHtml(shape);
    layer.setAttribute('data-shape', shape);
  }
  const t = showTitle ? cleanTitle(title) : '';
  if (t && layer) {
    const slot = layer.querySelector('[data-pvl-title]');
    if (slot) slot.textContent = t;
    const bar = layer.querySelector('[data-pvl-barname]');
    if (bar) bar.textContent = t;
  }
  const line = root?.querySelector('[data-pv-line] i');
  const words = () => layer?.querySelector('[data-pvl-status-text]');
  let stage = 'draft';
  let slow = false;
  let ended = false;
  const paint = () => {
    const w = words();
    if (w) w.textContent = statusText(stage, slow);
    if (line) line.style.width = `${(STAGES[stage] || STAGES.draft).pct}%`;
  };
  const timer = setTimeout(() => { slow = true; if (!ended) paint(); }, SLOW_MS);
  paint();
  return {
    stage(next) { if (ended || !STAGES[next]) return; stage = next; paint(); },
    done() {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      if (line) line.style.width = '100%';
      stopLoading(root);
    },
    end(kind, ctx = {}) {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      root.setAttribute('data-pv-end', kind);
      const note = root.querySelector('[data-pv-note]');
      if (note) note.textContent = END_NOTE[kind] || END_NOTE.notfound;
      if (layer) {
        layer.innerHTML = endHtml(kind, { ...ctx, type });
        layer.querySelector('[data-pvl-retry]')?.addEventListener('click', () => doc?.location?.reload());
      }
    },
  };
}
