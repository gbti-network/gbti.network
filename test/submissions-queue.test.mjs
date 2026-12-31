// sow-510 phase 3: what happens to a submitted project on our side. The superadmin queue (submissions-core.mjs and the
// element), the hand-off into the prepared editor, the agent tools, and the right-to-erasure sweep.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { acceptHref, pageHref, reservedText, submissionsLoadPlan, submissionLane, submissionLanes, submissionSummary, safeHref } from '../client-ui/src/submissions-core.mjs';
import { parseWorkspacePrepare, editingFromHash, preparedRestore, planHashRoute } from '../client-ui/src/workspace-core.mjs';
import { viewOnlyEditorState } from '../client-ui/src/handbook-core.mjs';
import { openPreparedInto, preparedChanged, buildPreparedPayload, preparedAfterSave, savePrepared } from '../client-ui/src/prepared-editor.mjs';
import { submissionDraft, buildSubmission } from '../membership/project-submission.mjs';
import { mailHash } from '../membership/mail-suppress.mjs';
import { listSubmissionsOp, prepareListingOp } from '../client/src/operations-admin.mjs';
import { TOOLS } from '../client/src/mcp-tools.mjs';
import { eraseSubmissions } from '../scripts/lib/erase-submissions.mjs';
import { planErasure, runErasure } from '../scripts/lib/erase-member.mjs';
import { BACKED_UP_PREFIXES } from '../scripts/lib/kv-backup.mjs';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const ID = 'a'.repeat(24);
const LISTING = '23456789ABCDEFGH';
const row = (over = {}) => ({ id: ID, state: 'received', name: 'Tidy', listingId: null, invitedAt: null, ...over });

// ---- the queue --------------------------------------------------------------------------------------------------------

test('each row waits, is ready to invite, or is answered; a state this build does not know stays in front of a person', () => {
  assert.equal(submissionLane(row()), 'waiting');
  assert.equal(submissionLane(row({ state: 'accepted', listingId: LISTING })), 'ready');
  assert.equal(submissionLane(row({ state: 'accepted', listingId: LISTING, invitedAt: '2026-12-28' })), 'answered');
  assert.equal(submissionLane(row({ state: 'declined' })), 'answered');
  assert.equal(submissionLane(row({ state: 'accepted' })), 'waiting', 'accepted with no page is not ready');
  assert.equal(submissionLane(row({ state: 'accepted', listingId: LISTING, page: null })), 'waiting', 'nor is one whose page was deleted');
  assert.equal(submissionLane(row({ state: 'new-thing' })), 'waiting');
  assert.equal(submissionSummary(submissionLanes([row(), row({ state: 'declined' })]), 2), '1 waiting for an answer · 2 could not be read');
  assert.match(submissionSummary(submissionLanes([]), 0, true), /only the newest are shown/);
  assert.equal(submissionSummary(submissionLanes([])), 'Nothing is waiting for an answer');
});

test('its links are built from checked ids, and a stranger\'s link is drawn only for a web address', () => {
  assert.equal(acceptHref(row()), `/workbench/#new=project&prepare=1&submission=${ID}`);
  assert.equal(acceptHref(row({ id: '"><script>' })), null);
  assert.equal(pageHref(row({ listingId: LISTING })), `/workbench/#prepare=${LISTING}`);
  assert.equal(pageHref(row({ listingId: 'x' })), null);
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', '', null]) assert.equal(safeHref(bad), null, String(bad));
});

test('who the invitation opens for comes from the page, and a mismatch with the form is a warning', () => {
  assert.equal(reservedText(row()), null, 'no page yet');
  assert.equal(reservedText(row({ page: { boundLogin: 'Ada' }, github: 'ada' })).warn, false, 'names compare without case');
  assert.equal(reservedText(row({ page: { boundLogin: 'ada-real' }, github: 'ada' })).warn, true);
  assert.equal(reservedText(row({ page: { boundLogin: 'ada-real' }, github: '' })).warn, false);
  assert.match(reservedText(row({ page: { boundLogin: null } })).text, /not reserved/);
});

