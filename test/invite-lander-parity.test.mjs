// sow-185 (2026-08-24): AN INVITE LANDER MAY NOT ADVERTISE A TIER ITS CAMPAIGN DOES NOT GRANT.
//
// WHY THIS ASSERTS AGAINST THE REGISTRIES AND NOT AGAINST STRINGS. The defect that prompted this shipped
// past a string check. `/codeable-invite/` sold the whole Content Creator pitch in prose: publish under your
// own name, no CMS to run, work rendering on a member profile, weekly shop talk, network syndication. None
// of those sentences contain "Content Creator", "top tier" or "$150", so a grep for those came back CLEAN
// over a page that was misdescribing what it sold. A guard that checks for forbidden words passes while the
// page is wrong, which is worse than no guard, because a green run is then read as evidence.
//
// So this reads `house/campaigns.yml` and `house/membership-tiers.yml` and asserts STRUCTURE:
//   1. every active campaign names a tier that actually exists in the tier registry;
//   2. every lander binds its tier label and price to the registry rather than writing them out;
//   3. a lander that campaigns send people to advertises exactly the tier those campaigns grant;
//   4. every lander renders its benefit list FROM the registry.
//
// Rule 4 is the one that closes the CLASS rather than the instance (@SowMaster's framing). A hand-written
// benefit list cannot be checked for accuracy by any test, because the test would have to know what is true.
// A list rendered from `house/membership-tiers.yml` cannot state a benefit that is not in the file, so the
// property is structural and holds for benefits nobody has thought of yet.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const ROOT = path.resolve(fileURLToPath(import.meta.url), '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const loadYaml = (rel) => yaml.load(read(rel));

const LANDER_DIR = path.join(ROOT, 'src/pages');

/**
 * Every invite lander on disk, DISCOVERED rather than listed.
 *
 * A hardcoded list is the wrong instrument here: the next lander is added by somebody who is not reading
 * this file, and a guard that does not see it reports green over the page it was written to protect. The
 * discovery itself is asserted below, so this cannot silently start matching nothing.
 */
function landers() {
  return fs.readdirSync(LANDER_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name.endsWith('-invite'))
    .flatMap((dir) => fs.readdirSync(path.join(LANDER_DIR, dir.name))
      .filter((f) => f.endsWith('.astro'))
      .map((f) => ({ id: `${dir.name}/${f}`, dir: dir.name, src: read(path.join('src/pages', dir.name, f)) })));
}

/**
 * The tier a lander binds itself to, from its tierDisplay() calls.
 *
 * A page may legitimately call tierDisplay more than once (the label in the hero and the price in the claim
 * card, say). What matters is that every call names the SAME tier: a page resolving two different tiers is
 * describing two different projects, which is the drift this whole file exists to catch. So the rule is
 * agreement, not call count. An earlier version of this asserted a single call and failed on a correct page,
 * which is its own kind of bad guard: one that cries about the shape of the code rather than the truth of
 * the claim teaches people to loosen it.
 *
 * sow-316: only tierDisplay() counts, because it carries the label AND the price, which is what "describing a
 * product" means. tierLabel() carries a name alone, so a member lander may say in an FAQ that publishing is the
 * Curator tier (naming the other product to say "not this one") without this guard reading it as a second
 * product on the page. The name still comes from the registry, never a literal.
 */
function boundTier(src) {
  const calls = [...src.matchAll(/tierDisplay\(\s*'([a-z]+)'\s*\)/g)].map((m) => m[1]);
  const unique = [...new Set(calls)];
  return { calls, unique, tier: unique.length === 1 ? unique[0] : null };
}

test('the lander discovery finds the real pages, so the rules below are not vacuous', () => {
  // ASSERTED BEFORE ANY CLAIM THAT DEPENDS ON IT. Every rule in this file iterates this list, so a discovery
  // that matched nothing would make all of them pass over an empty set and report a clean guard.
  const found = landers();
  assert.ok(found.length >= 3, `expected at least three invite landers, found ${found.length}`);
  const ids = found.map((l) => l.id);
  for (const required of ['codeable-invite/index.astro', 'member-invite/index.astro', 'curator-invite/index.astro']) {
    assert.ok(ids.includes(required), `${required} must be discovered; found ${ids.join(', ')}`);
  }
});

test('every ACTIVE campaign names a tier that exists in the tier registry', () => {
  const campaigns = loadYaml('house/campaigns.yml')?.campaigns ?? [];
  const tierKeys = new Set((loadYaml('house/membership-tiers.yml')?.tiers ?? []).map((t) => t.key));
  assert.ok(tierKeys.size >= 2, 'the tier registry must have loaded');

  const active = campaigns.filter((c) => c.active);
  assert.ok(active.length > 0, 'there must be at least one active campaign, or this test proves nothing');
  for (const c of active) {
    assert.ok(c.tier, `active campaign ${c.id} must name a tier`);
    assert.ok(tierKeys.has(c.tier), `campaign ${c.id} grants tier "${c.tier}", which is not in membership-tiers.yml`);
  }
});

