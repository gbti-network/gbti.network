// Owner, 2026-12-17 (brand canvas, option D): in the site header and the extension top bar the cup is small, keeps
// its seven rays, and stands exactly as tall as the word: the top of the cup meets the top of GBTI and its foot meets
// their baseline. That holds only while four things agree, and each can drift alone with every other test green:
//   - the SVG is boxed on the CUP (cupAlignedMark), so the rays overhang instead of setting the height;
//   - each stylesheet sizes the box in cap units of the SAME font, size and weight as the word beside it;
//   - the width multiplier in each stylesheet is the helper's own aspect, or the cup is squeezed or stretched;
//   - the row aligns on the baseline, which is what puts the box's foot on the word's baseline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { cupAlignedMark, markBoxes, RAY_ANGLES } from '../scripts/lib/brand-mark.mjs';

const read = (rel) => fs.readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8');
const SITE_CSS = read('src/styles/gbti-v3.css');
const EXT_CSS = read('extension/shell.css');

/** The declarations of the one rule with exactly this selector (the last one wins, like the cascade). */
function rule(css, selector) {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const all = [...css.matchAll(new RegExp(`(?:^|\\n)${esc} \\{([^}]*)\\}`, 'g'))];
  assert.ok(all.length, `no rule for "${selector}"`);
  return all.at(-1)[1];
}
const prop = (decls, name) => [...decls.matchAll(new RegExp(`(?:^|[;\\s])${name}:\\s*([^;]+);`, 'g'))].map((m) => m[1].trim());

test('the SVG is boxed on the cup: its viewBox runs from the top of the cup to its foot', () => {
  const { svg, aspect } = cupAlignedMark({ treatment: 'rays' });
  const { cup, art } = markBoxes({ treatment: 'rays' });
  const [x, y, w, h] = svg.match(/viewBox="([^"]+)"/)[1].split(' ').map(Number);
  assert.ok(Math.abs(y - cup.y) < 0.01 && Math.abs(y + h - (cup.y + cup.h)) < 0.01, 'top and foot of the box are the cup\'s');
  assert.ok(Math.abs(x - art.x) < 0.01 && Math.abs(w - art.w) < 0.01, 'the full width, so no ray is cut off at the sides');
  assert.ok(art.y < cup.y, 'the control: the rays do rise above the cup, so boxing on the art would be a different size');
  assert.match(svg, /overflow="visible"/, 'the rays overhang the box instead of being clipped');
  assert.equal(aspect, Number((art.w / cup.h).toFixed(3)));
  // All seven rays a side, as picked ("keep 7 rays"): the same ray strokes as the full-size mark.
  const rays = (s) => (s.match(/<g stroke="#0f0">([\s\S]*?)<\/g>/)?.[1].match(/<path/g) || []).length;
  const small = rays(cupAlignedMark({ treatment: 'rays', line: '#000', ray: '#0f0' }).svg);
  assert.equal(small, RAY_ANGLES.length * 2, `${small} ray strokes`);
  assert.equal(small, 14);
});

for (const [where, css, row, mark, word] of [
  ['site header', SITE_CSS, '.site-head .brand', '.site-head .brand-mark', '.site-head .brand-word'],
  ['extension top bar', EXT_CSS, '.nt-brand', '.nt-brand-mk', '.nt-brand-tx'],
]) {
  test(`${where}: the cup is one cap height of the word's own font, at the helper's aspect, on the baseline`, () => {
    const { aspect } = cupAlignedMark({ treatment: 'rays' });
    const m = rule(css, mark);
    // One cap tall, or a measured multiple of it for a font whose capitals overshoot its own cap metric (Baloo Da 2
    // on the site). The width is the same height times the helper's aspect, so the cup is never squeezed.
    const h = prop(m, 'height').at(-1);
    const k = h === '1cap' ? null : h.match(/^calc\(1cap \* ([\d.]+)\)$/)?.[1];
    assert.ok(h === '1cap' || (k && Math.abs(Number(k) - 1) < 0.1), `the box is one cap tall, or within 10% of it (${h})`);
    assert.equal(prop(m, 'width').at(-1), k ? `calc(1cap * ${k} * ${aspect})` : `calc(1cap * ${aspect})`, 'the width is the height times the helper\'s aspect');
    assert.equal(prop(rule(css, row), 'align-items').at(-1), 'baseline', 'the foot of the box sits on the word\'s baseline');
    // cap is measured in the box's OWN font, so it has to be the word's font, size and weight.
    const wordDecls = [rule(css, word), ...(where === 'site header' ? [rule(css, '.brand-word')] : [])].join(';');
    for (const p of ['font-size', 'font-weight']) {
      const wv = prop(rule(css, word), p).at(-1) ?? prop(wordDecls, p).at(-1);
      assert.equal(prop(m, p).at(-1), wv, `${p} of the cup box must be the word's (${wv})`);
    }
    assert.equal(prop(m, 'font-family').at(-1), 'var(--f-display)');
  });
}

test('both surfaces draw the cup with the helper, not the packaged icon or a padded square', () => {
  const header = read('src/components/Header.astro');
  assert.match(header, /const brandMark = cupAlignedMark\(\{/);
  assert.doesNotMatch(header, /markSvg\(/);
  const shell = read('extension/src/shell.mjs');
  assert.match(shell, /const BRAND_MARK = cupAlignedMark\(\{/);
  assert.match(shell, /<span class="nt-brand-mk" aria-hidden="true">\$\{BRAND_MARK\.svg\}<\/span>/);
  assert.doesNotMatch(shell, /<img class="nt-brand-mk"/, 'the packaged icon is a white cup that vanishes on the light theme');
  // Each theme gets its own pair: a green cup with ink rays on light, a white cup with green rays on dark.
  assert.match(EXT_CSS, /\.nt-brand-mk \{[^}]*--mark-cup: var\(--green\); --mark-ray: var\(--fg\);/);
  assert.match(EXT_CSS, /\[data-theme="dark"\] \.nt-brand-mk \{ --mark-cup: var\(--fg\); --mark-ray: var\(--green\); \}/);
});
