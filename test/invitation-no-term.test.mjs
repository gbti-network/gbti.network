// Owner, 2026-12-16 and 17: invitations "no longer offer a free year, we just offer them to claim", and the copy
// states no duration at all (no "free year", no "for life") and no price. Five surfaces said otherwise on that day:
// the three invitation landers, the shared lander component, the claim dialog and the channel thank-you invitation.
// The grant behind a claim is unchanged until the donation plan's first phase (sow-510), so the WORDS are what this
// guards: a reader is never promised a length of time or shown a price.
//
// Comments are stripped before the scan, because a comment that explains what the grant still does is history, not
// copy. Two surfaces are deliberately out of scope: the superadmin listing screens (they describe what the system
// records) and /codeable-invite/v1/, an unlisted, noindex archive of an earlier design.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (rel) => fs.readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8');

const SOURCES = [
  'src/pages/member-invite/index.astro',
  'src/pages/codeable-invite/index.astro',
  'src/pages/curator-invite/index.astro',
  'src/components/invite/InviteLander.astro',
  'src/lib/claim-core.mjs',
  'src/lib/invite-claim-core.mjs',
];

/** The source with every comment form these files use taken out, so only code and copy remain. */
function withoutComments(src) {
  return src
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
}

const TERMS = [
  [/free year/i, 'a free year'],
  [/first year/i, 'a first year'],
  [/year one/i, 'year one'],
  [/year on us/i, 'a year on us'],
  [/free days/i, 'a count of free days'],
  [/for life/i, 'a lifetime'],
  [/\$\d/, 'a price'],
  [/\/yr\b|per year|a year\b/i, 'a yearly price or length'],
];

/** Every term the text still carries, as [file, what] pairs. */
function offending(files) {
  const out = [];
  for (const [file, src] of files) {
    const text = withoutComments(src);
    for (const [re, what] of TERMS) if (re.test(text)) out.push([file, what]);
  }
  return out;
}

test('no invitation surface promises a length of time or shows a price', () => {
  const files = SOURCES.map((f) => [f, read(f)]);
  for (const [f, src] of files) assert.ok(withoutComments(src).length > 1500, `${f} read as nearly empty: the scan below would pass on nothing`);
  assert.deepEqual(offending(files), []);
});

test('the controls: the scan fires on each term, and only comments are spared', () => {
  // Each phrase that was live on 2026-12-16, put back into a real source, must fail the scan.
  const lander = read('src/components/invite/InviteLander.astro');
  for (const bad of ['<div class="ci-price">Year one free</div>', '<span>your free year starts.</span>', 'then $50/year if you choose to stay',
    "ctaLabel: 'Claim your free year'", 'your first year of membership is on us', 'Member for life']) {
    assert.ok(offending([['probe', lander + '\n' + bad]]).length > 0, `the scan missed: ${bad}`);
  }
  // A comment saying the grant is still a free year is history, not copy, in all four comment forms.
  for (const ok of ['// grants the free year', '/* the free year */', '<!-- free year -->', '{/* free year */}']) {
    assert.deepEqual(offending([['probe', lander + '\n' + ok]]), [], `a comment tripped the scan: ${ok}`);
  }
  // A URL is not a comment: the protocol's // must not swallow the rest of its line.
  assert.ok(offending([['probe', "href: 'https://gbti.network/' + 'a free year'"]]).length > 0);
});

test('the claim dialog terms line still fails closed when the Worker cannot read the terms', async () => {
  const { tierLine } = await import('../src/lib/claim-core.mjs');
  const TIERS = { member: { label: 'Network Supporter', priceAnnual: 50 } };
  assert.equal(tierLine({ tier: 'member', freeDays: 365 }, TIERS), 'The invitation makes this account a member of the network. No card is needed, and nothing is billed.');
  assert.equal(tierLine({ tier: 'member', freeDays: null }, TIERS), null);
  assert.equal(tierLine({ tier: 'nobody', freeDays: 365 }, TIERS), null);
});
