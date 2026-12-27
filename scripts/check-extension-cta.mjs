#!/usr/bin/env node
// sow-271 build guard: the extension-CTA site setting must actually govern the built HTML, in BOTH positions.
//
// Why this exists. The toggle gates four-plus separate components, and nothing about adding a fifth advertising
// surface next month reminds anyone that a switch governs the others. A one-directional check ("nothing shows
// when it is off") would also pass a change that simply deleted every surface, so this asserts the other half
// too: when the setting is ON, every marker must be back. A toggle only ever proven in one position is not a
// proven toggle.
//
// Honest limitation, stated rather than implied: this checks a FIXED list of markers. It cannot recognise a new
// advertising surface it has never been told about, so adding one means adding its marker here. What it does
// catch is the more likely regression -- an existing surface quietly losing its gate, or the gate breaking. To
// keep the list from rotting silently, a marker that appears NOWHERE while the setting is ON is reported as
// stale, because a marker matching nothing is a check that proves nothing.
//   node scripts/check-extension-cta.mjs
import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import { fileURLToPath } from 'node:url';
import { readToggle } from '../membership/site-settings-edits.mjs';

// Each entry: a label, and a literal HTML substring that appears ONLY when that advertising surface renders.
// Markers are matched against .html files only -- the Header bundle carries the string ".hm-download" as a
// querySelector argument, which is not a rendered advert, and matching it would be the "grep found the word so
// the thing must be there" mistake.
export const CTA_MARKERS = [
  ['the homepage Add-to-Chrome banner', 'class="xbn"'],
  ['the sign-in modal "Get the extension" footnote', 'Get the extension</a> to edit'],
  ['the header "Get the extension to continue" download nudge', 'class="hm-item hm-download"'],
];

// sow-435 (owner, 2026-09-30): surfaces that were REMOVED, not switched. They must render on no page in either
// position. A retired marker cannot stay in CTA_MARKERS, because with the setting ON every marker there must render
// somewhere, so the list would demand the very thing that was taken out.
export const RETIRED_SURFACES = [
  ['the header "Get Extension" nav item (removed, sow-435)', '>Get Extension<'],
  ['the archived v1 homepage extension band (page deleted, sow-510)', 'id="newtab"'],
];

// sow-271 Phase 3 INVERTED THIS ASSERTION, and the reason matters more than the change.
//
// It used to be MUST_SURVIVE: the "Extension required" notices had to appear somewhere in dist, because they
// explained a control that did nothing on the website, and hiding them would leave that control dead AND
// silent. That premise was correct when it was written and is now dead. The website follows a news source
// itself (client.setPrefs), posts comments, and upgrades the in-place edit panel, so a notice saying the
// extension is REQUIRED is no longer a helpful explanation. It is a false statement.
//
// So the guard now asserts the opposite, which is the invariant this SOW actually wants: no built page may
// tell a reader the extension is required for something the website does. It fails CLOSED. If a genuinely
// extension-only capability ever appears, whoever adds it will trip this and has to add an explicit
// exemption with a stated reason, rather than the claim slipping back in as ordinary copy.
export const MUST_NOT_CLAIM = [
  ['an "Extension required" capability notice', 'Extension required'],
  ['copy telling the reader to comment from the extension', 'comments from the GBTI client or browser extension'],
  ['copy telling the reader to open gated content in a client to unlock it', 'open it in the GBTI client to unlock'],
];

// Pages that legitimately describe the extension at length. The claim ban does not apply to them: the install
// page and the brand page exist to talk about it.
export const CLAIM_EXEMPT_PATHS = ['/extension/', '/brand/'];

// sow-426: the install page is exempt from the list above because describing the extension is its job, but it may not
// describe an extension that no longer exists. Writing moved to the website's Workbench (sow-204), and the page kept
// telling people the extension is how they "edit in place" and "publish through the network" until the CTAs that send
// people there came back on. Checked on the install page only, in BOTH toggle positions.
export const INSTALL_PAGE = 'extension/index.html';
export const INSTALL_PAGE_MUST_NOT_CLAIM = [
  ['a claim that the extension edits content in place', 'edit your work in place'],
  ['an "Edit in place" feature card', '>Edit in place<'],
  ['a claim that the extension publishes', 'Publish through the network'],
  ['a welcome telling the reader the extension is where they start authoring', 'to start authoring'],
];

/** Walk dist for .html files. Pure over the directory so it is testable against a hand-built temp dist. */
function htmlFiles(dir, out = []) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) htmlFiles(p, out);
    else if (e.name.endsWith('.html')) out.push(p);
  }
  return out;
}

/**
 * The same walk, for built SCRIPT bundles. sow-271 Phase 5: the claim ban read HTML only, and a false
 * extension claim on a CLIENT-RENDERED page is not in the HTML at all. /news/item/ is exactly that page: its
 * empty discussion state said members comment "from the GBTI extension" while the page had no composer, and
 * the guard could not see it, because that sentence lives in a bundle under dist/_astro/.
 *
 * Scoped to the CLAIM ban, not to CTA_MARKERS. The CTA markers are class names and element ids that the toggle
 * genuinely controls in markup; a marker string appearing in a bundle would be a different fact and would make
 * the ON-position "renders on NO page" test mean something else.
 */
