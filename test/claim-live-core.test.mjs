// sow-518: the wait between "the pull request merged" and "the page opens". The property these tests hold: nothing says
// a page is live, or offers its link, before the page itself has answered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  publishedView, waitRows, shareLine, shortName, livePath, titleFromPage, progressPct, remainingPhrase,
  USUAL_MS, SLOW_MS, MAX_STEP_ROWS,
} from '../src/lib/claim-live-core.mjs';
import { itemPath } from '../membership/item-path.mjs';
import { onboardingProgress, ONBOARDING_STEP_KEYS } from '../membership/onboarding.mjs';

const URL_ = 'https://gbti.network/projects/ascited/';

test('only the live phase says live, and only it offers the link', () => {
  for (const elapsedMs of [0, 60_000, USUAL_MS, USUAL_MS * 5, SLOW_MS * 10]) {
    const v = publishedView({ phase: 'waiting', elapsedMs, name: 'AsCited' });
    assert.equal(v.live, false);
    assert.equal(v.title, 'AsCited is on its way');
    assert.ok(v.progress <= 95, 'the line never reaches the end on its own');
  }
  assert.equal(publishedView({ phase: 'checking', name: 'AsCited' }).live, false);
  const live = publishedView({ phase: 'live', name: 'AsCited' });
  assert.deepEqual([live.live, live.title, live.progress, live.busy], [true, 'AsCited is live', null, false]);
});

test('the wait says how long, then that it is slow, and a stopped tab offers the check by hand', () => {
  assert.match(publishedView({ elapsedMs: 0 }).status, /in about 3 minutes$/);
  assert.match(publishedView({ elapsedMs: 100_000 }).status, /in about 2 minutes$/);
  assert.match(publishedView({ elapsedMs: 160_000 }).status, /in about a minute$/);
  assert.match(publishedView({ elapsedMs: USUAL_MS + 1 }).status, /any moment now$/);
  assert.equal(publishedView({ elapsedMs: SLOW_MS - 1 }).slow, false);
  const slow = publishedView({ elapsedMs: SLOW_MS, noun: 'prompt' });
  assert.equal(slow.slow && slow.recheck, true);
  assert.match(slow.status, /Your prompt is saved, and it keeps publishing if you close this page\.$/);
  assert.equal(publishedView({ stopped: true }).recheck, true);
  assert.equal(publishedView({}).recheck, false);
});

test('the names and times hold for nothing, junk and negatives', () => {
  assert.equal(publishedView({ noun: 'skill' }).title, 'Your skill is on its way');
  assert.equal(shortName('AsCited: Open-Source AI Visibility Tracking That Runs Locally'), 'AsCited');
  assert.equal(shortName('Devote'), 'Devote');
  assert.equal(shortName('A very long name that runs on well past what a page heading can carry'), '');
  assert.equal(shortName(null), '');
  assert.equal(progressPct(-5), 0);
  assert.equal(progressPct(NaN), 0);
  assert.equal(remainingPhrase(undefined), 'in about 3 minutes');
});

test('the address asked is one of our item pages and nothing else', () => {
  assert.equal(livePath(URL_), '/projects/ascited/');
  assert.equal(livePath('https://gbti.network/prompts/x'), '/prompts/x/');
  for (const u of ['javascript:alert(1)', 'https://gbti.network/account/', '', null, 'https://gbti.network/projects/', 'https://gbti.network/projects/a/../../admin/']) assert.equal(livePath(u), '', String(u));
  for (const p of ['/projects/a/b/', '/projects/A/', '//evil/', '/projects/a%2fb/', '/articles/x/']) assert.equal(itemPath(p), '', p);
});

test('a page names itself for someone who returns, without the site name and without markup', () => {
  assert.equal(titleFromPage('<head><title>Tom &amp; Co: Tools | GBTI Network</title>'), 'Tom & Co: Tools');
  assert.equal(titleFromPage('<title>&lt;b&gt;x&lt;/b&gt;</title>'), '<b>x</b>', 'decoded once, as text: it is only ever textContent');
  assert.equal(titleFromPage('nothing'), '');
});

const progressOf = (over = {}) => onboardingProgress({ discordLinked: false, follows: 0, topics: 0, profileSocials: false, record: null, ...over });

test('the rows are the steps this person has left, at most two, then the post', () => {
  const rows = waitRows({ progress: progressOf(), canShare: true });
  assert.deepEqual(rows.map((r) => r.title), ['Say hello in Discord', 'Finish your profile', 'Tell people about it']);
  assert.equal(rows.filter((r) => r.kind === 'link').length, MAX_STEP_ROWS);
  for (const r of rows.filter((x) => x.kind === 'link')) assert.match(r.href, /^\/welcome\/\?step=[a-z]+$/);
});

test('a finished step and a skipped step are never offered again', () => {
  const some = waitRows({ progress: progressOf({ discordLinked: true, record: { skipped: ['socials'] } }), canShare: true });
  assert.deepEqual(some.map((r) => r.title), ['Follow a few members', 'Pick your topics', 'Tell people about it']);
  const all = progressOf({ discordLinked: true, follows: 3, topics: 2, profileSocials: true, record: { networkFollows: ['x'] } });
  assert.equal(all.complete, true);
  assert.deepEqual(waitRows({ progress: all, canShare: true }).map((r) => r.title), ['Tell people about it']);
});

test('every onboarding step has a row, so a step added later is not silently missing here', () => {
  for (const key of ONBOARDING_STEP_KEYS) {
    const progress = { known: true, steps: ONBOARDING_STEP_KEYS.map((k) => ({ key: k, state: k === key ? 'todo' : 'done' })) };
    assert.equal(waitRows({ progress }).length, 1, key);
  }
});

test('a progress that could not be read shows no steps; a brand new account keeps its way to them', () => {
  const unread = progressOf({ discordLinked: null });
  assert.equal(unread.known, false);
  assert.deepEqual(waitRows({ progress: unread, canShare: true }).map((r) => r.kind), ['copy']);
  assert.deepEqual(waitRows({ progress: null }), []);
  assert.deepEqual(waitRows({ progress: null, welcome: true }).map((r) => r.href), ['/welcome/']);
  assert.equal(waitRows({ progress: progressOf(), welcome: true })[0].title, 'Say hello in Discord', 'a known progress wins');
});

test('the post is a plain fact with the link, and is not offered without a link', () => {
  assert.equal(shareLine({ name: 'AsCited', url: URL_ }), `AsCited is on GBTI Network: ${URL_}`);
  assert.equal(shareLine({ noun: 'prompt', url: URL_ }), `A new prompt is on GBTI Network: ${URL_}`);
  assert.equal(shareLine({ name: 'AsCited', url: null }), '');
  assert.equal(shareLine({ name: 'AsCited', url: 'javascript:alert(1)' }), '');
  assert.doesNotMatch(shareLine({ name: 'AsCited', url: URL_ }), /\b(I|my|we|our)\b/i);
});
