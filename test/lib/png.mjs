// A PNG header with a given size: enough for client/src/image-dims.mjs to measure it and for the image rules to judge
// it. Used by the sow-511 tests, which need staged images without real picture files.
export function png(w, h) {
  const b = new Uint8Array(64);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const v = new DataView(b.buffer);
  v.setUint32(16, w);
  v.setUint32(20, h);
  b[24] = 8; b[25] = 6;
  return b;
}
export const pngBase64 = (w, h) => Buffer.from(png(w, h)).toString('base64');
