/**
 * InFlight's one JPEG encoder: the same bytes on every platform and in the processing service.
 *
 * Browsers encode JPEG with their own libraries (Chromium's libjpeg-turbo, Safari's ImageIO, Firefox's own), so the
 * same 16-bit edit saved on a Windows desktop, a Mac desktop, an iPad or the cloud service came out as different files
 * (measured on a CC0 Nikon Z 8 NEF with byte-identical develops: Chromium against the service's encoder differed by a
 * mean of 1.4/255 and up to 84). Encoding here, in plain arithmetic that every JavaScript engine evaluates the same way
 * (IEEE double + - × and integer shifts only; no Math.sin/cos at run time), gives one file everywhere.
 *
 * This is the jpeg-js 0.4.4 baseline encoder (BSD-3-Clause, notice below), ported to typed arrays and a growing byte
 * buffer so it runs in a browser worker without Node's Buffer and without a JavaScript array per output byte. It
 * produces exactly jpeg-js's bytes (jpegEncode.test.ts checks this), so the service's earlier files are unchanged:
 * baseline JFIF, 4:4:4 (no chroma subsampling), the standard IJG quantisation tables scaled by quality, the standard
 * Huffman tables.
 *
 * ---------------------------------------------------------------------------------------------------------------------
 * Copyright (c) 2008, Adobe Systems Incorporated. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without modification, are permitted provided that the
 * following conditions are met:
 * * Redistributions of source code must retain the above copyright notice, this list of conditions and the following
 *   disclaimer.
 * * Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the
 *   following disclaimer in the documentation and/or other materials provided with the distribution.
 * * Neither the name of Adobe Systems Incorporated nor the names of its contributors may be used to endorse or promote
 *   products derived from this software without specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES,
 * INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
 * SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
 * SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY,
 * WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 * ---------------------------------------------------------------------------------------------------------------------
 * JPEG encoder ported to JavaScript and optimized by Andreas Ritter, www.bytestrom.eu, 11/2009 (jpeg-js).
 */

const ZIGZAG = [
  0, 1, 5, 6, 14, 15, 27, 28, 2, 4, 7, 13, 16, 26, 29, 42, 3, 8, 12, 17, 25, 30, 41, 43, 9, 11, 18, 24, 31, 40, 44, 53,
  10, 19, 23, 32, 39, 45, 52, 54, 20, 22, 33, 38, 46, 51, 55, 60, 21, 34, 37, 47, 50, 56, 59, 61, 35, 36, 48, 49, 57, 58, 62, 63,
];
const DC_LUM_CODES = [0, 0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
const DC_LUM_VALUES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const AC_LUM_CODES = [0, 0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d];
const AC_LUM_VALUES = [
  0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14, 0x32,
  0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16,
  0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45,
  0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69,
  0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x92, 0x93, 0x94,
  0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6,
  0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8,
  0xd9, 0xda, 0xe1, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa,
];
const DC_CHR_CODES = [0, 0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0];
const DC_CHR_VALUES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const AC_CHR_CODES = [0, 0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77];
const AC_CHR_VALUES = [
  0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71, 0x13, 0x22, 0x32, 0x81,
  0x08, 0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0, 0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34,
  0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44,
  0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68,
  0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x92,
  0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4,
  0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6,
  0xd7, 0xd8, 0xd9, 0xda, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa,
];
const YQT = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
];
const UVQT = [
  17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
];
const AASF = [1.0, 1.387039845, 1.306562965, 1.175875602, 1.0, 0.785694958, 0.5411961, 0.275899379];

/** A Huffman table as [code, length] pairs, indexed by symbol. */
function huffman(codes: number[], values: number[]): Int32Array {
  const table = new Int32Array(512);
  let code = 0;
  let pos = 0;
  for (let k = 1; k <= 16; k += 1) {
    for (let j = 1; j <= codes[k]; j += 1) {
      table[values[pos] * 2] = code;
      table[values[pos] * 2 + 1] = k;
      pos += 1;
      code += 1;
    }
    code *= 2;
  }
  return table;
}

const YDC = huffman(DC_LUM_CODES, DC_LUM_VALUES);
const UVDC = huffman(DC_CHR_CODES, DC_CHR_VALUES);
const YAC = huffman(AC_LUM_CODES, AC_LUM_VALUES);
const UVAC = huffman(AC_CHR_CODES, AC_CHR_VALUES);

