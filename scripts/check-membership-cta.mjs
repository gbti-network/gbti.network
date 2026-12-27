#!/usr/bin/env node
// sow-510: no built page may sell a membership or link to the two retired pages. Before this, 329 of 343 pages carried
// a membership button that landed on the homepage, for ten days, with every other check green: nothing looked.
//   node scripts/check-membership-cta.mjs [distDir]
//
// THE LEGAL PAGES ARE EXEMPT, BY NAME. Their wording is the owner's to change (sow-510, owner actions), and a check
// that forced an edit there would invite someone to reword terms to make a build pass.
import fs from 'node:fs';
import path from 'node:path';
import { RETIRED_LINK, sellingProblems, visibleText } from './lib/membership-cta-rules.mjs';

const dist = path.resolve(process.argv[2] || 'dist');
const EXEMPT = new Set(['terms/index.html', 'refund-policy/index.html', 'referral-terms/index.html']);

const pages = fs.existsSync(dist)
  ? fs.readdirSync(dist, { recursive: true }).map(String).map((p) => p.split(path.sep).join('/')).filter((p) => p.endsWith('.html'))
  : [];
if (pages.length < 50) {
  // An empty or partial build would pass everything below. "Could not look" is not "nothing there".
  console.error(`check-membership-cta: only ${pages.length} pages under ${dist}; build the site first.`);
  process.exit(1);
}

const problems = [];
for (const p of pages) {
  if (EXEMPT.has(p)) continue;
  const html = fs.readFileSync(path.join(dist, p), 'utf8');
  const links = html.match(RETIRED_LINK) || [];
  if (links.length) problems.push(`${p}: ${links.length} link(s) to a retired page, first ${links[0].slice(0, 120)}`);
  for (const { why, found } of sellingProblems(visibleText(html))) problems.push(`${p}: ${why} ("${found}")`);
}

if (problems.length) {
  console.error(`check-membership-cta: ${problems.length} problem(s). GBTI sells no memberships (sow-510).`);
  for (const line of problems.slice(0, 40)) console.error(`  ${line}`);
  if (problems.length > 40) console.error(`  ...and ${problems.length - 40} more`);
  process.exit(1);
}
console.log(`check-membership-cta: ${pages.length} pages, none sells a membership or links to a retired page.`);
