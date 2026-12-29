// sow-517: the container half of image metadata. Walks a JPEG, PNG, WebP or GIF file block by block, reports every
// metadata block it holds, and rebuilds the file keeping only what changes how the image LOOKS (colour profiles, the
// JPEG JFIF and Adobe blocks, an orientation, animation control) plus the metadata blocks the caller hands it. The
// image data itself is copied byte for byte, so the pixels never change: nothing here decodes or re-encodes.
//
// Node-free and pure (Uint8Array in, Uint8Array out), so the signup Worker, the scripts and the tests share it.
// membership/image-metadata.mjs decides WHAT to write; this file only knows how each format stores it.

const enc = new TextEncoder();
const latin1 = (b, s = 0, e = b.length) => { let out = ''; for (let i = s; i < e; i++) out += String.fromCharCode(b[i]); return out; };
const utf8 = (b, s = 0, e = b.length) => new TextDecoder().decode(b.subarray(s, e));
const u16be = (b, i) => (b[i] << 8) | b[i + 1];
const u32be = (b, i) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
const u32le = (b, i) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16)) + ((b[i + 3] << 24) >>> 0);
const startsWith = (b, s, at = 0) => { for (let i = 0; i < s.length; i++) if (b[at + i] !== s.charCodeAt(i)) return false; return true; };