/** Category (bit length) and the value's bits, for -32767..32767, at index 32767 + value. */
const CATEGORY = new Int32Array(65535);
const BITCODE = new Int32Array(65535);
{
  let lower = 1;
  let upper = 2;
  for (let cat = 1; cat <= 15; cat += 1) {
    for (let nr = lower; nr < upper; nr += 1) { CATEGORY[32767 + nr] = cat; BITCODE[32767 + nr] = nr; }
    for (let nr = -(upper - 1); nr <= -lower; nr += 1) { CATEGORY[32767 + nr] = cat; BITCODE[32767 + nr] = upper - 1 + nr; }
    lower <<= 1;
    upper <<= 1;
  }
}

const RGB_YUV = new Int32Array(2048);
for (let i = 0; i < 256; i += 1) {
  RGB_YUV[i] = 19595 * i;
  RGB_YUV[i + 256] = 38470 * i;
  RGB_YUV[i + 512] = 7471 * i + 0x8000;
  RGB_YUV[i + 768] = -11059 * i;
  RGB_YUV[i + 1024] = -21709 * i;
  RGB_YUV[i + 1280] = 32768 * i + 0x807fff;
  RGB_YUV[i + 1536] = -27439 * i;
  RGB_YUV[i + 1792] = -5329 * i;
}

/** Quality 1..100 (as jpeg-js), the tables it gives. */
function tables(quality: number) {
  const q = quality <= 0 ? 1 : quality > 100 ? 100 : quality;
  const sf = q < 50 ? Math.floor(5000 / q) : Math.floor(200 - q * 2);
  const yTable = new Int32Array(64);
  const uvTable = new Int32Array(64);
  for (let i = 0; i < 64; i += 1) {
    yTable[ZIGZAG[i]] = Math.min(255, Math.max(1, Math.floor((YQT[i] * sf + 50) / 100)));
    uvTable[ZIGZAG[i]] = Math.min(255, Math.max(1, Math.floor((UVQT[i] * sf + 50) / 100)));
  }
  const fdY = new Float64Array(64);
  const fdUV = new Float64Array(64);
  let k = 0;
  for (let row = 0; row < 8; row += 1) {
    for (let col = 0; col < 8; col += 1) {
      fdY[k] = 1.0 / (yTable[ZIGZAG[k]] * AASF[row] * AASF[col] * 8.0);
      fdUV[k] = 1.0 / (uvTable[ZIGZAG[k]] * AASF[row] * AASF[col] * 8.0);
      k += 1;
    }
  }
  return { yTable, uvTable, fdY, fdUV };
}

/** A growing byte buffer with the bit writer JPEG's entropy coding needs. */
class Writer {
  bytes: Uint8Array;
  length = 0;
  private bytenew = 0;
  private bytepos = 7;
  constructor(capacity: number) { this.bytes = new Uint8Array(Math.max(1024, capacity)); }
  byte(value: number) {
    if (this.length === this.bytes.length) {
      const next = new Uint8Array(this.bytes.length * 2);
      next.set(this.bytes);
      this.bytes = next;
    }
    this.bytes[this.length] = value;
    this.length += 1;
  }
  word(value: number) { this.byte((value >> 8) & 0xff); this.byte(value & 0xff); }
  bits(value: number, length: number) {
    let posval = length - 1;
    while (posval >= 0) {
      if (value & (1 << posval)) this.bytenew |= 1 << this.bytepos;
      posval -= 1;
      this.bytepos -= 1;
      if (this.bytepos < 0) {
        if (this.bytenew === 0xff) { this.byte(0xff); this.byte(0); } else this.byte(this.bytenew);
        this.bytepos = 7;
        this.bytenew = 0;
      }
    }
  }
  /** Pad the last byte with ones, as jpeg-js does before EOI. */
  flush() {
    if (this.bytepos >= 0) this.bits((1 << (this.bytepos + 1)) - 1, this.bytepos + 1);
  }
}

const QUANT = new Int32Array(64);
const DU = new Int32Array(64);

