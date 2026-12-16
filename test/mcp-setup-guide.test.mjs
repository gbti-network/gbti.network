// 2026-12-15 (owner, chain #5): the MCP setup guide as picked in the design round "MCP setup guide, round 1",
// option A. Large plain step numbers in a margin column, never a circle; step 2 shows the setup prompt first and
// the manual install on a second tab; a way back to the WorkBench above the title and at the end. Source-level
// guards over the page; the rendered behaviour (tabs by click and keyboard, Copy, new tabs) is checked in a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../src/pages/workbench/mcp/index.astro', import.meta.url), 'utf8');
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
  assert.deepEqual(nums, ['1', '2'], 'two steps, the number decorative beside its heading');
  assert.ok(markup.includes('<li class="mcp-step" id="get-package">'), 'the old #get-package address still lands on step 1');
});

test('step 2 shows the setup prompt first, with the manual install on a second tab', () => {
  const tabs = [...markup.matchAll(/<button type="button" class="mcp-tab" role="tab"[^>]*>([^<]+)<\/button>/g)];
  assert.deepEqual(tabs.map((m) => m[1]), ['Copy the setup prompt', 'Install by hand']);
  assert.match(tabs[0][0], /aria-selected="true" tabindex="0"/, 'the prompt tab is selected and in the tab order');
  assert.match(tabs[1][0], /aria-selected="false" tabindex="-1"/, 'the manual tab is not shown first');
  assert.match(markup, /id="panel-prompt" aria-labelledby="tab-prompt" tabindex="0">/, 'the prompt panel is visible');
  assert.match(markup, /id="panel-manual" aria-labelledby="tab-manual" tabindex="0" hidden>/, 'the manual panel starts hidden');
  assert.match(style, /\.mcp-wrap \[hidden\] \{ display: none !important; \}/, 'a display rule can never override hidden');
  const prompt = between('id="panel-prompt"', 'id="panel-manual"');
  assert.ok(prompt.includes('<code>{mcpPrompt}</code>') && prompt.includes('data-copy-text={mcpPrompt}'), 'the prompt, shown and copied from one source');
  const manual = between('id="panel-manual"', '</li>');
  for (const want of ['{claudeCodeAddCommand}', '{agentConfigJson}', '>login<', '>login_confirm<', '>whoami<']) assert.ok(manual.includes(want), `the manual tab has ${want}`);
  assert.doesNotMatch(markup, /<h3>Sign in through the agent|Or paste this prompt/, 'the old steps 3 and 4 folded into the tabs');
});

test('the tabs answer the keyboard and the copy button confirms', () => {
  const script = src.slice(src.indexOf('<script>'), src.indexOf('</script>'));
  for (const key of ['ArrowRight', 'ArrowLeft', 'Home', 'End']) assert.ok(script.includes(`'${key}'`), `${key} moves between the tabs`);
  assert.match(script, /panel\.hidden = !on/, 'one panel at a time, by the hidden attribute');
  assert.match(script, /navigator\.clipboard\.writeText\(text\)[\s\S]*?prompt\('Copy this', text\)/, 'a blocked clipboard shows the text to copy by hand');
  assert.ok(markup.includes('data-copy-done hidden>') && markup.includes('data-copy-hint hidden>Paste it into your agent.'), 'Copied and the paste hint wait until a copy');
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
