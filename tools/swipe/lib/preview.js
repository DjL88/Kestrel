// Node, pure parsing: find the camera's EMBEDDED JPEG preview inside a RAW file by reading only a few small pieces of it.
// Nothing here decodes the RAW image data (no demosaic), and the RAW is only ever read. A `reader` is
// { size, read(offset, length) -> Promise<Uint8Array> }, so tests can use memory and the tool can use a read-only file handle.

const EXIF_ORIENTATION = 0x0112;
const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 };

export function memoryReader(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return { size: b.length, async read(offset, length) { return b.subarray(Math.max(0, offset), Math.max(0, Math.min(b.length, offset + length))); } };
}

// ---- JPEG
// Walks segments from the start. Returns { width, height, sof (the marker, e.g. 0xC0), lossy, orientation, hasExif } or null.
export function jpegInfo(b) {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let p = 2; let orientation = null; let hasExif = false;
  while (p + 4 <= b.length) {
    if (b[p] !== 0xff) return null;
    const m = b[p + 1];
    if (m === 0xff) { p++; continue; }
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) { p += 2; continue; }
    const len = (b[p + 2] << 8) | b[p + 3];
    if (m === 0xe1 && b[p + 4] === 0x45 && b[p + 5] === 0x78 && b[p + 6] === 0x69 && b[p + 7] === 0x66) { hasExif = true; orientation = exifOrientation(b.subarray(p + 10, p + 2 + len)); }
    if ((m >= 0xc0 && m <= 0xcf) && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      if (p + 9 > b.length) return null;
      return { width: (b[p + 7] << 8) | b[p + 8], height: (b[p + 5] << 8) | b[p + 6], sof: m, lossy: m === 0xc0 || m === 0xc1 || m === 0xc2, orientation, hasExif };
    }
    if (m === 0xda) return null;
    p += 2 + len;
  }
  return null;
}

// Orientation (1 to 8) from an Exif TIFF block (the bytes after "Exif\0\0"), or null.
export function exifOrientation(tiff) {
  if (tiff.length < 12) return null;
  const le = tiff[0] === 0x49 && tiff[1] === 0x49; const be = tiff[0] === 0x4d && tiff[1] === 0x4d;
  if (!le && !be) return null;
  const dv = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const ifd = dv.getUint32(4, le);
  if (ifd + 2 > tiff.length) return null;
  const n = dv.getUint16(ifd, le);
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > tiff.length) break;
    if (dv.getUint16(e, le) === EXIF_ORIENTATION) { const v = dv.getUint16(e + 8, le); return v >= 1 && v <= 8 ? v : null; }
  }
  return null;
}

// Removes metadata segments that can carry location or camera details (Exif/XMP APP1, IPTC APP13, comments) and keeps
// the colour profile (APP2) and Adobe marker (APP14), which the picture needs to look right. Returns a new Uint8Array.
export function stripMetadata(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) throw new Error('not a JPEG');
  const out = [b.subarray(0, 2)]; let p = 2;
  while (p + 4 <= b.length && b[p] === 0xff) {
    const m = b[p + 1];
    if (m === 0xda) break;
    if (m === 0xff) { p++; continue; }
    if ((m >= 0xd0 && m <= 0xd7) || m === 0x01 || m === 0xd8) { out.push(b.subarray(p, p + 2)); p += 2; continue; }
    const len = (b[p + 2] << 8) | b[p + 3];
    const drop = m === 0xe1 || m === 0xed || m === 0xfe || (m >= 0xe3 && m <= 0xec && m !== 0xee) || m === 0xef;
    if (!drop) out.push(b.subarray(p, p + 2 + len));
    p += 2 + len;
  }
  out.push(b.subarray(p));
  const total = out.reduce((n, x) => n + x.length, 0); const res = new Uint8Array(total); let o = 0;
  for (const x of out) { res.set(x, o); o += x.length; }
  return res;
}

