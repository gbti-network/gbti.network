// sow-511: the conditions an article, project or prompt must meet before its author can accept it, the version an
// acceptance records, and the comparison that decides whether a publish IS the accepted draft. One module, imported by
// the agent tools and the signup Worker, so both judge a draft by the same rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  publishConditions, conditionsMet, draftVersion, repoVersion, matchesAcceptedDraft, proseOnly, isReviewedType, reviewType,
} from '../client/src/publish-conditions.mjs';
import { buildContentFile, serializeContentFile, parseContentFile } from '../client/src/content-ops.mjs';
import { png } from './lib/png.mjs';

const POST = Object.freeze({
  title: 'Only a Bowl of Rice', slug: 'only-a-bowl-of-rice', excerpt: 'A retold parable about two young men and their work.',
  categories: ['entertainment'], tags: ['fiction'], coverImage: './images/cover.png',
});
const BODY = 'The story begins.\n\n![Two roads](./images/two-roads.png)\n\nIt ends.';
const STAGED = [{ name: 'cover.png', bytes: png(1600, 900) }, { name: 'two-roads.png', bytes: png(1600, 900) }];
const byId = (cs) => Object.fromEntries(cs.map((c) => [c.id, c]));

test('a complete article meets every condition, and the house rules are not applied to a member', () => {
  const cs = publishConditions({ type: 'post', frontmatter: POST, body: BODY, folder: 'alice', stagedImages: STAGED });
  assert.deepEqual(cs.map((c) => c.id), ['valid', 'images', 'basics']);
  assert.ok(conditionsMet(cs), JSON.stringify(cs));
});

test('valid: a field the schema refuses, or a broken component block, fails it and says which', () => {
  const bad = publishConditions({ type: 'post', frontmatter: { ...POST, slug: 'Not A Slug' }, body: BODY, folder: 'alice', stagedImages: STAGED });
  assert.equal(byId(bad).valid.ok, false);
  assert.match(byId(bad).valid.detail, /slug/i);
  const block = publishConditions({ type: 'post', frontmatter: POST, body: `${BODY}\n\n\`\`\`callout\nNever closed.`, folder: 'alice', stagedImages: STAGED });
  assert.equal(byId(block).valid.ok, false, 'a callout block that is never closed is a broken block');
  assert.match(byId(block).valid.detail, /callout/);
});

test('images: an image the item refers to must be attached here or already on the site', () => {
  const missing = publishConditions({ type: 'post', frontmatter: POST, body: BODY, folder: 'alice', stagedImages: STAGED.slice(0, 1), siteImages: new Set() });
  assert.equal(byId(missing).images.ok, false);
  assert.match(byId(missing).images.detail, /two-roads\.png is not attached/);
  const onSite = publishConditions({ type: 'post', frontmatter: POST, body: BODY, folder: 'alice', stagedImages: STAGED.slice(0, 1), siteImages: new Set(['two-roads.png']) });
  assert.equal(byId(onSite).images.ok, true, 'an image already on the site counts');
  const unknown = publishConditions({ type: 'post', frontmatter: POST, body: BODY, folder: 'alice', stagedImages: STAGED.slice(0, 1), siteImages: null });
  assert.equal(byId(unknown).images.ok, false, 'a site listing that could not be read fails closed');
  const noDots = publishConditions({ type: 'post', frontmatter: { ...POST, coverImage: 'images/cover.png' }, body: 'x', folder: 'alice', stagedImages: [], siteImages: new Set() });
  assert.match(byId(noDots).images.detail, /cover\.png is not attached/, 'a field written without ./ is still checked');
});

