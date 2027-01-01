// sow-508: the WorkBench handbook's view-only content list. Publishing articles, projects and prompts is through the
// member's agent only (owner, 2026-12-15), so a row says what the item is, links to see it, and copies a sentence for the
// agent. No row offers an editor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contentState, previewHrefFor, agentPromptFor, STARTER_PROMPTS } from '../client-ui/src/handbook-core.mjs';
import { viewRowHtml, rowPrompt, wireAgentEdits } from '../client-ui/src/elements/workspace-view-rows.mjs';

const LIVE = { type: 'project', title: 'Sprite Sheet Packer', slug: 'sprite-sheet-packer', path: 'members/priya/projects/sprite-sheet-packer/index.md', status: 'published' };

test('a row says Live, Draft not live, or Live with a newer draft waiting', () => {
  assert.deepEqual(contentState(LIVE, []), { key: 'live', label: 'Live' });
  assert.equal(contentState({ ...LIVE, status: 'draft' }).label, 'Draft, not live', 'a committed repo draft');
  assert.equal(contentState({ ...LIVE, isDraft: true }).label, 'Draft, not live', 'a staged draft with no live item');
  const newer = contentState(LIVE, [{ type: 'project', slug: 'sprite-sheet-packer', path: LIVE.path, store: 'kv' }]);
  assert.equal(newer.label, 'Live, newer draft waiting');
  assert.equal(contentState(LIVE, [{ path: LIVE.path, store: 'repo' }]).key, 'live', 'a repo draft row is never a newer copy (the old tag got this wrong)');
  assert.equal(contentState({ ...LIVE, unlisted: true }).key, 'building');
});

test('Preview opens the draft preview page: a staged draft by slug, a committed draft by its path', () => {
  assert.equal(previewHrefFor({ type: 'project', slug: 'sprite-sheet-packer', store: 'kv' }), '/workbench/preview/?type=project&slug=sprite-sheet-packer');
  assert.equal(previewHrefFor({ type: 'product', slug: 'x' }), '/workbench/preview/?type=project&slug=x', 'the retired type name reads as project');
  assert.equal(previewHrefFor({ type: 'post', path: 'members/priya/posts/my-post/index.md', store: 'repo' }),
    '/workbench/preview/?type=post&slug=my-post&store=repo&path=members%2Fpriya%2Fposts%2Fmy-post%2Findex.md');
  assert.equal(previewHrefFor({}), '');
});

test('the agent prompt names the item by title and path, and says what to do for its state', () => {
  assert.equal(agentPromptFor(LIVE, { key: 'live' }),
    'On GBTI Network, open my project "Sprite Sheet Packer" (members/priya/projects/sprite-sheet-packer/index.md) and help me change it. Save the change as a draft first so I can preview it.');
  assert.match(agentPromptFor({ ...LIVE, type: 'post' }, { key: 'draft' }), /^On GBTI Network, open my article draft "Sprite Sheet Packer" .* tell me what it still needs before I publish it\.$/);
  assert.match(agentPromptFor(LIVE, { key: 'newer' }), /is live and has a newer draft waiting/);
  assert.match(agentPromptFor({ ...LIVE, title: 'A "quoted" name' }, { key: 'live' }), /"A 'quoted' name"/, 'a double quote in the title cannot break the sentence');
});

test('a view-only row has Preview, View live, Edit with your agent and Unpublish, and never an editor', () => {
  const draftRow = viewRowHtml({ ...LIVE, isDraft: true, store: 'kv', status: 'published' }, 0, { drafts: [] });
  assert.match(draftRow, /Draft, not live/);
  assert.match(draftRow, /href="\/workbench\/preview\/\?type=project&amp;slug=sprite-sheet-packer&amp;title=Sprite\+Sheet\+Packer"/, 'sow-512: the title rides in the link');
  assert.match(draftRow, /data-drow-discard="0"/);
  assert.doesNotMatch(draftRow, /View live|Unpublish/);
  const liveRow = viewRowHtml(LIVE, 3, { drafts: [], publicPath: '/projects/sprite-sheet-packer/' });
  assert.match(liveRow, /href="\/projects\/sprite-sheet-packer\/">View live/);
  assert.match(liveRow, /data-agent-edit="3" type="button">Edit with your agent</);
  assert.match(liveRow, /data-status="3" data-to="draft"[^>]*>Unpublish/);
  for (const row of [draftRow, liveRow]) {
    assert.doesNotMatch(row, /data-edit=|data-drow-edit=|data-drow-publish=|>Manage<|>Publish<|>Republish</, 'nothing edits or publishes from the page');
  }
  const ext = viewRowHtml(LIVE, 0, { publicPath: '/projects/x/', isExt: true, site: 'https://gbti.network' });
  assert.match(ext, /href="https:\/\/gbti\.network\/projects\/x\/" target="_blank"/);
  assert.equal(rowPrompt(LIVE, []), agentPromptFor(LIVE, { key: 'live' }));
});