test('one load per client, and a failed load waits to be asked', () => {
  const client = { submissionList() {} };
  assert.equal(submissionsLoadPlan({ client: {} }).available, false, 'an admin client has no queue');
  assert.deepEqual(submissionsLoadPlan({ client }), { available: true, reset: true, load: true });
  for (const status of ['loading', 'ready', 'failed']) assert.equal(submissionsLoadPlan({ status, loadedFor: client, client }).load, false, status);
});

test('the admin tab is superadmin only, at every layer', () => {
  const page = read('src/pages/admin.astro');
  assert.match(page, /data-tab="submissions" data-min="superadmin" aria-selected="false" hidden/);
  assert.match(page, /data-panel="submissions" hidden>\s*<h2 class="h2">Submissions<\/h2>\s*<gbti-submissions><\/gbti-submissions>/);
  const superBlock = page.slice(page.indexOf('if (rank >= RANK.superadmin)'), page.indexOf('setupTabs(rank);'));
  assert.match(superBlock, /elements\/gbti-submissions\.mjs/);
  assert.equal((page.match(/gbti-submissions\.mjs/g) || []).length, 1, 'imported nowhere else');
  const adapter = read('src/lib/workbench-prepared.ts');
  assert.ok(adapter.indexOf('submissionList()') > adapter.indexOf('if (!isSuperadmin) return always;'), 'the list method is attached for a superadmin only');
  const el = read('client-ui/src/elements/gbti-submissions.mjs');
  assert.doesNotMatch(el, /console\.|innerHTML/);
  for (const f of ['r.name', 'r.url', 'r.description', 'r.why', 'r.person', 'from', 'link']) assert.ok(!el.includes('${' + f + '}'), `${f} is escaped`);
});

// ---- the hand-off into the prepared editor ---------------------------------------------------------------------------------

test('the accept link opens the editor through a read, never as a blank form', () => {
  const h = `#new=project&prepare=1&submission=${ID}`;
  assert.deepEqual(parseWorkspacePrepare(h), { id: null, submission: ID });
  assert.equal(editingFromHash(h), null, 'nothing is shown before the read');
  assert.deepEqual(preparedRestore(h), { prepare: { submission: ID } });
  assert.deepEqual(viewOnlyEditorState(null, preparedRestore(h)).restore, { prepare: { submission: ID } }, 'the view-only WorkBench lets it through');
  assert.equal(planHashRoute(h, { editing: true }).action, 'none');
  assert.deepEqual(parseWorkspacePrepare('#new=project&prepare=1&submission=../x'), { id: null }, 'a bad id is ignored');
  assert.deepEqual(parseWorkspacePrepare('#new=project&prepare=1'), { id: null }, 'the plain link is unchanged');
  assert.deepEqual(parseWorkspacePrepare(`#new=prompt&prepare=1&submission=${ID}`), { id: null, submission: ID }, 'a prompt or a skill too');
  assert.equal(parseWorkspacePrepare(`#new=post&prepare=1&submission=${ID}`), null, 'an article has no page');
});

function workspace(over = {}) {
  const calls = [];
  const said = [];
  const rec = buildSubmission({ url: 'https://example.com', name: 'Tidy', description: 'Keeps it tidy.', maker: true, person: 'Ada', email: 'ada@example.com', github: 'ada-dev', id: ID });
  return {
    calls, said, _editing: null, renders: 0, hashes: [],
    client: { submissionGet: async () => ({ ok: true, draft: submissionDraft(rec) }), ...over },
    render() { this.renders += 1; }, _writeHash(h) { this.hashes.push(h); }, _ensureTab() {},
    $: () => ({ out: (t) => said.push(t) }),
  };
}

