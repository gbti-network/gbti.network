// sow-514: the ```dialog block, spoken lines set apart from the narration. Owner, 2026-12-18: "We want to create a
// dialog element for paragraphs that represent dialog. We want these to take on a different font and style." The
// design round (.data/design/article-dialog-2026-12-18/) offered three looks and the owner picked A, Book voice:
// Newsreader in full ink, set in from the text, each paragraph's own opening quote hanging in brand green. Revised the
// same day (owner: "we want the first quote style to match the second in the element"): the opening quote is now
// ordinary text, the same size and ink as the closing one.
//
//   ```dialog
//   "One of you discovered that work was a means to an end. The other discovered that work could be an end in itself.
//   "One sought independence through the fruits of his labor. The other sought fulfillment through the practice of his labor.
//   ```
//
// One paragraph per line, with bold, italic, code and https links. The option `large` sets a short closing line a
// size up. Quotes stay straight as written, and a line with narration inside it ("Which of us," they asked, "...")
// is set whole (both settled 2026-12-18). Both quote marks are part of the text, so copying the line and screen readers
// get it as written.
//
// Every renderer reaches it through content-blocks.mjs, which also holds its CSS (dataBlocksCss). This module imports
// nothing from there, so the two never load each other in a ring.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const lines = (body) => String(body ?? '').split('\n').map((l) => l.trim()).filter(Boolean);

// Inline formatting on ALREADY-escaped text, the same rules as the footnotes and reveal blocks. Links are http or
// https only.
const inlineMd = (escaped) => escaped
  .replace(/`([^`]+)`/g, (_m, c) => `<code>${c}</code>`)
  .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, t, u) => `<a href="${u}" target="_blank" rel="noopener">${t}</a>`)
  .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');

export const DIALOG_OPTIONS = ['large'];

/** The spoken paragraphs, one per non-empty line. */
export const parseDialog = (body) => lines(body);

/** The block's HTML, or null when it holds no line. */
export function renderDialog(body, meta = '') {
  const paras = parseDialog(body);
  if (!paras.length) return null;
  const cls = String(meta ?? '').trim() === 'large' ? 'gbti-dialog gbti-dialog-large' : 'gbti-dialog';
  return `<div class="${cls}">${paras.map((p) => `<p>${inlineMd(esc(p))}</p>`).join('')}</div>`;
}

/** Cross-posts (dev.to, Hashnode): each line as a plain paragraph, quotes and all. */
export const dialogToMarkdown = (body) => parseDialog(body).join('\n\n');

/** Warnings for one block. */
export function dialogWarnings(body, meta = '') {
  const out = [];
  const opt = String(meta ?? '').trim();
  if (opt && !DIALOG_OPTIONS.includes(opt)) out.push(`dialog option "${opt}" is not known; only "large" is`);
  const paras = parseDialog(body);
  if (!paras.length) out.push('dialog is empty; write one spoken paragraph per line');
  for (const p of paras) {
    if (/\[\^[^\]]+\]/.test(p)) out.push(`dialog line "${p.slice(0, 40)}" has a footnote marker, which shows as text here; put it in the narration`);
    if (!/["“”]/.test(p)) out.push(`dialog line "${p.slice(0, 40)}" has no quotation mark; narration belongs outside the block`);
  }
  return out;
}