function scriptFiles(dir, out = []) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) scriptFiles(p, out);
    else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}

/**
 * Check the built HTML against the setting. Pure over { root, distDir, ctaEnabled } so a test can drive both
 * positions without a real build. Returns { errors, notes, checked }.
 */
export function checkExtensionCta({ distDir, ctaEnabled }) {
  const errors = [];
  const notes = [];
  const files = htmlFiles(distDir);

  // ZERO COVERAGE IS A FAILURE. A guard that finds no subjects and exits 0 reports an assurance nobody holds;
  // that exact shape shipped once in check-article-closing-slot.mjs and went unnoticed because it printed a
  // cheerful pass line. If there is no built HTML, say so and fail.
  if (!files.length) {
    errors.push('no built HTML found in dist/ -- run the build before this guard, since it can prove nothing without it.');
    return { errors, notes, checked: 0 };
  }

  const hits = new Map(); // label -> [files]
  for (const f of files) {
    const html = fs.readFileSync(f, 'utf8');
    for (const [label, marker] of CTA_MARKERS) {
      if (html.includes(marker)) {
        if (!hits.has(label)) hits.set(label, []);
        hits.get(label).push(path.relative(distDir, f));
      }
    }
  }

  for (const [label, marker] of RETIRED_SURFACES) {
    const found = files.filter((f) => fs.readFileSync(f, 'utf8').includes(marker));
    if (found.length) {
      errors.push(`${label} still renders on ${found.length} page${found.length === 1 ? '' : 's'} (e.g. ${path.relative(distDir, found[0])}).`);
    }
  }

  if (!ctaEnabled) {
    for (const [label] of CTA_MARKERS) {
      const found = hits.get(label);
      if (found && found.length) {
        errors.push(
          `the extension CTA is switched OFF in house/site-settings.yml, but ${label} still renders on ` +
          `${found.length} page${found.length === 1 ? '' : 's'} (e.g. ${found[0]}). ` +
          `That surface is not consulting extensionCtaEnabled() from src/lib/site-settings.ts.`,
        );
      }
    }
  } else {
    // Setting ON: every marker must come back, or the surface is broken independently of the toggle.
    for (const [label] of CTA_MARKERS) {
      if (!hits.get(label)?.length) {
        errors.push(
          `the extension CTA is switched ON, but ${label} renders on NO page. Either that surface broke, or its ` +
          `marker in scripts/check-extension-cta.mjs went stale and is now checking nothing.`,
        );
      }
    }
  }

  // The surfaces the toggle must never touch, checked in BOTH positions, across markup AND bundles.
  const claimFiles = [...files, ...scriptFiles(distDir)];
  for (const [label, marker] of MUST_NOT_CLAIM) {
    const offenders = claimFiles
      .filter((f) => !CLAIM_EXEMPT_PATHS.some((ex) => f.includes(ex.replace(/\//g, path.sep))))
      .filter((f) => fs.readFileSync(f, 'utf8').includes(marker));
    if (offenders.length) {
      const where = offenders.slice(0, 4).map((f) => path.relative(distDir, f)).join(', ');
      errors.push(
        `${label} renders on ${offenders.length} page${offenders.length === 1 ? '' : 's'} (${where}). The ` +
        `website does this itself now, so the claim is false. Correct the copy, or add an explicit exemption ` +
        `here saying which capability is genuinely extension-only and why.`,
      );
    } else {
      notes.push(`${label}: absent, as it should be (the website does this itself).`);
    }
  }

  // sow-426: the install page's own claims (see INSTALL_PAGE_MUST_NOT_CLAIM).
  const install = path.join(distDir, INSTALL_PAGE);
  if (fs.existsSync(install)) {
    const html = fs.readFileSync(install, 'utf8');
    for (const [label, marker] of INSTALL_PAGE_MUST_NOT_CLAIM) {
      if (html.includes(marker)) {
        errors.push(`${label} is on the install page (${INSTALL_PAGE}). The extension reads, saves and shares; writing happens in the Workbench on the website. Correct the copy.`);
      }
    }
  }

  return { errors, notes, checked: files.length };
}

/** Read the setting the same way the build does, so the guard and the site can never disagree. */
export function readCtaSetting(root) {
  const file = path.join(root, 'house', 'site-settings.yml');
  if (!fs.existsSync(file)) return readToggle({}, 'extension_cta');
  return readToggle(yaml.load(fs.readFileSync(file, 'utf8')) || {}, 'extension_cta');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const ROOT = path.resolve(fileURLToPath(import.meta.url), '../..');
  const ctaEnabled = readCtaSetting(ROOT);
  const { errors, notes, checked } = checkExtensionCta({ distDir: path.join(ROOT, 'dist'), ctaEnabled });
  for (const n of notes) console.log('· ' + n);
  if (errors.length) {
    console.error(`✗ extension-CTA guard failed (setting is ${ctaEnabled ? 'ON' : 'OFF'}, ${errors.length} issue${errors.length === 1 ? '' : 's'} across ${checked} pages):`);
    for (const e of errors) console.error('  - ' + e);
    process.exit(1);
  }
  console.log(`✓ extension-CTA guard passed (setting is ${ctaEnabled ? 'ON' : 'OFF'}, ${checked} pages checked)`);
}
