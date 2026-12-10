// sow-504: the ```bars block, a ranked bar chart drawn as HTML (owner, 2026-12-09: option B on the web fonts chart
// canvas, "Name and score above each bar"). A writer, the doc editor and an agent through the MCP server all write the
// same plain lines:
//
//   ```bars
//   caption: Relative usage index, Roboto = 100. Not a percentage of websites.
//   fonts: names
//   Roboto: 100
//   Arial*: 48
//   note: * A system or commercial font, drawn in an open-source look-alike.
//   ```
//
// Every other line is a row, `label: number`, split at its LAST colon so a label may hold one. Rows keep the order
// they are written in. Bars are scaled to the largest value, or to `max:` when the block gives one. A number may end
// in % ("48%"); the value shows exactly as written. `fonts: names` sets each label in the font it names, from the
// closed list in specimen-fonts.mjs; a name the list lacks shows in the body font, and the checker says so. The chart
// then carries gbti-bars-fonts, which draws each name and its number at twice the plain size (owner, 2026-12-09: "We want
// the fonts on the bar chart 2x larger"), so the typefaces can be told apart.
//
// A bar's length is one of the existing gbti-bar-w-<0..100> classes, because the site sanitizer admits no inline
// width. The output uses only classes the sanitizer admits (src/lib/markdown-sanitize.mjs).
//
// This module imports nothing from content-blocks.mjs, which imports it, so the two never load each other in a ring.

import { specimenClass } from './specimen-fonts.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const lines = (body) => String(body ?? '').split('\n').map((l) => l.trim()).filter(Boolean);

export const BARS_KEYS = ['caption', 'note', 'max', 'fonts'];
export const BARS_FONT_MODES = ['names'];
const NUMBER = /^(\d+(?:\.\d+)?)\s*%?$/;

/** "100" -> 100, "7.5" -> 7.5, "48%" -> 48; anything else (a sign, a comma, a word) -> null. */
export function barsNumber(v) {
  const m = String(v ?? '').trim().match(NUMBER);
  return m ? Number(m[1]) : null;
}

/**
 * The block's caption, note, max and font mode, and its rows in order. Each row: { label, raw, value, w } where w is
 * the bar's length in whole percent (0..100). `bad` holds lines that are neither a key nor a row.
 */
export function parseBars(body) {
  const out = { caption: '', note: '', max: null, maxRaw: '', fonts: '', rows: [], bad: [] };
  for (const l of lines(body)) {
    const first = l.indexOf(':');
    const key = first > 0 ? l.slice(0, first).trim().toLowerCase() : '';
    if (BARS_KEYS.includes(key)) {
      const v = l.slice(first + 1).trim();
      if (key === 'caption') out.caption = v;
      else if (key === 'note') out.note = v;
      else if (key === 'max') { out.maxRaw = v; out.max = barsNumber(v); }
      else out.fonts = v;
      continue;
    }
    const last = l.lastIndexOf(':');
    const label = last > 0 ? l.slice(0, last).trim() : '';
    const raw = last > 0 ? l.slice(last + 1).trim() : '';
    const value = barsNumber(raw);
    if (!label || value == null) { out.bad.push(l); continue; }
    out.rows.push({ label, raw, value, w: 0 });
  }
  const top = out.max != null && out.max > 0 ? out.max : Math.max(0, ...out.rows.map((r) => r.value));
  for (const r of out.rows) r.w = top > 0 ? Math.max(0, Math.min(100, Math.round((100 * r.value) / top))) : 0;
  return out;
}

