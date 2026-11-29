/** A baseline, uncompressed 16-bit RGB TIFF (little-endian), tagged sRGB by name in ImageDescription. Pure. */
export function encodeTiff16(width: number, height: number, rgb: Uint16Array): ArrayBuffer {
  const description = 'InFlight export, 16-bit sRGB\0';
  const entries = 12;
  const ifdOffset = 8;
  const ifdSize = 2 + entries * 12 + 4;
  const bitsOffset = ifdOffset + ifdSize;
  const descOffset = bitsOffset + 6;
  const dataOffset = (descOffset + description.length + 1) & ~1;
  const dataBytes = width * height * 6;
  const buffer = new ArrayBuffer(dataOffset + dataBytes);
  const view = new DataView(buffer);
  view.setUint16(0, 0x4949, false); view.setUint16(2, 42, true); view.setUint32(4, ifdOffset, true);
  view.setUint16(ifdOffset, entries, true);
  let p = ifdOffset + 2;
  const tag = (id: number, type: number, count: number, value: number) => {
    view.setUint16(p, id, true); view.setUint16(p + 2, type, true); view.setUint32(p + 4, count, true);
    if (type === 3 && count === 1) view.setUint16(p + 8, value, true); else view.setUint32(p + 8, value, true);
    p += 12;
  };
  tag(256, 4, 1, width);            // ImageWidth
  tag(257, 4, 1, height);           // ImageLength
  tag(258, 3, 3, bitsOffset);       // BitsPerSample 16,16,16
  tag(259, 3, 1, 1);                // Compression: none
  tag(262, 3, 1, 2);                // Photometric: RGB
  tag(270, 2, description.length, descOffset); // ImageDescription
  tag(273, 4, 1, dataOffset);       // StripOffsets
  tag(277, 3, 1, 3);                // SamplesPerPixel
  tag(278, 4, 1, height);           // RowsPerStrip
  tag(279, 4, 1, dataBytes);        // StripByteCounts
  tag(284, 3, 1, 1);                // PlanarConfiguration: chunky
  tag(339, 3, 1, 1);                // SampleFormat: unsigned
  view.setUint32(p, 0, true);
  for (let i = 0; i < 3; i += 1) view.setUint16(bitsOffset + i * 2, 16, true);
  for (let i = 0; i < description.length; i += 1) view.setUint8(descOffset + i, description.charCodeAt(i));
  const out = new Uint16Array(buffer, dataOffset, width * height * 3);
  out.set(rgb);
  return buffer;
}
