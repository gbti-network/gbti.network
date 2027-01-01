// sow-510 phase 3b: a skill (and a prompt) as a prepared page, from the save through the claim to its published address.
// The claim commits SKILL.md beside index.md. A skill published without it, or for a tool the site does not know, is
// unpublished by the content check minutes later, so everything that could cause that is refused at the SAVE.
// The five cases OnboardingMaster asked for in its review (2026-12-31) are marked (O1) to (O5); O5 is in
// submission-article.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import yaml from 'js-yaml';

import { membershipPreparedGet, membershipPreparedPost } from '../workers/signup/membership-prepared-admin.mjs';
import { membershipClaimPost, membershipClaimStatus } from '../workers/signup/membership-claim.mjs';
import { finalizeIfMerged } from '../workers/signup/prepared-claim-finalize.mjs';
import { inviteListingRead } from '../workers/signup/prepared-claim-read.mjs';
import { buildClaimFiles } from '../membership/prepared-claim-files.mjs';
import { PREPARABLE_TYPES, TYPE_FOLDERS, listingKey, listingNoun, validatePreparedDraft } from '../membership/prepared-listings.mjs';
import { listingClaimedNotice, listingClaimedRecord } from '../membership/prepared-notify.mjs';
import { ITEM_ROUTES, welcomeMail, welcomeRecordFromListing } from '../membership/welcome-mail.mjs';
import { preparedEditingFrom, buildPreparedPayload, canOfferPrepare, openSubmissionInto } from '../client-ui/src/prepared-editor.mjs';
import { preparedActions, preparedProjectHref, preparedRowMeta } from '../client-ui/src/prepared-listings-core.mjs';
import { prepareListingOp } from '../client/src/operations-admin.mjs';
import { livePath, publishedView } from '../src/lib/claim-live-core.mjs'; // sow-518
import { NOW, CLAIMANT, LISTING_ID, CODE, TAXONOMY, LICENSES, as, claimDeps, env, fakeKv, getReq, ghFake, postReq, pull, seed } from './prepared-claim-fixtures.mjs';

const AI_TOOLS = yaml.load(readFileSync(new URL('../house/ai-tools.yml', import.meta.url), 'utf8'));
const FILE = '---\nname: changelog\ndescription: Writes a changelog.\n---\n\n# Changelog\n';
const SKILL = (over = {}, fm = {}) => ({
  type: 'prompt', slug: 'changelog', body: 'It adds one command.', skillFile: FILE,
  frontmatter: { title: 'Changelog', kind: 'skill', shortDescription: 'Writes a changelog.', targets: ['Claude Code'], categories: ['ai'], ...fm }, ...over,
});
const issues = (d) => validatePreparedDraft(d).issues ?? [];
const loadHouse = async (_f, _t, _u, path) => ({ ok: true, parsed: path.endsWith('taxonomy.yml') ? TAXONOMY : path.endsWith('ai-tools.yml') ? AI_TOOLS : LICENSES });
let call = 0;
const deps = (over = {}) => ({
  authorize: async () => ({ ok: true, githubId: '2002207', role: 'superadmin', mirror: { roles: { superadmins: [{ github_id: '2002207', login: 'atwellpub' }] } } }),
  now: NOW, randomBytes: (n) => { call += 1; return Uint8Array.from({ length: n }, (_, i) => (call * 11 + i * 7) % 240); }, loadHouse, getToken: async () => 't', siteBase: 'https://gbti.network',
  lookupUser: async () => ({ ok: false, status: 404 }), readTree: async () => ({ content: [], shares: [] }), ...over,
});
const store = () => fakeKv({ 'coupons:config': JSON.stringify({ generatedAt: NOW.toISOString(), coupons: [{ code: 'CODEABLEYEAR', active: true, tier: 'member' }] }) });
const save = (kv, body, over) => membershipPreparedPost(new Request('https://x/', { method: 'POST', body: JSON.stringify({ op: 'save', ...(body.id ? {} : { campaign: 'CODEABLEYEAR', recipientName: 'Sam', message: 'Hello.' }), ...body }) }), { SIGNUP_KV: kv }, deps(over));
const stored = (kv, id) => kv.json(listingKey(id));

