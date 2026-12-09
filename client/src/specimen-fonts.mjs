// sow-504: the fonts a ```bars block can draw its labels in, when it says `fonts: names`. Owner, 2026-12-09, on the
// web fonts ranking chart: "it needs the fonts loaded so we can read it". Each name in the chart is set in the font
// it names, so a reader sees what Roboto or Poppins looks like without leaving the chart.
//
// The list is CLOSED. An author writes a font's name; the page only ever gets a registry class (gbti-font-<file>),
// never an author-written font family, so nothing a member writes can load a font from anywhere. The files are
// served by gbti.network itself (src/assets/specimen-fonts/, one weight, Latin only), because the site's CSP allows
// fonts from its own origin and nowhere else. src/styles/specimen-fonts.css declares them, and a font file is only
// downloaded on a page that uses its class.
//
// Six fonts are not free to serve: Arial, Helvetica, Helvetica Neue, Times New Roman and Proxima Nova are licensed,
// and PingFang SC ships only with Apple systems. Those names map to an open-source look-alike (`lookalike: true`):
// Liberation Sans and Liberation Serif match Arial and Times New Roman letter for letter in width, Nimbus Sans is
// the URW clone of Helvetica, Noto Sans SC stands in for PingFang SC's Latin letters, and Montserrat for Proxima
// Nova is the loosest of the six. An article using them should say so beside the chart.
//
// Node-free and dependency-free: the site's remark pass, the WorkBench preview and the extension reader all read it.

/** One entry per name an author may write. `file` names the font file and the class; several names can share one. */
export const SPECIMEN_FONTS = Object.freeze([
  { name: 'Roboto', file: 'roboto', family: 'Roboto' },
  { name: 'Inter', file: 'inter', family: 'Inter' },
  { name: 'Open Sans', file: 'open-sans', family: 'Open Sans' },
  { name: 'Poppins', file: 'poppins', family: 'Poppins' },
  { name: 'Montserrat', file: 'montserrat', family: 'Montserrat' },
  { name: 'Google Sans', file: 'google-sans', family: 'Google Sans' },
  { name: 'Geist', file: 'geist', family: 'Geist' },
  { name: 'Lato', file: 'lato', family: 'Lato' },
  { name: 'Source Sans', file: 'source-sans-3', family: 'Source Sans 3' },
  { name: 'Source Sans 3', file: 'source-sans-3', family: 'Source Sans 3' },
  { name: 'Source Sans Pro', file: 'source-sans-3', family: 'Source Sans 3' },
  { name: 'Noto Sans SC', file: 'noto-sans-sc', family: 'Noto Sans SC' },
  { name: 'Liberation Sans', file: 'liberation-sans', family: 'Liberation Sans' },
  { name: 'Liberation Serif', file: 'liberation-serif', family: 'Liberation Serif' },
  { name: 'Nimbus Sans', file: 'nimbus-sans', family: 'Nimbus Sans' },
  { name: 'Arial', file: 'liberation-sans', family: 'Liberation Sans', lookalike: true },
  { name: 'Helvetica', file: 'nimbus-sans', family: 'Nimbus Sans', lookalike: true },
  { name: 'Helvetica Neue', file: 'nimbus-sans', family: 'Nimbus Sans', lookalike: true },
  { name: 'Times New Roman', file: 'liberation-serif', family: 'Liberation Serif', lookalike: true },
  { name: 'PingFang SC', file: 'noto-sans-sc', family: 'Noto Sans SC', lookalike: true },
  { name: 'Proxima Nova', file: 'montserrat', family: 'Montserrat', lookalike: true },
].map((f) => Object.freeze(f)));

/** The font files, one per distinct `file`, with the generic family a reader falls back to while it loads. */
export const SPECIMEN_FILES = Object.freeze([...new Set(SPECIMEN_FONTS.map((f) => f.file))].map((file) => Object.freeze({
  file,
  family: SPECIMEN_FONTS.find((f) => f.file === file).family,
  serif: file === 'liberation-serif',
})));

const BY_NAME = new Map(SPECIMEN_FONTS.map((f) => [f.name.toLowerCase(), f]));

/** A label as an author writes it ("Arial*", " inter ") to its entry, or null. Trailing asterisks are footnote marks. */
export function specimenFont(label) {
  const key = String(label ?? '').replace(/\*+\s*$/, '').trim().replace(/\s+/g, ' ').toLowerCase();
  return BY_NAME.get(key) || null;
}

/** The class that sets a label in its font, or '' when the registry does not know the name. */
export function specimenClass(label) {
  const f = specimenFont(label);
  return f ? `gbti-font-${f.file}` : '';
}