/** Join byte arrays into one. */
export function concatBytes(parts) {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** 'jpeg' | 'png' | 'webp' | 'gif' | null, from the file's signature (never from its name). */
export function imageKind(b) {
  if (!(b instanceof Uint8Array) || b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b[0] === 0x89 && startsWith(b, 'PNG', 1)) return 'png';
  if (startsWith(b, 'RIFF') && startsWith(b, 'WEBP', 8)) return 'webp';
  if (startsWith(b, 'GIF87a') || startsWith(b, 'GIF89a')) return 'gif';
  return null;
}

// ---- orientation: the one EXIF value that changes how a photo looks ----------------------------------------------

/** The EXIF orientation (1 to 8) in a TIFF block (the bytes after "Exif\0\0"), or null. */
export function tiffOrientation(t) {
  if (!t || t.length < 8) return null;
  const le = t[0] === 0x49 && t[1] === 0x49;
  if (!le && !(t[0] === 0x4d && t[1] === 0x4d)) return null;
  const r16 = (i) => (le ? t[i] | (t[i + 1] << 8) : u16be(t, i));
  const r32 = (i) => (le ? u32le(t, i) : u32be(t, i));
  const ifd = r32(4);
  if (ifd + 2 > t.length) return null;
  const n = r16(ifd);
  for (let k = 0; k < n; k++) {
    const e = ifd + 2 + k * 12;
    if (e + 12 > t.length) return null;
    if (r16(e) === 0x0112) { const v = r16(e + 8); return v >= 1 && v <= 8 ? v : null; }
  }
  return null;
}

/** The ASCII values of a few IFD0 tags in a TIFF block: { artist, copyright, software, description }. */
export function tiffStrings(t) {
  const out = {};
  if (!t || t.length < 8) return out;
  const le = t[0] === 0x49 && t[1] === 0x49;
  if (!le && !(t[0] === 0x4d && t[1] === 0x4d)) return out;
  const r16 = (i) => (le ? t[i] | (t[i + 1] << 8) : u16be(t, i));
  const r32 = (i) => (le ? u32le(t, i) : u32be(t, i));
  const ifd = r32(4);
  if (ifd + 2 > t.length) return out;
  const want = { 0x013b: 'artist', 0x8298: 'copyright', 0x0131: 'software', 0x010e: 'description' };
  const n = r16(ifd);
  for (let k = 0; k < n; k++) {
    const e = ifd + 2 + k * 12;
    if (e + 12 > t.length) break;
    const key = want[r16(e)];
    if (!key || r16(e + 2) !== 2) continue; // ASCII only
    const count = r32(e + 4);
    const at = count <= 4 ? e + 8 : r32(e + 8);
    if (at + count > t.length) continue;
    out[key] = latin1(t, at, at + count).replace(/\0+$/, '').trim();
  }
  return out;
}

/** A minimal big-endian TIFF block holding only an orientation, for the files that need one kept. */
export function orientationTiff(v) {
  return Uint8Array.from([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, v, 0, 0, 0, 0, 0, 0, 0, 0]);
}

// ---- JPEG --------------------------------------------------------------------------------------------------------

const XMP_NS = 'http://ns.adobe.com/xap/1.0/\0';
const isMetaMarker = (m) => (m >= 0xe0 && m <= 0xef) || m === 0xfe;

/** A label for one JPEG metadata segment: what a report or a test can name. */
function jpegLabel(m, b, s) {
  if (m === 0xfe) return 'COM';
  if (m === 0xe0) return startsWith(b, 'JFIF\0', s) ? 'JFIF' : 'APP0';
  if (m === 0xe1) return startsWith(b, 'Exif\0\0', s) ? 'EXIF' : startsWith(b, XMP_NS, s) ? 'XMP' : startsWith(b, 'http://ns.adobe.com/xmp/extension/', s) ? 'XMP-extended' : 'APP1';
  if (m === 0xe2) return startsWith(b, 'ICC_PROFILE\0', s) ? 'ICC' : startsWith(b, 'MPF\0', s) ? 'MPF' : 'APP2';
  if (m === 0xeb) return 'JUMBF';
  if (m === 0xed) return startsWith(b, 'Photoshop 3.0\0', s) ? 'IPTC' : 'APP13';
  if (m === 0xee) return startsWith(b, 'Adobe', s) ? 'Adobe' : 'APP14';
  return `APP${m - 0xe0}`;
}

/**
 * Parse a JPEG into its kept segments, its metadata blocks and its scan data. Null when the file cannot be walked,
 * which every caller treats as "leave it alone and say so", never as "clean".
 */
function parseJpeg(b) {
  const head = []; // non-metadata segments before the first scan, plus kept metadata
  const meta = []; // { label, data } for every metadata segment, kept or not
  let i = 2;
  const body = [];
  let inScan = false;
  while (i < b.length) {
    if (inScan) {
      let j = i;
      while (j < b.length - 1 && !(b[j] === 0xff && b[j + 1] !== 0x00 && !(b[j + 1] >= 0xd0 && b[j + 1] <= 0xd7))) j++;
      if (j >= b.length - 1) { body.push(b.subarray(i)); return { head, meta, body, trailing: 0 }; }
      body.push(b.subarray(i, j));
      i = j;
      inScan = false;
      continue;
    }
    if (b[i] !== 0xff) return null;
    while (b[i + 1] === 0xff) i++;
    const m = b[i + 1];
    if (m === undefined) return null;
    if (m === 0xd9) { body.push(b.subarray(i, i + 2)); return { head, meta, body, trailing: b.length - (i + 2) }; }
    if ((m >= 0xd0 && m <= 0xd7) || m === 0x01) { (body.length ? body : head).push(b.subarray(i, i + 2)); i += 2; continue; }
    if (i + 4 > b.length) return null;
    const len = u16be(b, i + 2);
    if (len < 2 || i + 2 + len > b.length) return null;
    const seg = b.subarray(i, i + 2 + len);
    if (isMetaMarker(m)) {
      const label = jpegLabel(m, b, i + 4);
      meta.push({ label, data: b.subarray(i + 4, i + 2 + len), seg, inScan: body.length > 0 });
    } else if (m === 0xda || body.length) {
      body.push(seg);
    } else {
      head.push(seg);
    }
    i += 2 + len;
    if (m === 0xda) inScan = true;
  }
  // A file that stops cleanly between segments (no end marker) is truncated, not unreadable: every block was walked.
  return i === b.length ? { head, meta, body, trailing: 0 } : null;
}

function jpegSegment(marker, payload) {
  const len = payload.length + 2;
  if (len > 0xffff) return null;
  return concatBytes([Uint8Array.from([0xff, marker, len >> 8, len & 0xff]), payload]);
}

// ---- PNG ---------------------------------------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(bytes) { let c = 0xffffffff; for (const x of bytes) c = CRC_TABLE[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

// Chunks that change how a PNG looks or animates. Everything else ancillary is metadata and goes.
const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'cHRM', 'gAMA', 'iCCP', 'sBIT', 'sRGB', 'bKGD', 'hIST',
  'pHYs', 'sPLT', 'acTL', 'fcTL', 'fdAT', 'cICP', 'mDCv', 'cLLi']);

