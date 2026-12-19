// sow-508 (owner, 2026-12-15): articles, projects and prompts are published through the member's AI agent (the GBTI MCP
// server, which calls /membership/author with a bearer token). The website no longer edits them, so a WEBSITE session
// (the cookie) writing one is refused. This is the publishing policy, not a security boundary: the same member may
// publish the same thing through their agent. What it stops is a stale browser tab, or a hand-made request, editing
// content outside the agent.
//
// What a website session may still write through /membership/author: shares, comments and the profile (none of them under
// posts/, projects/ or prompts/), and Unpublish, which is a genuine status flip: the file on main with only `status`
// changed. The flip is RECOMPUTED here from the file on main and compared byte for byte, so a request that calls itself
// a flip but changes anything else is refused like any other edit.

/** A path inside a member's articles, projects (or the retired products) or prompts. */
export const AGENT_CONTENT_RE = /^members\/[^/]+\/(?:posts|projects|products|prompts)\//;

export const AGENT_ONLY_MESSAGE = 'Articles, projects and prompts are published through your AI agent. Connect one from your WorkBench: https://gbti.network/workbench/#start';

/** True when a request writes anything inside an article, project or prompt folder. */
export function touchesAgentContent(files) {
  return Array.isArray(files) && files.some((f) => AGENT_CONTENT_RE.test(String(f?.path ?? '')));
}

/**
 * True when the request is exactly one Markdown file (an item's index.md, or a legacy single-file item) whose new content is `flip(currentText, status)` for draft or
 * published: the item on main with its status changed and nothing else. `flip` is client/src/content-ops.mjs
 * flipContentStatus, which the website used to make the request, so a genuine flip matches to the byte.
 */
export function isGenuineStatusFlip(files, currentText, flip, { now = Date.now() } = {}) {
  if (!Array.isArray(files) || files.length !== 1 || typeof flip !== 'function') return false;
  const f = files[0];
  if (!/\.md$/.test(String(f?.path ?? '')) || typeof f?.content !== 'string' || typeof currentText !== 'string') return false;
  const matches = (status, opts) => {
    try {
      const r = flip(currentText, status, opts);
      return r.changed === true && r.content === f.content;
    } catch {
      return false;
    }
  };
  if (matches('draft') || matches('published')) return true;
  // sow-515: a first publish also records its publication moment. The flip is rebuilt from the date that was sent, so
  // anything else changed still fails the byte comparison, and the date must be within a day of now, so a flip
  // cannot backdate an item or pin it to the top of a feed with a future date.
  const sent = publishedAtOf(f.content);
  if (!sent || Math.abs(Date.parse(sent) - now) > DAY_MS) return false;
  return matches('published', { publishedAt: sent });
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The publishedAt a flip would have written: a quoted ISO time in the frontmatter, or null. */
function publishedAtOf(text) {
  const fm = /^---\n([\s\S]*?)\n---/.exec(String(text))?.[1] ?? '';
  const m = /^publishedAt: '(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)'$/m.exec(fm);
  return m && Number.isFinite(Date.parse(m[1])) ? m[1] : null;
}
