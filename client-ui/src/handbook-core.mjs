// sow-508: the WorkBench handbook's view-only content list. Publishing articles, projects and prompts is through the
// member's AI agent only (owner, 2026-12-15), so a row says what the item IS, links to see it, and hands the member a
// ready sentence to paste to their agent instead of an Edit button. Pure: no DOM, unit-tested.

const TYPE_WORD = { post: 'article', project: 'project', product: 'project', prompt: 'prompt' };

/** What a content-list row is: `{ key, label }`. Labels are the design's (sow-508 SOURCE.md). */
export function contentState(item, drafts = []) {
  if (!item) return { key: 'draft', label: 'Draft, not live' };
  if (item.isDraft || item.status === 'draft') return { key: 'draft', label: 'Draft, not live' };
  // A staged (private store) draft of a live item. A committed repo draft is the item itself in its draft state and
  // never a "newer" copy, which the old row tag got wrong (it matched any draft by path, store: 'repo' included).
  const newer = (drafts || []).find((d) => d && d.path && d.path === item.path && d.store !== 'repo');
  if (item.unlisted && item.status === 'published') return { key: 'building', label: 'Publishing, live in a few minutes' };
  if (newer) return { key: 'newer', label: 'Live, newer draft waiting', draft: newer };
  return { key: 'live', label: 'Live' };
}

/** The draft preview page for a draft row (a staged draft, or a committed repo draft by its path), or ''. */
export function previewHrefFor(d) {
  if (!d || !d.type || !(d.slug || d.path)) return '';
  const type = d.type === 'product' ? 'project' : d.type;
  const slug = d.slug || String(d.path).split('/').slice(-2, -1)[0] || '';
  if (!slug) return '';
  const q = new URLSearchParams({ type, slug });
  if (d.store === 'repo' && d.path) { q.set('store', 'repo'); q.set('path', d.path); }
  // sow-512: the title rides in the link, so the preview can show it while the draft loads.
  const title = String(d.title || d.frontmatter?.title || '').replace(/\s+/g, ' ').trim().slice(0, 140);
  if (title) q.set('title', title);
  return `/workbench/preview/?${q}`;
}

/**
 * The sentence a member pastes to their agent for one row. It names the item by title and repository path, so the agent
 * finds it without guessing, and says what to do for its state: revise a live item, finish a draft.
 */
export function agentPromptFor(item, state) {
  const word = TYPE_WORD[item?.type] || 'item';
  const title = String(item?.title || item?.slug || 'untitled').replace(/"/g, "'");
  const where = item?.path ? ` (${item.path})` : '';
  const key = state?.key || 'live';
  if (key === 'draft') {
    return `On GBTI Network, open my ${word} draft "${title}"${where} and tell me what it still needs before I publish it.`;
  }
  if (key === 'newer') {
    return `On GBTI Network, my ${word} "${title}"${where} is live and has a newer draft waiting. Show me what the draft changes, then help me finish and publish it.`;
  }
  return `On GBTI Network, open my ${word} "${title}"${where} and help me change it. Save the change as a draft first so I can preview it.`;
}

/** The handbook's starter prompts for a member with nothing written yet (design state 3). */
export const STARTER_PROMPTS = Object.freeze([
  'Draft an article on GBTI Network about how I set up my home lab.',
  'List my GitHub project on GBTI Network as a project page, with its icon and screenshots.',
  'Save my code review prompt to GBTI Network as a prompt.',
]);

/**
 * What the view-only WorkBench keeps of the workspace's editor state. Every article, project and prompt editor is
 * closed (they change through the agent), except a superadmin's prepared listing (sow-427): a new one (`prepared` on
 * the blank editor) or a saved one being reopened (`prepare` on the restore). The admin page opens those here, and the
 * editor itself refuses prepared mode to anyone who is not a superadmin.
 */
export function viewOnlyEditorState(editing, restore) {
  return { editing: editing?.prepared ? editing : null, restore: restore?.prepare ? restore : null };
}
