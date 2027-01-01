// 2026-12-15 (owner): the agent server is its own download, so setting up an agent never reads as if it needs the
// Chrome extension. The packager writes it beside the zip, the guard proves it is the very file the zip carries
// (as built and as served), and every setup surface points at it rather than at an unzipped package.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import { packageExtension, readZipEntries, MCP_DOWNLOAD_NAME } from '../extension/package.mjs';
import { checkMcpDownload, checkServedCopies } from '../scripts/check-extension.mjs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const SERVER = Buffer.from('#!/usr/bin/env node\nconsole.log("the agent server")\n');

function builtRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-dl-'));
  const ext = path.join(root, 'extension');
  fs.mkdirSync(path.join(ext, 'dist'), { recursive: true });
  fs.mkdirSync(path.join(ext, 'mcp'), { recursive: true });
  fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify({ version: '9.9.9', name: 'T', background: { service_worker: 'dist/background.js' } }));
  fs.writeFileSync(path.join(ext, 'dist', 'background.js'), 'x');
  fs.writeFileSync(path.join(ext, 'mcp', 'gbti-network-mcp.mjs'), SERVER);
  return root;
}

test('the packager writes the agent server beside the zip, byte for byte the copy inside it', () => {
  const root = builtRoot();
  const out = packageExtension({ root });
  const dir = path.join(root, 'public/extension');
  const standalone = fs.readFileSync(path.join(dir, MCP_DOWNLOAD_NAME));
  const inZip = readZipEntries(fs.readFileSync(path.join(dir, 'gbti-network-extension.zip'))).find((e) => e.name === out.mcp);
  assert.ok(inZip, 'the zip still carries the server');
  assert.ok(standalone.equals(SERVER) && Buffer.from(inZip.data).equals(standalone), 'one file, two downloads, same bytes');
  const latest = JSON.parse(fs.readFileSync(path.join(dir, 'latest.json'), 'utf8'));
  assert.equal(latest.mcpDownload, `/extension/${MCP_DOWNLOAD_NAME}`);
  assert.equal(latest.mcp, 'mcp/gbti-network-mcp.mjs', 'the path inside the zip is unchanged');
  assert.deepEqual(checkMcpDownload({ latest, entries: readZipEntries(out.buf), mcpBuf: standalone }), [], 'the guard passes on a real build');
});

test('the guard refuses a missing, stale or unnamed agent server download', () => {
  const root = builtRoot();
  const out = packageExtension({ root, write: false });
  const entries = readZipEntries(out.buf);
  const latest = { mcp: out.mcp, mcpDownload: out.mcpDownload };
  assert.match(checkMcpDownload({ latest, entries, mcpBuf: null }).join(' '), /missing/);
  assert.match(checkMcpDownload({ latest, entries, mcpBuf: Buffer.from('an older build') }).join(' '), /differs from mcp\/gbti-network-mcp\.mjs inside the zip/);
  assert.match(checkMcpDownload({ latest: { mcp: out.mcp }, entries, mcpBuf: SERVER }).join(' '), /mcpDownload/);
  assert.match(checkMcpDownload({ latest, entries: entries.filter((e) => e.name !== out.mcp), mcpBuf: SERVER }).join(' '), /no "mcp\/gbti-network-mcp\.mjs" to compare/);
});

test('the served copy of the agent server must match the checked one', () => {
  const base = { zipBuf: Buffer.from('z'), latestText: '{}', servedZip: Buffer.from('z'), servedLatest: '{}' };
  assert.deepEqual(checkServedCopies({ ...base, mcpBuf: SERVER, servedMcp: Buffer.from(SERVER) }), []);
  assert.match(checkServedCopies({ ...base, mcpBuf: SERVER, servedMcp: null }).join(' '), /serves no agent server download/);
  assert.match(checkServedCopies({ ...base, mcpBuf: SERVER, servedMcp: Buffer.from('stale') }).join(' '), /gbti-network-mcp\.mjs differs/);
});