// ---- what may be saved ------------------------------------------------------------------------------------------

test('(O3) a skill without a usable file, or with one too large, is refused at the save and nothing is written', async () => {
  assert.deepEqual(issues(SKILL()), []);
  for (const [why, over, says] of [
    ['missing', { skillFile: undefined }, /needs its skill file/], ['empty', { skillFile: ' \n' }, /needs its skill file/],
    ['no name', { skillFile: '# Just text' }, /needs a name: line/], ['not text', { skillFile: { a: 1 } }, /must be text/],
    ['members section', { skillFile: `${FILE}<!-- members-only -->x` }, /members-only section/],
  ]) {
    const kv = store();
    const r = await save(kv, { draft: SKILL(over) });
    assert.equal(r.status, 400, why);
    assert.match(r.body.message, says, why);
    assert.deepEqual([...kv.store.keys()], ['coupons:config'], why);
  }
  const kv = store();
  const big = await save(kv, { draft: SKILL({ skillFile: FILE + 'x'.repeat(100_001) }) });
  assert.deepEqual([big.status, big.body.error], [413, 'too_large']);
  assert.deepEqual([...kv.store.keys()], ['coupons:config']);
});

test('only a skill carries a file, and a skill says what it is made for', () => {
  assert.match(issues(SKILL({}, { kind: 'prompt' })).join(' '), /Only a skill carries a skill file/);
  assert.match(issues({ type: 'project', slug: 'x', frontmatter: { title: 'X' }, skillFile: FILE }).join(' '), /Only a skill carries/);
  assert.match(issues(SKILL({}, { targets: [] })).join(' '), /must name the tools it is made for/);
  assert.deepEqual(issues(SKILL({ skillFile: undefined }, { kind: undefined, targets: ['Claude'] })), [], 'no kind is a prompt, as the schema reads it');
});

test('a tool the site does not know is refused at the save, with the spelling that works; one saved before is untouched', async () => {
  const kv = store();
  const r = await save(kv, { draft: SKILL({}, { targets: ['claude code'] }) });
  assert.equal(r.status, 400);
  assert.match(r.body.message, /write "Claude Code"/);
  assert.match((await save(kv, { draft: SKILL({}, { targets: ['claude-code'] }) })).body.message, /house\/ai-tools\.yml/, 'the key is not the name');
  const down = await save(kv, { draft: SKILL() }, { loadHouse: async (_f, _t, _u, p) => (p.endsWith('ai-tools.yml') ? { ok: false } : { ok: true, parsed: TAXONOMY }) });
  assert.equal(down.status, 503, 'a list that cannot be read is asked for again, never waved through');
  const labels = await save(store(), { draft: SKILL({ skillFile: undefined }, { kind: 'prompt', targets: ['Nano Banana', 'DALL-E'] }) });
  assert.equal(labels.status, 200, 'the names on the one prompt prepared so far');
});

// ---- edits ------------------------------------------------------------------------------------------------------

