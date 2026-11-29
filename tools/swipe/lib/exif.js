// Minimal metadata reader: EXIF orientation and capture date, and (for the Mac side) the image size.
// It reads only those tags. It never reads GPS, maker notes, names, or any text field.
const ASCII = (bytes, at, n) => String.fromCharCode(...bytes.subarray(at, at + n));

function findTiff(bytes) {
  const limit = Math.min(bytes.length - 8, 2 * 1024 * 1024);
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let at = 2;
    while (at + 4 < bytes.length && bytes[at] === 0xff) {
      const marker = bytes[at + 1];
      if (marker === 0xda || marker === 0xd9) break;
      const len = (bytes[at + 2] << 8) | bytes[at + 3];
      if (marker === 0xe1 && ASCII(bytes, at + 4, 4) === 'Exif' && bytes[at + 8] === 0 && bytes[at + 9] === 0) return at + 10;
      at += 2 + len;
    }
  }
  // HEIC and others: look for the Exif header inside the file.
  for (let i = 0; i < limit; i++) {
    if (bytes[i] === 0x45 && bytes[i + 1] === 0x78 && bytes[i + 2] === 0x69 && bytes[i + 3] === 0x66 && bytes[i + 4] === 0 && bytes[i + 5] === 0) {
      const a = bytes[i + 6]; const b = bytes[i + 7];
      if ((a === 0x49 && b === 0x49) || (a === 0x4d && b === 0x4d)) return i + 6;
    }
  }
  return -1;
}

export function readExif(bytes) {
  const out = { orientation: 1, captured: null };
  const base = findTiff(bytes);
  if (base < 0) return out;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const little = bytes[base] === 0x49;
  const u16 = (o) => (o + 2 <= bytes.length ? view.getUint16(o, little) : 0);
  const u32 = (o) => (o + 4 <= bytes.length ? view.getUint32(o, little) : 0);
  const readIfd = (offset, wanted) => {
    const found = {};
    const start = base + offset;
    const count = Math.min(u16(start), 200);
    for (let i = 0; i < count; i++) {
      const e = start + 2 + i * 12;
      const tag = u16(e);
      if (!wanted.includes(tag)) continue;
      const type = u16(e + 2);
      const n = u32(e + 4);
      if (type === 3) found[tag] = u16(e + 8);
      else if (type === 4) found[tag] = u32(e + 8);
      else if (type === 2 && n >= 19 && n < 64) found[tag] = ASCII(bytes, base + u32(e + 8), 19);
    }
    return found;
  };
  try {
    const ifd0 = readIfd(u32(base + 4), [0x0112, 0x0132, 0x8769]);
    if (ifd0[0x0112] >= 1 && ifd0[0x0112] <= 8) out.orientation = ifd0[0x0112];
    let date = null;
    if (ifd0[0x8769]) {
      const sub = readIfd(ifd0[0x8769], [0x9003, 0x9004]);
      date = sub[0x9003] || sub[0x9004] || null;
    }
    date = date || ifd0[0x0132] || null;
    const m = date && /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(date);
    if (m && m[1] !== '0000') out.captured = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`;
  } catch { /* leave defaults */ }
  return out;
}

// Pixel size from the file header (JPEG start-of-frame, or the largest HEIC 'ispe' box), turned the right way up.
export function readSize(bytes, orientation = 1) {
  let w = 0; let h = 0;
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let at = 2;
    while (at + 9 < bytes.length && bytes[at] === 0xff) {
      const marker = bytes[at + 1];
      const len = (bytes[at + 2] << 8) | bytes[at + 3];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        h = (bytes[at + 5] << 8) | bytes[at + 6];
        w = (bytes[at + 7] << 8) | bytes[at + 8];
        break;
      }
      at += 2 + len;
    }
  } else {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const limit = Math.min(bytes.length - 16, 4 * 1024 * 1024);
    for (let i = 4; i < limit; i++) {
      if (bytes[i] === 0x69 && bytes[i + 1] === 0x73 && bytes[i + 2] === 0x70 && bytes[i + 3] === 0x65) { // 'ispe'
        const bw = view.getUint32(i + 8); const bh = view.getUint32(i + 12);
        if (bw * bh > w * h) { w = bw; h = bh; }
      }
    }
  }
  return orientation >= 5 ? { width: h, height: w } : { width: w, height: h };
}
