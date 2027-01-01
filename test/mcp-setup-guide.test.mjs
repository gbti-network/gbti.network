// The MCP setup guide. Large plain step numbers in a margin column, never a circle, and a way back to the WorkBench above
// the title and at the end (owner, 2026-12-15). sow-519 (owner, 2027-01-01): step 1 is one command per agent, with the
// setup prompt as the last tab and the file download folded under it. Source-level guards over the page and the parts it
// shares with the Edit this page window; the rendered behaviour is checked in a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../src/pages/workbench/mcp/index.astro', import.meta.url), 'utf8');
const connect = fs.readFileSync(new URL('../src/components/ConnectAgent.astro', import.meta.url), 'utf8');
const copyButton = fs.readFileSync(new URL('../src/components/CopyButton.astro', import.meta.url), 'utf8');
const markup = src.slice(src.indexOf('<BaseLayout'), src.indexOf('<script>'));
const style = src.slice(src.indexOf('<style>'), src.indexOf('</style>'));
const between = (from, to) => markup.slice(markup.indexOf(from), markup.indexOf(to, markup.indexOf(from)));

test('the steps are large plain numbers, never circles', () => {
  assert.doesNotMatch(src, /step-num|step-rail/, 'the circled number markup is gone');
  assert.doesNotMatch(style, /border-radius:\s*50%/, 'nothing on the page is drawn as a circle');
  const num = style.match(/\.mcp-num \{([^}]*)\}/)?.[1] || '';
  assert.match(num, /font-size: 120px/, 'an oversized number');
  assert.doesNotMatch(num, /(^|;)\s*(border[a-z-]*|background[a-z-]*|width|height|outline|box-shadow)\s*:/, 'no ring, disc or box around it');
  const nums = [...markup.matchAll(/<span class="mcp-num" aria-hidden="true">(\d)<\/span>/g)].map((m) => m[1]);
  assert.deepEqual(nums, ['1', '2', '3'], 'three steps, the number decorative beside its heading');
  assert.ok(markup.includes('<li class="mcp-step" id="get-package">'), 'the old #get-package address still lands on step 1');
});

test('step 1 gives one command per agent, then the setup prompt, then the file', () => {
  const step = between('id="get-package"', 'id="set-up"');
  assert.ok(step.includes('<ConnectAgent tabs={[...connectTabs, promptTab]} idBase="setup" primary />'), 'the commands come from the guide, the prompt last');
  assert.ok(step.includes('href={MCP_REPO_URL}'), 'the repository is linked');
  const file = between('<details class="mcp-file">', '</details>');
  assert.ok(file.includes('{fileAddCommand}') && file.includes('href={MCP_DOWNLOAD} download'), 'the file route, with its own command');
  assert.ok(between('id="set-up"', 'id="first-change"').includes('<CopyButton text={SIGN_IN_WORDS} />'), 'step 2 is the sentence to sign in with');
  assert.ok(between('id="first-change"', '</ol>').includes('<b>Edit this page</b>'), 'step 3 names the button a page shows');
});

test('the tabs answer the keyboard and the copy button confirms', () => {
  assert.match(connect, /aria-selected=\{i === 0 \? 'true' : 'false'\} tabindex=\{i === 0 \? 0 : -1\}/, 'the first tab is selected and alone in the tab order');
  assert.match(connect, /role="tabpanel"[^>]*hidden=\{i !== 0\}/, 'the other panels start hidden');
  assert.match(connect, /\.ca \[hidden\] \{ display: none !important; \}/, 'a display rule can never override hidden');
  for (const key of ['ArrowRight', 'ArrowLeft', 'Home', 'End']) assert.ok(connect.includes(`'${key}'`), `${key} moves between the tabs`);
  assert.match(connect, /panel\.hidden = !on/, 'one panel at a time, by the hidden attribute');
  assert.match(connect, /<CopyButton text=\{t\.code\}/, 'what is copied is what is shown');
  assert.match(copyButton, /navigator\.clipboard\.writeText\(text\)[\s\S]*?prompt\('Copy this', text\)/, 'a blocked clipboard shows the text to copy by hand');
  assert.match(copyButton, /data-copy-label aria-live="polite"/, 'Copied is announced');
});

test('there is a way back to the WorkBench above the title, in the gate, and at the end', () => {
  const back = [...markup.matchAll(/href="\/workbench\/"[^>]*>(?:<Fragment[^>]*\/>)?Back to the WorkBench/g)].map((m) => m.index);
  assert.equal(back.length, 3);
  assert.ok(back[0] < markup.indexOf('<h1'), 'one above the title, always shown');
  assert.ok(back[1] > markup.indexOf('data-mcp-gate') && back[1] < markup.indexOf('<ol'), 'one in the gate for a reader without a membership');
  assert.ok(back[2] > markup.indexOf('mcp-tools'), 'one at the end, after the tools');
});

test('the gate fails closed and the copy follows the writing rules', () => {
  assert.match(markup, /<div class="mcp-gate" data-mcp-gate>/, 'the gate shows until the member signal says paid');
  assert.equal((markup.match(/data-mcp-steps hidden/g) || []).length, 3, 'the steps, the tools and the end link start hidden');
  const text = markup.replace(/<[^>]+>/g, ' ').replace(/\{[^}]*\}/g, ' ');
  assert.doesNotMatch(text, /[—–]|n't|'re|'ll|'ve|'s /, 'no dashes and no contractions');
});