// Finds the end (EOI) of a JPEG that starts at b[0], or -1 if it is not in the buffer.
export function jpegLength(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return -1;
  let p = 2;
  while (p + 2 <= b.length) {
    if (b[p] !== 0xff) return -1;
    const m = b[p + 1];
    if (m === 0xff) { p++; continue; }
    if (m === 0xd9) return p + 2;
    if ((m >= 0xd0 && m <= 0xd7) || m === 0x01 || m === 0xd8) { p += 2; continue; }
    if (p + 4 > b.length) return -1;
    const len = (b[p + 2] << 8) | b[p + 3];
    p += 2 + len;
    if (m === 0xda) { // entropy-coded data: find the next marker that is not a stuffed 0xFF00 or a restart
      while (p + 1 < b.length) {
        if (b[p] === 0xff && b[p + 1] !== 0x00 && !(b[p + 1] >= 0xd0 && b[p + 1] <= 0xd7) && b[p + 1] !== 0xff) break;
        p++;
      }
    }
  }
  return -1;
}

// ---- TIFF-based RAW files (NEF, NRW, CR2, ARW, DNG, ORF, RW2, PEF, SRW and most others)
async function readIfd(reader, le, offset) {
  const head = await reader.read(offset, 2);
  if (head.length < 2) return null;
  const n = new DataView(head.buffer, head.byteOffset, 2).getUint16(0, le);
  if (n === 0 || n > 600) return null;
  const buf = await reader.read(offset + 2, n * 12 + 4);
  if (buf.length < n * 12 + 4) return null;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const entries = new Map();
  for (let i = 0; i < n; i++) {
    const e = i * 12; const tag = dv.getUint16(e, le); const type = dv.getUint16(e + 2, le); const count = dv.getUint32(e + 4, le);
    entries.set(tag, { type, count, valueAt: e + 8, inline: (TYPE_SIZE[type] || 1) * count <= 4, raw: buf.subarray(e + 8, e + 12) });
  }
  return { entries, next: dv.getUint32(n * 12, le), dv, le, buf };
}
async function values(reader, le, ent) {
  const size = TYPE_SIZE[ent.type] || 1; const total = size * ent.count;
  let bytes = ent.raw;
  if (!ent.inline) {
    if (total > 4096) return [];
    const at = new DataView(ent.raw.buffer, ent.raw.byteOffset, 4).getUint32(0, le);
    bytes = await reader.read(at, total);
    if (bytes.length < total) return [];
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); const out = [];
  for (let i = 0; i < ent.count; i++) {
    if (size === 1) out.push(dv.getUint8(i)); else if (size === 2) out.push(dv.getUint16(i * 2, le)); else if (size === 4) out.push(dv.getUint32(i * 4, le)); else return [];
  }
  return out;
}
async function text(reader, le, ent) {
  if (!ent || ent.type !== 2) return null;
  const size = ent.count; let bytes = ent.raw;
  if (size > 4) { const at = new DataView(ent.raw.buffer, ent.raw.byteOffset, 4).getUint32(0, le); bytes = await reader.read(at, Math.min(size, 128)); }
  return new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(size, bytes.length))).replace(/\0.*$/s, '').trim() || null;
}

