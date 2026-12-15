#!/usr/bin/env node
// SOW-015 build guard: the member-content epoch key lives ONLY in a Worker secret + SIGNUP_KV, never in the
// repo or the static build. This guard fails the build if key material leaks into dist/, and flags author
// mistakes around .enc assets. Runs in CI (content-check.yml, secret-free part) and in the Pages build (with
// MEMBER_CONTENT_KEY set, for the dist value-scan).
//   node scripts/check-build-secrets.mjs
//   MEMBER_CONTENT_KEY=... SCAN_SECRETS="extra,values" node scripts/check-build-secrets.mjs
//
// SCOPE NOTE: the plaintext-beside-ciphertext check only catches a same-name sibling (<id> next to <id>.enc),
// not an arbitrary plaintext copy committed elsewhere. The envelope-shape check additionally catches a
// plaintext accidentally committed AS `<id>.enc`.
//
// sow-194 also folds in a no-draft-in-a-public-index check: a `status: draft` item is the UNPUBLISH state, so
// isListed excludes it from every public listing. This guard asserts that invariant against the built dist as a
// fail-closed backstop, so a future regression that re-lists drafts reds the build instead of publishing them.
import { membersOnlyPagePaths } from '../membership/members-only-pages.mjs'; // sow-323 Phase 3
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRepoDraftsIndex } from './lib/repo-drafts-index.mjs';
import { readZipEntries } from '../extension/package.mjs'; // sow-348: the one zip reader

const SITE_ORIGIN = 'https://gbti.network';

function* walk(dir) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else yield p;
  }
}

// Non-binary files are scanned for leaked secret values (denylist, so new text output types are covered).
// NOTE: .enc is NOT excluded — a .enc envelope is small JSON text, so a key accidentally written into a
// .enc-named file in dist is still value-scanned (it would otherwise evade both this scan and the shape check).
const BINARY = /\.(png|jpe?g|webp|avif|gif|ico|woff2?|ttf|eot|otf|pdf|wasm|mp4|webm|mov|zip|gz|br)$/i;

/**
 * Scan a repo root + its dist for leaked member-content key material and .enc hygiene problems. Pure over the
 * passed root/dist/env, so it is unit-testable. Returns { errors, notes }.
 */
