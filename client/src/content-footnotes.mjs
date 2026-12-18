// sow-513: the ```footnotes block, footnotes at the bottom with no markers in the text. Owner, 2026-12-18, on "Only a
// Bowl of Rice": "we do not want superscript footnoting in the articles, we just want footnotes at the bottom", for
// that article only. Research articles keep numbered [^1] citations (the 2026-11-02 rule).
//
//   ```footnotes
//   This story is a retelling of the Chinese parable *不過一碗飯*, inspired by [Derek Lin](https://taoism.net/...).
//   The parable can be traced to Chinese publications from at least 2002.
//   ```
//
// One note per line, with bold, italic, code and https links. It renders with the class the WorkBench renderer gives
// numbered footnotes (md-footnotes), whose small type, rule and heading are already set on the site (Prose.astro) and
// in the reader (gbti-reader.mjs), so both kinds look the same. Remark-gfm and markdown.mjs drop a [^n] definition
// nothing points to, which is why notes without markers need a block of their own.
//
// Every renderer reaches it through content-blocks.mjs. This module imports nothing from there, so the two never load
// each other in a ring.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const lines = (body) => String(body ?? '').split('\n').map((l) => l.trim()).filter(Boolean);

// Inline formatting on ALREADY-escaped text, the same rules as the reveal block's. Links are http or https only.
const inlineMd = (escaped) => escaped
  .replace(/`([^`]+)`/g, (_m, c) => `<code>${c}</code>`)
  .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, t, u) => `<a href="${u}" target="_blank" rel="noopener">${t}</a>`)
  .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');

export const FOOTNOTES_HEADING = 'Footnotes';

/** The notes, one per non-empty line. */
export const parseFootnotes = (body) => lines(body);

/** The block's HTML, or null when it holds no note. */
export function renderFootnotes(body) {
  const notes = parseFootnotes(body);
  if (!notes.length) return null;
  return `<div class="md-footnotes"><h2>${FOOTNOTES_HEADING}</h2>${notes.map((n) => `<p>${inlineMd(esc(n))}</p>`).join('')}</div>`;
}

/** Cross-posts (dev.to, Hashnode): the heading in bold, then each note as a paragraph. */
export function footnotesToMarkdown(body) {
  const notes = parseFootnotes(body);
  return notes.length ? [`**${FOOTNOTES_HEADING}**`, ...notes].join('\n\n') : '';
}

/**
 * Warnings for one block. `rest` is the body after the block's closing fence, and `whole` the entire body, so the
 * check can say when the notes are not last or when numbered footnotes would draw a second list.
 */
export function footnotesWarnings(body, meta = '', { rest = '', whole = '' } = {}) {
  const out = [];
  if (meta) out.push(`footnotes takes no options after its name (got "${meta}")`);
  const notes = parseFootnotes(body);
  if (!notes.length) out.push('footnotes is empty; write one note per line');
  for (const n of notes) if (/\[\^[^\]]+\]/.test(n)) out.push(`footnotes line "${n.slice(0, 40)}" has a footnote marker, which shows as text here; these notes need none`);
  if (String(rest).trim()) out.push('footnotes should be the last thing in the body, so the notes sit at the bottom');
  if (/^\[\^[^\]]+\]:/m.test(String(whole))) out.push('this body also has numbered footnotes ([^1]: lines), so the page would show two Footnotes lists; use one or the other');
  return out;
}