function parsePng(b) {
  const chunks = [];
  let i = 8;
  while (i + 12 <= b.length) {
    const len = u32be(b, i);
    const type = latin1(b, i + 4, i + 8);
    if (i + 12 + len > b.length) return null;
    chunks.push({ type, data: b.subarray(i + 8, i + 8 + len), raw: b.subarray(i, i + 12 + len) });
    i += 12 + len;
    if (type === 'IEND') return { chunks, trailing: b.length - i };
  }
  // Stopped cleanly between chunks with no IEND: truncated, and every chunk was still walked.
  return i === b.length ? { chunks, trailing: 0 } : null;
}

function pngChunk(type, data) {
  const head = new Uint8Array(8);
  const n = data.length;
  head[0] = n >>> 24; head[1] = (n >>> 16) & 0xff; head[2] = (n >>> 8) & 0xff; head[3] = n & 0xff;
  for (let k = 0; k < 4; k++) head[4 + k] = type.charCodeAt(k);
  const c = crc32(concatBytes([head.subarray(4), data]));
  return concatBytes([head, data, Uint8Array.from([c >>> 24, (c >>> 16) & 0xff, (c >>> 8) & 0xff, c & 0xff])]);
}

/** The text of a PNG tEXt or uncompressed iTXt chunk: { key, text } (a compressed iTXt keeps its key only). */
function pngText(type, d) {
  const z = d.indexOf(0);
  if (z < 0) return null;
  const key = latin1(d, 0, z);
  if (type === 'tEXt') return { key, text: latin1(d, z + 1) };
  if (type === 'zTXt') return { key, text: '' };
  if (type === 'iTXt') {
    const compressed = d[z + 1] === 1;
    let p = z + 3;
    p = d.indexOf(0, p) + 1; // language tag
    if (p <= 0) return { key, text: '' };
    p = d.indexOf(0, p) + 1; // translated keyword
    if (p <= 0) return { key, text: '' };
    return { key, text: compressed ? '' : utf8(d, p) };
  }
  return null;
}

// ---- WebP --------------------------------------------------------------------------------------------------------

const WEBP_IMAGE = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP']);

function parseWebp(b) {
  const size = u32le(b, 4);
  const end = Math.min(b.length, 8 + size);
  const chunks = [];
  let i = 12;
  while (i + 8 <= end) {
    const type = latin1(b, i, i + 4);
    const len = u32le(b, i + 4);
    if (i + 8 + len > end) return null;
    chunks.push({ type, data: b.subarray(i + 8, i + 8 + len) });
    i += 8 + len + (len & 1);
  }
  return i >= end - 1 ? { chunks } : null;
}

function webpChunk(type, data) {
  const head = new Uint8Array(8);
  for (let k = 0; k < 4; k++) head[k] = type.charCodeAt(k);
  const n = data.length;
  head[4] = n & 0xff; head[5] = (n >>> 8) & 0xff; head[6] = (n >>> 16) & 0xff; head[7] = (n >>> 24) & 0xff;
  return concatBytes(n & 1 ? [head, data, new Uint8Array(1)] : [head, data]);
}