/** Forward DCT (AAN, float) and quantisation, in place on `data`; the result is in QUANT. */
function fdctQuant(data: Float64Array, fdtbl: Float64Array): void {
  let off = 0;
  for (let i = 0; i < 8; i += 1) {
    const d0 = data[off], d1 = data[off + 1], d2 = data[off + 2], d3 = data[off + 3];
    const d4 = data[off + 4], d5 = data[off + 5], d6 = data[off + 6], d7 = data[off + 7];
    const tmp0 = d0 + d7, tmp7 = d0 - d7, tmp1 = d1 + d6, tmp6 = d1 - d6;
    const tmp2 = d2 + d5, tmp5 = d2 - d5, tmp3 = d3 + d4, tmp4 = d3 - d4;
    let tmp10 = tmp0 + tmp3;
    const tmp13 = tmp0 - tmp3;
    let tmp11 = tmp1 + tmp2;
    let tmp12 = tmp1 - tmp2;
    data[off] = tmp10 + tmp11;
    data[off + 4] = tmp10 - tmp11;
    const z1 = (tmp12 + tmp13) * 0.707106781;
    data[off + 2] = tmp13 + z1;
    data[off + 6] = tmp13 - z1;
    tmp10 = tmp4 + tmp5;
    tmp11 = tmp5 + tmp6;
    tmp12 = tmp6 + tmp7;
    const z5 = (tmp10 - tmp12) * 0.382683433;
    const z2 = 0.5411961 * tmp10 + z5;
    const z4 = 1.306562965 * tmp12 + z5;
    const z3 = tmp11 * 0.707106781;
    const z11 = tmp7 + z3;
    const z13 = tmp7 - z3;
    data[off + 5] = z13 + z2;
    data[off + 3] = z13 - z2;
    data[off + 1] = z11 + z4;
    data[off + 7] = z11 - z4;
    off += 8;
  }
  off = 0;
  for (let i = 0; i < 8; i += 1) {
    const d0 = data[off], d1 = data[off + 8], d2 = data[off + 16], d3 = data[off + 24];
    const d4 = data[off + 32], d5 = data[off + 40], d6 = data[off + 48], d7 = data[off + 56];
    const tmp0 = d0 + d7, tmp7 = d0 - d7, tmp1 = d1 + d6, tmp6 = d1 - d6;
    const tmp2 = d2 + d5, tmp5 = d2 - d5, tmp3 = d3 + d4, tmp4 = d3 - d4;
    let tmp10 = tmp0 + tmp3;
    const tmp13 = tmp0 - tmp3;
    let tmp11 = tmp1 + tmp2;
    let tmp12 = tmp1 - tmp2;
    data[off] = tmp10 + tmp11;
    data[off + 32] = tmp10 - tmp11;
    const z1 = (tmp12 + tmp13) * 0.707106781;
    data[off + 16] = tmp13 + z1;
    data[off + 48] = tmp13 - z1;
    tmp10 = tmp4 + tmp5;
    tmp11 = tmp5 + tmp6;
    tmp12 = tmp6 + tmp7;
    const z5 = (tmp10 - tmp12) * 0.382683433;
    const z2 = 0.5411961 * tmp10 + z5;
    const z4 = 1.306562965 * tmp12 + z5;
    const z3 = tmp11 * 0.707106781;
    const z11 = tmp7 + z3;
    const z13 = tmp7 - z3;
    data[off + 40] = z13 + z2;
    data[off + 24] = z13 - z2;
    data[off + 8] = z11 + z4;
    data[off + 56] = z11 - z4;
    off += 1;
  }
  for (let i = 0; i < 64; i += 1) {
    const v = data[i] * fdtbl[i];
    QUANT[i] = v > 0.0 ? (v + 0.5) | 0 : (v - 0.5) | 0;
  }
}

function processDU(w: Writer, cdu: Float64Array, fdtbl: Float64Array, dc: number, htdc: Int32Array, htac: Int32Array): number {
  fdctQuant(cdu, fdtbl);
  for (let j = 0; j < 64; j += 1) DU[ZIGZAG[j]] = QUANT[j];
  const diff = DU[0] - dc;
  const nextDc = DU[0];
  if (diff === 0) w.bits(htdc[0], htdc[1]);
  else {
    const pos = 32767 + diff;
    const cat = CATEGORY[pos];
    w.bits(htdc[cat * 2], htdc[cat * 2 + 1]);
    w.bits(BITCODE[pos], cat);
  }
  let end0pos = 63;
  while (end0pos > 0 && DU[end0pos] === 0) end0pos -= 1;
  if (end0pos === 0) {
    w.bits(htac[0], htac[1]);
    return nextDc;
  }
  let i = 1;
  while (i <= end0pos) {
    const start = i;
    while (DU[i] === 0 && i <= end0pos) i += 1;
    let zeroes = i - start;
    if (zeroes >= 16) {
      const runs = zeroes >> 4;
      for (let m = 1; m <= runs; m += 1) w.bits(htac[0xf0 * 2], htac[0xf0 * 2 + 1]);
      zeroes &= 0xf;
    }
    const pos = 32767 + DU[i];
    const cat = CATEGORY[pos];
    const sym = (zeroes << 4) + cat;
    w.bits(htac[sym * 2], htac[sym * 2 + 1]);
    w.bits(BITCODE[pos], cat);
    i += 1;
  }
  if (end0pos !== 63) w.bits(htac[0], htac[1]);
  return nextDc;
}