export function checkBuildSecrets({ root, distDir = path.join(root, 'dist'), env = process.env, buildDrafts = buildRepoDraftsIndex, requireDist = true } = {}) {
  const errors = [];
  const notes = [];
  // sow-245: the subject count. This guard returned { errors, notes } with no count, so a caller could not tell
  // "scanned everything" from "scanned nothing", and its tick asserted "no key material in dist" about a dist it
  // never opened. `checked` is the number of HTML pages the build-output scan actually read; zero is an error.
  let checked = 0;

  // 1) Known secret VALUES must never appear in the built output: MEMBER_CONTENT_KEY (when the build env has
  //    it) plus any extra values passed via SCAN_SECRETS.
  const needles = [];
  if (env.MEMBER_CONTENT_KEY) needles.push(['MEMBER_CONTENT_KEY value', env.MEMBER_CONTENT_KEY]);
  for (const v of (env.SCAN_SECRETS || '').split(/[\s,]+/).filter(Boolean)) needles.push(['SCAN_SECRETS value', v]);

  // The two key checks, shared by plain files and by the files inside an archive.
  const scanForKey = (txt, where) => {
    for (const [label, value] of needles) {
      if (value && value.length >= 8 && txt.includes(value)) errors.push(`leaked ${label} in build output: ${where}`);
    }
    if (/MEMBER_CONTENT_KEY\s*[:=]\s*["'][A-Za-z0-9+/=]{20,}/.test(txt)) {
      errors.push(`an inlined MEMBER_CONTENT_KEY assignment appears in: ${where}`);
    }
  };

  if (fs.existsSync(distDir)) {
    for (const f of walk(distDir)) {
      const rel = path.relative(root, f);
      // sow-348: the deploy builds the extension bundles WITH this environment, and they reach dist only inside
      // the extension download, so an archive is opened and every file in it gets the key checks. An archive
      // that cannot be read, or holds nothing, is an error: skipping it is how it went unscanned before.
      if (/\.zip$/i.test(f)) {
        let entries;
        try { entries = readZipEntries(fs.readFileSync(f)); } catch (e) { errors.push(`could not open the archive ${rel} to scan it: ${e.message}`); continue; }
        if (!entries.length) errors.push(`the archive ${rel} holds no files, so its scan proved nothing`);
        for (const en of entries) scanForKey(en.data.toString('utf8'), `${rel} (inside it: ${en.name})`);
        continue;
      }
      if (BINARY.test(f)) continue;
      const txt = fs.readFileSync(f, 'utf8');
      if (/\.html$/i.test(f)) checked++;
      scanForKey(txt, rel);
      // SOW-016: the `<!-- members-only -->` marker is stripped at publish (the gated tail goes to the .enc),
      // so it must NEVER reach RENDERED build output. Its presence there means a publish leaked the gated
      // section. sow-158 Phase 3a: the client-ui authoring bundle is now part of the site build, and it
      // references this marker as CODE (the editor's markdown cheatsheet + the WorkBench adapter's split
      // detection), so exclude application bundles (.js/.css/.map) from this CONTENT-leak scan — a genuine
      // leak surfaces in a rendered .html page or a content .json, never in an app chunk. The known-value +
      // MEMBER_CONTENT_KEY scans above still cover every file type, including these bundles. `.mjs` is the agent
      // server's own download (2026-12-15), a node bundle whose publish splitter names the marker as code.
      if (!/\.(m?js|css|map)$/i.test(f) && txt.includes('<!-- members-only -->')) {
        errors.push(`the members-only marker leaked into build output: ${rel} (a publish failed to split the body; the gated section may be exposed). See SOW-016.`);
      }
    }
    if (checked === 0) errors.push("dist/ carries no HTML page, so this guard had no subjects and proved nothing. Run `npm run build` first; a dist with no page is a partial build. Do not ignore this line: a green tick here would have been a pass on nothing (sow-245).");
  } else if (requireDist) {
    errors.push("dist/ not found, so this guard had no subjects and proved nothing. Run `npm run build` first. Do not ignore this line: a green tick here would have been a pass on nothing (sow-245).");
  } else {
    // sow-323: an EXPLICIT no-dist run, for the pull-request content check, which installs and validates the
    // repository and never builds the site (its own comment says the dist key-scan runs in the Pages build env
    // with MEMBER_CONTENT_KEY set). sow-245 made the dist guards error rather than pass on nothing, which was
    // right, but it turned that workflow red on every content pull request from 2026-09-09 and nobody noticed,
    // because nothing on main waits for a check. The fix is not to let a missing dist pass silently: this run
    // must SAY which guards it did not perform, so a green tick here is never read as the full guard.
    notes.push('dist/ was not scanned (--no-dist). Skipped: the key-value scan, the members-only marker scan, the Mode A absence check, the Mode B locked-body check, the media-index check, the Share leak scan and the draft-index scan. Only the repository-side checks below ran. The dist guards run in the Pages build (npm run verify:dist), where a missing dist is still an error.');
  }

  const modeAItemPaths = []; // sow-165: filled by the Mode A walk below, read by the media-index check after it
  let modeBChecked = 0; // sow-246: Mode B items whose built page was verified to carry the locked body
  // SOW-016: a Mode A item (visibility: members, no public stub) must have NO public page. Assert none exists
  // in dist for any such item (a backstop if getStaticPaths were reverted to plain isPublic-without-stub).
  if (fs.existsSync(distDir)) {
    const fmField = (txt, key) => {
      const m = new RegExp('^' + key + ':\\s*"?([^"\\n]+?)"?\\s*$', 'm').exec(txt);
      return m ? m[1].trim() : null;
    };
    // sow-323 Phase 3: `posts` build to dist/articles/, not dist/blog/. Both page checks below looked in a folder
    // that has not existed since the /blog -> /articles move, so for ARTICLES the Mode A absence check passed on a
    // path that could never exist and the Mode B check would have reported every stub as missing its page. The
    // retired `products` directory builds as a project and is checked too.
    const SUBS = [['posts', 'articles'], ['projects', 'projects'], ['products', 'projects'], ['prompts', 'prompts']];
    const baseDirs = [path.join(root, 'house')];
    const membersDir = path.join(root, 'members');
    if (fs.existsSync(membersDir)) {
      for (const u of fs.readdirSync(membersDir)) {
        const b = path.join(membersDir, u);
        try { if (fs.statSync(b).isDirectory()) baseDirs.push(b); } catch { /* skip */ }
      }
    }
    for (const baseDir of baseDirs) {
      for (const [sub, distSeg] of SUBS) {
        const dir = path.join(baseDir, sub);
        if (!fs.existsSync(dir)) continue;
        for (const slugDir of fs.readdirSync(dir)) {
          const idx = path.join(dir, slugDir, 'index.md');
          if (!fs.existsSync(idx)) continue;
          const txt = fs.readFileSync(idx, 'utf8');
          if (fmField(txt, 'visibility') !== 'members') continue;
          const stubFlag = /^true$/i.test(String(fmField(txt, 'publicStub') ?? '')); // YAML accepts true/True/TRUE
          const slug = fmField(txt, 'slug') || slugDir;
          // sow-109 Phase 7: a members-only skill's own file is encrypted, and only a public skill's is served as
          // /prompts/<slug>/SKILL.md. A plain copy in dist would hand every visitor the file the page locks.
          if (sub === 'prompts' && fs.existsSync(path.join(distDir, distSeg, slug, 'SKILL.md'))) {
            errors.push(`members-only skill has its skill file in the clear in dist: ${path.relative(root, path.join(distDir, distSeg, slug, 'SKILL.md'))}. Only a public skill's file is served. See sow-109.`);
          }
          // sow-246: MODE B (members + stub). The one mode this guard did not guard: a stub item MUST have a
          // public page, and that page MUST carry the locked body the gate renders in place of the members
          // text. A page without the marker means the gate silently stopped presenting (the realistic failure,
          // measured: the gated tail lives in the .enc, so this is a lock not appearing, not text escaping).
          // Only a draft is exempt, because a draft has no page by design.
          if (stubFlag) {
            if (fmField(txt, 'status') === 'draft') continue;
            const page = path.join(distDir, distSeg, slug, 'index.html');
            const rel = path.relative(root, page);
            if (!fs.existsSync(page)) {
              errors.push(`Mode B item (members + publicStub) has NO public page in dist: ${rel}. A stub must render its teaser and locked body. See SOW-016 / sow-246.`);
            } else {
              const html = fs.readFileSync(page, 'utf8');
              if (!html.includes('data-gbti-region="locked"')) {
                errors.push(`Mode B item (members + publicStub) built a page WITHOUT the locked body: ${rel}. The gate stopped presenting; the item's members text may be shown in the clear. See SOW-016 / sow-246.`);
              }
              // sow-323 Phase 3: a members-only page asks search engines to skip it (the owner's rule that it is not
              // publicly indexed until approved). The sitemap drop below is the other half.
              if (!/<meta name="robots" content="[^"]*noindex/.test(html)) {
                errors.push(`members-only page without a robots noindex: ${rel}. A waiting item keeps its page but must not be indexed. See sow-323.`);
              }
            }
            modeBChecked += 1;
            continue;
          }
          // Mode A = members + not a stub.
          modeAItemPaths.push(path.relative(root, idx).split(path.sep).join('/'));
          const page = path.join(distDir, distSeg, slug, 'index.html');
          if (fs.existsSync(page)) {
            errors.push(`Mode A item (members, no stub) has a public page in dist: ${path.relative(root, page)} (it must not be built). See SOW-016.`);
          }
        }
      }
    }
  }

  // sow-246: say how many Mode B pages were verified. Zero is the current truth (no stub item exists yet), and
  // it is printed rather than silent so the first real one is visibly the first one checked.
  if (fs.existsSync(distDir)) notes.push(`Mode B: ${modeBChecked} stub item(s) checked for a locked body + noindex in dist`);

  // sow-323 Phase 3: a members-only item is not publicly indexed and not in a public listing until a superadmin
  // approves it (owner, 2026-09-12). Two checks, on the built site rather than on the source that produced it:
  //   1. no members-only page URL appears in the sitemap;
  //   2. no page LINKS to one, except the item's own page (its canonical) and inside a <template>, which is how a
  //      listing carries the cards it reveals to a paying member (src/lib/members-only-reveal.ts).
  if (fs.existsSync(distDir)) {
    const membersPaths = [...membersOnlyPagePaths(root)];
    let sitemapFiles = 0;
    for (const f of walk(distDir)) {
      if (!/sitemap.*\.xml$/i.test(f)) continue;
      sitemapFiles += 1;
      const xml = fs.readFileSync(f, 'utf8');
      for (const p of membersPaths) {
        if (xml.includes(`${SITE_ORIGIN}${p}`)) errors.push(`members-only page in the sitemap: ${p} (${path.relative(root, f)}). A members-only page is never advertised (sow-323); its author switches it to Public to list it (sow-458).`);
      }
    }
    notes.push(`sow-323: ${membersPaths.length} members-only page(s), checked against ${sitemapFiles} sitemap file(s) and every built page's links`);
    if (membersPaths.length) {
      for (const f of walk(distDir)) {
        if (!f.endsWith('.html')) continue;
        const rel = path.relative(root, f).split(path.sep).join('/');
        const own = membersPaths.find((p) => rel === `dist${p}index.html`);
        // A listing's members-only cards live inside <template data-members-only>, which a browser does not render
        // and a crawler does not follow, so links there are not a public listing.
        const html = fs.readFileSync(f, 'utf8').replace(/<template[\s\S]*?<\/template>/gi, '');
        for (const p of membersPaths) {
          if (p === own) continue;
          if (new RegExp(`href="(?:${SITE_ORIGIN})?${p.replace(/[/-]/g, '\\$&')}"`).test(html)) {
            errors.push(`a built page links to the members-only item ${p} outside a <template>: ${rel}. A waiting item is not listed publicly. See sow-323.`);
          }
        }
      }
    }
  }

  // sow-165: /media-index.json backs the editor's image reuse picker and SHIPS IN DIST, so a Mode A item's
  // path in it would disclose that the item exists. The endpoint filters with isListed, and this is the guard
  // on that filter, because a filter with no guard is what rots.
  //
  // This was added after a planted-subject control showed the Mode A page check above does NOT cover this
  // file: a Mode A path pushed into dist/media-index.json passed the whole guard green. That is worth
  // recording, because the file had a comment claiming it was covered, and the comment read as protection.
  const mediaIndexPath = path.join(distDir, 'media-index.json');
  if (fs.existsSync(mediaIndexPath)) {
    let parsed = null;
    try { parsed = JSON.parse(fs.readFileSync(mediaIndexPath, 'utf8')); }
    catch (e) { errors.push(`dist/media-index.json is not valid JSON (${e?.message}); the picker cannot read it and this guard cannot check it.`); }
    if (parsed) {
      const rows = Object.values(parsed.byAuthor || {}).flat();
      // Vacuity control: an empty or absent index would satisfy every assertion below while proving nothing.
      // The corpus has hundreds of referenced images, so a near-zero count means the endpoint broke, not that
      // the content changed.
      if (rows.length < 100) errors.push(`dist/media-index.json carries only ${rows.length} rows; the last measured figure was 368. This guard cannot prove anything about an empty index, so a collapse is a failure here rather than a silent pass.`);
      const seen = new Set(rows.map((r) => r && r.itemPath));
      for (const modeA of modeAItemPaths) {
        if (seen.has(modeA)) errors.push(`Mode A item (members, no stub) appears in dist/media-index.json: ${modeA}. That index ships publicly, so listing the item discloses it exists. The endpoint must filter it with isListed.`);
      }
    }
  }

  // SOW-018, SCOPED by SOW-136 + sow-094: a published + visibility:public Share may render in the site feed
  // AND get its own /shares/<author>/<id>/ page. Everything else stays enforced here:
  //   a) dist/shares/ may contain ONLY public-share pages and, since 2026-10-19 (owner), the LOCKED pages of
  //      members-only shares whose author left a public stub (a members/draft share page otherwise fails the build);
  //   b) still NO Share entries in the public activity-index.json (the extension reads Shares authenticated);
  //   c) a NON-public Share (members visibility, or any draft) must leak NOTHING to dist — its title,
  //      blurb, and body text are scanned for across every text file in the build output.
  if (fs.existsSync(distDir)) {
    const activityIdx = path.join(distDir, 'activity-index.json');
    if (fs.existsSync(activityIdx)) {
      try {
        const entries = JSON.parse(fs.readFileSync(activityIdx, 'utf8'))?.entries ?? [];
        if (entries.some((e) => e?.type === 'share')) {
          errors.push('a Share appears in the public activity-index.json — Shares stay excluded from the activity index. See SOW-018 (scoped by SOW-136).');
        }
      } catch { /* a malformed index is caught elsewhere */ }
    }

    // c) the members-share leak scan. Collect identifying text from every share that is NOT published+public
    // (fail closed: a missing visibility is the schema default `members`) and assert none of it reaches dist.
    // Short strings are skipped to avoid false positives on generic words; a one-word members-share title is
    // still protected by the feed's fail-closed isPublicShare filter, this scan is the backstop.
    // Reads a frontmatter scalar, including the folded/literal block styles (`key: >-` + indented lines)
    // the client writes for long titles/blurbs.
    const shareField = (txt, key) => {
      const inline = new RegExp('^' + key + ':[ \\t]*"?([^">|\\s][^"\\n]*?)"?[ \\t]*$', 'm').exec(txt);
      if (inline) return inline[1].trim();
      const folded = new RegExp('^' + key + ':\\s*[>|]-?\\s*\\n((?:[ \\t]+[^\\n]*\\n?)+)', 'm').exec(txt);
      if (folded) return folded[1].split('\n').map((l) => l.trim()).filter(Boolean).join(' ');
      return null;
    };
    const shareNeedles = []; // [needle, sourceRel]
    const publicShares = new Set(); // "<author>/<id>" of published + public shares
    // "<author>/<id>" -> { url, rel } of published members-only shares with a public stub: each may have a LOCKED page,
    // which must never carry the link it shares (checked against that page below) or the member's note (a needle).
    const stubShares = new Map();
    const membersRoot = path.join(root, 'members');
    if (fs.existsSync(membersRoot)) {
      for (const u of fs.readdirSync(membersRoot)) {
        const sharesDir = path.join(membersRoot, u, 'shares');
        if (!fs.existsSync(sharesDir)) continue;
        for (const f of fs.readdirSync(sharesDir)) {
          if (!/\.(md|mdx)$/.test(f)) continue;
          const p = path.join(sharesDir, f);
          const txt = fs.readFileSync(p, 'utf8');
          const isPublicShare = shareField(txt, 'status') === 'published' && shareField(txt, 'visibility') === 'public';
          if (isPublicShare) {
            const id = shareField(txt, 'id') || f.replace(/\.(md|mdx)$/, '');
            publicShares.add(`${u}/${id}`);
            continue;
          }
          const rel = path.relative(root, p);
          const body = txt.replace(/^---\n[\s\S]*?\n---/, '').trim();
          const isStub = shareField(txt, 'status') === 'published' && shareField(txt, 'visibility') === 'members' && shareField(txt, 'publicStub') === 'true';
          if (isStub) stubShares.set(`${u}/${shareField(txt, 'id') || f.replace(/\.(md|mdx)$/, '')}`, { url: shareField(txt, 'url'), rel });
          // A stub's title and summary are what its locked page shows, so only its note is a needle.
          for (const needle of isStub ? [body.slice(0, 200)] : [shareField(txt, 'title'), shareField(txt, 'shortDescription'), body.slice(0, 200)]) {
            if (needle && needle.length >= 12) shareNeedles.push([needle, rel]);
          }
        }
      }
    }

    // a) sow-094: every page under dist/shares/<author>/<id>/ must correspond to a published + public share.
    const distShares = path.join(distDir, 'shares');
    if (fs.existsSync(distShares)) {
      for (const author of fs.readdirSync(distShares, { withFileTypes: true })) {
        if (!author.isDirectory()) continue;
        for (const id of fs.readdirSync(path.join(distShares, author.name), { withFileTypes: true })) {
          if (!id.isDirectory()) continue;
          const key = `${author.name}/${id.name}`;
          const stub = stubShares.get(key);
          if (!publicShares.has(key) && !stub) {
            errors.push(`a NON-public share has a page in dist: dist/shares/${author.name}/${id.name}/ — only published + visibility:public shares, and members-only shares with a public stub, may have pages. See SOW-018 (scoped by SOW-136/sow-094).`);
          }
          // A locked page shows the share without its link: the link is what the membership opens.
          if (stub?.url) {
            for (const f of walk(path.join(distShares, author.name, id.name))) {
              if (BINARY.test(f)) continue;
              const txt = fs.readFileSync(f, 'utf8');
              if (txt.includes(stub.url) || txt.includes(stub.url.replace(/&/g, '&amp;'))) errors.push(`the locked page of a members-only share carries the link it shares: ${path.relative(root, f)} (from ${stub.rel}). A public stub never shows the link (owner, 2026-10-19).`);
            }
          }
        }
      }
    }
    // d) sow-283: a hosted share cover (dist/media/shares/<author>/<id>-<hash>.webp) must belong to a published +
    // public share. A static site cannot hide a file, so a members or draft share never gets one; this is the
    // backstop for the route's own isPublicShare filter (src/pages/media/shares/[author]/[file].ts). Anything in
    // that directory that is not a cover name fails too, so the check cannot be sidestepped by a different name.
    const distCovers = path.join(distDir, 'media', 'shares');
    if (fs.existsSync(distCovers)) {
      for (const author of fs.readdirSync(distCovers, { withFileTypes: true })) {
        if (!author.isDirectory()) {
          errors.push(`unexpected file in dist/media/shares/: ${author.name}. See sow-283.`);
          continue;
        }
        for (const f of fs.readdirSync(path.join(distCovers, author.name))) {
          const m = /^([a-z0-9][a-z0-9-]*)-[0-9a-f]{8}\.webp$/.exec(f);
          if (!m || !publicShares.has(`${author.name}/${m[1]}`)) {
            errors.push(`a share cover that is not a published + public share's reached dist: dist/media/shares/${author.name}/${f}. Only public shares may have a hosted copy. See sow-283.`);
          }
        }
      }
    }
    // e) sow-483: an uploaded recording (dist/media/audio/<author>/<dir>/<slug>/<file>) must belong to a published +
    // public item. A static site cannot hide a file, so a draft's or a members-only item's recording never gets a copy;
    // this is the backstop for the route's own isPublic filter (src/pages/media/audio/[...path].ts). Any other shape
    // under that directory fails too, so the check cannot be sidestepped by a different name.
    const distAudio = path.join(distDir, 'media', 'audio');
    if (fs.existsSync(distAudio)) {
      for (const f of walk(distAudio)) {
        const rel = path.relative(distAudio, f).split(path.sep).join('/');
        const m = /^([a-z0-9][a-z0-9-]*)\/(posts|projects|products|prompts)\/([a-z0-9][a-z0-9-]*)\/[a-z0-9][a-z0-9_-]*\.(mp3|ogg)$/.exec(rel);
        const item = m ? path.join(root, 'members', m[1], m[2], m[3], 'index.md') : null;
        const fm = (item && fs.existsSync(item) ? fs.readFileSync(item, 'utf8') : '').match(/^---\r?\n[\s\S]*?\r?\n---/)?.[0] || '';
        const published = shareField(fm, 'status') === 'published';
        const isPublicItem = (shareField(fm, 'visibility') ?? 'public') === 'public'; // the schema's default
        if (!m || !published || !isPublicItem) {
          errors.push(`a recording that is not a published + public item's reached dist: dist/media/audio/${rel}. Only a public item's recordings may be served. See sow-483.`);
        }
      }
    }
    if (shareNeedles.length) {
      for (const f of walk(distDir)) {
        if (BINARY.test(f)) continue;
        const txt = fs.readFileSync(f, 'utf8');
        for (const [needle, srcRel] of shareNeedles) {
          if (txt.includes(needle)) {
            errors.push(`a NON-public Share leaked into build output: text from ${srcRel} appears in ${path.relative(root, f)} — only published + visibility:public Shares may reach a public artifact. See SOW-018 (scoped by SOW-136).`);
          }
        }
      }
    }
  }

  // sow-194: NO `status: draft` content item may appear in a public build-time index JSON. A draft is the
  // unpublish state, so isListed already excludes it (src/lib/content.ts:35); this is the fail-closed backstop
  // against a regression that re-lists drafts, mirroring the Share leak scan above. The draft set comes from the
  // SAME builder the Worker route reads (buildRepoDraftsIndex), so the guard and the served WorkBench listing
  // agree on exactly what a draft is. Matched two ways: (1) structurally on the entry's `path` (exact) or
  // `type`+`slug` (globally unique per type), catching the realistic regression with zero false positives; and
  // (2) a shape-independent title backstop matching a draft title EXACTLY against any of the entry's string
  // field values (so a reshaped entry that moved the title to another key is still caught, while a description
  // that merely mentions the title is not, and JSON-escaped chars in the raw text cannot cause a silent miss).
  // Scanned only over `*-index.json` (the public listing artifacts).
  if (fs.existsSync(distDir)) {
    let drafts = null;
    try { drafts = buildDrafts(root); } catch (err) {
      // Fail CLOSED: this guard cannot certify the build if it cannot enumerate the repo's drafts. Report it as
      // a build error rather than passing vacuously (the whole point is to red a build that might list a draft).
      errors.push(`could not enumerate repo drafts to verify none are listed (${err?.message || err}); failing closed. See sow-194.`);
    }
    if (drafts && drafts.length) {
      const draftPaths = new Set(drafts.map((d) => d.path));
      const draftTypeSlug = new Map(drafts.map((d) => [`${d.type}:${d.slug}`, d.path]));
      const titleToSrc = new Map(); // an exact draft title (>=12 chars) -> its source path, for the backstop
      for (const d of drafts) {
        const t = typeof d.title === 'string' ? d.title.trim() : '';
        if (t.length >= 12) titleToSrc.set(t, d.path);
      }
      // Parse each public index once; keep the entries array (items | entries) alongside its path.
      const indexFiles = [];
      for (const f of walk(distDir)) {
        if (!/-index\.json$/i.test(path.basename(f))) continue; // only the public listing artifacts
        let parsed;
        try { parsed = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { continue; } // a malformed index is caught elsewhere
        const entries = Array.isArray(parsed?.items) ? parsed.items : Array.isArray(parsed?.entries) ? parsed.entries : [];
        indexFiles.push({ rel: path.relative(root, f), entries });
      }
      const flagged = new Set(); // draft paths already reported (so the title backstop does not double-report)
      // Pass 1: structural. An entry pointing at a draft by its exact path, or by its (type, slug), is a leak.
      for (const { rel, entries } of indexFiles) {
        for (const e of entries) {
          if (!e || typeof e !== 'object') continue;
          const hit = (typeof e.path === 'string' && draftPaths.has(e.path)) ? e.path
            : (typeof e.slug === 'string' && typeof e.type === 'string' && draftTypeSlug.has(`${e.type}:${e.slug}`))
              ? draftTypeSlug.get(`${e.type}:${e.slug}`)
              : null;
          if (hit) {
            flagged.add(hit);
            errors.push(`a draft (status:draft) item is listed in a public index: ${hit} in ${rel}. Drafts must never reach a public listing (isListed excludes them). See sow-194.`);
          }
        }
      }
      // Pass 2: the shape-independent title backstop. Any string field of any entry that EXACTLY equals a draft
      // title (trimmed) is a leak the structural pass missed (the entry moved path/slug to unknown keys).
      if (titleToSrc.size) {
        for (const { rel, entries } of indexFiles) {
          for (const e of entries) {
            if (!e || typeof e !== 'object') continue;
            for (const v of Object.values(e)) {
              if (typeof v !== 'string') continue;
              const src = titleToSrc.get(v.trim());
              if (src && !flagged.has(src)) {
                flagged.add(src);
                errors.push(`a draft title leaked into a public index: the title of ${src} appears as an entry field in ${rel}. Drafts must never reach a public listing. See sow-194.`);
              }
            }
          }
        }
      }
    }
  }

  // 2) Repo hygiene for committed .enc ciphertext: no same-name plaintext sibling, and every .enc must parse
  //    as a valid v1 envelope (so a plaintext committed AS <id>.enc is caught, not shipped as fake ciphertext).
  for (const base of ['house', 'members']) {
    for (const f of walk(path.join(root, base))) {
      if (!f.endsWith('.enc')) continue;
      const rel = path.relative(root, f);
      const plaintext = f.slice(0, -4); // drop ".enc"
      if (fs.existsSync(plaintext)) {
        errors.push(`plaintext committed beside ciphertext: ${path.relative(root, plaintext)} (remove it; only the .enc belongs in the repo)`);
      }
      try {
        const envlp = JSON.parse(fs.readFileSync(f, 'utf8'));
        if (envlp?.v !== 1 || typeof envlp.iv !== 'string' || typeof envlp.ct !== 'string' || typeof envlp.aad !== 'string') {
          errors.push(`${rel}: not a valid v1 encrypted envelope (looks like plaintext or a malformed .enc; encrypt it via the client)`);
        }
      } catch {
        errors.push(`${rel}: not valid JSON (a .enc must be an encrypted v1 envelope, not raw plaintext)`);
      }
    }
  }

  // A comment's audience is its author's choice (owner, 2026-09-11; SOW-044's "public only as an intro" rule
  // ended). The leak rule and its mirror stay: a members comment carries its body in an encrypted envelope, never
  // committed plaintext, and a public comment carries no encryptedBody pointer (a half-flip). This backstops
  // validate-content at BUILD time, because the Pages build runs verify:dist (this guard) but not check:content.
  {
    const fmField = (txt, key) => {
      const m = new RegExp('^' + key + ':\\s*"?([^"\\n]+?)"?\\s*$', 'm').exec(txt);
      return m ? m[1].trim() : null;
    };
    const commentDirs = [path.join(root, 'house/comments')];
    const membersDir = path.join(root, 'members');
    if (fs.existsSync(membersDir)) {
      for (const u of fs.readdirSync(membersDir)) {
        try { if (fs.statSync(path.join(membersDir, u)).isDirectory()) commentDirs.push(path.join(membersDir, u, 'comments')); } catch { /* skip */ }
      }
    }
    for (const cd of commentDirs) {
      if (!fs.existsSync(cd)) continue;
      for (const f of fs.readdirSync(cd)) {
        if (!/\.(md|mdx)$/.test(f)) continue;
        const rel = path.relative(root, path.join(cd, f));
        const txt = fs.readFileSync(path.join(cd, f), 'utf8');
        const vis = fmField(txt, 'visibility') ?? 'members';
        const body = txt.replace(/^---\n[\s\S]*?\n---/, '').trim();
        if (vis === 'public' && fmField(txt, 'encryptedBody')) {
          errors.push(`${rel}: a public comment carries an encryptedBody pointer (a members->public flip must delete the old .enc in the same change).`);
        }
        if (vis === 'members' && body && !fmField(txt, 'encryptedBody')) {
          errors.push(`${rel}: a members-only comment committed plaintext (no encryptedBody); its body must be encrypted via the client. See SOW-044.`);
        }
      }
    }
  }

  // sow-166 / SecurityMaster 2026-08-22: NO SUBSCRIBER HASH MAY ENTER THE TRACKED CONFIG.
  //
  // MAIL_SEND_ALLOWLIST's entries are `mailHash` values, which are person-keyed identifiers of real people's
  // email addresses. wrangler.toml is COMMITTED to a PUBLIC, forkable repository, so setting the allowlist
  // there writes a pseudonymous record of named individuals into immutable public history. That is the class
  // of record the storage boundary puts in KV and never in git, "hiding is not deleting" applies to it
  // permanently, and it cannot satisfy a right-to-erasure request.
  //
  // The sharper reason is specific to THIS hash. A mailHash is only pseudonymous while MAIL_SUPPRESS_KEY is
  // secret, because an email address is guessable and a keyed digest of a guessable value is confirmable by
  // whoever holds the key. That key NEVER rotates by design (rotating it orphans every suppression marker),
  // so a committed hash is a permanent record whose sole protection can never be invalidated. If the key ever
  // leaks, every hash ever committed becomes confirmable retroactively, with no remedy.
  //
  // THIS IS A GUARD RATHER THAN A NOTE IN THE RUNBOOK ON PURPOSE. The original runbook instruction said to set
  // it as a plain var in wrangler.toml, on the reasoning that the value is not secret. That confuses two
  // senses of secret: the value needs no protecting, but it must still never enter git. A written correction
  // would be one more control that exists only in prose, and the person most likely to make this mistake is
  // whoever is mid-launch computing hashes with the key already in hand, thinking about plumbing.
  //
  // Correct home: `wrangler secret put MAIL_SEND_ALLOWLIST`. Same tunability, no commit.
  const wranglerPath = path.join(root, 'workers/signup/wrangler.toml');
  if (fs.existsSync(wranglerPath)) {
    const toml = fs.readFileSync(wranglerPath, 'utf8');
    // Only a real assignment counts. The name appears in comments and docs legitimately, and a guard that
    // reds on the word rather than the setting would be untrustworthy and would train people to bypass it.
    const assigned = /^\s*MAIL_SEND_ALLOWLIST\s*=/m.test(toml);
    if (assigned) {
      errors.push(
        'workers/signup/wrangler.toml assigns MAIL_SEND_ALLOWLIST. Its entries are mailHash values, which are '
        + 'person-keyed identifiers of real email addresses, and this file is committed to a public repo. '
        + 'Set it with `npx wrangler secret put MAIL_SEND_ALLOWLIST --env production` instead.',
      );
    }
    // Backstop for the same mistake under a different name: a bare SHA-256 hex token is the mailHash shape.
    // KV namespace ids and account ids in this file are 32 hex, so 64 is unambiguous. Bounded on both sides
    // so a longer hex run (a hash of something else) does not silently match a 64-char window inside it.
    const hex64 = toml.match(/(?<![0-9a-fA-F])[0-9a-f]{64}(?![0-9a-fA-F])/);
    if (hex64) {
      errors.push(
        'workers/signup/wrangler.toml contains a bare 64-character hex value, which is the shape of a '
        + 'subscriber mailHash. Person-keyed identifiers must not be committed. If this is not a mailHash, '
        + 'move it to a secret anyway or narrow this guard deliberately.',
      );
    }
  }

  // sow-191: the published Shop Talk calendar must not carry the join URL while house/shoptalk.yml keeps
  // publish_join_url false.
  //
  // WHY THIS NEEDS A GUARD AT ALL, given the unit tests already cover both directions. dist/shoptalk.ics is a
  // plain file on a CDN: it cannot be gated, membership is never checked before it is served, and anyone who
  // knows the URL can fetch it. The unit tests prove the WRITER behaves; this proves the SHIPPED ARTIFACT does,
  // which is the thing an attacker actually reads. The two are not the same claim, and the gap between them is
  // exactly where a wiring mistake in the .ts adapter would live.
  //
  // The rule is symmetric on purpose rather than a blanket ban: publishing the link is a legitimate owner
  // decision, so the guard reds only on DISAGREEMENT between the config and the artifact, in both directions. A
  // one-way check (assert the URL is absent) would pass just as happily if the endpoint stopped emitting the
  // event entirely, which is a vacuous pass of the kind this repo has shipped before.
  const shoptalkYml = path.join(root, 'house/shoptalk.yml');
  const shoptalkIcs = path.join(distDir, 'shoptalk.ics');
  if (fs.existsSync(shoptalkYml) && fs.existsSync(shoptalkIcs)) {
    const yml = fs.readFileSync(shoptalkYml, 'utf8');
    const ics = fs.readFileSync(shoptalkIcs, 'utf8');
    // Only a real assignment counts, not the word appearing in the file's own explanatory comments.
    const publishes = /^\s*publish_join_url\s*:\s*true\s*$/m.test(yml);
    const joinMatch = /^\s*join_url\s*:\s*(\S+)\s*$/m.exec(yml);
    const joinUrl = joinMatch ? joinMatch[1].trim() : '';
    const emitsUrl = /^URL:/m.test(ics);

    if (!publishes && emitsUrl) {
      errors.push(
        'dist/shoptalk.ics emits a URL property while house/shoptalk.yml has publish_join_url false. '
        + 'That file is public on a CDN and cannot be gated, so the join link would be world-readable.',
      );
    }
    if (!publishes && joinUrl && joinUrl !== 'https://gbti.network/' && ics.includes(joinUrl)) {
      errors.push(
        `dist/shoptalk.ics contains the configured join_url while publish_join_url is false. `
        + `The published calendar must not carry it.`,
      );
    }
    // The other direction, so the guard cannot pass by the event having silently disappeared.
    if (publishes && !emitsUrl) {
      errors.push(
        'house/shoptalk.yml sets publish_join_url true but dist/shoptalk.ics emits no URL property. '
        + 'Either the endpoint stopped emitting the event or the flag is not reaching it.',
      );
    }
    if (!/BEGIN:VEVENT/.test(ics)) {
      errors.push('dist/shoptalk.ics carries no VEVENT, so the calendar file is empty and every check above is vacuous.');
    }
  }

  // sow-494: COMMUNITY IS READ AT RUN TIME, NEVER BUILT. Its entries, answers and discussion live in a Durable Object
  // behind the members-only Worker, and each entry is shared with chosen members, so nothing about one may reach this
  // public bundle. dist/community/ must hold exactly the two static shells, each mounting its element and carrying no
  // entry data. Both directions: a missing shell is reported too, so the check cannot pass on an empty folder.
  const communityDir = path.join(distDir, 'community');
  if (fs.existsSync(communityDir)) {
    const shells = { 'index.html': '<gbti-community-list', 'entry/index.html': '<gbti-community-entry' };
    const found = [];
    const walk = (dir, rel = '') => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) walk(path.join(dir, e.name), r); else found.push(r);
      }
    };
    walk(communityDir);
    for (const f of found) if (!shells[f]) errors.push(`dist/community/${f} is not one of the two Community shells. Community entries are read at run time and never built.`);
    for (const [f, tag] of Object.entries(shells)) {
      const file = path.join(communityDir, f);
      if (!fs.existsSync(file)) { errors.push(`dist/community/${f} is missing, so the Community check has nothing to look at.`); continue; }
      const html = fs.readFileSync(file, 'utf8');
      if (!html.includes(tag)) errors.push(`dist/community/${f} does not mount ${tag}>.`);
      if (/"(discussion|answers|entry_members|promptImages)"\s*:/.test(html)) errors.push(`dist/community/${f} carries Community entry data. It must stay a shell.`);
      if (!/<meta name="robots" content="noindex/.test(html)) errors.push(`dist/community/${f} is not marked noindex.`);
    }
  }

  return { errors, notes, checked };
}

// CLI
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const ROOT = path.resolve(fileURLToPath(import.meta.url), '../..');
  const requireDist = !process.argv.includes('--no-dist'); // sow-323: see the no-dist note above
  const { errors, notes, checked } = checkBuildSecrets({ root: ROOT, requireDist });
  for (const n of notes) console.log('· ' + n);
  if (errors.length) {
    console.error(`✗ build-secrets guard failed (${errors.length} issue${errors.length === 1 ? '' : 's'}):`);
    for (const e of errors) console.error('  - ' + e);
    process.exit(1);
  }
  console.log(requireDist
    ? `✓ build-secrets guard passed (${checked} page${checked === 1 ? '' : 's'} scanned: no key material in dist, no plaintext beside ciphertext)`
    : '✓ build-secrets repository checks passed (no plaintext beside ciphertext, every .enc a valid envelope). dist/ was NOT scanned: see the note above.');
}
