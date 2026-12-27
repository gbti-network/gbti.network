// The "Join the GBTI Network" panel at the foot of projects, prompts and tools (src/components/CommunityInvite.astro).
// Until 2026-12-27 it composed a plan, a price and the plan's tagline from the tier registry, and this file proved
// none of it was typed by hand. sow-510 (owner): GBTI sells no memberships, so the panel offers a free account and
// nothing else. What is worth guarding turned round with it: no tier copy may reach the panel at all, by either route.
//
// The registry half stays registry-DRIVEN, not a fixed regex: it reads the real benefit labels and taglines from the
// yml, so a benefit added there later is covered without an edit here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import yaml from 'js-yaml';
import { parseTierDisplay } from '../membership/tiers-display.mjs';

const read = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

test('CommunityInvite offers the project form and a free account, and no plan, price, benefit or earning', () => {
  const page = read('src/components/CommunityInvite.astro');
  assert.match(page, /<a href="\/submit-project\/" class="btn btn-primary ci-join">Submit your project /);
  assert.match(page, /<a href=\{joinHref\} class="ci-submit-a">Create a free account /);
  assert.match(page, /const joinHref = query \? `\/login\/\?\$\{query\}` : '\/login\/';/, 'it goes to sign-in, which creates the account');
  assert.doesNotMatch(page, /lib\/tiers'|taglineFragments|offeredTiers|tierDisplay/, 'the panel must not read the tier registry');
  assert.doesNotMatch(page, /\$\d|credits \{/, 'no price, and no line crediting an author for a sign-up');

  const tiers = parseTierDisplay(yaml.load(read('house/membership-tiers.yml')));
  let checked = 0;
  for (const t of tiers) {
    if (t.tagline) { assert.ok(!page.includes(t.tagline), `the panel hand-writes the ${t.key} tagline`); checked += 1; }
    if (t.key === 'none') continue; // the free tier's own benefits are what the panel may name
    for (const b of t.benefits || []) { assert.ok(!page.includes(b.label), `the panel hand-writes the benefit "${b.label}"`); checked += 1; }
  }
  assert.ok(checked > 5, `only ${checked} registry strings compared; the loop above would pass on an empty registry`);
});
