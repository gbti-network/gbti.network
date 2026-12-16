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

test('the setup command, the agent config and the prompt all name the standalone file', async () => {
  const g = await loadGuide();
  assert.equal(g.MCP_DOWNLOAD, `/extension/${MCP_DOWNLOAD_NAME}`, 'the guide and the packager agree on the address');
  for (const [name, text] of [['command', g.claudeCodeAddCommand], ['config', g.agentConfigJson], ['prompt', g.mcpPrompt]]) {
    assert.match(text, /gbti-network-mcp\.mjs/, name);
    assert.doesNotMatch(text, /unzipped|extension package|mcp\/gbti-network-mcp/, `${name} no longer sends the member into a package`);
  }
  assert.ok(g.mcpPrompt.includes(g.MCP_DOWNLOAD_URL), 'the prompt gives the agent the download address');
  assert.match(g.mcpPrompt, /without the Chrome extension/);
});

// 2026-12-15 (owner, chain #5): the WorkBench shows only this prompt, so a member may or may not have saved the file
// already. The agent asks where a saved copy is before it downloads another.
test('the prompt uses the saved file, or downloads it', async () => {
  const { mcpPrompt, MCP_DOWNLOAD_URL } = await loadGuide();
  const step1 = mcpPrompt.split('\n').find((l) => l.startsWith('1. '));
  assert.match(step1, /If I saved it already, ask me which folder it is in/, 'the saved file first');
  assert.ok(step1.indexOf('If not, download it from ' + MCP_DOWNLOAD_URL) > step1.indexOf('If I saved it already'), 'the download only when there is no saved copy');
  assert.match(step1, /Then register it as an MCP server:$/);
  assert.doesNotMatch(mcpPrompt, /[—–]|n't|'re|'ll|'ve/, 'the writing rules');
});

test('the MCP guide offers the agent server download first, and the package line opens the extension page', () => {
  const guide = read('src/pages/workbench/mcp/index.astro');
  const primary = guide.indexOf('href={MCP_DOWNLOAD} download>');
  const pkg = guide.indexOf('href="/extension/" target="_blank" rel="noopener">It also ships in the extension package');
  assert.ok(primary > 0 && pkg > primary, 'the server first, the package line after it');
  assert.doesNotMatch(guide, /extensionZipUrl|gbti-network-extension\.zip/, 'the guide no longer downloads the package zip (owner, 2026-12-15)');
  const wb = read('src/pages/workbench.astro');
  assert.doesNotMatch(wb, /MCP_DOWNLOAD|download>Download|#get-package|Get the package/, 'the handbook offers the prompt alone; the download lives in the guide');
});