test('(O2) an edit that leaves the page alone keeps its type, its kind, its tools and its file', async () => {
  const kv = store();
  const made = (await save(kv, { draft: SKILL() })).body.listing;
  assert.equal(made.kind, 'skill');
  const before = stored(kv, made.id);
  assert.equal(before.skillFile, FILE);
  for (const body of [{ id: made.id }, { id: made.id, message: 'A better greeting.' }]) {
    assert.equal((await save(kv, body)).status, 200);
    const { type, frontmatter, skillFile } = stored(kv, made.id);
    assert.deepEqual({ type, frontmatter, skillFile }, { type: before.type, frontmatter: before.frontmatter, skillFile: FILE });
  }
  // The page edited without sending the file again: a client from before skills, or an agent that left it out.
  const r = await save(kv, { id: made.id, draft: SKILL({ skillFile: undefined }, { title: 'Changelog 2' }) });
  assert.equal(r.status, 200);
  assert.deepEqual([stored(kv, made.id).title, stored(kv, made.id).skillFile], ['Changelog 2', FILE]);
  assert.equal((await save(kv, { id: made.id, draft: SKILL({ skillFile: '' }) })).status, 400, 'sent empty is not the same as left out');
  assert.equal((await save(kv, { id: made.id, draft: SKILL({ skillFile: undefined }, { kind: 'prompt' }) })).status, 200);
  assert.equal('skillFile' in stored(kv, made.id), false, 'a page that stops being a skill does not keep a file nothing would show');
});

test('(O2) an edit that forgets to say it is a skill is refused, and nothing is lost', async () => {
  const kv = store();
  const made = (await save(kv, { draft: SKILL() })).body.listing;
  const before = kv.store.get(listingKey(made.id));
  for (const kind of [undefined, '', null]) {
    const r = await save(kv, { id: made.id, draft: SKILL({ skillFile: undefined }, { kind }) });
    assert.deepEqual([r.status, r.body.error], [400, 'kind_missing'], String(kind));
    assert.match(r.body.message, /kind: "skill"/);
  }
  assert.equal(kv.store.get(listingKey(made.id)), before);
  const p = (await save(kv, { draft: SKILL({ slug: 'plain', skillFile: undefined }, { kind: undefined }) })).body.listing;
  assert.equal((await save(kv, { id: p.id, draft: SKILL({ slug: 'plain', skillFile: undefined }, { kind: undefined, title: 'T' }) })).status, 200, 'a prompt never had to say so');
});

test('(O4) a page cannot change between a project and a prompt, in either direction', async () => {
  const kv = store();
  const made = (await save(kv, { draft: SKILL() })).body.listing;
  const before = kv.store.get(listingKey(made.id));
  const r = await save(kv, { id: made.id, draft: { type: 'project', slug: 'changelog', frontmatter: { title: 'X', shortDescription: 'x', icon: 'https://x.com/i.png', featuredImage: 'https://x.com/c.png' }, body: '' } });
  assert.equal(r.status, 400);
  assert.equal(kv.store.get(listingKey(made.id)), before);
  const p = seed();
  const up = await save(p.kv, { id: LISTING_ID, draft: SKILL() });
  assert.deepEqual([up.status, up.body.error], [400, 'type_change']);
});

