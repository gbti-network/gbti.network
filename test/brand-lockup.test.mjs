// The cup beside the name, owner's pick 7 on the brand canvas (round 3, 2026-12-17): the name in Space Grotesk at 700
// and 20px, beside the whole mark 28px tall with its seven rays, centred. It replaced option D of the same day (a cup
// one cap tall), which read as too small. Three surfaces carry it: the site header, the site footer, and the extension
// top bar. Each holds only while four things agree, and each can drift alone with every other test green:
//   - the SVG is boxed on the WHOLE art (artBoxedMark), so a CSS height of 28px draws the whole mark 28px tall;
//   - the CSS width is that height times the helper's own aspect, or the cup is squeezed or stretched;
//   - the word uses the brand font token, at the picked weight and size;
//   - that token names a face that is actually LOADED there: a token naming a font nobody loads falls back to the
//     system font with every rule above still green. The site loads it from npm; the extension packs a copy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { artBoxedMark, markBoxes, RAY_ANGLES } from '../scripts/lib/brand-mark.mjs';
import { loadableFiles } from '../extension/package.mjs';

const abs = (rel) => fileURLToPath(new URL(`../${rel}`, import.meta.url));
const read = (rel) => fs.readFileSync(abs(rel), 'utf8');
const SITE_CSS = read('src/styles/gbti-v3.css');
const EXT_CSS = read('extension/shell.css');
const FONT = 'space-grotesk-latin-wght-normal.woff2';

/** The declarations of the one rule with exactly this selector (the last one wins, like the cascade). */
function rule(css, selector) {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const all = [...css.matchAll(new RegExp(`(?:^|\\n)${esc} \\{([^}]*)\\}`, 'g'))];
  assert.ok(all.length, `no rule for "${selector}"`);
  return all.at(-1)[1];
}
const prop = (decls, name) => [...decls.matchAll(new RegExp(`(?:^|[;\\s])${name}:\\s*([^;]+);`, 'g'))].map((m) => m[1].trim());

test('the SVG is boxed on the whole mark, rays included, with all seven rays a side', () => {
  const { svg, aspect } = artBoxedMark({ treatment: 'rays' });
  const { art, cup } = markBoxes({ treatment: 'rays' });
  const [x, y, w, h] = svg.match(/viewBox="([^"]+)"/)[1].split(' ').map(Number);
  for (const [got, want, what] of [[x, art.x, 'left'], [y, art.y, 'top'], [w, art.w, 'width'], [h, art.h, 'height']]) {
    assert.ok(Math.abs(got - want) < 0.01, `the viewBox ${what} is the art's (${got} vs ${want})`);
  }
  assert.ok(art.y < cup.y, 'the control: the rays rise above the cup, so this box is taller than the cup alone');
  assert.equal(aspect, Number((art.w / art.h).toFixed(3)));
  const rays = (artBoxedMark({ treatment: 'rays', line: '#000', ray: '#0f0' }).svg.match(/<g stroke="#0f0">([\s\S]*?)<\/g>/)?.[1].match(/<path/g) || []).length;
  assert.equal(rays, RAY_ANGLES.length * 2);
  assert.equal(rays, 14);
});

for (const [where, css, row, mark, word, token] of [
  ['site header', SITE_CSS, '.site-head .brand', '.site-head .brand-mark', '.site-head .brand-word', 'Space Grotesk Variable'],
  ['site footer', SITE_CSS, '.foot .brand', '.foot .brand-mark', '.foot .brand-word', 'Space Grotesk Variable'],
  ['extension top bar', EXT_CSS, '.nt-brand', '.nt-brand-mk', '.nt-brand-tx', 'Space Grotesk'],
]) {
  test(`${where}: the whole mark is 28px tall at the helper's aspect, beside the name in Space Grotesk`, () => {
    const { aspect } = artBoxedMark({ treatment: 'rays' });
    const m = rule(css, mark);
    assert.equal(prop(m, 'height').at(-1), '28px');
    assert.equal(prop(m, 'width').at(-1), `calc(28px * ${aspect})`, 'the width is the height times the helper\'s aspect');
    assert.equal(prop(rule(css, row), 'align-items').at(-1) ?? prop(rule(css, '.brand'), 'align-items').at(-1), 'center');
    const w = rule(css, word);
    assert.equal(prop(w, 'font-family').at(-1), 'var(--f-brand)');
    // Weight and size: the surface's own rule, else the shared .brand-word rule the site's two lockups inherit.
    const shared = css === SITE_CSS ? rule(css, '.brand-word') : '';
    for (const [p, want] of [['font-weight', '700'], ['font-size', '20px']]) {
      assert.equal(prop(w, p).at(-1) ?? prop(shared, p).at(-1), want, `${p} of the name`);
    }
    assert.match(css, new RegExp(`--f-brand: '${token}',`), 'the token names the face');
  });
}

test('the site loads the face on every page, from the npm package', () => {
  assert.match(read('src/layouts/BaseLayout.astro'), /^import '@fontsource-variable\/space-grotesk';$/m);
  assert.ok(JSON.parse(read('package.json')).dependencies['@fontsource-variable/space-grotesk'], 'the font package is a dependency');
});

test('the extension packs the face: declared, the same bytes as the package, licensed, and in the zip', () => {
  const face = EXT_CSS.match(/@font-face \{([^}]*)\}/)?.[1] ?? '';
  assert.match(face, /font-family: 'Space Grotesk';/);
  assert.match(face, new RegExp(`src: url\\(fonts/${FONT.replace(/\./g, '\\.')}\\) format\\('woff2'\\);`));
  const packed = fs.readFileSync(abs(`extension/fonts/${FONT}`));
  const upstream = fs.readFileSync(abs(`node_modules/@fontsource-variable/space-grotesk/files/${FONT}`));
  assert.ok(packed.equals(upstream), 'the packed copy is byte for byte the package\'s latin file');
  assert.match(read('extension/fonts/space-grotesk-OFL.txt'), /SIL Open Font License, Version 1\.1/);
  const files = loadableFiles(abs('extension'));
  for (const f of [`fonts/${FONT}`, 'fonts/space-grotesk-OFL.txt']) assert.ok(files.includes(f), `${f} is packaged`);
});

test('all three surfaces draw the mark with the helper, not the packaged icon or a padded square', () => {
  const header = read('src/components/Header.astro');
  assert.match(header, /const brandMark = artBoxedMark\(\{/);
  assert.doesNotMatch(header, /markSvg\(/);
  const footer = read('src/components/Footer.astro');
  assert.match(footer, /const brandMark = artBoxedMark\(\{[\s\S]*?\}\)\.svg;/);
  assert.doesNotMatch(footer, /markSvg\(/);
  const shell = read('extension/src/shell.mjs');
  assert.match(shell, /const BRAND_MARK = artBoxedMark\(\{/);
  assert.match(shell, /<span class="nt-brand-mk" aria-hidden="true">\$\{BRAND_MARK\.svg\}<\/span>/);
  assert.doesNotMatch(shell, /<img class="nt-brand-mk"/, 'the packaged icon is a white cup that vanishes on the light theme');
  // Each theme gets its own pair: a green cup with ink rays on light, a white cup with green rays on dark.
  assert.match(EXT_CSS, /\.nt-brand-mk \{[^}]*--mark-cup: var\(--green\); --mark-ray: var\(--fg\);/);
  assert.match(EXT_CSS, /\[data-theme="dark"\] \.nt-brand-mk \{ --mark-cup: var\(--fg\); --mark-ray: var\(--green\); \}/);
});