// sow-519: the page opens the edit window with the row's own sentence. Inside the extension there is no such window, so the
// button copies the sentence itself.
test('a row asks the page to open the edit window, and copies the sentence where there is none', async () => {
  const draft = { ...LIVE, isDraft: true, store: 'kv' };
  const button = (i) => Object.assign(new EventTarget(), { dataset: { agentEdit: String(i) }, textContent: 'Edit with your agent' });
  const had = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const copied = [];
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async (t) => { copied.push(t); } } } });
  try {
    const [onPage, inExtension] = [button(0), button(1)];
    wireAgentEdits([onPage, inExtension], () => [draft, LIVE], () => []);
    const asked = [];
    onPage.addEventListener('gbti:edit-with-agent', (e) => { asked.push(e); e.preventDefault(); });
    onPage.dispatchEvent(new Event('click'));
    await new Promise((r) => setTimeout(r));
    assert.equal(asked[0].detail.words, rowPrompt(draft, []), 'a draft row carries the draft sentence');
    assert.ok(asked[0].bubbles && asked[0].composed, 'it leaves the shadow root, so the page hears it');
    assert.deepEqual(copied, [], 'the window has the copy button');
    inExtension.dispatchEvent(new Event('click'));
    await new Promise((r) => setTimeout(r));
    assert.deepEqual(copied, [rowPrompt(LIVE, [])]);
    assert.equal(inExtension.textContent, 'Copied. Paste it to your agent');
  } finally { if (had) Object.defineProperty(globalThis, 'navigator', had); else delete globalThis.navigator; }
});

test('the starter prompts are shippable copy', () => {
  for (const q of STARTER_PROMPTS) {
    assert.doesNotMatch(q, /[–—]/);
    assert.doesNotMatch(q, /\b\w+n't\b|\b(?:it|that|you|we|they)'(?:s|re|ll)\b/i);
    assert.match(q, /GBTI Network/);
  }
});

// sow-508 regression: the admin page opens a prepared listing in the WorkBench (/workbench/#new=project&prepare=1 and
// /workbench/#prepare=<id>). View-only closed every editor, those links included, so they opened nothing.
test('view-only keeps a superadmin prepared listing open and closes every other editor', async () => {
  const { viewOnlyEditorState } = await import('../client-ui/src/handbook-core.mjs');
  const { editingFromHash, preparedRestore } = await import('../client-ui/src/workspace-core.mjs');
  const fresh = editingFromHash('#new=project&prepare=1');
  assert.equal(viewOnlyEditorState(fresh, null).editing, fresh, 'a new prepared listing stays open');
  const saved = preparedRestore('#prepare=ABCD2345EFGH6789');
  assert.ok(saved, 'the fixture id must parse as a listing id');
  assert.equal(viewOnlyEditorState(null, saved).restore, saved, 'a saved listing reopens');
  assert.equal(viewOnlyEditorState(editingFromHash('#new=project'), null).editing, null, 'a plain new project closes');
  assert.equal(viewOnlyEditorState(editingFromHash('#new=post'), null).editing, null, 'a new article closes');
  assert.equal(viewOnlyEditorState(null, { edit: 'members/ali/posts/x/index.md' }).restore, null, 'an #edit= link closes');
  assert.equal(viewOnlyEditorState(null, { draft: { type: 'post', slug: 'x' } }).restore, null, 'a #draft= link closes');
  assert.deepEqual(viewOnlyEditorState(null, null), { editing: null, restore: null });
});