// Walks the IFDs and returns { orientation, make, model, captured, candidates: [{ offset, length }] } or null if this is not TIFF-based.
export async function tiffPreviews(reader) {
  const head = await reader.read(0, 16);
  if (head.length < 8) return null;
  const le = head[0] === 0x49 && head[1] === 0x49; const be = head[0] === 0x4d && head[1] === 0x4d;
  if (!le && !be) return null;
  const first = new DataView(head.buffer, head.byteOffset, 8).getUint32(4, le);
  const info = { orientation: null, make: null, model: null, captured: null, candidates: [] };
  const seen = new Set();
  const addPair = (offset, length) => { if (offset > 0 && length > 100 && offset + length <= reader.size) info.candidates.push({ offset, length }); };
  async function walk(offset, depth, isMain) {
    let at = offset; let hops = 0;
    while (at > 0 && at + 2 < reader.size && hops++ < 6 && !seen.has(at)) {
      seen.add(at);
      const ifd = await readIfd(reader, le, at);
      if (!ifd) return;
      const g = (t) => ifd.entries.get(t);
      if (isMain && hops === 1) {
        const o = g(EXIF_ORIENTATION); if (o && o.type === 3) { const v = ifd.dv.getUint16(o.valueAt, le); if (v >= 1 && v <= 8) info.orientation = v; }
        info.make ||= await text(reader, le, g(0x010f)); info.model ||= await text(reader, le, g(0x0110));
      }
      const jo = g(0x0201); const jl = g(0x0202);
      if (jo && jl) addPair((await values(reader, le, jo))[0], (await values(reader, le, jl))[0]);
      const so = g(0x0111); const sl = g(0x0117); const comp = g(0x0103);
      if (so && sl && comp) {
        const c = (await values(reader, le, comp))[0];
        if (c === 6 || c === 7) { const offs = await values(reader, le, so); const lens = await values(reader, le, sl); if (offs.length === 1 && lens.length === 1) addPair(offs[0], lens[0]); }
      }
      if (depth < 3) {
        const sub = g(0x014a); if (sub) for (const s of (await values(reader, le, sub)).slice(0, 8)) await walk(s, depth + 1, false);
        const ex = g(0x8769);
        if (ex) {
          const exOff = (await values(reader, le, ex))[0];
          const eifd = exOff ? await readIfd(reader, le, exOff) : null;
          const d = eifd?.entries.get(0x9003);
          if (d && !info.captured) { const t = await text(reader, le, d); if (t) info.captured = t; }
        }
      }
      at = isMain || depth === 0 ? ifd.next : 0;
    }
  }
  await walk(first, 0, true);
  return info;
}

// A JPEG candidate with its header read: { offset, length, width, height, lossy, orientation } or null.
async function inspect(reader, c) {
  const head = await reader.read(c.offset, Math.min(c.length, 65536));
  const j = jpegInfo(head);
  return j && j.lossy ? { ...c, ...j } : null;
}

// Prefers the smallest preview whose long edge is at least `want` (cheapest to read and still sharp enough),
// otherwise the largest there is.
export function choosePreview(list, want = 1024) {
  const edge = (c) => Math.max(c.width, c.height);
  const big = list.filter((c) => edge(c) >= want).sort((a, b) => a.length - b.length);
  if (big.length) return big[0];
  return list.slice().sort((a, b) => edge(b) - edge(a))[0] || null;
}

// Fallback for files that are not TIFF-based (CR3, RAF and others): look for JPEG starts near the front of the file.
async function scanPreviews(reader, limit = 12 * 1024 * 1024) {
  const buf = await reader.read(0, Math.min(reader.size, limit));
  const found = [];
  for (let p = 0; p + 4 < buf.length && found.length < 12; p++) {
    if (buf[p] === 0xff && buf[p + 1] === 0xd8 && buf[p + 2] === 0xff) {
      const len = jpegLength(buf.subarray(p));
      if (len > 2000) { found.push({ offset: p, length: len }); p += len - 1; }
    }
  }
  return found;
}

// The one entry point. Returns { bytes, width, height, orientation, make, model, captured, how } or { error }.
export async function extractPreview(reader, { want = 1024 } = {}) {
  let meta = { orientation: null, make: null, model: null, captured: null };
  let cands = [];
  let how = 'tiff';
  try {
    const t = await tiffPreviews(reader);
    if (t) { meta = t; cands = t.candidates; }
  } catch { /* fall through to the scan */ }
  const good = [];
  for (const c of cands) { const i = await inspect(reader, c); if (i) good.push(i); }
  let pick = choosePreview(good, want);
  if (!pick) {
    how = 'scan';
    const good2 = [];
    for (const c of await scanPreviews(reader)) { const i = await inspect(reader, c); if (i) good2.push(i); }
    pick = choosePreview(good2, want);
  }
  if (!pick) return { error: 'no embedded JPEG preview found' };
  const bytes = await reader.read(pick.offset, pick.length);
  if (bytes.length !== pick.length || bytes[0] !== 0xff || bytes[1] !== 0xd8) return { error: 'the preview could not be read in full' };
  return { bytes, width: pick.width, height: pick.height, previewOrientation: pick.orientation, orientation: pick.orientation || meta.orientation || 1, make: meta.make, model: meta.model, captured: meta.captured, how };
}
