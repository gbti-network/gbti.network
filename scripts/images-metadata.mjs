#!/usr/bin/env node
// sow-517: rebuild the metadata of committed images by hand, the same way the publish path does.
//
//   npm run images:metadata -- <file or folder> [...]          rewrite in place
//   npm run images:metadata -- <file> --credit "<line>" --source https://<page>
//   npm run images:metadata -- --all                           every published image (the backfill)
//   npm run images:metadata -- --all --credits <file.json>     with credits, { "<repo path>": { credit, source } }
//   add --check to report without writing (exits 1 when anything would change)
//
// Each image loses every metadata block except its colour profile and orientation, and gains a record of the page it is
// published on plus its credit (membership/image-metadata.mjs). Pixels are copied byte for byte. A credit already in an
// image is kept unless a new one is given. Share covers are skipped: they are named by their hash, and the share-covers
// workflow writes their record before it names them.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareImageForCommit, generationRecords, strayMetadata } from '../membership/image-metadata.mjs';
import { readContainers } from '../membership/image-containers.mjs';
import { IMAGE_RECORD_ROOTS, isRecordCheckedImage } from './lib/image-record-check.mjs';

const ROOT = path.resolve(fileURLToPath(import.meta.url), '../..');
const SHARE_COVER_RE = /^members\/[^/]+\/shares\/images\//;

function* walk(dir) {
  if (!fs.existsSync(dir)) return;
  const st = fs.statSync(dir);
  if (st.isFile()) { yield dir; return; }
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) yield* walk(path.join(dir, e.name));
}

export function parseArgs(argv) {
  const out = { paths: [], all: false, check: false, credit: undefined, source: undefined, credits: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--all') out.all = true;
    else if (a === '--check') out.check = true;
    else if (a === '--credit') out.credit = argv[++i];
    else if (a === '--source') out.source = argv[++i];
    else if (a === '--credits') out.credits = argv[++i];
    else if (a.startsWith('--')) throw new Error(`unknown option ${a}`);
    else out.paths.push(a);
  }
  if (!out.all && !out.paths.length) throw new Error('name an image or folder, or pass --all');
  if ((out.credit !== undefined || out.source !== undefined) && (out.all || out.paths.length !== 1 || !fs.existsSync(out.paths[0]) || !fs.statSync(out.paths[0]).isFile())) {
    throw new Error('--credit and --source go with one image file; use --credits <file.json> for several');
  }
  return out;
}

/** Rebuild a list of repository-relative image paths. Returns a report; writes nothing when `check` is set. */
export function rebuildImages(rels, { root = ROOT, check = false, credits = {}, credit, source } = {}) {
  const report = { checked: 0, changed: [], unchanged: 0, skipped: [], failed: [], removed: new Map(), credited: [] };
  for (const rel of rels) {
    if (SHARE_COVER_RE.test(rel)) { report.skipped.push(`${rel} (a share cover; the share-covers workflow writes its record)`); continue; }
    const abs = path.join(root, rel);
    const bytes = new Uint8Array(fs.readFileSync(abs));
    report.checked += 1;
    const given = credits[rel] || {};
    const c = credit !== undefined ? credit : given.credit;
    const s = source !== undefined ? source : given.source;
    const before = readContainers(bytes);
    const gen = generationRecords(bytes) || [];
    const stray = strayMetadata(bytes) || [];
    const r = prepareImageForCommit(bytes, { path: rel, credit: c ?? null, source: s ?? null });
    if (!r.ok) { report.failed.push(`${rel}: ${r.reason}`); continue; }
    if (r.record?.credit) report.credited.push(rel);
    if (!r.changed) { report.unchanged += 1; continue; }
    for (const label of stray) report.removed.set(label, (report.removed.get(label) || 0) + 1);
    report.changed.push({ rel, before: bytes.length, after: r.bytes.length, generation: gen, blocks: before?.blocks.length ?? 0 });
    if (!check) fs.writeFileSync(abs, r.bytes);
  }
  return report;
}

/** Every published image in the repository, as repository-relative paths, sorted. */
export function allPublishedImages(root = ROOT) {
  const out = [];
  for (const r of IMAGE_RECORD_ROOTS) {
    for (const f of walk(path.join(root, r))) {
      const rel = path.relative(root, f).split(path.sep).join('/');
      if (isRecordCheckedImage(rel)) out.push(rel);
    }
  }
  return out.sort();
}

async function main() {
  let args;
  try { args = parseArgs(process.argv.slice(2)); } catch (err) { console.error(`images:metadata: ${err.message}`); process.exit(2); }
  const credits = args.credits ? JSON.parse(fs.readFileSync(args.credits, 'utf8')) : {};
  const rels = args.all ? allPublishedImages() : args.paths.flatMap((p) => [...walk(path.resolve(p))]
    .map((f) => path.relative(ROOT, f).split(path.sep).join('/'))
    .filter((rel) => /\.(png|jpe?g|webp|gif)$/i.test(rel)));
  const unknown = Object.keys(credits).filter((k) => !rels.includes(k));
  const report = rebuildImages(rels, { check: args.check, credits, credit: args.credit, source: args.source });
  const verb = args.check ? 'would change' : 'rewrote';
  console.log(`images:metadata: ${report.checked} checked, ${verb} ${report.changed.length}, ${report.unchanged} already clean`
    + `, ${report.credited.length} with a credit${report.skipped.length ? `, ${report.skipped.length} skipped` : ''}`);
  const gen = report.changed.filter((c) => c.generation.length);
  for (const c of gen) console.log(`  removed a generation record from ${c.rel}: ${c.generation.join(', ')}`);
  if (report.removed.size) console.log(`  other metadata removed: ${[...report.removed].map(([k, n]) => `${k} x${n}`).join(', ')}`);
  for (const s of report.skipped.slice(0, 5)) console.log(`  skipped ${s}`);
  for (const f of report.failed) console.error(`  FAILED ${f}`);
  for (const k of unknown) console.error(`  a credit names ${k}, which is not one of the images rebuilt`);
  if (report.failed.length || unknown.length) process.exit(1);
  if (args.check && report.changed.length) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
