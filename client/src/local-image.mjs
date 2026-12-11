// Node only. Reads an image from disk for the local agent server's prepare_listing, which takes `{ name, path }`
// so a full-size image never has to be typed out as base64 (that broke past about 7,000 characters and once
// shipped four 320x200 screenshots into a live project). The operation itself stays node-free because the
// extension bundles it; this module reaches it only through the Node host's context (context.mjs), and the
// extension context simply has no `readLocalImage`.
//
// It uploads images and nothing else: a file is refused unless it is a regular file of at most 1 MB whose first
// bytes are a PNG, JPEG, GIF or WebP signature. That keeps an agent from staging an arbitrary local file into the
// network's private image store by naming it in `path`.

import fs from 'node:fs';
import path from 'node:path';
import { DRAFT_IMAGE_MAX_BYTES } from '../../membership/draft-images.mjs';

/** The image kind from the first bytes, or null. Pure. */
export function imageKindOf(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(0);
  const at = (i, ...vals) => vals.every((v, k) => b[i + k] === v);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'png';
  if (at(0, 0xff, 0xd8, 0xff)) return 'jpeg';
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'gif';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'webp';
  return null;
}

/**
 * `{ dataBase64, kind }` for an image file, or a thrown Error whose message says what is wrong. A relative path
 * resolves against `cwd`.
 */
export function readLocalImage(filePath, { cwd = process.cwd() } = {}) {
  const raw = String(filePath ?? '').trim();
  if (!raw) throw new Error('the path is empty');
  const full = path.resolve(cwd, raw);
  let st;
  try { st = fs.statSync(full); } catch { throw new Error(`no file at ${raw}`); }
  if (!st.isFile()) throw new Error(`${raw} is not a file`);
  if (st.size > DRAFT_IMAGE_MAX_BYTES) throw new Error(`${raw} is over 1 MB`);
  const bytes = fs.readFileSync(full);
  const kind = imageKindOf(bytes);
  if (!kind) throw new Error(`${raw} is not a PNG, JPEG, GIF or WebP image`);
  return { dataBase64: bytes.toString('base64'), kind };
}
