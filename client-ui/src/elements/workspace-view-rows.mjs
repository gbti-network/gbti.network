// sow-508: the WorkBench content rows when the workspace is VIEW-ONLY (the handbook page sets view-only). Publishing an
// article, project or prompt is through the member's agent, so a row carries Preview, View live, Edit with your agent and,
// for an item that is live, Unpublish (taking your own work down is not editing it, and no agent tool does it). A draft
// row keeps Discard. Nothing here opens an editor.
import { esc } from '../base.mjs';
import { glyphFor } from '../cat-glyph.mjs';
import { contentState, previewHrefFor, agentPromptFor } from '../handbook-core.mjs';
export { viewOnlyEditorState } from '../handbook-core.mjs'; // the workspace reads it through this module

/** The row's edit button. Ali Khallad read "Copy agent prompt" as something other than editing (sow-519). */
export const EDIT_LABEL = 'Edit with your agent';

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
    `<button class="btn" data-agent-edit="${i}" type="button">${EDIT_LABEL}</button>`,
    state.key === 'live' && !it.isDraft ? `<button class="btn" data-status="${i}" data-to="draft" type="button">Unpublish</button>` : '',
    it.isDraft && it.store !== 'repo' ? `<button class="btn" data-drow-discard="${i}" type="button">Discard</button>` : '',
  ].join('');
  return `<li class="row"><span class="gl" style="--ka:${esc(g.accent)}"><svg viewBox="0 0 24 24" aria-hidden="true">${g.svg}</svg></span>`
    + `<span class="t"><b>${esc(it.title)}</b><span class="meta">${esc(it.type || '')}</span></span>`
    + `<span class="right"><span class="pill ${esc(state.key)}">${esc(state.label)}</span>${acts}</span></li>`;
}

/** The sentence a row's edit button gives the member for their agent. */
export function rowPrompt(it, drafts = []) {
  return agentPromptFor(it, contentState(it, drafts));
}

/**
 * Wire each row's edit button. It asks the page to open the edit window (EditWindow.astro), which shows the sentence, how
 * to connect an agent and what happens next. A host without that window leaves the event alone, and the button copies the
 * sentence itself. A blocked clipboard shows the sentence to copy by hand.
 */
export function wireAgentEdits(buttons, view, drafts) {
  for (const b of buttons) {
    b.addEventListener('click', async () => {
      const it = view()[Number(b.dataset.agentEdit)];
      if (!it) return;
      const words = rowPrompt(it, drafts());
      const ask = new CustomEvent('gbti:edit-with-agent', { detail: { words }, bubbles: true, composed: true, cancelable: true });
      if (!b.dispatchEvent(ask)) return;
      try {
        await navigator.clipboard.writeText(words);
        b.textContent = 'Copied. Paste it to your agent';
        setTimeout(() => { b.textContent = EDIT_LABEL; }, 2500);
      } catch {
        if (typeof prompt === 'function') prompt('Copy this and paste it to your agent', words);
      }
    });
  }
}