/** Canvas size and alpha of a WebP without a VP8X header, read from its one image chunk. */
function webpCanvas(chunks) {
  const vp8x = chunks.find((c) => c.type === 'VP8X');
  if (vp8x && vp8x.data.length >= 10) {
    const d = vp8x.data;
    return { width: 1 + (d[4] | (d[5] << 8) | (d[6] << 16)), height: 1 + (d[7] | (d[8] << 8) | (d[9] << 16)), flags: d[0] };
  }
  const vp8 = chunks.find((c) => c.type === 'VP8 ');
  if (vp8 && vp8.data.length >= 10 && vp8.data[3] === 0x9d && vp8.data[4] === 0x01 && vp8.data[5] === 0x2a) {
    const d = vp8.data;
    return { width: (d[6] | (d[7] << 8)) & 0x3fff, height: (d[8] | (d[9] << 8)) & 0x3fff, flags: 0 };
  }
  const vp8l = chunks.find((c) => c.type === 'VP8L');
  if (vp8l && vp8l.data.length >= 5 && vp8l.data[0] === 0x2f) {
    const bits = u32le(vp8l.data, 1);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1, flags: (bits >>> 28) & 1 ? 0x10 : 0 };
  }
  return null;
}

// ---- GIF ---------------------------------------------------------------------------------------------------------

// Application extensions that control playback or colour. Every other extension is metadata (comments, XMP).
const GIF_KEEP_APPS = new Set(['NETSCAPE2.0', 'ANIMEXTS1.0', 'ICCRGBG1012']);

function gifSubBlocksEnd(b, i) {
  while (i < b.length) { const n = b[i]; if (n === 0) return i + 1; i += 1 + n; }
  return -1;
}

function parseGif(b) {
  if (b.length < 13) return null;
  let i = 13;
  if (b[10] & 0x80) i += 3 * (1 << ((b[10] & 7) + 1));
  const keep = [b.subarray(0, i)];
  const meta = [];
  while (i < b.length) {
    const t = b[i];
    if (t === 0x3b) { keep.push(b.subarray(i, i + 1)); return { keep, meta, trailing: b.length - (i + 1) }; }
    if (t === 0x2c) {
      let j = i + 10;
      if (j > b.length) return null;
      if (b[i + 9] & 0x80) j += 3 * (1 << ((b[i + 9] & 7) + 1));
      const end = gifSubBlocksEnd(b, j + 1);
      if (end < 0) return null;
      keep.push(b.subarray(i, end));
      i = end;
      continue;
    }
    if (t !== 0x21) return null;
    const label = b[i + 1];
    const end = gifSubBlocksEnd(b, i + 2);
    if (end < 0) return null;
    const block = b.subarray(i, end);
    if (label === 0xf9 || label === 0x01) keep.push(block);
    else if (label === 0xff) {
      const app = b[i + 2] === 11 ? latin1(b, i + 3, i + 14) : '';
      if (GIF_KEEP_APPS.has(app)) keep.push(block);
      else meta.push({ label: app.startsWith('XMP Data') ? 'XMP' : `app:${app}`, data: block });
    } else meta.push({ label: label === 0xfe ? 'COM' : `ext:${label}`, data: block });
    i = end;
  }
  // Stopped cleanly between blocks with no trailer: truncated, and every block was still walked.
  return i === b.length ? { keep, meta, trailing: 0 } : null;
}

// ---- the two entry points ----------------------------------------------------------------------------------------

/**
 * Every metadata block in an image: `{ kind, blocks: [{ label, text }], orientation, exif, iptc, xmp, trailing }`, or
 * null when the file is not one of the four formats or cannot be walked. `text` is the block read as latin1, which is
 * what a marker search needs; `xmp` is the XMP packet read as UTF-8; `exif` and `iptc` are the raw payloads.
 */
