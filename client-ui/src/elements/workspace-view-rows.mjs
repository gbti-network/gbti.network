// sow-508: the WorkBench content rows when the workspace is VIEW-ONLY (the handbook page sets view-only). Publishing an
// article, project or prompt is through the member's agent, so a row carries Preview, View live, Copy agent prompt and,
// for an item that is live, Unpublish (taking your own work down is not editing it, and no agent tool does it). A draft
// row keeps Discard. Nothing here opens an editor.
import { esc } from '../base.mjs';
import { glyphFor } from '../cat-glyph.mjs';
import { contentState, previewHrefFor, agentPromptFor } from '../handbook-core.mjs';
export { viewOnlyEditorState } from '../handbook-core.mjs'; // the workspace reads it through this module

export const VIEW_ROWS_CSS = `
  :host([view-only]) .tabs, :host([view-only]) .profile { display: none !important; }
  @container (min-width: 880px) { :host([view-only]) .wb { display: block; } }
  .row .pill { display: inline-flex; align-items: center; padding: 3px 10px; border-radius: 999px; font-size: 12.5px; font-weight: 700; white-space: nowrap; }
  .row .pill.live { background: rgba(31,158,95,.14); color: var(--accent); }
  .row .pill.draft, .row .pill.newer { background: rgba(214,152,32,.16); color: var(--s-amber-fg); }
  .row .pill.building { background: var(--hover); color: var(--muted); }
`;

/** One row of the view-only content list. `i` indexes this._viewList for the action handlers. */
export function viewRowHtml(it, i, { drafts = [], publicPath = null, isExt = false, site = '' } = {}) {
  const g = glyphFor(null, it.type);
  const state = contentState(it, drafts);
  const draft = it.isDraft ? it : state.draft || (it.status === 'draft' ? { ...it, store: 'repo' } : null);
  const preview = draft ? previewHrefFor(draft) : '';
  const live = state.key === 'live' || state.key === 'newer' ? publicPath : null;
  const out = isExt ? ' target="_blank" rel="noopener"' : '';
  const acts = [
    preview ? `<a class="btn" href="${esc(isExt ? site + preview : preview)}"${out}>Preview</a>` : '',
    live ? `<a class="btn" href="${esc(isExt ? site + live : live)}"${out}>View live</a>` : '',
    `<button class="btn" data-copy-prompt="${i}" type="button">Copy agent prompt</button>`,
    state.key === 'live' && !it.isDraft ? `<button class="btn" data-status="${i}" data-to="draft" type="button">Unpublish</button>` : '',
    it.isDraft && it.store !== 'repo' ? `<button class="btn" data-drow-discard="${i}" type="button">Discard</button>` : '',
  ].join('');
  return `<li class="row"><span class="gl" style="--ka:${esc(g.accent)}"><svg viewBox="0 0 24 24" aria-hidden="true">${g.svg}</svg></span>`
    + `<span class="t"><b>${esc(it.title)}</b><span class="meta">${esc(it.type || '')}</span></span>`
    + `<span class="right"><span class="pill ${esc(state.key)}">${esc(state.label)}</span>${acts}</span></li>`;
}

/** The sentence the Copy agent prompt button puts on the clipboard for a row. */
export function rowPrompt(it, drafts = []) {
  return agentPromptFor(it, contentState(it, drafts));
}

/** Copy each row's agent sentence on click. A blocked clipboard shows the sentence to copy by hand. */
export function wireCopyPrompts(buttons, view, drafts) {
  for (const b of buttons) {
    b.addEventListener('click', async () => {
      const it = view()[Number(b.dataset.copyPrompt)];
      if (!it) return;
      const text = rowPrompt(it, drafts());
      try {
        await navigator.clipboard.writeText(text);
        b.textContent = 'Copied';
        setTimeout(() => { b.textContent = 'Copy agent prompt'; }, 2000);
      } catch {
        if (typeof prompt === 'function') prompt('Copy this and paste it to your agent', text);
      }
    });
  }
}
