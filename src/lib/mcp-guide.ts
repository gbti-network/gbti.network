// sow-225: the MCP install story, single-sourced for the extension page and the WorkBench guide page. Every
// claim here was performed on 2026-09-09 against the bundled server (extension/mcp/gbti-network-mcp.mjs): it
// answered the initialize handshake as gbti-network 0.1.0 on protocol 2024-11-05 and listed its tools. The
// server ships INSIDE the extension package under mcp/ (extension/package.mjs) and, since 2026-12-15, as its own
// one-file download beside it (MCP_DOWNLOAD). Since 2027-01-01 it also has its own repository (MCP_REPO_URL), which is what
// the guide gives first; there is no npm package.
import fs from 'node:fs';
import path from 'node:path';

/** Where the server sits inside the unzipped extension package. Mirrors extension/package.mjs MCP_FILE. */
export const MCP_FILE_IN_PACKAGE = 'mcp/gbti-network-mcp.mjs';

/** The agent server as its own download (one file, written beside the package by extension/package.mjs). */
export const MCP_DOWNLOAD = '/extension/gbti-network-mcp.mjs';
export const MCP_DOWNLOAD_URL = `https://gbti.network${MCP_DOWNLOAD}`;

/** sow-519: the server's own public repository. Installing from it needs no download and no extension, and `npx` picks up a
 *  new version each time the agent starts the server (both proved against the live repository on 2027-01-01). */
export const MCP_REPO_URL = 'https://github.com/gbti-network/mcp';
// npm 12 refuses to install from Git unless it is allowed (EALLOWGIT), so the flag is not optional. `root` allows this one
// package and not a Git dependency inside it. Run on npm 9, 10, 11 and 12 on 2027-01-01; older versions ignore it.
const NPX_ARGS = ['-y', '--allow-git=root', 'github:gbti-network/mcp'];

/** The one-line registrations. Both were run in a clean setup before they were written here. */
export const claudeCodeAddCommand = `claude mcp add --scope user gbti-network -- npx ${NPX_ARGS.join(' ')}`;
export const codexAddCommand = `codex mcp add gbti-network -- npx ${NPX_ARGS.join(' ')}`;

/** The generic agent config (Claude Desktop, Cursor, and the rest read this shape). */
export const agentConfigJson = JSON.stringify({ mcpServers: { 'gbti-network': { command: 'npx', args: NPX_ARGS } } }, null, 2);

/** For a computer without Git: the one-file download, with the path the member fills in. */
export const fileAddCommand = 'claude mcp add --scope user gbti-network -- node <the-folder-you-saved-it-in>/gbti-network-mcp.mjs';

/** What a member says to a connected agent to sign in. */
export const SIGN_IN_WORDS = 'Sign me in to GBTI Network.';

/** The prompt a member pastes into their agent. A line array so the placeholders read cleanly. */
export const mcpPrompt = [
  'Set up the GBTI Network MCP server so you can edit and publish my GBTI content.',
  '',
  '1. Register the server. It needs Node 20 or newer and Git, and works without the Chrome extension. In Claude Code, run:',
  `     ${claudeCodeAddCommand}`,
  `   For another agent, the command or the settings entry is at ${MCP_REPO_URL}. If Git is missing, download ${MCP_DOWNLOAD_URL} into a folder I will keep, and register it with "node" and its path. Then ask me to start you again, so the server loads.`,
  '',
  '2. Sign me in: call the login tool, give me the GitHub address and the code, and after I approve, call login_confirm. Confirm with whoami.',
  '',
  '3. Show what I can work on with list_my_content. Before writing, call list_fields and list_components so you use real field names and blocks. Send any images in the images argument of add_post, add_product or add_prompt, then save a draft and give me its preview link before publishing.',
  '',
  // sow-323: this used to say publishing was a Curator feature requiring the Curator role. The two paid plans
  // collapsed into one on 2026-09-12, so the rule an agent needs is the membership, plus what happens after it
  // publishes. Editorial review was retired on 2026-10-16: an item is live once its pull request merges and
  // the site rebuilds, so the agent is told to wait for both rather than to wait for an approval.
  'Important: publishing is for members of GBTI Network. Check whoami first: without an active membership the gate declines what you send.',
  'What I publish goes live once the pull request merges and the site rebuilds, which takes about 3 minutes. Check pr_status before you tell me an item is live.',
].join('\n');

export interface ConnectTab { key: string; label: string; text: string; code: string }
/** How to connect an agent, one tab each. The edit window and the setup page both draw these. */
export const connectTabs: ConnectTab[] = [
  { key: 'claude', label: 'Claude Code', text: 'Run this once in a terminal, then start Claude Code again.', code: claudeCodeAddCommand },
  { key: 'codex', label: 'Codex', text: 'Run this once in a terminal, then start Codex again.', code: codexAddCommand },
  { key: 'other', label: 'Another agent', text: 'Add this to the MCP settings file of your agent, then start it again.', code: agentConfigJson },
];
/** The setup page adds this one: the agent does the steps itself. */
export const promptTab: ConnectTab = { key: 'prompt', label: 'Let your agent do it', text: 'Paste this into Claude Code, or any agent that can run commands. It adds the server and signs you in. You approve the sign-in.', code: mcpPrompt };

/**
 * The tool names, read from the server's own definitions at build time so the guide can never list a tool the
 * server does not have. A regex over the source rather than an import, so the site build does not pull the
 * whole client into itself.
 */
export function mcpToolNames(root = process.cwd()): string[] {
  try {
    const src = fs.readFileSync(path.join(root, 'client/src/mcp-tools.mjs'), 'utf8');
    const names = [...src.matchAll(/^\s*name: '([a-z_]+)',/gm)].map((m) => m[1]);
    return [...new Set(names)];
  } catch { return []; }
}

/** The tools grouped for a reader, in the order a first session meets them. Names not in a group land in "More". */
export function mcpToolGroups(names: string[]): { title: string; tools: string[] }[] {
  const groups: [string, string[]][] = [
    ['Sign in', ['login', 'login_confirm', 'whoami', 'logout']],
    ['Before you write', ['list_fields', 'list_vocabulary', 'list_components']], // sow-509: the fields, vocabularies and blocks, read before authoring
    ['Your content', ['list_my_content', 'get_content', 'validate_content', 'publish_content', 'add_post', 'add_prompt', 'add_product', 'preview_link']],
    ['Drafts', ['list_drafts', 'read_draft', 'publish_draft', 'discard_draft']],
    ['Pull requests and contributions', ['list_prs', 'pr_status', 'list_contributions', 'get_contribution', 'review_contribution']],
    ['Discussion and shares', ['list_comments', 'post_comment', 'edit_comment', 'add_share']],
    ['Invitations', ['list_submissions', 'prepare_listing']], // sow-427: superadmin only; the Worker refuses anyone else
    ['Community', ['list_community', 'read_community_entry', 'answer_community_poll', 'post_community', 'react_community_post', 'edit_community_post', 'delete_community_post', 'create_community_entry', 'manage_community_entry', 'set_community_access', 'moderate_community_post', 'tidy_community_answers']], // sow-494
  ];
  const seen = new Set<string>();
  const out = groups.map(([title, list]) => ({ title, tools: list.filter((t) => names.includes(t) && !seen.has(t) && seen.add(t)) })).filter((g) => g.tools.length);
  const rest = names.filter((n) => !seen.has(n));
  if (rest.length) out.push({ title: 'More', tools: rest });
  return out;
}
