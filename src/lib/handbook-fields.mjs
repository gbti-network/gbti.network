// sow-508: the WorkBench handbook's field tables, one per content type, from the drift-tested form list
// (client/src/form-fields.mjs). Built as markup so a table renders exactly as an article's table does: the build's table
// check (scripts/check-tables.mjs) wants a bare `.table-scroll` wrapper, and a scoped Astro page stamps its own attribute
// onto any element written in its template.
import { FIELDS } from '../../client/src/form-fields.mjs';

const escHtml = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The field table for one type, as HTML. */
export function fieldTableHtml(type) {
  const rows = (FIELDS[type] || []).map((f) => `<tr><td class="hb-key">${escHtml(f.key)}${f.required ? ' (required)' : ''}</td>`
    + `<td>${escHtml(f.label)}${f.hint ? ` <span class="hb-hint">${escHtml(f.hint)}</span>` : ''}</td>`
    + `<td>${f.options ? escHtml(f.options.join(', ')) : ''}</td></tr>`).join('');
  return '<div class="table-scroll"><table><thead><tr><th scope="col">Field</th><th scope="col">What it is</th><th scope="col">Values</th></tr></thead>'
    + `<tbody>${rows}</tbody></table></div>`;
}
