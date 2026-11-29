// Test helpers: tiny synthetic JPEG-shaped files with EXIF (no real pixels needed by the parsers).
export function exifJpeg({ orientation = 1, date = null, width = 40, height = 30, gps = true, extra = 0 } = {}) {
  const tiff = new Uint8Array(200);
  const dv = new DataView(tiff.buffer);
  tiff.set([0x49, 0x49, 42, 0]); dv.setUint32(4, 8, true);
  const entries = [[0x0112, 3, 1, orientation]];
  if (date) entries.push([0x8769, 4, 1, 50]);
  if (gps) entries.push([0x8825, 4, 1, 90]);
  dv.setUint16(8, entries.length, true);
  entries.forEach(([tag, type, count, value], i) => {
    const e = 10 + i * 12;
    dv.setUint16(e, tag, true); dv.setUint16(e + 2, type, true); dv.setUint32(e + 4, count, true);
    if (type === 3) dv.setUint16(e + 8, value, true); else dv.setUint32(e + 8, value, true);
  });
  if (date) {
    dv.setUint16(50, 1, true);
    dv.setUint16(52, 0x9003, true); dv.setUint16(54, 2, true); dv.setUint32(56, 20, true); dv.setUint32(60, 68, true);
    for (let i = 0; i < date.length; i++) tiff[68 + i] = date.charCodeAt(i);
  }
  if (gps) { dv.setUint16(90, 1, true); dv.setUint16(92, 0x0002, true); dv.setUint16(94, 2, true); dv.setUint32(96, 2, true); tiff[100] = 0x4e; }
  const app1Len = 2 + 6 + 120;
  const out = [0xff, 0xd8, 0xff, 0xe1, app1Len >> 8, app1Len & 255, 0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff.subarray(0, 120)];
  out.push(0xff, 0xc0, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0);
  for (let i = 0; i < extra; i++) out.push(i & 255);
  out.push(0xff, 0xd9);
  return Uint8Array.from(out);
}