async function loadGuide() {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'agent-dl-guide-')), 'mcp-guide.mjs');
  esbuild.buildSync({ entryPoints: [new URL('../src/lib/mcp-guide.ts', import.meta.url).pathname], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent' });
  return import(pathToFileURL(out).href);
}

// sow-519 (owner, 2027-01-01): the server installs from its own repository, independent of the extension. Every route a
// member is shown carries the same package, and the one file stays as the way in without Git.
test('every way to connect an agent installs from the repository, and the file stays as the second way', async () => {
  const g = await loadGuide();
  assert.equal(g.MCP_DOWNLOAD, `/extension/${MCP_DOWNLOAD_NAME}`, 'the guide and the packager agree on the address');
  assert.equal(g.claudeCodeAddCommand, 'claude mcp add --scope user gbti-network -- npx -y --allow-git=root github:gbti-network/mcp');
  assert.equal(g.codexAddCommand, 'codex mcp add gbti-network -- npx -y --allow-git=root github:gbti-network/mcp');
  assert.deepEqual(JSON.parse(g.agentConfigJson), { mcpServers: { 'gbti-network': { command: 'npx', args: ['-y', '--allow-git=root', 'github:gbti-network/mcp'] } } });
  // npm 12 stops a Git install without the flag (EALLOWGIT), and the live command failed there for an afternoon.
  for (const t of [...g.connectTabs, g.promptTab]) assert.match(t.code, /--allow-git=root/, `${t.label} works on npm 12`);
  const live = read('members/gbtilabs/prompts/install-gbti-network-claude-code/index.md');
  assert.ok(live.includes(g.claudeCodeAddCommand), 'the published install prompt gives the same command');
  assert.deepEqual(g.connectTabs.map((t) => [t.label, t.code]), [['Claude Code', g.claudeCodeAddCommand], ['Codex', g.codexAddCommand], ['Another agent', g.agentConfigJson]]);
  assert.match(g.fileAddCommand, /-- node <[^>]+>\/gbti-network-mcp\.mjs$/, 'the file route names the file and a path to fill in');
  for (const t of [...g.connectTabs, g.promptTab]) {
    assert.doesNotMatch(t.code, /npm install|npx (-y )?gbti-network/, `${t.label}: there is no npm package, and anybody could register the name`);
    assert.doesNotMatch(t.text, /[—–]|n't|'re|'ll|'ve/, `${t.label}: the writing rules`);
  }
});

test('the setup prompt registers from the repository first, and falls back to the file', async () => {
  const { mcpPrompt, MCP_DOWNLOAD_URL, MCP_REPO_URL, claudeCodeAddCommand } = await loadGuide();
  assert.ok(mcpPrompt.indexOf(claudeCodeAddCommand) > 0 && mcpPrompt.indexOf(MCP_DOWNLOAD_URL) > mcpPrompt.indexOf(claudeCodeAddCommand), 'the command, then the file');
  assert.ok(mcpPrompt.includes(MCP_REPO_URL), 'other agents are sent to the repository');
  assert.match(mcpPrompt, /If Git is missing, download/);
  assert.match(mcpPrompt, /without the Chrome extension/);
  assert.doesNotMatch(mcpPrompt, /[—–]|n't|'re|'ll|'ve/, 'the writing rules');
});

test('the MCP guide offers the agent server download, and the package line opens the extension page', () => {
  const guide = read('src/pages/workbench/mcp/index.astro');
  const primary = guide.indexOf('href={MCP_DOWNLOAD} download>');
  const pkg = guide.indexOf('href="/extension/" target="_blank" rel="noopener">It also ships in the extension package');
  assert.ok(primary > 0 && pkg > primary, 'the server first, the package line after it');
  assert.doesNotMatch(guide, /extensionZipUrl|gbti-network-extension\.zip/, 'the guide no longer downloads the package zip (owner, 2026-12-15)');
  const wb = read('src/pages/workbench.astro');
  assert.doesNotMatch(wb, /MCP_DOWNLOAD|download>Download|#get-package|Get the package/, 'the handbook offers the prompt alone; the download lives in the guide');
});