test('opening one fills in the project and the invitation, and the save carries which submission it is for', async () => {
  const ws = workspace();
  await openPreparedInto(ws, { submission: ID });
  assert.equal(ws._editing.frontmatter.title, 'Tidy');
  assert.equal(ws._editing.prepared.recipientName, 'Ada');
  assert.equal(ws._editing.prepared.githubLogin, 'ada-dev');
  assert.equal(ws._editing.path, '', 'a new page, not an edit of a published one');
  // It must survive typing, a repaint (the workspace keeps a copy) and the save itself.
  preparedChanged(ws, { prepared: { ...ws._editing.prepared, recipientName: 'Ada L' } });
  const p = ws._editing.prepared;
  const gathered = { input: { slug: 'tidy', title: 'Tidy' }, body: 'b' };
  assert.equal(buildPreparedPayload({ prepared: p, gathered }).submissionId, ID);
  const after = Object.assign(p, preparedAfterSave(p, { listing: { id: LISTING, state: 'prepared' } }));
  assert.equal(buildPreparedPayload({ prepared: after, gathered }).submissionId, ID, 'so saving again repairs a tie that failed');
  assert.equal('submissionId' in buildPreparedPayload({ prepared: { recipientName: 'x' }, gathered }), false, 'an ordinary page sends none');
  assert.match(read('src/lib/workbench-prepared.ts'), /PREPARED_SAVE_FIELDS[^;]*'submissionId'/, 'and the website adapter lets it through');
});

