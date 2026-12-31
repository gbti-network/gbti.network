// sow-510 phase 3b: the four things somebody may send us. The rules (membership/submission-kinds.mjs), the stored record,
// the letters and the starting points, with no network and no store.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import yaml from 'js-yaml';
import {
  SUBMISSION_KINDS, SUBMISSION_LIMITS as L, KIND_TOOLS, KIND_WORDS, kindOf, submissionProblems, buildSubmission, submissionState, publicStatus,
  adminSubmission, acceptSubmission, acceptArticle, declineSubmission, submissionDraft, articleDraft, skillFacts, skillTitle, skillPathOf, toolsOf,
  shortened, makerCheckText, receivedMail, articleInvitationMail, declinedMail, submissionNotice,
} from '../membership/project-submission.mjs';
import { validatePreparedDraft } from '../membership/prepared-listings.mjs';
import { applyDraftPut } from '../membership/member-drafts.mjs';
import { aiToolLabels } from '../membership/ai-tools.mjs';
import { postSchema } from '../client/src/schemas.mjs';
import { sellingProblems } from '../scripts/lib/membership-cta-rules.mjs';

const ID = 'a'.repeat(24);
const WHO = { maker: true, person: 'Sam Rivera', email: 'sam@example.com', github: 'sam-example' };
const SKILL_MD = '---\nname: changelog-from-commits\ndescription: Writes a changelog entry from the commits since the last tag.\n---\n\n# Changelog\n\n1. Find the last tag.';
const GOOD = {
  project: { url: 'https://example.com', name: 'Tidy', description: 'Keeps it tidy.', ...WHO },
  prompt: { kind: 'prompt', text: 'Read the diff below.\n\n[paste the diff here]', name: 'Explain this diff', description: 'Turns a diff into a briefing.', tools: ['Claude'], why: 'I got tired of long diffs.', ...WHO },
  skill: { kind: 'skill', url: 'https://github.com/sam-example/skills', skillFile: SKILL_MD, name: 'Changelog from commits', description: 'Writes a changelog.', tools: ['Claude Code', 'Codex'], ...WHO },
  article: { kind: 'article', published: 'yes', url: 'https://sam.example.com/changelogs-people-read', name: 'Changelogs people read', summary: 'How I went from a changelog nobody opened to one our users reply to.', intent: 'For people who maintain small tools.', ...WHO },
};
const fields = (input) => submissionProblems(input).map((p) => p.field);
const rec = (kind, over = {}) => buildSubmission({ ...GOOD[kind], id: ID, at: new Date('2026-12-31T12:00:00Z'), ...over });

