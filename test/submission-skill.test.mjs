// sow-510 phase 3b: finding the SKILL.md behind a link (workers/signup/submission-skill.mjs), and what the form route and
// the prefill do with the answer. A fake GitHub, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findSkill, skillPlaceOf } from '../workers/signup/submission-skill.mjs';
import {
  handleSubmission, handleSubmissionPreview, articleTitleFrom, canonicalFrom, MAX_BODY_BYTES,
} from '../workers/signup/project-submission.mjs';
import { submissionKey, SKILL_LINK_SAYS, SUBMISSION_LIMITS } from '../membership/project-submission.mjs';

const md = (name) => `---\nname: ${name}\ndescription: Does ${name}.\n---\nSteps, with an é.`;
const LONG = `---\nname: long\n---\n${'x'.repeat(SUBMISSION_LIMITS.skillFile)}`;
const REPOS = {
  'sam/one': { branches: { main: { 'README.md': 'r', 'changelog/SKILL.md': md('changelog'), 'changelog/run.py': 'p', 'changelog/lib/x.sh': 's' } } },
  'sam/many': { branches: { main: { 'skills/a/SKILL.md': md('a'), 'skills/b/SKILL.md': md('b'), 'old/a/SKILL.md': md('old-a') }, 'feature/new': { 'x/SKILL.md': md('x') } } },
  'sam/root': { branches: { trunk: { 'SKILL.md': md('root'), 'nested/deep/SKILL.md': md('deep'), LICENSE: 'l' } }, default: 'trunk' },
  'sam/none': { branches: { main: { 'README.md': 'r' } } },
  'sam/long': { branches: { main: { 'SKILL.md': LONG } } },
  'sam/link': { branches: { main: { 'SKILL.md': 'elsewhere' } }, mode: '120000' },
  'gbti/secret': { private: true, branches: { main: { 'SKILL.md': md('secret') } } },
  'sam/huge': { branches: { main: { 'README.md': 'r' } }, truncated: true },
};
const reply = (body, status = 200) => ({ ok: status < 300, status, json: async () => body });
/** A GitHub that answers from REPOS, and the paths it was asked for. */
function github({ down = false } = {}) {
  const asked = [];
  return {
    asked,
    fetchImpl: async (url) => {
      const path = new URL(url).pathname;
      asked.push(path);
      if (down) return reply({}, 503);
      const [, , owner, repo, , what, ref] = path.split('/');
      const r = REPOS[`${owner}/${repo}`];
      if (!r) return reply({}, 404);
      if (!what) return reply({ private: r.private === true, default_branch: r.default || 'main' });
      if (what === 'trees') {
        const files = r.branches[decodeURIComponent(ref)];
        return files ? reply({ truncated: r.truncated === true, tree: Object.entries(files).map(([p, t]) => ({ path: p, type: 'blob', mode: r.mode || '100644', size: t.length, sha: Buffer.from(p).toString('hex') })) }) : reply({}, 404);
      }
      const p = Buffer.from(ref, 'hex').toString();
      const text = Object.values(r.branches).map((b) => b[p]).find((t) => t !== undefined);
      return reply({ content: Buffer.from(text).toString('base64').replace(/(.{60})/g, '$1\n') });
    },
  };
}
const find = (url, extra = {}, gh = github()) => findSkill({}, { url, ...extra }, { fetchImpl: gh.fetchImpl, getToken: async () => null });

test('a repository, a folder, the file itself and its raw address all lead to the same skill', async () => {
  for (const url of [
    'https://github.com/sam/one', 'https://github.com/sam/one.git', 'https://www.github.com/sam/one/tree/main/changelog',
    'https://github.com/sam/one/blob/main/changelog/SKILL.md', 'https://raw.githubusercontent.com/sam/one/main/changelog/SKILL.md',
    'https://raw.githubusercontent.com/sam/one/refs/heads/main/changelog/SKILL.md',
  ]) {
    const r = await find(url);
    assert.deepEqual([r.status, r.path], ['found', 'changelog/SKILL.md'], url);
    assert.equal(r.text, md('changelog'), 'read as UTF-8, exactly as committed');
    assert.deepEqual([r.extras, r.scripts], [2, true], 'the two scripts beside it, and nothing outside its folder');
  }
});

