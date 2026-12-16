/**
 * Put the brand's real typefaces where librsvg can find them.
 *
 * This matters more than it looks. Nothing on this machine ships Baloo Da 2 or JetBrains Mono, and
 * fontconfig does not fail when a family is missing: it quietly resolves to DejaVu Sans and renders
 * something. Checked on 2026-12-16, `fc-match "Baloo Da 2"` and `fc-match "JetBrains Mono"` both
 * answered DejaVu Sans, and a test render produced 754 painted pixels, which reads exactly like
 * success. A banner built that way would have gone out in the wrong face looking perfectly fine.
 *
 * So the faces are fetched from the Google Fonts CSS API, which hands back a plain TTF to a user
 * agent it does not recognise as woff2-capable, and pointed at through a private fontconfig file.
 * Nothing is installed system wide and nothing outside `.product/` is touched.
 *
 * Call `ensureFonts()` BEFORE the first sharp import, then import sharp dynamically. Fontconfig is
 * read once per process on first use, so a static sharp import at the top of a module can win the
 * race and cache a configuration that does not include these files.
 */
import { mkdirSync, writeFileSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DIR = path.join(ROOT, '.product/brand/fonts');

/** The faces the brand actually sets, with the weight each one is used at. */
export const FACES = [
  { family: 'JetBrains Mono', spec: 'JetBrains+Mono:wght@500', file: 'JetBrainsMono-Medium.ttf' },
  { family: 'Baloo Da 2', spec: 'Baloo+Da+2:wght@700', file: 'BalooDa2-Bold.ttf' },
];

// A generic client string. The API serves woff2 to a modern user agent and a plain TTF to an older
// one, and librsvg cannot read woff2. Nothing identifying goes in it.
const UA = 'Mozilla/5.0 (Windows NT 6.1)';

async function fetchFace(face) {
  const dest = path.join(DIR, face.file);
  // A fetched face does not change, so a second run is free. The size guard catches a truncated
  // download, which would otherwise sit in the cache forever and fall back silently every time.
  if (existsSync(dest) && statSync(dest).size > 20_000) return dest;

  const cssRes = await fetch(`https://fonts.googleapis.com/css2?family=${face.spec}&display=swap`, {
    headers: { 'User-Agent': UA },
  });
  if (!cssRes.ok) throw new Error(`font css ${face.family}: HTTP ${cssRes.status}`);
  const css = await cssRes.text();
  const url = css.match(/https:\/\/[^)]+\.ttf/)?.[0];
  if (!url) throw new Error(`font css ${face.family}: no ttf url (got ${css.slice(0, 120)})`);

  const ttf = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!ttf.ok) throw new Error(`font ttf ${face.family}: HTTP ${ttf.status}`);
  const buf = Buffer.from(await ttf.arrayBuffer());
  if (buf.length < 20_000) throw new Error(`font ttf ${face.family}: only ${buf.length} bytes`);
  mkdirSync(DIR, { recursive: true });
  writeFileSync(dest, buf);
  return dest;
}

/**
 * Download the faces if needed, write a fontconfig file that points at them, and export
 * FONTCONFIG_FILE so librsvg picks them up.
 *
 * Returns the directory, so a caller can assert against it.
 */
export async function ensureFonts() {
  mkdirSync(DIR, { recursive: true });
  for (const face of FACES) await fetchFace(face);

  // The system directory stays in the list. These faces are additions, not a replacement, and
  // dropping the system fonts would lose the fallback for any glyph the brand faces do not carry.
  const conf = `<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig>
  <dir>${DIR}</dir>
  <dir>/usr/share/fonts</dir>
  <cachedir>${path.join(DIR, '.cache')}</cachedir>
</fontconfig>
`;
  const confPath = path.join(DIR, 'fonts.conf');
  writeFileSync(confPath, conf);
  process.env.FONTCONFIG_FILE = confPath;
  return DIR;
}

/**
 * Prove the faces really resolved, rather than trusting that the render produced pixels.
 *
 * The obvious check does not work, and it failed here first. Painting the same string under a
 * family name no font can claim looked like a clean control, but once these faces are on the path
 * fontconfig answers that nonsense name with one of THEM, matched on weight. The brand face and the
 * "fallback" then paint identical pixel counts and the check reports a failure that is not real.
 *
 * What does work is comparing against a process that cannot see the fonts at all. A child node
 * process with FONTCONFIG_FILE unset renders the same string from the system fonts alone; if our
 * path is doing anything, the two counts differ. DejaVu Sans is rendered alongside as an invariant:
 * it is a system face either way, so a change in ITS count would mean the comparison is measuring
 * something other than font resolution.
 */
export async function verifyFaces() {
  const { execFileSync } = await import('node:child_process');
  const probe = path.join(DIR, '.probe.mjs');
  writeFileSync(
    probe,
    `import sharp from ${JSON.stringify(path.join(ROOT, 'node_modules/sharp/lib/index.js'))};\n` +
      `const svg='<svg xmlns="http://www.w3.org/2000/svg" width="420" height="70">'+\n` +
      `'<rect width="420" height="70" fill="#fff"/><text x="8" y="48" font-family="'+process.argv[2]+'" '+\n` +
      `'font-weight="'+process.argv[3]+'" font-size="34" fill="#000">GBTI bless 123</text></svg>';\n` +
      `const b=await sharp(Buffer.from(svg)).png().toBuffer();\n` +
      `const {data}=await sharp(b).greyscale().raw().toBuffer({resolveWithObject:true});\n` +
      `let ink=0;for(let i=0;i<data.length;i++)if(data[i]<128)ink++;\n` +
      `process.stdout.write(String(ink));\n`
  );
  const paint = (family, weight, withPath) => {
    const env = { ...process.env };
    if (withPath) env.FONTCONFIG_FILE = path.join(DIR, 'fonts.conf');
    else delete env.FONTCONFIG_FILE;
    return Number(execFileSync(process.execPath, [probe, family, String(weight)], { env, encoding: 'utf8' }));
  };

  const out = [];
  for (const face of FACES) {
    const weight = face.spec.includes('700') ? 700 : 500;
    const without = paint(face.family, weight, false);
    const withOurs = paint(face.family, weight, true);
    out.push({ family: face.family, without, with: withOurs, resolved: without !== withOurs });
  }
  // The invariant. A system face must be unmoved by our path.
  const ctrlWithout = paint('DejaVu Sans', 700, false);
  const ctrlWith = paint('DejaVu Sans', 700, true);
  out.push({
    family: 'DejaVu Sans (control)',
    without: ctrlWithout,
    with: ctrlWith,
    resolved: true,
    controlUnchanged: ctrlWithout === ctrlWith,
  });
  return out;
}