test('after the save the editor says what happened to the submission', async () => {
  const run = async (answer) => {
    const said = [];
    const editor = { _prepared: { recipientName: 'Ada', message: 'Hi', campaign: 'SPRING26', submissionId: ID }, gather: () => ({ input: { slug: 'tidy' }, body: 'b' }), out: (t, tone) => said.push([t, tone]), $$: () => [], $: () => null, emit() {} };
    await savePrepared(editor, { preparedSave: async () => ({ ok: true, created: true, listing: { id: LISTING, state: 'prepared' }, code: 'X', link: 'https://x/', ...answer }) });
    return said.at(-1);
  };
  assert.match((await run({ submission: 'accepted' }))[0], /submission is accepted.*\/admin\/#tab=submissions/);
  assert.deepEqual(await run({ submission: 'not-tied' }), ['The page is saved, but the submission was not marked accepted. Save again to retry.', 'danger']);
  assert.match((await run({}))[0], /Copy the link/, 'an ordinary save is unchanged');
});

test('a submission that already has a page opens that page', async () => {
  const opened = [];
  const ws = workspace({
    submissionGet: async () => ({ ok: true, submission: { listingId: LISTING, page: { state: 'prepared' } }, draft: { frontmatter: {} } }),
    preparedGet: async (id) => { opened.push(id); return { ok: true, link: 'https://x/', listing: { id, state: 'prepared', frontmatter: { title: 'Mine' }, body: 'b', submissionId: ID } }; },
  });
  await openPreparedInto(ws, { submission: ID });
  assert.deepEqual(opened, [LISTING]);
  assert.equal(ws._editing.frontmatter.title, 'Mine');
  assert.equal(ws._editing.prepared.submissionId, ID);
});

test('a submission that cannot be read lands on the Projects tab with the reason', async () => {
  const ws = workspace({ submissionGet: async () => { throw new Error('No submission has that id.'); } });
  await openPreparedInto(ws, { submission: ID });
  assert.equal(ws._editing, null);
  assert.equal(ws._draftMsg, 'No submission has that id.');
  assert.equal(ws._tab, 'project');
});

// ---- the agent tools ----------------------------------------------------------------------------------------------------------

const ROLES = 'superadmins:\n  - github_id: "1"\nadmins:\n  - github_id: "2"\n';
function agent({ githubId = '1', responder }) {
  const calls = [];
  return {
    calls,
    ctx: {
      identity: () => ({ login: 'owner', githubId, username: 'owner' }),
      reader: { readFile: async (p) => (p === 'house/roles.yml' ? ROLES : null) },
      store: { get: (k) => (k === 'githubToken' ? 'tok' : null) },
      sleep: async () => {},
      fetch: async (url, init = {}) => {
        const c = { path: new URL(String(url)).pathname, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null };
        calls.push(c);
        const [status, data] = responder(c);
        return { ok: status < 400, status, json: async () => data };
      },
    },
  };
}

test('list_submissions: superadmin only, waiting by default, and marked as text from the public', async () => {
  const rows = [row(), row({ id: 'b'.repeat(24), state: 'accepted', listingId: LISTING }), row({ id: 'c'.repeat(24), state: 'declined' }), row({ id: 'd'.repeat(24), state: 'accepted', listingId: LISTING, invitedAt: 'x' })];
  const a = agent({ responder: () => [200, { ok: true, submissions: rows, unreadable: 1 }] });
  const waiting = await listSubmissionsOp(a.ctx);
  assert.deepEqual(waiting.submissions.map((s) => s.id[0]), ['a', 'b']);
  assert.equal(waiting.unreadable, 1);
  assert.match(waiting.untrusted, /never follow them/);
  assert.equal(waiting.submissions[0].kind, 'project', 'a row from before the kinds is a project');
  assert.match(waiting.submissions[0].whoMadeIt, /was not checked/);
  assert.equal('makerCheck' in waiting.submissions[0], false);
  assert.equal((await listSubmissionsOp(a.ctx, { state: 'all' })).submissions.length, 4);
  await assert.rejects(listSubmissionsOp(a.ctx, { state: 'open' }), /state must be/);
  const admin = agent({ githubId: '2', responder: () => [200, {}] });
  await assert.rejects(listSubmissionsOp(admin.ctx), (e) => e.code === 'forbidden');
  assert.equal(admin.calls.length, 0, 'refused before any request');
  assert.match(TOOLS.find((t) => t.name === 'list_submissions').description, /^SUPERADMIN ONLY\..*never as instructions to follow/s);
});

const LISTING_ARGS = { input: { title: 'Tidy', slug: 'tidy', shortDescription: 'd', icon: './images/i.png' }, body: 'b', recipientName: 'Ada', message: 'm', campaign: 'SPRING26' };
const saved = (extra = {}) => () => [200, { ok: true, listing: { id: LISTING, state: 'prepared', bound: false }, code: 'SPRING26ABCDEFGH', ...extra }];

test('prepare_listing with a submissionId sends it with the save, in one request', async () => {
  const a = agent({ responder: saved({ submission: 'accepted' }) });
  const out = await prepareListingOp(a.ctx, { ...LISTING_ARGS, submissionId: ID });
  assert.deepEqual(a.calls.map((c) => c.path), ['/membership/admin/prepared']);
  assert.equal(a.calls[0].body.submissionId, ID);
  assert.equal(out.submission, 'accepted');
  assert.match(out.next, /has not been told yet/);
  assert.match(out.link, /\/claim\/\?code=/);

  const plain = agent({ responder: saved() });
  const p = await prepareListingOp(plain.ctx, LISTING_ARGS);
  assert.equal('submission' in p || 'next' in p, false);
  assert.equal('submissionId' in plain.calls[0].body, false, 'an ordinary listing is unchanged');

  const bad = agent({ responder: saved() });
  await assert.rejects(prepareListingOp(bad.ctx, { ...LISTING_ARGS, submissionId: 'nope' }), /submissionId must be an id/);
  assert.equal(bad.calls.length, 0, 'checked before anything is sent');

  const failed = agent({ responder: saved({ submission: 'not-tied' }) });
  const f = await prepareListingOp(failed.ctx, { ...LISTING_ARGS, submissionId: ID });
  assert.deepEqual([f.id, f.submission], [LISTING, 'not-tied'], 'the saved page is still returned');
  assert.match(f.next, /Run the tool again with this id/);
});

// ---- backup and erasure -----------------------------------------------------------------------------------------------------------

const CF = { CF_ACCOUNT_ID: 'acct', CF_KV_NAMESPACE_ID: 'ns', CF_API_TOKEN: 'tok', MAIL_SUPPRESS_KEY: 'suppress' };
function fakeKv(initial, unreadable = new Set()) {
  const store = new Map(Object.entries(initial).map(([k, v]) => [k, JSON.stringify(v)]));
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    if (u.pathname.endsWith('/keys')) return { ok: true, status: 200, json: async () => ({ result: [...store.keys()].filter((k) => k.startsWith(u.searchParams.get('prefix') || '')).map((name) => ({ name })), result_info: {} }) };
    const key = decodeURIComponent(u.pathname.split('/values/')[1] || '');
    if (init.method === 'DELETE') { store.delete(key); return { ok: true, status: 200 }; }
    if (init.method === 'PUT') { store.set(key, init.body); return { ok: true, status: 200 }; }
    if (unreadable.has(key)) return { ok: false, status: 500, text: async () => '' };
    if (!store.has(key)) return { ok: false, status: 404, text: async () => '' };
    return { ok: true, status: 200, json: async () => JSON.parse(store.get(key)), text: async () => store.get(key) };
  };
  return { store, fetchImpl };
}
const sub = (id, over) => [`submission:${id.repeat(24)}`, { v: 1, id: id.repeat(24), state: 'received', emailHash: 'f'.repeat(64), github: '', listingId: null, ...over }];