test('images: an attached image that breaks a publishing rule fails (a featured image too small for the build)', () => {
  const project = { title: 'Tool', slug: 'tool', shortDescription: 'A tool.', categories: ['devops'], icon: './images/icon.png', featuredImage: './images/feature.png' };
  const small = publishConditions({ type: 'project', frontmatter: project, body: 'About it.', folder: 'alice', stagedImages: [{ name: 'icon.png', bytes: png(256, 256) }, { name: 'feature.png', bytes: png(160, 100) }] });
  assert.equal(byId(small).images.ok, false, JSON.stringify(byId(small).images));
  assert.match(byId(small).images.detail, /feature\.png is 160x100/);
  const fine = publishConditions({ type: 'project', frontmatter: project, body: 'About it.', folder: 'alice', stagedImages: [{ name: 'icon.png', bytes: png(300, 100) }, { name: 'feature.png', bytes: png(1600, 1000) }] });
  assert.equal(byId(fine).images.ok, true, 'a shape off the recommended ratio is a warning, as at publish, not a refusal');
  const misnamed = publishConditions({ type: 'post', frontmatter: POST, body: BODY, folder: 'alice', stagedImages: [{ name: 'cover.png', bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xc0, 0, 17, 8, 0, 10, 0, 10, 3, 1, 34, 0, 2, 17, 1, 3, 17, 1]) }, STAGED[1]] });
  assert.equal(byId(misnamed).images.ok, false, 'a jpeg named .png fails');
});

test('basics: every type needs a summary, a category and a picture, named in its own words', () => {
  const post = byId(publishConditions({ type: 'post', frontmatter: { title: 'T', slug: 't' }, body: 'x', folder: 'alice', siteImages: new Set() })).basics;
  assert.equal(post.ok, false);
  assert.equal(post.detail, 'Add an excerpt, a category, a cover image.');
  const prompt = byId(publishConditions({ type: 'prompt', frontmatter: { title: 'P', slug: 'p', shortDescription: 'One line.' }, body: 'x', folder: 'alice', siteImages: new Set() })).basics;
  assert.equal(prompt.detail, 'Add a category, an image.', 'a prompt now needs an image');
  const project = byId(publishConditions({ type: 'product', frontmatter: { title: 'P', slug: 'p', categories: ['devops'], featuredImage: './images/f.png' }, body: 'x', folder: 'alice', siteImages: new Set(['f.png']) })).basics;
  assert.equal(project.detail, 'Add a short description.', 'product is the old name of a project and gets the same rule');
});

test('house writing: the network\'s own content refuses long dashes and curly quotes, outside code only', () => {
  const clean = publishConditions({ type: 'post', frontmatter: POST, body: `${BODY}\n\nInline \`a — b\` and\n\n\`\`\`js\nconst s = '“quoted”';\n\`\`\``, folder: 'gbtilabs', stagedImages: STAGED });
  assert.ok(byId(clean)['house-writing'], 'the network\'s own content is held to the house writing rules');
  assert.equal(byId(clean)['house-writing'].ok, true, 'code is exempt');
  const dash = byId(publishConditions({ type: 'post', frontmatter: POST, body: `${BODY}\n\nA pause – then more.`, folder: 'gbtilabs', stagedImages: STAGED }))['house-writing'];
  assert.equal(dash.ok, false);
  assert.match(dash.detail, /long dash/);
  const quote = byId(publishConditions({ type: 'post', frontmatter: { ...POST, excerpt: 'He said “yes”.' }, body: BODY, folder: 'gbtilabs', stagedImages: STAGED }))['house-writing'];
  assert.match(quote.detail, /curly quotes/, 'the excerpt is checked too');
  const note = byId(publishConditions({ type: 'post', frontmatter: POST, body: BODY, authorNote: 'It’s mine.', folder: 'gbtilabs', stagedImages: STAGED }))['house-writing'];
  assert.equal(note.ok, false, 'the author note is checked too');
  assert.equal(proseOnly('a `b — c` d'), 'a   d');
});

test('the draft version changes with the body, any field, the note, an image or a pending rename, and holds otherwise', async () => {
  const base = { type: 'post', slug: 's', frontmatter: { title: 'T', tags: ['a', 'b'] }, body: 'x', authorNote: 'n', images: [{ name: 'a.png', sha: '1' }, { name: 'b.png', sha: '2' }] };
  const v = await draftVersion(base);
  assert.match(v, /^[0-9a-f]{16}$/);
  assert.equal(await draftVersion({ ...base, frontmatter: { tags: ['a', 'b'], title: 'T' }, images: [...base.images].reverse() }), v, 'key and image order do not matter');
  assert.equal(await draftVersion({ ...base, type: 'post' }), v);
  for (const [what, change] of Object.entries({
    body: { body: 'y' }, field: { frontmatter: { title: 'T2', tags: ['a', 'b'] } }, tag: { frontmatter: { title: 'T', tags: ['b', 'a'] } },
    note: { authorNote: 'm' }, image: { images: [{ name: 'a.png', sha: '1' }, { name: 'b.png', sha: '3' }] }, extraImage: { images: [...base.images, { name: 'c.png', sha: '4' }] },
    rename: { pendingSlug: 's2' }, skill: { skillFile: 'SKILL' },
  })) {
    assert.notEqual(await draftVersion({ ...base, ...change }), v, `a changed ${what} gives a new version`);
  }
  assert.equal(await draftVersion({ ...base, type: 'product' }), await draftVersion({ ...base, type: 'project' }), 'product and project are one type');
});