export function readContainers(b) {
  const kind = imageKind(b);
  const out = { kind, blocks: [], orientation: null, exif: null, iptc: null, xmp: null, icc: false, trailing: 0 };
  if (kind === 'jpeg') {
    const p = parseJpeg(b);
    if (!p) return null;
    for (const m of p.meta) {
      out.blocks.push({ label: m.label, text: latin1(m.data) });
      if (m.label === 'EXIF') { out.exif = m.data.subarray(6); out.orientation = tiffOrientation(out.exif) ?? out.orientation; }
      if (m.label === 'XMP') out.xmp = utf8(m.data, XMP_NS.length);
      if (m.label === 'IPTC') out.iptc = m.data;
      if (m.label === 'ICC') out.icc = true;
    }
    out.trailing = p.trailing;
    if (p.trailing > 0) out.blocks.push({ label: 'trailing', text: latin1(b, b.length - p.trailing) });
    return out;
  }
  if (kind === 'png') {
    const p = parsePng(b);
    if (!p) return null;
    for (const c of p.chunks) {
      if (PNG_KEEP.has(c.type)) { if (c.type === 'iCCP') out.icc = true; continue; }
      const t = pngText(c.type, c.data);
      const isXmp = t && t.key === 'XML:com.adobe.xmp';
      out.blocks.push({ label: isXmp ? 'XMP' : c.type, key: t?.key, text: t ? `${t.key}\n${t.text}` : latin1(c.data) });
      if (t && t.key === 'XML:com.adobe.xmp' && t.text) out.xmp = t.text;
      if (c.type === 'eXIf') { out.exif = c.data; out.orientation = tiffOrientation(c.data); }
    }
    out.trailing = p.trailing;
    return out;
  }
  if (kind === 'webp') {
    const p = parseWebp(b);
    if (!p) return null;
    for (const c of p.chunks) {
      if (WEBP_IMAGE.has(c.type)) { if (c.type === 'ICCP') out.icc = true; continue; }
      out.blocks.push({ label: c.type.trim(), text: latin1(c.data) });
      if (c.type === 'XMP ') out.xmp = utf8(c.data);
      if (c.type === 'EXIF') {
        const t = startsWith(c.data, 'Exif\0\0') ? c.data.subarray(6) : c.data;
        out.exif = t; out.orientation = tiffOrientation(t);
      }
    }
    return out;
  }
  if (kind === 'gif') {
    const p = parseGif(b);
    if (!p) return null;
    for (const m of p.meta) {
      out.blocks.push({ label: m.label, text: latin1(m.data) });
      if (m.label === 'XMP') out.xmp = utf8(m.data, 14);
    }
    out.trailing = p.trailing;
    return out;
  }
  return null;
}

/**
 * The image rebuilt with every metadata block removed, keeping colour profiles, the JPEG JFIF and Adobe blocks, an
 * orientation other than 1 (as a minimal EXIF block) and animation control, then `xmp` written in the format's own
 * place (a GIF gets none: few readers parse GIF XMP). Image data is copied byte for byte. Null when the file cannot be
 * walked or the XMP does not fit (a JPEG segment holds at most 64 KB).
 */
