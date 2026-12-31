// sow-510: the ways in to /submit/, and its five pages. A browser drive covers what a visitor sees; these pin the wiring a
// drive cannot see break later: where each link sits, who it shows to, and what the pages may never say. (Until 2026-12-27 this file pinned the "Submit content" links of sow-394, which these replaced.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { visibleText, sellingProblems } from '../scripts/lib/membership-cta-rules.mjs';
import { KIND_WORDS, SUBMISSION_KINDS, submissionProblems } from '../membership/submission-kinds.mjs';
import { LEADS, NEXT, PICKS, linkNote, statusFrom, statusWords } from '../src/lib/submit-core.mjs';
import { FIXED_TARGETS } from '../membership/mail-click.mjs';

const src = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const HEADER = src('src/components/Header.astro');
const INVITE = src('src/components/CommunityInvite.astro');
const SHELL = src('src/components/submit/SubmitShell.astro');
const FORM = src('src/components/submit/SubmitForm.astro');
const FIELD = src('src/components/submit/SubmitField.astro');
const SCRIPT = src('src/lib/submit-form.ts');
const PICK = src('src/pages/submit/index.astro');
const PAGE = src('src/pages/submit/[kind].astro');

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
    '<a href="/submit/" class="head-submit" data-submit-cta>',
    '<span class="head-submit-dot" aria-hidden="true"></span>Submit your work</a>',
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
  assert.match(HEADER, /<a class="hm-item hm-member hm-submit" role="menuitem" href="\/submit\/" hidden>Submit your work<\/a>/);
});

test('the phone menu carries it in both sets, because a signed-in account that is not a member may submit too', () => {
  const link = '<a href="/submit/" class="m-submit">';
  const out = HEADER.slice(HEADER.indexOf('<div data-mnav-set="out">'), HEADER.indexOf('<div data-mnav-set="in"'));
  const signedIn = HEADER.slice(HEADER.indexOf('<div data-mnav-set="in"'), HEADER.indexOf('</nav>', HEADER.indexOf('<div data-mnav-set="in"')));
  inOrder(out, [link, ' Submit your work</a>', 'class="m-join">Sign in / Join</a>'], 'signed-out menu');
  inOrder(signedIn, [link, ' Submit your work</a>'], 'signed-in menu');
});