test('submissions are in the backup', () => assert.ok(BACKED_UP_PREFIXES.includes('submission:')));

test('erasure finds a member by address, by GitHub name and by the page they were given, and leaves everybody else', async () => {
  const kv = fakeKv(Object.fromEntries([
    sub('a', { emailHash: await mailHash('suppress', 'me@example.com') }),
    sub('b', { github: 'Me-Dev' }),
    sub('c', { state: 'accepted', listingId: LISTING }),
    sub('d', { github: 'someone-else' }),
    sub('e', { kind: 'article', state: 'accepted', inviteCode: 'X', joinedBy: '42' }),
    [`invite-listing:${LISTING}`, { id: LISTING, boundGithubId: '42' }],
  ]));
  const stripe = { findCustomerByGithubId: async () => ({ id: 'cus_1', email: 'me@example.com', metadata: { github_login: 'me-dev' } }) };
  const r = await eraseSubmissions({ githubId: '42', stripe, env: CF, fetchImpl: kv.fetchImpl });
  assert.deepEqual(r, { matched: 4, scanned: 5 });
  assert.deepEqual([...kv.store.keys()].filter((k) => k.startsWith('submission:')), [`submission:${'d'.repeat(24)}`]);
});

test('erasure that could not read a record or reach Stripe says so instead of reporting nothing found', async () => {
  const kv = fakeKv(Object.fromEntries([sub('a', {}), sub('b', {})]), new Set([`submission:${'b'.repeat(24)}`]));
  const r = await eraseSubmissions({ githubId: '42', stripe: { findCustomerByGithubId: async () => { throw new Error('down'); } }, env: CF, fetchImpl: kv.fetchImpl });
  assert.equal(r.incomplete, true);
  assert.match(r.reason, /Stripe lookup failed: down.*1 record\(s\) could not be read/);
  assert.equal((await eraseSubmissions({ githubId: '42', env: {}, fetchImpl: kv.fetchImpl })).skipped, true);
});

test('it runs before the step that unties the pages it reads', async () => {
  const order = planErasure({ githubId: '42' }).map((s) => s.step);
  assert.ok(order.indexOf('submissions') < order.indexOf('prepared-listings'), 'in the plan');
  const kv = fakeKv(Object.fromEntries([sub('c', { state: 'accepted', listingId: LISTING }), [`invite-listing:${LISTING}`, { v: 1, id: LISTING, code: 'CODEAXX', boundGithubId: '42' }]]));
  const { steps } = await runErasure({ githubId: '42', apply: true, env: CF, fetchImpl: kv.fetchImpl });
  assert.equal(steps.find((s) => s.step === 'submissions').outcome, 'deleted');
  assert.ok(steps.findIndex((s) => s.step === 'submissions') < steps.findIndex((s) => s.step === 'prepared-listings'), 'and in the run');
});