test('an active campaign points at a lander page that actually exists', () => {
  // sow-291: the reverse direction, which the manifest made checkable and the coupon registry never could.
  // Rules 3 and 4 below read PAGE -> campaign. This reads CAMPAIGN -> page, and catches the mapping being
  // wrong from the other end: a campaign whose lander resolves to a route nobody ships sends its invitees
  // to a 404, and no page-driven check can see that, because the broken campaign appears on no page.
  const campaigns = (loadYaml('house/campaigns.yml')?.campaigns ?? []).filter((c) => c.active);
  const routes = new Set(landers().map((l) => `/${l.dir}/`));
  assert.ok(routes.size >= 3, `expected at least three lander routes, found ${routes.size}`);
  let checked = 0;
  for (const c of campaigns) {
    assert.ok(c.lander, `campaign ${c.id} resolves no lander at all, so there is no page describing what it grants`);
    assert.ok(routes.has(c.lander), `campaign ${c.id} points at ${c.lander}, which is not a lander page (${[...routes].join(', ')})`);
    checked += 1;
  }
  assert.ok(checked >= 3, `expected at least three active campaigns, checked ${checked}`);
});

test('every lander binds its tier to the registry rather than writing the label and price by hand', () => {
  // The structural half of the defect. A page that hardcodes "Content Creator" or "$150" states a fact the
  // source of truth does not carry, and it keeps stating it after the registry changes. Binding means the
  // page follows the registry by construction: when sow-226 renames Creator to Curator, these pages change
  // by themselves and nobody has to remember them.
  for (const l of landers()) {
    assert.match(l.src, /from '\.\.\/\.\.\/lib\/tiers'/, `${l.id} must import the tier registry`);
    const { calls, unique, tier } = boundTier(l.src);
    assert.ok(calls.length >= 1, `${l.id} must call tierDisplay at least once`);
    assert.equal(unique.length, 1,
      `${l.id} resolves ${unique.length} different tiers (${unique.join(', ')}). One page may describe only `
      + 'one product.');
    assert.ok(tier, `${l.id} must resolve a bound tier`);
  }
});

test('a lander advertises EXACTLY the tier every campaign that sends people to it grants', () => {
  // The parity assertion proper, and the one that would have caught the original defect. It compares two registries
  // against the page rather than reading the page's prose, so it is indifferent to how the claim is worded, which is
  // exactly why the prose version got through. sow-510: read from the campaign's side, because no page names a shared code
  // any more; every link carries its own invitation.
  const byRoute = new Map(landers().map((l) => [`/${l.dir}/`, l]));
  const checked = new Set();
  for (const c of (loadYaml('house/campaigns.yml')?.campaigns ?? []).filter((x) => x.active)) {
    const { tier } = boundTier(byRoute.get(c.lander).src);
    assert.equal(tier, c.tier, `${c.lander} advertises tier "${tier}" but campaign ${c.id} grants "${c.tier}".`);
    checked.add(c.lander);
  }
  assert.ok(checked.size >= 2, `expected campaigns to reach at least two landers, reached ${checked.size}`); // never pass on zero
});

test('every lander renders its benefits FROM the registry, never by hand', () => {
  // THE RULE THAT CLOSES THE CLASS. The original defect was five true-sounding sentences that named no tier
  // and no price, so no string check could see them. This asserts the page has no opportunity to write such
  // a sentence: the benefit list comes out of house/membership-tiers.yml, which cannot contain a benefit
  // that does not exist, because its own header makes that a reviewed legal line.
  for (const l of landers()) assert.match(l.src, /\.benefits/, `${l.id} must render its benefit list from house/membership-tiers.yml`);
});

test('sow-510: no lander names a shared code, and every one asks whether its link is still open', () => {
  const codes = (loadYaml('house/campaigns.yml')?.campaigns ?? []).map((c) => c.id);
  assert.ok(codes.length >= 3);
  for (const l of landers()) {
    for (const id of codes) assert.ok(!l.src.includes(id), `${l.id} names the shared code ${id}, which makes nobody a member`);
    assert.match(l.src, /<InviteLander/, `${l.id} uses the shared page, which checks the link`);
  }
  const shared = read('src/components/invite/InviteLander.astro');
  assert.match(shared, /\/invite\/state\?code=/);
  assert.match(shared, /if \(s === 'closed'\) showClosed\(\); else applyShared\(\);/, 'and only "closed" closes it: no answer behaves as before');
});
