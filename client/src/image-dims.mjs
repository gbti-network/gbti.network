// sow-509: the pixel size of an image, read from its file header. Node-free (the agent server, the extension and the
// website all import it) and dependency-free: PNG, GIF, JPEG and WebP each say their size in the first few hundred
// bytes, so nothing is decoded. Returns null for anything it cannot read, and a caller treats null as "not measured",
// never as "fine" (scripts/lib/media-rules.mjs undersizeProblem holds the same line for the build).

/** Decode base64 (a data: URL header and whitespace allowed) to bytes, or null when it is not base64. */
export function base64ToBytes(b64) {
  const s = String(b64 ?? '').replace(/^data:[^,]*;base64,/i, '').replace(/\s+/g, '');
  if (!s || !/^[A-Za-z0-9+/]*={0,2}$/.test(s)) return null;
  try {
    if (typeof atob === 'function') {
      const bin = atob(s);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    return new Uint8Array(Buffer.from(s, 'base64'));
  } catch {
    return null;
  }
}

const be16 = (b, i) => (b[i] << 8) | b[i + 1];
const le16 = (b, i) => b[i] | (b[i + 1] << 8);
const be32 = (b, i) => ((b[i] << 24) >>> 0) + ((b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]);
const le24 = (b, i) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
const ascii = (b, i, n) => String.fromCharCode(...b.subarray(i, i + n));

// The JPEG start-of-frame markers that carry the size (baseline, progressive, lossless, arithmetic). Not C4, C8 or
// CC, which are tables, not frames.
const JPEG_SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/** `{ kind: 'png'|'gif'|'jpeg'|'webp', width, height }` for an image's bytes, or null when they are not one of those. */
export function imageInfo(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : null;
  if (!b || b.length < 12) return null;
  if (b[0] === 0x89 && ascii(b, 1, 3) === 'PNG' && b.length >= 24) {
    return { kind: 'png', width: be32(b, 16), height: be32(b, 20) };
  }
  if (ascii(b, 0, 3) === 'GIF' && b.length >= 10) {
    return { kind: 'gif', width: le16(b, 6), height: le16(b, 8) };
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const marker = b[i + 1];
      if (marker === 0xff) { i++; continue; } // fill byte
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; } // no length
      if (JPEG_SOF.has(marker)) return { kind: 'jpeg', width: be16(b, i + 7), height: be16(b, i + 5) };
      i += 2 + be16(b, i + 2);
    }
    return null;
  }
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP' && b.length >= 30) {
    const chunk = ascii(b, 12, 4);
    if (chunk === 'VP8 ') return { kind: 'webp', width: le16(b, 26) & 0x3fff, height: le16(b, 28) & 0x3fff };
    if (chunk === 'VP8L') {
      const b0 = b[21], b1 = b[22], b2 = b[23], b3 = b[24];
      return { kind: 'webp', width: 1 + (((b1 & 0x3f) << 8) | b0), height: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)) };
    }
    if (chunk === 'VP8X') return { kind: 'webp', width: 1 + le24(b, 24), height: 1 + le24(b, 27) };
    return null;
  }
  return null;
}