test('the nearest file wins, several are offered, and a choice is honoured only when it is there', async () => {
  assert.equal((await find('https://github.com/sam/root')).path, 'SKILL.md', 'one in the linked folder is the skill, whatever is deeper');
  const many = await find('https://github.com/sam/many');
  assert.equal(many.status, 'several');
  assert.deepEqual(many.skills, [{ path: 'skills/a/SKILL.md', label: 'skills/a' }, { path: 'skills/b/SKILL.md', label: 'b' }, { path: 'old/a/SKILL.md', label: 'old/a' }], 'two of one name are told apart by their folder');
  assert.equal((await find('https://github.com/sam/many', { skillPath: 'skills/b/SKILL.md' })).text, md('b'));
  assert.equal((await find('https://github.com/sam/many', { skillPath: 'somewhere/SKILL.md' })).status, 'several', 'a path that is not there chooses nothing');
  assert.equal((await find('https://github.com/sam/many/tree/main/skills')).skills.length, 2);
  assert.equal((await find('https://github.com/sam/many/tree/feature/new/x')).text, md('x'), 'a branch name with a slash in it');
});

test('nothing there and could not look are different answers', async () => {
  for (const url of ['https://github.com/sam/none', 'https://github.com/nobody/here', 'https://github.com/sam/one/tree/main/other', 'https://example.com/my-skill', 'https://github.com/sam', 'https://github.com/sam/link']) {
    assert.equal((await find(url)).status, 'none', url);
  }
  assert.equal((await find('https://github.com/sam/one', {}, github({ down: true }))).status, 'failed');
  assert.equal((await find('https://github.com/sam/huge')).status, 'failed', 'GitHub cut its list, so this is not "there is none"');
  assert.equal((await find('https://github.com/sam/long')).status, 'too_large');
});

test('a private repository is not described to a visitor, though our token could read it', async () => {
  const gh = github();
  assert.equal((await find('https://github.com/gbti/secret', {}, gh)).status, 'none');
  assert.deepEqual(gh.asked, ['/repos/gbti/secret'], 'its files were never asked for');
});

test('only github.com is asked, and nothing in the link can reach another path', () => {
  for (const bad of ['https://github.com.evil.com/a/b', 'https://gitlab.com/a/b', 'https://github.com/a/b/tree/main/..%2f..%2fx', 'nope']) assert.equal(skillPlaceOf(bad), null, bad);
  assert.deepEqual(skillPlaceOf('https://github.com/a/b/issues/3'), { owner: 'a', repo: 'b', rest: [] });
});

// ---- the form and the prefill -----------------------------------------------------------------------------------