export interface JpegInput {
  width: number;
  height: number;
  /** RGBA, 8 bits per channel, row by row (alpha ignored). */
  data: Uint8Array | Uint8ClampedArray;
}

/** Quality as the app states it (0.5..1) to the 1..100 the encoder takes, as the service always rounded it. */
export const jpegQualityPercent = (quality: number) => Math.round(Math.min(1, Math.max(0, quality)) * 100);

/**
 * Encode RGBA pixels as a baseline JPEG at `quality` 1..100: exactly jpeg-js 0.4.4's `encode(data, quality).data`.
 */
export function encodeJpeg(image: JpegInput, quality: number): Uint8Array {
  const { width, height, data } = image;
  if (!(width > 0 && height > 0 && width <= 65535 && height <= 65535) || data.length < width * height * 4) {
    throw new Error('The picture to encode is empty or too large.');
  }
  const { yTable, uvTable, fdY, fdUV } = tables(quality);
  const w = new Writer(Math.ceil(width * height * 0.6) + 1024);
  w.word(0xffd8);
  // APP0 (JFIF)
  w.word(0xffe0); w.word(16);
  for (const b of [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0]) w.byte(b);
  w.word(1); w.word(1); w.byte(0); w.byte(0);
  // DQT
  w.word(0xffdb); w.word(132);
  w.byte(0); for (let i = 0; i < 64; i += 1) w.byte(yTable[i]);
  w.byte(1); for (let i = 0; i < 64; i += 1) w.byte(uvTable[i]);
  // SOF0, 4:4:4
  w.word(0xffc0); w.word(17); w.byte(8); w.word(height); w.word(width); w.byte(3);
  for (const b of [1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1]) w.byte(b);
  // DHT
  w.word(0xffc4); w.word(0x01a2);
  w.byte(0); for (let i = 0; i < 16; i += 1) w.byte(DC_LUM_CODES[i + 1]); for (let j = 0; j <= 11; j += 1) w.byte(DC_LUM_VALUES[j]);
  w.byte(0x10); for (let i = 0; i < 16; i += 1) w.byte(AC_LUM_CODES[i + 1]); for (let j = 0; j <= 161; j += 1) w.byte(AC_LUM_VALUES[j]);
  w.byte(1); for (let i = 0; i < 16; i += 1) w.byte(DC_CHR_CODES[i + 1]); for (let j = 0; j <= 11; j += 1) w.byte(DC_CHR_VALUES[j]);
  w.byte(0x11); for (let i = 0; i < 16; i += 1) w.byte(AC_CHR_CODES[i + 1]); for (let j = 0; j <= 161; j += 1) w.byte(AC_CHR_VALUES[j]);
  // SOS
  w.word(0xffda); w.word(12); w.byte(3);
  for (const b of [1, 0, 2, 0x11, 3, 0x11, 0, 0x3f, 0]) w.byte(b);

  const ydu = new Float64Array(64);
  const udu = new Float64Array(64);
  const vdu = new Float64Array(64);
  let dcy = 0, dcu = 0, dcv = 0;
  const quadWidth = width * 4;
  for (let y = 0; y < height; y += 8) {
    for (let x = 0; x < quadWidth; x += 32) {
      const start = quadWidth * y + x;
      for (let pos = 0; pos < 64; pos += 1) {
        const row = pos >> 3;
        const col = (pos & 7) * 4;
        let p = start + row * quadWidth + col;
        if (y + row >= height) p -= quadWidth * (y + 1 + row - height); // repeat the last row
        if (x + col >= quadWidth) p -= x + col - quadWidth + 4; // repeat the last column
        const r = data[p], g = data[p + 1], b = data[p + 2];
        ydu[pos] = ((RGB_YUV[r] + RGB_YUV[g + 256] + RGB_YUV[b + 512]) >> 16) - 128;
        udu[pos] = ((RGB_YUV[r + 768] + RGB_YUV[g + 1024] + RGB_YUV[b + 1280]) >> 16) - 128;
        vdu[pos] = ((RGB_YUV[r + 1280] + RGB_YUV[g + 1536] + RGB_YUV[b + 1792]) >> 16) - 128;
      }
      dcy = processDU(w, ydu, fdY, dcy, YDC, YAC);
      dcu = processDU(w, udu, fdUV, dcu, UVDC, UVAC);
      dcv = processDU(w, vdu, fdUV, dcv, UVDC, UVAC);
    }
  }
  w.flush();
  w.word(0xffd9);
  return w.bytes.slice(0, w.length);
}