test('the end of every article offers the form first and the free account second, with one button', () => {
  inOrder(INVITE, [
    '<a href="/submit/" class="btn btn-primary ci-join">Submit your work ',
    '<p class="ci-submit">',
    '<a href={joinHref} class="ci-submit-a">Create a free account ',
    '</section>',
  ], 'article panel');
  assert.match(INVITE, /html\.is-gbti-member \.community-invite \.ci-submit \{ display: none; \}/);
  assert.equal((INVITE.match(/class="btn /g) || []).length, 1, 'the panel keeps exactly one button');
});

test('the footer, the homepage and the old address lead to the form', () => {
  assert.match(src('src/components/Footer.astro'), /\['Submit your work', '\/submit\/'\], \['Member Handbook', '\/handbook\/'\]/);
  assert.match(src('src/pages/index.astro'), /<a href="\/submit\/" class="btn btn-primary btn-lg">Submit your work/);
  assert.equal(existsSync(new URL('../src/pages/submit-content/index.astro', import.meta.url)), false, 'a page there would be served instead of the forward');
  for (const from of ['/submit-content', '/submit-content/']) assert.ok(src('public/_redirects').includes(`\n${from} /submit/ 301\n`), from);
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

// ---- the pages ----------------------------------------------------------------------------------------------------

test('the old address, and every private link already sent under it, reaches the project page in one step', () => {
  const rows = src('public/_redirects').split('\n').map((l) => l.split(/\s+/));
  const to = (from) => rows.find((r) => r[0] === from)?.[1];
  assert.deepEqual(['/submit-project', '/submit-project/'].map(to), ['/submit/project/', '/submit/project/']);
  assert.equal(existsSync(new URL('../src/pages/submit-project/index.astro', import.meta.url)), false, 'a page there would be served instead of the forward');
  for (const [from, dest] of rows) if (/^\/submit/.test(dest || '')) assert.equal(to(dest), undefined, `${from} takes one step, not two`);
  assert.equal(FIXED_TARGETS['closing-submit-project'], '/submit-project/', 'a click in an issue already sent still resolves');
});

test('the first page asks one thing, and each answer is a page that exists', () => {
  assert.deepEqual(PICKS.map((p) => p.kind), [...SUBMISSION_KINDS]);
  assert.match(PICK, /href=\{`\/submit\/\$\{p\.kind\}\/`\}/);
  assert.match(PAGE, /SUBMISSION_KINDS as readonly string\[\]\)\.map\(\(kind\) => \(\{ params: \{ kind \} \}\)\)/);
  assert.match(PAGE, /class="pj-back" href="\/submit\/"/, 'and a way back to it');
});

test('every field a kind asks for has a place on its form and a place for its error', () => {
  const asked = {
    project: ['url'], prompt: ['text', 'tools'], skill: ['url', 'tools'], article: ['published', 'summary', 'intent'],
  };
  for (const kind of SUBMISSION_KINDS) {
    const wrong = submissionProblems({ kind }).map((p) => p.field);
    for (const f of asked[kind]) assert.ok(wrong.includes(f), `${kind} asks for ${f}`);
    for (const f of wrong) assert.ok(FORM.includes(`name="${f}"`) || FORM.includes(`data-f="${f}"`), `${kind}: ${f} is on the form`);
  }
  assert.match(FIELD, /data-f=\{name\}/);
  assert.match(FIELD, /class="pj-err" id=\{`\$\{id\}-e`\} data-e hidden/);
  for (const f of ['published', 'tools', 'maker', 'skillPath']) assert.match(FORM, new RegExp(`data-f="${f}"`), f);
  for (const f of ['why', 'github', 'image', 'company', 'kind']) assert.match(FORM, new RegExp(`name="${f}"`), f);
  assert.match(FORM, /class="pj-hp" aria-hidden="true"><label>Company <input type="text" name="company" tabindex="-1"/, 'the trap is out of the way of a keyboard and a screen reader');
  assert.match(SCRIPT, /import \{ submissionProblems, cleanUrl,[^}]*\} from '\.\.\/\.\.\/membership\/submission-kinds\.mjs';/, 'one set of rules, shared with the Worker');
});

test('nothing long is cut short in silence: a pasted article is refused, not trimmed to fit', () => {
  for (const f of ['text', 'skillFile', 'summary', 'intent']) {
    const tag = FORM.split('\n').find((l) => l.includes(`name="${f}"`));
    assert.doesNotMatch(tag, /max=/, f);
  }
  const over = submissionProblems({ kind: 'article', summary: 'x'.repeat(1001) }).find((p) => p.field === 'summary');
  assert.equal(over.message, 'This is longer than 1,000 characters. Send a summary here, and keep the article for later.');
});

test('the private status link is read from the fragment on every page, and its token never goes into an address', () => {
  const id = 'a'.repeat(24), t = 'b'.repeat(48);
  assert.deepEqual(statusFrom(`#status=${id}.${t}`), { id, t });
  for (const bad of ['', '#', `#status=${id}`, `#status=${id}.${t}0`, `?status=${id}.${t}`, `#x&status=${id}.${t}`, null]) assert.equal(statusFrom(bad), null, String(bad));
  assert.doesNotMatch(SCRIPT, /location\.search/);
  assert.match(SCRIPT, /post\('\/submission\/status', \{ id, t \}\)/);
  assert.match(SHELL, /data-pj-status hidden/, 'the shell every page uses carries the view');
  assert.match(SCRIPT, /show\(\$\('\[data-pj-done\]'\), false\)/, 'the thank-you view gives way to it');
});

test('where it stands is said in the words of its kind', () => {
  const at = '2026-12-31T12:00:00.000Z';
  assert.match(statusWords({ ok: true, kind: 'prompt', name: 'P', state: 'received', receivedAt: at }).text, /^We received it on .*2026 and have not answered yet\./);
  assert.match(statusWords({ ok: true, name: 'Old', state: 'declined', note: 'Not yet.' }).text, /send us another project,/, 'one with no kind is a project');
  assert.equal(statusWords({ ok: true, name: 'Old', state: 'declined', note: 'Not yet.' }).note, 'Not yet.');
  assert.match(statusWords({ ok: true, kind: 'article', name: 'A', state: 'declined' }).text, /send us another article,/);
  assert.match(statusWords({ ok: true, kind: 'skill', name: 'S', state: 'accepted', decidedAt: at }).text, /^Accepted on .*Your invitation is in the email we sent you\.$/);
  assert.match(statusWords(null, 404).text, /does not open a submission/);
  assert.match(statusWords(null, 503).text, /could not look that up/, 'an outage is never "not found"');
  assert.match(statusWords(null, 0).text, /could not look that up/);
});

test('what the form says about a link is true: it never claims to have filled in what the visitor typed', () => {
  assert.equal(linkNote('skill', { found: true, extras: 0 }, ['name', 'description']).text, 'We filled in the name and what it does from the file. Change anything that is not right.');
  assert.equal(linkNote('skill', { found: true, extras: 0 }, []).text, '');
  assert.equal(linkNote('skill', { found: true, extras: 2, scripts: true }, []).text, 'The folder also has 2 scripts. The page shows the SKILL.md file and links to your repository for the rest.');
  assert.match(linkNote('skill', { found: true, extras: 1, scripts: false }, []).text, /also has 1 other file\./);
  assert.equal(linkNote('skill', { found: false, reason: 'none' }), null, 'that one is an error on the field');
  assert.equal(linkNote('project', { found: true }, []), null);
  assert.match(linkNote('project', { found: true }, ['name']).text, /^We filled in the name from that page/);
  assert.deepEqual(linkNote('article', { found: false }), { ok: false, title: '', text: 'We could not open that page, so please fill in the title yourself. We keep the address as you gave it.' });
  assert.equal(linkNote('article', { found: true }, ['name']).text, 'We filled in the title from that page. Change it if it is not right.');
  assert.match(linkNote('article', { found: true }, ['name', 'url']).text, /names another address as the original/);
});

test('a member is shown the WorkBench instead of a form they do not need', () => {
  inOrder(SHELL, ['data-pj-member', 'href="/workbench/"', 'href="/handbook/#publishing"', 'data-pj-main', '<slot />'], 'shell');
  assert.match(SHELL, /html\.is-gbti-member-active \.pj-main \{ display: none; \}/);
});

test('the pages promise an answer and nothing they cannot keep', () => {
  const said = [SHELL.slice(SHELL.indexOf('<BaseLayout'), SHELL.indexOf('<script>')), FORM.slice(FORM.indexOf('<form'), FORM.indexOf('<script')), PAGE, PICK].join('\n');
  const text = [visibleText(said), ...Object.values(LEADS), ...Object.values(NEXT).flat(), ...PICKS.flatMap((p) => [p.title, p.what, p.ready]), ...Object.values(KIND_WORDS).flatMap((w) => Object.values(w))].join('\n');
  assert.deepEqual(sellingProblems(said), []);
  assert.doesNotMatch(text, /\bfor life\b|\ba year\b|\d+ (?:hours|days)|guarantee|\$\d/i, 'no length, no turnaround, no price');
  assert.doesNotMatch(text.replace(/^\/\/.*$/gm, ''), /[\u2013\u2014]|\b\w+n't\b/, 'the writing rules');
  assert.match(NEXT.article.join(' '), /your own AI agent sends us the full article as a draft/, 'an article has no page for us to prepare');
  assert.doesNotMatch(NEXT.article.join(' '), /we prepare/);
});