test('the committed draft version ignores the status (publishing it changes only that) and covers its images', async () => {
  const md = serializeContentFile({ title: 'T', slug: 's', status: 'draft' }, 'Body.');
  const images = [{ name: 'a.png', sha: 'blob1' }];
  const v = await repoVersion({ markdown: md, images });
  assert.equal(await repoVersion({ markdown: md.replace('status: draft', 'status: published'), images }), v);
  assert.notEqual(await repoVersion({ markdown: md.replace('Body.', 'Body!'), images }), v);
  assert.notEqual(await repoVersion({ markdown: md, images: [{ name: 'a.png', sha: 'blob2' }] }), v);
});

test('the publish comparison accepts the accepted draft as a publish writes it, and names what differs otherwise', () => {
  const record = { type: 'post', slug: POST.slug, frontmatter: { ...POST, status: 'published', visibility: 'public' }, body: BODY };
  const built = buildContentFile({ type: 'post', username: 'alice', input: { ...record.frontmatter, publishedAt: '2026-12-17T00:00:00.000Z', status: 'published' }, body: BODY });
  assert.deepEqual(matchesAcceptedDraft({ record, folder: 'alice', committedPath: built.path, committedMarkdown: built.markdown }), { ok: true });
  const fm = parseContentFile(built.markdown).frontmatter;
  const edited = serializeContentFile({ ...fm, title: 'Another title' }, BODY);
  assert.match(matchesAcceptedDraft({ record, folder: 'alice', committedPath: built.path, committedMarkdown: edited }).problem, /title/);
  const text = serializeContentFile(fm, `${BODY}\n\nOne more line.`);
  assert.match(matchesAcceptedDraft({ record, folder: 'alice', committedPath: built.path, committedMarkdown: text }).problem, /text differs/);
  assert.match(matchesAcceptedDraft({ record, folder: 'alice', committedPath: 'members/alice/posts/other/index.md', committedMarkdown: built.markdown }).problem, /publishes to/);
  const added = serializeContentFile({ ...fm, featured: true }, BODY);
  assert.match(matchesAcceptedDraft({ record, folder: 'alice', committedPath: built.path, committedMarkdown: added }).problem, /featured/, 'a field the draft never had is a difference too');
});

test('the publish comparison checks the members-only part against the decrypted one', () => {
  const body = 'Open part.\n\n<!-- members-only -->\n\nFor members.';
  const record = { type: 'post', slug: 'm', frontmatter: { title: 'M', slug: 'm', status: 'published', visibility: 'public' }, body };
  const built = buildContentFile({ type: 'post', username: 'alice', input: record.frontmatter, body });
  const fm = { ...parseContentFile(built.markdown).frontmatter, encryptedBody: 'members/alice/_enc/post-m.enc' };
  const md = serializeContentFile(fm, 'Open part.');
  assert.deepEqual(matchesAcceptedDraft({ record, folder: 'alice', committedPath: built.path, committedMarkdown: md, committedMember: 'For members.' }), { ok: true });
  assert.match(matchesAcceptedDraft({ record, folder: 'alice', committedPath: built.path, committedMarkdown: md, committedMember: 'Something else.' }).problem, /members-only part/);
  assert.match(matchesAcceptedDraft({ record, folder: 'alice', committedPath: built.path, committedMarkdown: md, committedMember: null }).problem, /members-only part/);
});

test('reviewed types are articles, projects and prompts; profiles are not', () => {
  assert.deepEqual(['post', 'project', 'product', 'prompt', 'profile', 'share'].map(isReviewedType), [true, true, true, true, false, false]);
  assert.equal(reviewType('product'), 'project');
});
