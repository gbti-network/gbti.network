// sow-517: what check-media refuses about an image's metadata, as sentences. Pure, so the test suite can feed it bytes.
//
// Every committed image is searched for a record that an image generator made it (a C2PA or JUMBF block, an AI digital
// source type, a generator's name or prompt in a metadata block). An image added or changed in the push or pull request
// must also carry the record membership/image-metadata.mjs writes (the page it is published on) and nothing else beyond
// the colour profile and orientation. Publishing through the network writes that record; a file committed by hand gets
// it from `npm run images:metadata -- <path>`.
import { generationRecords, readImageRecord, pageUrlForImagePath, tooCloseToCapForRecord, strayMetadata, isBareImagePath } from '../../membership/image-metadata.mjs';
import { imageKind } from '../../membership/image-containers.mjs';

/** The folders whose images are published: content, the site's own images and its source assets. */
export const IMAGE_RECORD_ROOTS = Object.freeze(['house', 'members', 'public', 'src']);

/** True for a repository path check-media holds to the image metadata rule. public/extension is a build copy. */
export function isRecordCheckedImage(rel) {
  const p = String(rel ?? '');
  return /\.(png|jpe?g|webp|gif)$/i.test(p) && !p.startsWith('public/extension/') && IMAGE_RECORD_ROOTS.some((r) => p.startsWith(`${r}/`));
}

const fix = (rel) => `run npm run images:metadata -- ${rel} and commit the result`;

/**
 * The problems with one image: `rel` is its repository path, `bytes` its contents, `changed` whether this push or pull
 * request added or changed it. A generation record fails anywhere; a missing or wrong page record, or stray metadata,
 * fails only on a changed file. A GIF carries no record (few readers parse GIF XMP), nor does a call-to-action card
 * image (its own rule refuses any XMP), and an image within 4 KB of the
 * 1 MB cap is allowed to go without one, because writing it would push the image over the cap.
 */
export function imageRecordProblems({ rel, bytes, changed = false }) {
  const kind = imageKind(bytes);
  if (!kind) return [`${rel} is not a png, jpeg, webp or gif file, whatever its name says`];
  const gen = generationRecords(bytes);
  if (gen === null) return [`${rel} could not be read block by block, so its metadata cannot be checked; export it again (webp is safest)`];
  const out = [];
  if (gen.length) out.push(`${rel} carries ${gen.join(', ')}; no published image may record that an image generator made it (${fix(rel)})`);
  if (!changed) return out;
  const stray = strayMetadata(bytes) || [];
  if (stray.length) out.push(`${rel} carries metadata besides its record (${[...new Set(stray)].join(', ')}) (${fix(rel)})`);
  if (kind === 'gif' || isBareImagePath(rel) || tooCloseToCapForRecord(bytes.length)) return out;
  const rec = readImageRecord(bytes);
  const want = pageUrlForImagePath(rel);
  if (!rec.pageUrl) out.push(`${rel} has no record of the page it is published on (${fix(rel)})`);
  else if (rec.pageUrl !== want) out.push(`${rel} says it is published at ${rec.pageUrl}, but it is at ${want} (${fix(rel)})`);
  return out;
}
