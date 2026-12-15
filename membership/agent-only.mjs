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
export function isGenuineStatusFlip(files, currentText, flip) {
  if (!Array.isArray(files) || files.length !== 1 || typeof flip !== 'function') return false;
  const f = files[0];
  if (!/\.md$/.test(String(f?.path ?? '')) || typeof f?.content !== 'string' || typeof currentText !== 'string') return false;
  return ['draft', 'published'].some((status) => {
    try {
      const r = flip(currentText, status);
      return r.changed === true && r.content === f.content;
    } catch {
      return false;
    }
  });
}