test('(O1) a project page saved before this release opens, edits and claims as it did', async () => {
  const { kv, listing } = seed();
  assert.equal('skillFile' in listing || 'kind' in listing, false, 'the stored shape of the seventeen waiting now');
  const got = (await membershipPreparedGet(new Request(`https://x/?id=${LISTING_ID}`), { SIGNUP_KV: kv }, deps())).body;
  assert.equal('skillFile' in got.listing, false);
  assert.equal(preparedEditingFrom(got).type, 'project');
  assert.equal((await save(kv, { id: LISTING_ID, message: 'A new line.' })).status, 200);
  const read = (await inviteListingRead(new Request(`https://x/?code=${CODE}`), { SIGNUP_KV: kv }, { kv, now: NOW, limiter: async () => ({ allowed: true }) })).body.listing;
  assert.equal('skillFile' in read, false);
  const rec = [];
  const r = await membershipClaimPost(postReq({ code: CODE, note: 'Mine.' }), env(), claimDeps({ kv, fetchImpl: ghFake(rec) }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(rec.filter((c) => c.method === 'PUT').some((c) => /SKILL/.test(c.url)), false);
});

// ---- the claim --------------------------------------------------------------------------------------------------

const seedSkill = (over = {}) => {
  const { draft } = validatePreparedDraft(SKILL());
  return seed({ images: false, listingOver: { type: 'prompt', slug: 'changelog', title: 'Changelog', frontmatter: draft.frontmatter, body: draft.body, images: [], skillFile: FILE, ...over } });
};
/** ghFake with the tool list on main, which a prompt's claim reads. */
const gh = (rec, opts) => {
  const base = ghFake(rec, opts);
  return async (url, init) => (/ai-tools\.yml\?ref=main$/.test(String(url)) ? { ok: true, status: 200, json: async () => ({ content: Buffer.from(yaml.dump(AI_TOOLS)).toString('base64') }) } : base(url, init));
};

test('claiming a skill commits its page and its file together, and its file is the one that was approved', async () => {
  const { kv } = seedSkill();
  const rec = [];
  const r = await membershipClaimPost(postReq({ code: CODE, note: 'I wrote this to stop writing changelogs.', skillFile: 'EVIL', type: 'project' }), env(), claimDeps({ kv, fetchImpl: gh(rec) }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const put = (re) => rec.find((c) => c.method === 'PUT' && re.test(decodeURIComponent(c.url)));
  const text = (c) => Buffer.from(c.body.content, 'base64').toString('utf8');
  assert.equal(text(put(/members\/sam\/prompts\/changelog\/SKILL\.md$/)), FILE);
  assert.match(text(put(/members\/sam\/prompts\/changelog\/index\.md$/)), /^kind: skill$/m);
  assert.match(text(put(/comments\/intro-changelog\.md$/)), /targetType: prompt/);
  assert.equal(rec.filter((c) => /\/pulls$/.test(c.url)).length, 1);
});

test('a skill record edited by hand into something unusable is refused at the claim, not published', () => {
  for (const over of [{ skillFile: undefined }, { skillFile: '# no name' }]) {
    const b = buildClaimFiles({ listing: { ...SKILL(), images: [], ...over }, folder: 'sam', note: 'n' });
    assert.deepEqual([b.ok, b.error], [false, 'invalid']);
  }
});

test('a claimed skill is linked at /prompts/ everywhere, by name, and its file does not outlive the claim', async () => {
  const { kv, listing } = seedSkill({ claimPendingBy: CLAIMANT, claimPendingAt: NOW.toISOString(), claimPendingFolder: 'sam', claimPendingLogin: 'Sam-Dev', prNumber: 77 });
  const pulls = new Map([[77, pull(77, { state: 'closed', merged: true, branch: `hosted/${CLAIMANT}/prompt-changelog` })]]);
  const f = await finalizeIfMerged(env(), { listing, invite: kv.json(`invite:${CODE}`) }, { kv, fetchImpl: ghFake([], { pulls }), getToken: async () => 't', now: NOW });
  const URL_ = 'https://gbti.network/prompts/changelog/';
  assert.deepEqual([f.state, f.projectUrl], ['claimed', URL_]);
  const kept = stored(kv, LISTING_ID);
  assert.deepEqual([kept.claimedPath, 'skillFile' in kept, kept.kind, listingNoun(kept)], ['members/sam/prompts/changelog/index.md', false, 'skill', 'skill']);
  assert.match(listingClaimedNotice(f.notify).text, /Skill page:\s+https:\/\/gbti\.network\/prompts\/changelog\//);
  assert.match(listingClaimedNotice(listingClaimedRecord({ ...kept, type: 'project', kind: undefined })).text, /Project page:\s+https:\/\/gbti\.network\/projects\/changelog\//);
  const st = await membershipClaimStatus(getReq(), env(), claimDeps({ kv, fetchImpl: ghFake([]), resolve: as(CLAIMANT) }));
  assert.equal(st.body.projectUrl, URL_, 'and the claim page shows the same address after a reload');
  // sow-518: the page asks this address and calls the thing a skill, from Publish until it opens.
  assert.deepEqual([livePath(URL_), publishedView({ noun: 'skill' }).title], ['/prompts/changelog/', 'Your skill is on its way']);
  const row = { id: LISTING_ID, state: 'claimed', slug: 'changelog', type: 'prompt', kind: 'skill' };
  assert.equal(preparedProjectHref(row), URL_);
  assert.ok(preparedActions(row).includes('view'));
  assert.equal(preparedRowMeta(row)[0], 'Skill');
});

test('the welcome email calls a skill a skill, and every preparable type has an address in all three places', () => {
  const rec = welcomeRecordFromListing({ ...SKILL(), recipientName: 'Sam', claimPendingFolder: 'sam' }, { githubId: CLAIMANT });
  assert.equal(rec.item.noun, 'skill');
  assert.match(welcomeMail(rec).subject, /^Your skill is live/);
  assert.deepEqual(Object.keys(TYPE_FOLDERS).sort(), [...PREPARABLE_TYPES].sort());
  assert.deepEqual({ ...TYPE_FOLDERS }, { ...ITEM_ROUTES });
});

// ---- the editor and the agent tool ------------------------------------------------------------------------------

test('the editor opens a prepared skill with its file, and saves it as what it is', () => {
  const e = preparedEditingFrom({ listing: { id: LISTING_ID, state: 'prepared', type: 'prompt', frontmatter: SKILL().frontmatter, body: 'b', skillFile: FILE }, link: 'x' });
  assert.deepEqual([e.type, e.skillFile], ['prompt', FILE]);
  const p = buildPreparedPayload({ prepared: e.prepared, gathered: { type: 'prompt', input: { slug: 'changelog', kind: 'skill' }, body: 'b', skillFile: FILE } });
  assert.deepEqual([p.draft.type, p.draft.skillFile, p.stagedItem], ['prompt', FILE, 'prompt:changelog']);
  assert.equal('skillFile' in buildPreparedPayload({ prepared: {}, gathered: { type: 'project', input: { slug: 'x' }, body: '' } }).draft, false);
  const can = (type) => canOfferPrepare({ role: 'superadmin', type, client: { preparedSave() {} } });
  assert.deepEqual([can('project'), can('prompt'), can('post')], [true, true, false]);
});

test('an article submission never opens the page editor, whatever link was followed', async () => {
  const ws = { client: { submissionGet: async () => ({ submission: { kind: 'article' }, draft: { frontmatter: { title: 'x' } } }) }, render() {} };
  await openSubmissionInto(ws, 'a'.repeat(24));
  assert.equal(ws._editing, null);
  assert.match(ws._draftMsg, /has no page to prepare/);
});

test('prepare_listing sends a skill\'s file, refuses one without it before any request, and gives a prompt no project header', async () => {
  const calls = [];
  const ctx = {
    store: { get: (k) => (k === 'githubToken' ? 'tok' : null) }, identity: () => ({ login: 'atwellpub', githubId: '2002207', username: 'hudson' }),
    reader: { readFile: async () => yaml.dump({ superadmins: [{ github_id: '2002207', login: 'atwellpub' }] }) },
    fetch: async (url, init) => { calls.push(JSON.parse(init?.body || 'null')); return { ok: true, status: 200, json: async () => ({ ok: true, listing: { id: LISTING_ID, state: 'prepared', bound: false }, code: CODE }) }; },
  };
  const args = { type: 'prompt', input: { ...SKILL().frontmatter, slug: 'changelog' }, recipientName: 'Sam', message: 'm', campaign: 'X' };
  await assert.rejects(prepareListingOp(ctx, args), /needs its skill file/);
  await assert.rejects(prepareListingOp(ctx, { ...args, type: 'project', skillFile: FILE }), /skillFile is for a skill/);
  assert.equal(calls.length, 0);
  await prepareListingOp(ctx, { ...args, skillFile: FILE });
  const sent = calls.at(-1).draft;
  assert.equal(sent.skillFile, FILE);
  assert.equal('bannerPreset' in sent.frontmatter, false, 'a prompt has no header field, and the save would refuse it');
  assert.deepEqual(issues(sent), []);
});
