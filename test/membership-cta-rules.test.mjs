// sow-510: GBTI sells no memberships, so nothing a person reads may ask them to buy, compare, upgrade or renew one.
// scripts/check-membership-cta.mjs holds the BUILT PAGES to that. This file holds everything that never becomes a page
// to the same list: the components the site and the extension share, the extension itself, the agent server's text, the
// emails, and the comment the pull request gate leaves. Measured before the sweep: 329 of 343 pages, and about 40
// strings here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { RETIRED_LINK, SELLING_PHRASES, sellingProblems, visibleText, withoutComments } from '../scripts/lib/membership-cta-rules.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const under = (dir, ext) => fs.readdirSync(path.join(ROOT, dir), { recursive: true }).map(String)
  .filter((p) => ext.test(p) && !/(^|[\\/])(dist|node_modules|mcp)([\\/]|$)/.test(p)).map((p) => path.join(dir, p));

const SOURCES = [
  ...under('client-ui/src', /\.mjs$/),
  ...under('extension/src', /\.mjs$/),
  ...fs.readdirSync(path.join(ROOT, 'extension')).filter((f) => f.endsWith('.html')).map((f) => `extension/${f}`),
  ...under('client/src', /\.mjs$/),
  ...fs.readdirSync(path.join(ROOT, 'membership')).filter((f) => /^(mail-|welcome-mail|digest-config)/.test(f)).map((f) => `membership/${f}`),
  ...under('workers/signup', /\.mjs$/), // what the Worker answers: a claim refusal offered "a paid plan" until 2026-12-27
  'membership/project-submission.mjs',
  'house/digest-config.yml',
  'scripts/pr-gate.mjs',
  'CONTRIBUTING.md',
];

// The Worker answers a refusal with "an active paid membership is required", and shipped extensions recognise that
// sentence to choose their own wording. It is a signal between programs, so the readers of it are allowed, by file and
// by exact text. It changes with sow-510 phase 1, once no installed version depends on it.
const PROTOCOL = new Map([
  // Not copy: the tier label assumed when MEASURING text a superadmin typed with the {plan} token.
  ['membership/digest-config.mjs', /planLabel = 'Network Supporter'/g],
  ['client/src/news-client.mjs', /require(?:s)? a paid membership/g],
  ['client/src/member-content.mjs', /an active paid membership is required/g],
]);

test('no component, extension screen, agent message or email sells a membership', () => {
  assert.ok(SOURCES.length > 120, `only ${SOURCES.length} files found; the scan is pointed wrong`);
  const problems = [];
  for (const rel of SOURCES) {
    let code = rel.endsWith('.yml') ? read(rel).replace(/^\s*#.*$/gm, '') : withoutComments(read(rel));
    if (PROTOCOL.has(rel)) code = code.replace(PROTOCOL.get(rel), '');
    for (const m of code.match(RETIRED_LINK) || []) problems.push(`${rel}: links to a retired page: ${m}`);
    for (const { why, found } of sellingProblems(code)) problems.push(`${rel}: ${why} ("${found}")`);
  }
  assert.deepEqual(problems, []);
});

test('the rules catch each kind of offer, and leave plain statements about members alone', () => {
  for (const s of [
    'Become a member to unlock.', 'Become a paying member', 'See membership options', 'What membership includes',
    'What a membership includes', 'Renew your membership', 'Upgrade at gbti.network/membership.', 'Upgrade to publish',
    'Publishing requires a paid membership.', 'Network Supporter, $50 a year', 'earn up to 30% from members',
    'a share of the revenue', '$150 per year', 'Choose a paid plan to claim the project.',
  ]) assert.ok(sellingProblems(s).length > 0, `missed: ${s}`);
  for (const s of [
    'Comments are for members. Sign in if you are one.', 'Publishing is for members of the network.',
    'Your membership has ended.', 'Create a free account', 'The new licence costs $50 for each site.',
    'We upgrade the server every year.', 'The app is free, with paid plans for teams.',
  ]) assert.deepEqual(sellingProblems(s), [], s);
  assert.equal(SELLING_PHRASES.every(([re, why]) => re instanceof RegExp && !!why), true);
});

test('a link to either retired page is caught in every spelling, and a neighbouring address is not', () => {
  const hit = (h) => (h.match(RETIRED_LINK) || []).length;
  for (const h of ['<a href="/membership/">x</a>', '<a class="b" href="/membership">x</a>', "<a href='https://gbti.network/membership/?ref=1'>x</a>", '<a href="/revenue-model/#faq">x</a>']) assert.equal(hit(h), 1, h);
  for (const h of ['<a href="/members/">x</a>', '<a href="/membership/status">x</a>', '<a href="https://example.com/membership/">x</a>']) assert.equal(hit(h), 0, h);
});

test('comments and scripts are not copy', () => {
  assert.equal(visibleText('<p>Hi</p><script>"Become a member"</script><!-- Become a member -->').trim(), 'Hi');
  assert.doesNotMatch(withoutComments("const a = 1; // Become a member\n/* Renew membership */ const u = 'https://x.y/z';"), /member|Renew/);
  assert.match(withoutComments("const u = 'https://gbti.network/x'; const s = 'Become a member';"), /Become a member/, 'a URL must not eat the rest of its line');
});

test('the build check fails on a planted offer, fails on an empty build, and exempts only the legal pages', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cta-'));
  const put = (rel, html) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), html); };
  const run = () => spawnSync(process.execPath, [path.join(ROOT, 'scripts/check-membership-cta.mjs'), dir], { encoding: 'utf8' });
  try {
    assert.equal(run().status, 1, 'an empty build must not pass');
    for (let i = 0; i < 60; i += 1) put(`p${i}/index.html`, '<p>Comments are for members.</p>');
    put('terms/index.html', '<p>Paid membership is $150 per year.</p>');
    assert.equal(run().status, 0, run().stderr);
    put('p7/index.html', '<a href="/membership/">See more</a>');
    let r = run();
    assert.equal(r.status, 1);
    assert.match(r.stderr, /p7\/index\.html: 1 link\(s\) to a retired page/);
    put('p7/index.html', '<p>Become a <b>member</b> today</p>');
    r = run();
    assert.equal(r.status, 1, 'wording split across tags is still caught');
    assert.match(r.stderr, /p7\/index\.html: asks the reader to become a member/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the check runs in the build', () => {
  assert.match(JSON.parse(read('package.json')).scripts['verify:dist'], /node scripts\/check-membership-cta\.mjs/);
});