export function renderBars(body) {
  const b = parseBars(body);
  if (!b.rows.length) return null;
  const fonts = b.fonts === 'names';
  return `<div class="gbti-bars${fonts ? ' gbti-bars-fonts' : ''}">`
    + (b.caption ? `<div class="gbti-bars-caption">${esc(b.caption)}</div>` : '')
    + b.rows.map((r) => {
      const font = fonts ? specimenClass(r.label) : '';
      return `<div class="gbti-bars-row"><div class="gbti-bars-head"><span class="gbti-bars-label${font ? ` ${font}` : ''}">${esc(r.label)}</span>`
        + ` <span class="gbti-bars-value">${esc(r.raw)}</span></div>` // ' ' keeps the name and the number apart for readers
        + `<span class="gbti-bars-track"><span class="gbti-bars-fill gbti-bar-w-${r.w}"></span></span></div>`;
    }).join('')
    + (b.note ? `<div class="gbti-bars-note">${esc(b.note)}</div>` : '')
    + '</div>';
}

/** Plain markdown for cross-posts: the caption and note in italics, each row as a bullet with its number in bold. */
export function barsToMarkdown(body) {
  const b = parseBars(body);
  const md = (s) => s.replace(/([\\*_`[\]])/g, '\\$1'); // a footnote star in a label stays a star, not emphasis
  return [
    b.caption ? `_${md(b.caption)}_` : '',
    b.rows.map((r) => `- ${md(r.label)}: **${md(r.raw)}**`).join('\n'),
    b.note ? `_${md(b.note)}_` : '',
  ].filter(Boolean).join('\n\n');
}

/** What validate_content says about a block. Never an error: an article stays valid. */
export function barsWarnings(text, meta = '') {
  const out = [];
  const b = parseBars(text);
  if (meta) out.push(`bars takes no options after its name (got "${meta}")`);
  if (!b.rows.length) out.push('bars needs at least one row: a line like "Roboto: 100"');
  for (const l of b.bad) out.push(`bars line "${l}" is not a "label: number" row or one of ${BARS_KEYS.join(', ')}; it is left out`);
  if (b.maxRaw && (b.max == null || b.max <= 0)) out.push(`bars max "${b.maxRaw}" is not a number above zero; bars are scaled to the largest row`);
  if (b.max != null && b.max > 0) for (const r of b.rows) if (r.value > b.max) out.push(`bars row "${r.label}" (${r.raw}) is larger than max ${b.maxRaw}; its bar is drawn full`);
  if (b.fonts && !BARS_FONT_MODES.includes(b.fonts)) out.push(`bars fonts "${b.fonts}" is not known; only "names" is`);
  if (b.fonts === 'names') {
    for (const r of b.rows) if (!specimenClass(r.label)) out.push(`bars font "${r.label}" is not in the specimen font list, so its name shows in the body font`);
  }
  return out;
}

/** The block's rules for the shared stylesheet (dataBlocksCss), from option B on the sow-504 canvas. */
export function barsCss(s, t) {
  return `${s} .gbti-bars{margin:1.4em 0;padding:24px 24px 20px;border:1px solid ${t.line};border-radius:10px;background:${t.card}}
${s} .gbti-bars-caption{margin:0 0 16px;font-family:${t.mono};font-size:13px;line-height:1.5;color:${t.mute}}
${s} .gbti-bars-row + .gbti-bars-row{margin-top:12px}
${s} .gbti-bars-head{display:flex;justify-content:space-between;align-items:baseline;gap:12px;font-size:15px;line-height:1.35;color:${t.fg}}
${s} .gbti-bars-label{min-width:0;overflow-wrap:anywhere}
${s} .gbti-bars-value{flex:none;font-family:${t.mono};font-size:13px;font-weight:600;color:${t.fg}}
${s} .gbti-bars-track{display:block;height:20px;margin-top:5px;border-radius:4px;overflow:hidden;background:${t.rest}}
${s} .gbti-bars-fill{display:block;height:100%;border-radius:0 4px 4px 0;background:${t.green}}
${s} .gbti-bars-fonts .gbti-bars-head{font-size:30px;line-height:1.25}
${s} .gbti-bars-fonts .gbti-bars-value{font-size:26px}
${s} .gbti-bars-note{margin:16px 0 0;font-family:${t.mono};font-size:12.5px;line-height:1.5;color:${t.mute}}
@media (max-width: 640px){${s} .gbti-bars{padding:20px 16px 16px}}`;
}
