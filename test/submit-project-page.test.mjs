// sow-510 phase 3: the ways in to /submit-project/, and the page itself. A browser drive covers what a visitor sees;
// these pin the wiring a drive cannot see break later: where each link sits, who it shows to, and what the page may
// never say. (Until 2026-12-27 this file pinned the "Submit content" links of sow-394, which these replaced.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { visibleText, sellingProblems } from '../scripts/lib/membership-cta-rules.mjs';
import { submissionProblems } from '../membership/project-submission.mjs';

const src = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const HEADER = src('src/components/Header.astro');
const INVITE = src('src/components/CommunityInvite.astro');
const PAGE = src('src/pages/submit-project/index.astro');
const MARKUP = PAGE.slice(PAGE.indexOf('<BaseLayout'), PAGE.indexOf('<script is:inline>'));

/** Fails unless each needle appears, in the order given. */
function inOrder(text, needles, what) {
  let at = -1;
  for (const n of needles) {
    const i = text.indexOf(n, at + 1);
    assert.ok(i > at, `${what}: "${n}" is missing or out of order`);
    at = i;
  }
}

test('the header button sits between the theme toggle and Sign in, and goes to the form', () => {
  inOrder(HEADER, [
    'data-theme-toggle',
    '<a href="/submit-project/" class="head-submit" data-submit-cta>',
    '<span class="head-submit-dot" aria-hidden="true"></span>Submit project</a>',
    '<a href="/login/" class="btn-gh" data-signin>',
  ], 'header');
});

test('it shows to everybody but a member: one CSS rule decides, and no script hides it for a signed-in account', () => {
  assert.match(HEADER, /:global\(html\.is-gbti-member-active\) \.head-submit, :global\(html\.is-gbti-member-active\) \.head-mobile \.m-submit, :global\(html\.is-gbti-member-active\) \.hm-submit \{ display: none; \}/);
  assert.doesNotMatch(HEADER, /submitCta/, 'the script that hid it for every signed-in account is gone');
  // The rule has to come after the width rule: at equal specificity the later one wins, and here it must win anyway.
  assert.ok(HEADER.indexOf('is-gbti-member-active) .head-submit') > HEADER.indexOf('min-width: 940px) { .head-submit'));
});

test('the header button shows only from 940px up, where the centred nav keeps room on both sides', () => {
  assert.match(HEADER, /\.head-submit \{ display: none;/, 'hidden by default');
  assert.match(HEADER, /@media \(min-width: 940px\) \{ \.head-submit \{ display: inline-flex; \} \}/, 'shown from 940px');
  // the owner's pick on the canvas: the mono uppercase label with a green dot
  assert.match(HEADER, /\.head-submit \{[^}]*font-family: var\(--f-mono\);[^}]*text-transform: uppercase;/);
});

test('signed in but not a member: the compact button from 1000px, and the account menu below that', () => {
  assert.match(HEADER, /@media \(max-width: 999\.98px\) \{ :global\(html\.is-gbti-member\) \.head-submit \{ display: none; \} \}/);
  assert.match(HEADER, /<a class="hm-item hm-member hm-submit" role="menuitem" href="\/submit-project\/" hidden>Submit project<\/a>/);
});

test('the phone menu carries it in both sets, because a signed-in account that is not a member may submit too', () => {
  const link = '<a href="/submit-project/" class="m-submit">';
  const out = HEADER.slice(HEADER.indexOf('<div data-mnav-set="out">'), HEADER.indexOf('<div data-mnav-set="in"'));
  const signedIn = HEADER.slice(HEADER.indexOf('<div data-mnav-set="in"'), HEADER.indexOf('</nav>', HEADER.indexOf('<div data-mnav-set="in"')));
  inOrder(out, [link, ' Submit project</a>', 'class="m-join">Sign in / Join</a>'], 'signed-out menu');
  inOrder(signedIn, [link, ' Submit project</a>'], 'signed-in menu');
});

