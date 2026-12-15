// sow-508: the pure rule behind /membership/author's refusal of a website-session write to an article, project or prompt.
import test from 'node:test';
import assert from 'node:assert/strict';
import { touchesAgentContent, isGenuineStatusFlip, AGENT_CONTENT_RE, AGENT_ONLY_MESSAGE } from '../membership/agent-only.mjs';
import { flipContentStatus } from '../client/src/content-ops.mjs';

const LIVE = '---\ntitle: Hello\nslug: hello\nauthor: ali\nstatus: published\n---\n\nBody text.\n';
const PATH = 'members/ali/posts/hello/index.md';

test('articles, projects, legacy products and prompts are agent content; shares, comments and the profile are not', () => {
  for (const p of ['members/ali/posts/hello/index.md', 'members/ali/posts/hello.md', 'members/ali/projects/tool/images/icon.png',
    'members/ali/products/old/index.md', 'members/ali/prompts/qa/index.md']) assert.ok(AGENT_CONTENT_RE.test(p), p);
  for (const p of ['members/ali/shares/20261215-a.md', 'members/ali/comments/c1.md', 'members/ali/profile.md', 'house/posts/x/index.md'])
    assert.ok(!AGENT_CONTENT_RE.test(p), p);
  assert.equal(touchesAgentContent([{ path: 'members/ali/profile.md' }, { path: PATH }]), true, 'one agent file is enough');
  assert.equal(touchesAgentContent([{ path: 'members/ali/shares/x.md' }]), false);
  assert.equal(touchesAgentContent(null), false);
  assert.match(AGENT_ONLY_MESSAGE, /workbench\/#start/);
});

test('a genuine flip is the file on main with only its status changed, in either direction', () => {
  const toDraft = flipContentStatus(LIVE, 'draft').content;
  assert.equal(isGenuineStatusFlip([{ path: PATH, content: toDraft }], LIVE, flipContentStatus), true);
  assert.equal(isGenuineStatusFlip([{ path: PATH, content: flipContentStatus(toDraft, 'published').content }], toDraft, flipContentStatus), true);
  assert.equal(isGenuineStatusFlip([{ path: 'members/ali/posts/hello.md', content: toDraft }], LIVE, flipContentStatus), true, 'a legacy single file');
});

test('anything beyond the status is not a flip', () => {
  const toDraft = flipContentStatus(LIVE, 'draft').content;
  assert.equal(isGenuineStatusFlip([{ path: PATH, content: toDraft.replace('Body text.', 'Changed.') }], LIVE, flipContentStatus), false, 'a body edit');
  assert.equal(isGenuineStatusFlip([{ path: PATH, content: toDraft.replace('title: Hello', 'title: Other') }], LIVE, flipContentStatus), false, 'a field edit');
  assert.equal(isGenuineStatusFlip([{ path: PATH, content: LIVE }], LIVE, flipContentStatus), false, 'no change at all');
  assert.equal(isGenuineStatusFlip([{ path: PATH, content: toDraft }, { path: 'members/ali/posts/hello/images/a.png', contentBase64: 'AA==' }], LIVE, flipContentStatus), false, 'a second file');
  assert.equal(isGenuineStatusFlip([{ path: 'members/ali/posts/hello/images/a.png', content: toDraft }], LIVE, flipContentStatus), false, 'not Markdown');
  assert.equal(isGenuineStatusFlip([{ path: PATH, content: toDraft }], null, flipContentStatus), false, 'main could not be read');
  assert.equal(isGenuineStatusFlip([{ path: PATH, content: null }], LIVE, flipContentStatus), false, 'a delete');
  assert.equal(isGenuineStatusFlip([{ path: PATH, content: toDraft }], LIVE, null), false, 'no flip function');
});