const post = (path, body, headers = {}) => new Request(`https://signup.x${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.9', ...headers }, body: JSON.stringify(body) });
const FORM = { kind: 'skill', url: 'https://github.com/sam/one', name: 'Changelog', description: 'Writes one.', tools: ['Claude Code'], maker: true, person: 'Sam', email: 'sam@example.com' };
async function send(body, over = {}) {
  const store = new Map();
  const r = await handleSubmission(post('/submission', body), {}, {
    kv: { put: async (k, v) => { store.set(k, v); }, get: async () => null }, rateLimitFn: async () => ({ allowed: true, count: 1 }), makerCheckFn: async () => ({ status: 'owner' }),
    findSkillFn: (at) => find(at.url, { skillPath: at.skillPath }), now: () => Date.parse('2026-12-31T12:00:00Z'), ...over,
  });
  const b = await r.json();
  return { status: r.status, body: b, store, rec: b.reference && store.has(submissionKey(b.reference)) ? JSON.parse(store.get(submissionKey(b.reference))) : null };
}

test('a linked skill is stored as the file was when it was sent, whatever the page claims is in it', async () => {
  const r = await send({ ...FORM, skillFile: '', skillExtras: 99, skillPath: 'x' });
  assert.equal(r.status, 200);
  assert.deepEqual([r.rec.skillFile, r.rec.skillPath, r.rec.skillExtras], [md('changelog'), 'changelog/SKILL.md', 2]);
});

test('a pasted skill is stored without asking GitHub, with its link when there is one', async () => {
  const never = async () => { throw new Error('asked'); };
  const r = await send({ ...FORM, url: '', skillFile: md('mine') }, { findSkillFn: never });
  assert.deepEqual([r.status, r.rec.skillFile, r.rec.url], [200, md('mine'), '']);
  assert.equal((await send({ ...FORM, url: 'https://example.com/post', skillFile: md('mine') }, { findSkillFn: never })).rec.url, 'https://example.com/post');
});

test('a skill that cannot be read is refused on its own field, and nothing is stored', async () => {
  const at = async (over, deps) => { const r = await send({ ...FORM, ...over }, deps); assert.equal(r.store.size, 0); assert.equal(r.status, 400); return r.body; };
  assert.deepEqual((await at({ url: 'https://example.com/my-skill' })).problems, [{ field: 'url', message: SKILL_LINK_SAYS.none }]);
  assert.deepEqual((await at({}, { findSkillFn: async () => { throw new Error('x'); } })).problems, [{ field: 'url', message: SKILL_LINK_SAYS.failed }]);
  const many = await at({ url: 'https://github.com/sam/many' });
  assert.deepEqual(many.problems, [{ field: 'skillPath', message: SKILL_LINK_SAYS.choose }]);
  assert.equal(many.skills.length, 3, 'with the ones to choose from, for a page that has not asked yet');
});

test('a form posted without scripting carries every ticked tool', async () => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ kind: 'prompt', text: 'Do the thing.', name: 'P', description: 'D', maker: 'on', person: 'Sam', email: 'sam@example.com' })) f.set(k, v);
  f.append('tools', 'Claude'); f.append('tools', 'Gemini');
  const store = new Map();
  const r = await handleSubmission(new Request('https://signup.x/submission', { method: 'POST', body: f }), {}, { kv: { put: async (k, v) => { store.set(k, v); }, get: async () => null }, rateLimitFn: async () => ({ allowed: true, count: 1 }), makerCheckFn: async () => ({ status: 'unchecked', why: 'not_a_repository' }) });
  assert.equal(r.status, 200);
  assert.deepEqual(JSON.parse([...store.values()][0]).tools, ['Claude', 'Gemini']);
});

test('a body far larger than any prompt is turned away unread', async () => {
  const r = await handleSubmission(post('/submission', FORM, { 'Content-Length': String(MAX_BODY_BYTES + 1) }), {}, { kv: { put: async () => {} }, rateLimitFn: async () => ({ allowed: true, count: 1 }) });
  assert.equal(r.status, 413);
});

const preview = async (body, over = {}) => (await handleSubmissionPreview(post('/submission/preview', body), {}, { kv: null, rateLimitFn: async () => ({ allowed: true }), repoCard: async () => null, findSkillFn: (at) => find(at.url, { skillPath: at.skillPath }), ...over })).json();

test('the prefill reads a skill\'s own file, offers several, and says why when there is none', async () => {
  assert.deepEqual(await preview({ kind: 'skill', url: 'https://github.com/sam/one' }), { ok: true, found: true, name: 'Changelog', description: 'Does changelog.', path: 'changelog/SKILL.md', extras: 2, scripts: true });
  const many = await preview({ kind: 'skill', url: 'https://github.com/sam/many' });
  assert.deepEqual([many.found, many.skills.length], [false, 3]);
  assert.deepEqual(await preview({ kind: 'skill', url: 'https://example.com' }), { ok: true, found: false, reason: 'none' });
});

test('the prefill for an article gives its title without the site name, and the address the page calls its original', async () => {
  const page = (head) => async () => new Response(`<head>${head}</head>`, { headers: { 'content-type': 'text/html' } });
  const url = 'https://medium.com/@sam/changelogs-1?source=rss';
  const r = await preview({ kind: 'article', url }, { fetchImpl: page('<title>Changelogs people read | Medium</title><meta property="og:site_name" content="Medium"><link data-x="1" rel="canonical" href="https://sam.example.com/changelogs?a=1&amp;b=2">') });
  assert.deepEqual(r, { ok: true, found: true, name: 'Changelogs people read', original: 'https://sam.example.com/changelogs?a=1&b=2' });
  assert.equal((await preview({ kind: 'article', url }, { fetchImpl: page('<title>T</title>') })).original, url, 'a page that names none keeps the address as given');
  assert.equal((await preview({ kind: 'article', url }, { fetchImpl: async () => new Response('', { status: 403 }) })).found, false);
  assert.equal(articleTitleFrom('How to X - Part 2 - My Blog', 'My Blog'), 'How to X - Part 2');
  assert.equal(articleTitleFrom('State of JS - 2026', 'Example'), 'State of JS - 2026', 'only the site\'s own name is taken off');
  assert.equal(canonicalFrom('<link rel=canonical href=/a/b>', 'https://x.com/c'), 'https://x.com/a/b');
  assert.equal(canonicalFrom('<link rel="canonical" href="javascript:alert(1)">', 'https://x.com/c'), '');
});