test('a good one of each kind has no problems, and an empty one names every field at once, in page order', () => {
  for (const kind of SUBMISSION_KINDS) assert.deepEqual(submissionProblems(GOOD[kind]), [], kind);
  assert.deepEqual(fields({ kind: 'prompt' }), ['text', 'name', 'description', 'tools', 'maker', 'person', 'email']);
  assert.deepEqual(fields({ kind: 'skill' }), ['url', 'name', 'description', 'tools', 'maker', 'person', 'email']);
  assert.deepEqual(fields({ kind: 'article' }), ['published', 'name', 'summary', 'intent', 'maker', 'person', 'email']);
  assert.deepEqual(fields({ kind: 'song' }), ['kind'], 'a kind we do not know is asked about, never guessed');
  for (const kind of SUBMISSION_KINDS) for (const p of submissionProblems({ kind })) assert.doesNotMatch(p.message, /[\u2013\u2014]|\b\w+'(?:t|s|re|ll|ve)\b/, p.message);
});

test('a form or a record that names no kind is a project, as every one before 2027 was', () => {
  assert.equal(kindOf(undefined), 'project');
  assert.deepEqual(submissionProblems(GOOD.project), []);
  const old = { ...rec('project') };
  delete old.kind;
  assert.equal(submissionState(old), 'received');
  assert.equal(publicStatus(old).kind, 'project');
  assert.equal(adminSubmission(old).kind, 'project');
  assert.equal(submissionDraft(old).type, 'project');
  assert.equal(submissionState({ ...old, kind: 'song' }), null, 'an unknown kind is unreadable, never treated as a project');
});

test('an article: the original address is required when it is published, dropped when it is not, and the text is refused', () => {
  assert.deepEqual(fields({ ...GOOD.article, url: '' }), ['url']);
  assert.match(submissionProblems({ ...GOOD.article, url: '' })[0].message, /where it first appeared/);
  assert.deepEqual(fields({ ...GOOD.article, url: 'not a link' }), ['url']);
  assert.deepEqual(submissionProblems({ ...GOOD.article, published: 'no', url: '' }), []);
  assert.equal(rec('article', { published: 'no' }).url, '', 'an address left in a hidden field is not kept');
  assert.equal(rec('article').url, GOOD.article.url);
  const whole = submissionProblems({ ...GOOD.article, summary: 'word '.repeat(400) });
  assert.deepEqual(whole.map((p) => p.message), ['This is longer than 1,000 characters. Send a summary here, and keep the article for later.']);
  assert.equal(submissionProblems({ ...GOOD.article, name: 'x'.repeat(L.title) }).length, 0, 'a title may be longer than a project name');
});

test('a prompt is kept as it was sent, and a link to it is optional', () => {
  const text = '\ufeffFirst line\r\n\r\n\r\n\r\n    indented\u0007\r\nlast  \n\n';
  assert.equal(rec('prompt', { text }).text, 'First line\n\n\n\n    indented\nlast', 'blank lines and indents are part of a prompt');
  assert.deepEqual(submissionProblems({ ...GOOD.prompt, url: '' }), []);
  assert.deepEqual(fields({ ...GOOD.prompt, url: 'nope' }), ['url']);
  assert.deepEqual(fields({ ...GOOD.prompt, text: 'x'.repeat(L.text + 1) }), ['text']);
  assert.equal('skillFile' in rec('prompt'), false);
  assert.equal('text' in rec('project'), false, 'a project record is what it was');
});

test('a skill needs a link or its file; the link is looked at by the Worker, not here', () => {
  assert.deepEqual(submissionProblems({ ...GOOD.skill, skillFile: '' }), []);
  assert.deepEqual(submissionProblems({ ...GOOD.skill, url: '' }), []);
  assert.deepEqual(fields({ ...GOOD.skill, url: '', skillFile: ' ' }), ['url']);
  assert.deepEqual(fields({ ...GOOD.skill, skillFile: 'x'.repeat(L.skillFile + 1) }), ['skillFile']);
  for (const bad of ['../SKILL.md', '/etc/SKILL.md', 'a//SKILL.md', 'skills/readme.md', 'a\\SKILL.md', '']) assert.equal(skillPathOf(bad), '', bad);
  assert.equal(skillPathOf('skills/a/SKILL.md'), 'skills/a/SKILL.md');
});

test('only tools the form offers are kept, and every one of them is a real tool on the site', () => {
  assert.deepEqual(toolsOf('prompt', ['ChatGPT', 'Claude', 'Claude', 'Evil', '<b>']), ['Claude', 'ChatGPT']);
  assert.deepEqual(toolsOf('skill', 'Codex, Claude Code'), ['Claude Code', 'Codex'], 'a plain form post may arrive joined');
  assert.deepEqual(toolsOf('project', ['Claude']), []);
  assert.deepEqual(fields({ ...GOOD.skill, tools: ['Evil'] }), ['tools']);
  const labels = aiToolLabels(yaml.load(readFileSync(new URL('../house/ai-tools.yml', import.meta.url), 'utf8')));
  for (const t of [...KIND_TOOLS.prompt, ...KIND_TOOLS.skill]) assert.ok(labels.includes(t), `${t} is in house/ai-tools.yml`);
});

test('what a SKILL.md says about itself, however its lines are written', () => {
  assert.deepEqual(skillFacts(SKILL_MD), { name: 'changelog-from-commits', description: 'Writes a changelog entry from the commits since the last tag.' });
  assert.equal(skillFacts('---\nname: a\ndescription: >-\n  Folded over\n  two lines.\nlicense: MIT\n---\n').description, 'Folded over two lines.');
  assert.equal(skillFacts('---\nname: a\ndescription: Plain text\n  that wraps.\n---').description, 'Plain text that wraps.');
  assert.equal(skillFacts('---\r\nname: "a"\r\ndescription: "Say \\"hi\\""\r\n---\r\n').description, 'Say "hi"');
  assert.equal(skillFacts("---\ndescription: 'It''s here'\n---").description, "It's here");
  assert.deepEqual(skillFacts('# No frontmatter\nname: x'), { name: '', description: '' });
  assert.deepEqual(skillFacts(null), { name: '', description: '' });
  assert.equal(skillTitle('changelog-from-commits'), 'Changelog from commits');
  assert.equal(skillTitle(''), '');
});

test('shortened text ends at a sentence or a word, and never over the limit', () => {
  assert.equal(shortened('Short.', 20), 'Short.');
  assert.equal(shortened('One sentence here. And then a second one that is too long.', 30), 'One sentence here.');
  for (const n of [30, 60, 200]) assert.ok(shortened('word '.repeat(100), n).length <= n, String(n));
  assert.ok(shortened('x'.repeat(500), 200).length <= 200);
});

test('a prompt and a skill open the prompt editor, filled in, and what is filled in is a page we can prepare', () => {
  const p = submissionDraft(rec('prompt'));
  assert.equal(p.type, 'prompt');
  assert.equal(p.body, GOOD.prompt.text, 'the body is the prompt, with nothing of ours in it');
  assert.equal(p.prepared.suggestedNote, GOOD.prompt.why, 'their reasons are offered as their own note');
  const s = submissionDraft(rec('skill'));
  assert.deepEqual([s.type, s.frontmatter.kind, s.skillFile, s.body], ['prompt', 'skill', SKILL_MD, '']);
  assert.equal(s.frontmatter.links[0].type, 'repository');
  for (const d of [p, s]) {
    const v = validatePreparedDraft({ type: d.type, slug: 'x', frontmatter: d.frontmatter, body: d.body, skillFile: d.skillFile });
    assert.deepEqual(v.issues ?? [], [], d.frontmatter.kind);
  }
});

test('an accepted article waits as a draft the WorkBench can hold, naming the original', () => {
  const long = 'A sentence about the article. '.repeat(30).trim();
  const d = articleDraft(rec('article', { summary: long }));
  assert.equal(d.frontmatter.canonicalUrl, GOOD.article.url);
  assert.ok(d.frontmatter.excerpt.length <= 200);
  assert.ok(d.body.includes(long), 'the whole summary is in the draft');
  assert.match(d.body, /^Replace this text/);
  const state = applyDraftPut(null, d);
  assert.deepEqual(Object.keys(state.items), ['post:changelogs-people-read']);
  assert.ok(postSchema.safeParse({ ...d.frontmatter, slug: d.slug, author: 'sam' }).success);
  assert.equal('canonicalUrl' in articleDraft(rec('article', { published: 'no' })).frontmatter, false);
  assert.match(articleDraft(rec('article', { name: '日本語' })).slug, /^article-a+$/, 'a title with no letters we can use still gets a permalink');
});

test('an article is accepted in one step and never into a page; the others never that way', () => {
  assert.equal(acceptSubmission(rec('article'), { listingId: '23456789ABCDEFGH' }).error, 'article');
  for (const kind of ['project', 'prompt', 'skill']) assert.equal(acceptArticle(rec(kind), { code: 'X' }).error, 'not_an_article', kind);
  assert.equal(acceptArticle(rec('article'), {}).error, 'bad_request', 'an invitation or a membership, one of the two');
  const done = acceptArticle(rec('article'), { code: 'SUBMTTEDX', by: 9 }).next;
  assert.deepEqual([done.state, publicStatus(done).state, done.decidedBy], ['accepted', 'accepted', '9']);
  assert.equal('inviteCode' in adminSubmission(done), false, 'the code opens the invitation, so no screen or tool is given it');
  assert.equal(declineSubmission(done).error, 'invited');
  assert.equal(acceptArticle(declineSubmission(rec('article')).next, { code: 'X' }).error, 'declined');
});

test('who made it: a prompt and an article say what a person can look at instead', () => {
  const t = (kind, over = {}) => makerCheckText({ ...rec(kind), makerCheck: { status: 'unchecked', why: 'not_a_repository' }, ...over }).text;
  assert.equal(t('prompt'), 'Who wrote it was not checked: a prompt has no repository to look at.');
  assert.equal(t('article'), 'Who wrote it was not checked. Open the original and look at its byline.');
  assert.equal(t('article', { url: '' }), 'Who wrote it was not checked: it is not published anywhere yet.');
  assert.equal(t('skill', { url: '' }), 'Who made it was not checked: no link was given.');
  assert.equal(t('project'), 'Who made it was not checked: the link is not a GitHub repository.');
});

test('the letters: the first repeats nothing that was typed, none sells anything, and the article one names the original', () => {
  for (const kind of SUBMISSION_KINDS) {
    const r = rec(kind, { person: 'ZZperson', name: 'ZZname', summary: 'ZZsummary', intent: 'ZZintent', text: 'ZZtext', why: 'ZZwhy', description: 'ZZdesc' });
    const first = receivedMail(r, { statusUrl: 'https://gbti.network/submit/#status=x' });
    assert.doesNotMatch(first.subject + first.text + first.html, /ZZ/, kind);
    assert.equal(first.subject, `We have your ${KIND_WORDS[kind].sent}`);
    for (const m of [first, declinedMail({ ...r, note: '' })]) {
      assert.deepEqual(sellingProblems(m.text), [], kind);
      assert.doesNotMatch(m.text, /[\u2013\u2014]|\b\w+'(?:t|s|re|ll|ve)\b/, kind);
    }
  }
  const a = articleInvitationMail(rec('article', { name: '<b>Bold</b>' }), { link: 'https://gbti.network/member-invite/?coupon=X', reservedFor: 'sam-example' });
  assert.match(a.text, /It first appeared at https:\/\/sam\.example\.com\/changelogs-people-read, so your page on our site names that as the original\./);
  assert.match(a.text, /reserved for the GitHub account sam-example/);
  assert.doesNotMatch(a.html, /<b>Bold/);
  assert.deepEqual(sellingProblems(a.text), []);
  const m = articleInvitationMail(rec('article'), { link: 'https://gbti.network/workbench/', member: true });
  assert.doesNotMatch(m.text, /invitation/i, 'a member is not told to open an invitation that does not exist');
  assert.doesNotMatch(articleInvitationMail(rec('article', { published: 'no' }), { link: 'x' }).text, /first appeared|original address/);
});

test('the notice to the owner says what was sent and leaves a long prompt or file in Admin', () => {
  const n = submissionNotice(rec('skill'), { email: 'sam@example.com', adminUrl: 'https://gbti.network/admin/#tab=submissions' });
  assert.equal(n.subject, 'Skill submission: Changelog from commits');
  assert.match(n.text, /Made for Claude Code, Codex/);
  assert.doesNotMatch(n.text, /Find the last tag/, 'a stranger\'s instructions stay out of the inbox');
  const a = submissionNotice(rec('article'), { email: '', adminUrl: 'x' }).text;
  assert.match(a, /Original address: https:\/\/sam\.example\.com/);
  assert.match(a, /What it is for:\nFor people who maintain small tools\./);
  assert.match(submissionNotice(rec('article', { published: 'no' }), { adminUrl: 'x' }).text, /Not published yet/);
});
