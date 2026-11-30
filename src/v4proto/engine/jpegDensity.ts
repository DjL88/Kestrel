/**
 * Tags a JPEG with its print resolution (JFIF density in dots per inch), so it prints at the paper size chosen.
 * Only the header changes; no pixel is touched. A JPEG without a JFIF header gets one. Pure.
 */
export function setJpegDensity(bytes: Uint8Array, ppi: number): Uint8Array {
  const d = Math.max(1, Math.min(65535, Math.round(ppi)));
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes;
  const isJfif = bytes[2] === 0xff && bytes[3] === 0xe0 && bytes[6] === 0x4a && bytes[7] === 0x46 && bytes[8] === 0x49 && bytes[9] === 0x46 && bytes[10] === 0;
  if (isJfif) {
    const out = bytes.slice();
    out[13] = 1; out[14] = d >> 8; out[15] = d & 0xff; out[16] = d >> 8; out[17] = d & 0xff;
    return out;
  }
  const app0 = [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01, d >> 8, d & 0xff, d >> 8, d & 0xff, 0x00, 0x00];
  const out = new Uint8Array(bytes.length + app0.length);
  out.set(bytes.subarray(0, 2)); out.set(app0, 2); out.set(bytes.subarray(2), 2 + app0.length);
  return out;
}

export function readJpegDensity(bytes: Uint8Array): { unit: number; x: number; y: number } | null {
  if (!(bytes[2] === 0xff && bytes[3] === 0xe0 && bytes[6] === 0x4a)) return null;
  return { unit: bytes[13], x: (bytes[14] << 8) | bytes[15], y: (bytes[16] << 8) | bytes[17] };
}