export function rebuildImage(b, { xmp = null } = {}) {
  const kind = imageKind(b);
  const xmpBytes = xmp ? enc.encode(xmp) : null;
  if (kind === 'jpeg') {
    const p = parseJpeg(b);
    if (!p) return null;
    const orientation = (() => { const e = p.meta.find((m) => m.label === 'EXIF'); return e ? tiffOrientation(e.data.subarray(6)) : null; })();
    const jfif = p.meta.find((m) => m.label === 'JFIF' && !m.inScan);
    const kept = p.meta.filter((m) => !m.inScan && (m.label === 'ICC' || m.label === 'Adobe')).map((m) => m.seg);
    const parts = [Uint8Array.from([0xff, 0xd8])];
    if (jfif) parts.push(jfif.seg);
    if (orientation && orientation !== 1) parts.push(jpegSegment(0xe1, concatBytes([enc.encode('Exif\0\0'), orientationTiff(orientation)])));
    if (xmpBytes) {
      const seg = jpegSegment(0xe1, concatBytes([enc.encode(XMP_NS), xmpBytes]));
      if (!seg) return null;
      parts.push(seg);
    }
    parts.push(...kept, ...p.head, ...p.body);
    return concatBytes(parts);
  }
  if (kind === 'png') {
    const p = parsePng(b);
    if (!p) return null;
    const exif = p.chunks.find((c) => c.type === 'eXIf');
    const orientation = exif ? tiffOrientation(exif.data) : null;
    const parts = [b.subarray(0, 8)];
    for (const c of p.chunks) {
      if (!PNG_KEEP.has(c.type) && /^[a-z]/.test(c.type)) continue; // ancillary metadata goes
      if (!PNG_KEEP.has(c.type) && !/^[a-z]/.test(c.type)) { parts.push(c.raw); continue; } // an unknown critical chunk stays
      parts.push(c.raw);
      if (c.type === 'IHDR') {
        if (orientation && orientation !== 1) parts.push(pngChunk('eXIf', orientationTiff(orientation)));
        if (xmpBytes) parts.push(pngChunk('iTXt', concatBytes([enc.encode('XML:com.adobe.xmp'), Uint8Array.from([0, 0, 0, 0, 0]), xmpBytes])));
      }
    }
    return concatBytes(parts);
  }
  if (kind === 'webp') {
    const p = parseWebp(b);
    if (!p) return null;
    const canvas = webpCanvas(p.chunks);
    if (!canvas) return null;
    const exif = p.chunks.find((c) => c.type === 'EXIF');
    const exifT = exif ? (startsWith(exif.data, 'Exif\0\0') ? exif.data.subarray(6) : exif.data) : null;
    const orientation = exifT ? tiffOrientation(exifT) : null;
    const image = p.chunks.filter((c) => WEBP_IMAGE.has(c.type) && c.type !== 'VP8X');
    const icc = image.some((c) => c.type === 'ICCP');
    const anim = image.some((c) => c.type === 'ANIM');
    const alpha = Boolean(canvas.flags & 0x10) || image.some((c) => c.type === 'ALPH');
    const withExif = Boolean(orientation && orientation !== 1);
    const needsX = Boolean(xmpBytes) || withExif || icc || anim || alpha;
    const order = (c) => ({ ICCP: 0, ANIM: 1 }[c.type] ?? 2);
    const parts = [];
    if (needsX) {
      const d = new Uint8Array(10);
      d[0] = (icc ? 0x20 : 0) | (alpha ? 0x10 : 0) | (withExif ? 0x08 : 0) | (xmpBytes ? 0x04 : 0) | (anim ? 0x02 : 0);
      const w = canvas.width - 1;
      const h = canvas.height - 1;
      d[4] = w & 0xff; d[5] = (w >>> 8) & 0xff; d[6] = (w >>> 16) & 0xff;
      d[7] = h & 0xff; d[8] = (h >>> 8) & 0xff; d[9] = (h >>> 16) & 0xff;
      parts.push(webpChunk('VP8X', d));
    }
    for (const c of [...image].sort((a, z) => order(a) - order(z))) parts.push(webpChunk(c.type, c.data));
    if (withExif) parts.push(webpChunk('EXIF', orientationTiff(orientation)));
    if (xmpBytes) parts.push(webpChunk('XMP ', xmpBytes));
    const body = concatBytes([enc.encode('WEBP'), ...parts]);
    const head = new Uint8Array(8);
    head.set(enc.encode('RIFF'));
    const n = body.length;
    head[4] = n & 0xff; head[5] = (n >>> 8) & 0xff; head[6] = (n >>> 16) & 0xff; head[7] = (n >>> 24) & 0xff;
    return concatBytes([head, body]);
  }
  if (kind === 'gif') {
    const p = parseGif(b);
    if (!p) return null;
    return concatBytes(p.keep);
  }
  return null;
}