test('the end of every article offers the form first and the free account second, with one button', () => {
  inOrder(INVITE, [
    '<a href="/submit-project/" class="btn btn-primary ci-join">Submit your project ',
    '<p class="ci-submit">',
    '<a href={joinHref} class="ci-submit-a">Create a free account ',
    '</section>',
  ], 'article panel');
  assert.match(INVITE, /html\.is-gbti-member \.community-invite \.ci-submit \{ display: none; \}/);
  assert.equal((INVITE.match(/class="btn /g) || []).length, 1, 'the panel keeps exactly one button');
});

test('the footer, the homepage and the old address lead to the form', () => {
  assert.match(src('src/components/Footer.astro'), /\['Submit your project', '\/submit-project\/'\], \['Member Handbook', '\/handbook\/'\]/);
  assert.match(src('src/pages/index.astro'), /<a href="\/submit-project\/" class="btn btn-primary btn-lg">Submit your project/);
  assert.equal(existsSync(new URL('../src/pages/submit-content/index.astro', import.meta.url)), false, 'a page there would be served instead of the forward');
  for (const from of ['/submit-content', '/submit-content/']) assert.ok(src('public/_redirects').includes(`\n${from} /submit-project/ 301\n`), from);
});

test('what the old page explained is in the handbook, the owner\'s five points word for word', () => {
  const hb = src('src/pages/handbook/index.astro').replace(/\s+/g, ' ');
  for (const s of [
    'Something you made, ran, or worked through yourself.',
    'Someone building the same kind of thing should come away able to act on it.',
    'Concrete enough to follow. A general overview of a topic is not the same as what you learned doing it.',
    'Writing about a project or product of your own is fine, as long as the write-up teaches something.',
    'A press release, or a post whose only purpose is the link at the bottom, is not a fit.',
  ]) assert.ok(hb.includes(s), s);
  assert.doesNotMatch(hb, /editor you write them in/, 'sow-508: members publish through their agent, not a browser editor');
});

test('the form sends exactly the fields the Worker reads, each with its own error line', () => {
  const required = submissionProblems({}).map((p) => p.field);
  for (const f of required) {
    assert.match(MARKUP, new RegExp(`data-f="${f}"`), `${f} has a place for its error`);
    assert.match(MARKUP, new RegExp(`name="${f}"[^>]*\\brequired\\b`), `${f} is marked required`);
  }
  for (const f of ['why', 'github', 'image', 'company']) assert.match(MARKUP, new RegExp(`name="${f}"`), f);
  assert.match(MARKUP, /class="pj-hp" aria-hidden="true"><label>Company <input type="text" name="company" tabindex="-1"/, 'the trap is out of the way of a keyboard and a screen reader');
  assert.match(PAGE, /import \{ submissionProblems, cleanUrl \} from '\.\.\/\.\.\/\.\.\/membership\/project-submission\.mjs';/, 'one set of rules, shared with the Worker');
});

test('the private status link is read from the fragment, and its token never goes into an address', () => {
  assert.match(PAGE, /\/\^#status=\(\[0-9a-f\]\{24\}\)\\\.\(\[0-9a-f\]\{48\}\)\$\/\.exec\(location\.hash\)/);
  assert.doesNotMatch(PAGE, /location\.search/);
  assert.match(PAGE, /post\('\/submission\/status', \{ id, t \}\)/);
  assert.match(PAGE, /if \(done\) done\.hidden = true;/, 'the thank-you view gives way to it');
});

test('a member is shown the WorkBench instead of a form they do not need', () => {
  inOrder(MARKUP, ['data-pj-member', 'href="/workbench/"', 'href="/handbook/#publishing"', 'data-pj-main', '<form'], 'page');
  assert.match(PAGE, /:global\(html\.is-gbti-member-active\) \.pj-main \{ display: none; \}/);
});

test('the page promises an answer and nothing it cannot keep', () => {
  const text = visibleText(MARKUP);
  assert.deepEqual(sellingProblems(MARKUP), []);
  assert.doesNotMatch(text, /\bfor life\b|\ba year\b|\d+ (?:hours|days)|guarantee|\$\d/i, 'no length, no turnaround, no price');
  assert.doesNotMatch(text, /[\u2013\u2014]|\b\w+'(?:t|s|re|ll|ve|d)\b/, 'the writing rules');
});
