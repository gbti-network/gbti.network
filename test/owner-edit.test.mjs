// sow-519 (owner, 2027-01-01): an author reads "Edit this page" on their own article, project or prompt, and one window tells
// them how. Ali Khallad could not find how to edit: the control said "Copy agent prompt" and assumed a connected agent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { editControlFor } from '../src/lib/content-edit.mjs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const PAGES = { post: 'src/pages/articles/[slug].astro', project: 'src/pages/projects/[slug].astro', prompt: 'src/pages/prompts/[slug].astro' };

test('the author gets the bar, a superadmin on another page gets the pill, and nobody else gets either', () => {
  const ali = { login: 'bomsn', username: 'bomsn', role: 'member' };
  assert.equal(editControlFor(ali, 'bomsn'), 'bar');
  assert.equal(editControlFor(ali, 'BOMSN'), 'bar', 'a folder name is not case sensitive');
  assert.equal(editControlFor(ali, 'hudson'), 'none', 'another member');
  const admin = { login: 'atwellpub', username: 'hudson', role: 'superadmin' };
  assert.equal(editControlFor(admin, 'bomsn'), 'pill', '"This is your page" would be false');
  assert.equal(editControlFor(admin, 'hudson'), 'bar', 'their own page, by folder rather than login (sow-428)');
  assert.equal(editControlFor({ login: 'mod', username: 'mod', role: 'moderator' }, 'bomsn'), 'none');
  assert.equal(editControlFor(null, 'bomsn'), 'none', 'signed out');
  assert.equal(editControlFor(ali, ''), 'none', 'an item without an owner');
});

test('every article, project and prompt page mounts the bar above its content', () => {
  for (const [type, file] of Object.entries(PAGES)) {
    const s = read(file);
    const at = s.indexOf(`<OwnerEdit type="${type}" slug={d.slug} title={d.title} author={d.author}`);
    assert.ok(at > s.indexOf('<BaseLayout') && at < s.indexOf('<DeployStatusNotice type='), `${file} mounts it first`);
  }
});

test('no page kept the old pill, and every pill is the shared one', () => {
  const files = [...Object.values(PAGES), 'src/components/blog/ArticleCard.astro', 'src/components/blog/ArticleJournal.astro', 'src/components/blog/ArticleEditorial.astro'];
  for (const f of files) assert.doesNotMatch(read(f), /Copy agent prompt|data-agent-prompt|data-pd-hero-edit|data-detail-edit/, f);
  for (const f of files.slice(1)) assert.match(read(f), /\{editPath && <EditPill class="[a-z-]+" \/>\}/, `${f} has the superadmin pill`);
  assert.match(read('src/components/EditPill.astro'), /data-edit-open data-edit-pill hidden/, 'it starts hidden');
});

test('the window says what to paste, how to connect, and what happens next', () => {
  const s = read('src/components/EditWindow.astro');
  assert.match(s, /<CopyButton text=\{words\}/, 'what is copied is what is shown');
  assert.match(s, /<ConnectAgent tabs=\{connectTabs\}/, 'the same commands as the setup page');
  assert.match(s, /\{SIGN_IN_WORDS\}/);
  assert.match(s, /border-radius: 0/, 'dialog corners are square (owner, 2026-09-30)');
  const text = s.slice(s.indexOf('<dialog'), s.indexOf('<style>')).replace(/<[^>]+>/g, ' ');
  assert.doesNotMatch(text, /[—–]|n't|'re|'ll|'ve/, 'the writing rules');
  const bar = read('src/components/OwnerEdit.astro');
  assert.match(bar, /data-owner-edit data-owner=\{author\} hidden/, 'the bar starts hidden');
  assert.match(bar, /\.oe-bar\[hidden\] \{ display: none; \}/, 'and a display rule cannot show it');
  assert.match(bar, /<EditWindow heading="Edit this page" words=\{words\}/);
});

test('the WorkBench opens the same window for a row, with that row\'s sentence', () => {
  const wb = read('src/pages/workbench.astro');
  assert.match(wb, /<EditWindow heading="Edit with your agent" outcome="It goes live about 3 minutes later\." \/>/);
  assert.match(wb, /To change something, press Edit with your agent\./);
  const s = read('src/components/EditWindow.astro');
  assert.match(s, /addEventListener\('gbti:edit-with-agent'[\s\S]*?e\.preventDefault\(\);[\s\S]*?shown\.textContent = words;[\s\S]*?copy\.dataset\.copy = words;/, 'shown and copied from one sentence');
  assert.match(s, /gbti:copy-reset/, 'never "Copied" for an item that was not');
});

// Browser editing ended on 2026-12-15. The extension page said otherwise until sow-519.
test('the extension page does not offer browser editing', () => {
  const s = read('src/pages/extension/index.astro');
  assert.doesNotMatch(s, /Edit in the browser|you use in the browser|publish your work in place|start drafting and publishing|has the download/i);
  assert.match(s, /through your own AI agent/);
});

test('someone signed out is told where the edit control is, except on GBTI pages', () => {
  const s = read('src/components/ContentFooter.astro');
  assert.match(s, /\{!isNetworkAuthor\(author\) && <p [^>]*>Is this your page\? <button type="button" class="own-in" data-signin>Sign in to edit it<\/button><\/p>\}/);
  assert.ok(s.indexOf('Is this your page?') > s.indexOf('<Comments ') && s.indexOf('Is this your page?') < s.indexOf('<FollowNetwork'), 'under the discussion');
  assert.match(s, /:global\(html\.is-gbti-member\) \.own-line \{ display: none; \}/, 'gone once signed in');
});
