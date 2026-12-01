//! InFlight's one JPEG encoder, in Rust, so every platform saves the same file: the desktop and mobile apps and the
//! processing service natively, the web app through the WebAssembly build of this crate.
//!
//! It is the same encoder as `src/core/jpegEncode.ts` (jpeg-js 0.4.4's baseline encoder), ported operation for
//! operation, so the bytes are identical to the TypeScript one and to jpeg-js: baseline JFIF, 4:4:4, the standard IJG
//! quantisation tables scaled by quality, the standard Huffman tables. The arithmetic is IEEE-754 double `+ - *` and
//! integer shifts only (no fused multiply-add, which Rust never forms on its own, and no target-specific maths), so
//! x86-64, ARM64 and wasm32 give the same bits.
//!
//! Speed: each strip of block rows is transformed and quantised in parallel (rayon, where there are threads); the
//! entropy coding then runs in order. The output does not depend on the thread count.
//!
//! Copyright (c) 2008, Adobe Systems Incorporated. All rights reserved. Redistribution and use in source and binary
//! forms, with or without modification, are permitted provided that the following conditions are met: redistributions
//! of source code must retain the above copyright notice, this list of conditions and the following disclaimer;
//! redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following
//! disclaimer in the documentation and/or other materials provided with the distribution; neither the name of Adobe
//! Systems Incorporated nor the names of its contributors may be used to endorse or promote products derived from this
//! software without specific prior written permission. THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND
//! CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF
//! MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR
//! CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING,
//! BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
//! INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
//! (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
//! POSSIBILITY OF SUCH DAMAGE. JPEG encoder ported to JavaScript and optimized by Andreas Ritter, www.bytestrom.eu
//! (jpeg-js).

use rayon::prelude::*;

const ZIGZAG: [usize; 64] = [
    0, 1, 5, 6, 14, 15, 27, 28, 2, 4, 7, 13, 16, 26, 29, 42, 3, 8, 12, 17, 25, 30, 41, 43, 9, 11, 18, 24, 31, 40, 44, 53, 10,
    19, 23, 32, 39, 45, 52, 54, 20, 22, 33, 38, 46, 51, 55, 60, 21, 34, 37, 47, 50, 56, 59, 61, 35, 36, 48, 49, 57, 58, 62, 63,
];
const DC_LUM_CODES: [u8; 17] = [0, 0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
const DC_LUM_VALUES: [u8; 12] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const AC_LUM_CODES: [u8; 17] = [0, 0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d];
const AC_LUM_VALUES: [u8; 162] = [
    0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14, 0x32, 0x81,
    0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18,
    0x19, 0x1a, 0x25, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48,
    0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75,
    0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99,
    0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3,
    0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2, 0xe3, 0xe4, 0xe5,
    0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa,
];
const DC_CHR_CODES: [u8; 17] = [0, 0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0];
const DC_CHR_VALUES: [u8; 12] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const AC_CHR_CODES: [u8; 17] = [0, 0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77];
const AC_CHR_VALUES: [u8; 162] = [
    0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71, 0x13, 0x22, 0x32, 0x81, 0x08,
    0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0, 0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25,
    0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47,
    0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74,
    0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97,
    0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba,
    0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe2, 0xe3, 0xe4,
    0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa,
];
const YQT: [i32; 64] = [
    16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
    18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112,
    100, 103, 99,
];
const UVQT: [i32; 64] = [
    17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99,
    99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
];
const AASF: [f64; 8] = [1.0, 1.387039845, 1.306562965, 1.175875602, 1.0, 0.785694958, 0.5411961, 0.275899379];

/// A Huffman table: (code, length) by symbol.
fn huffman(codes: &[u8; 17], values: &[u8]) -> [(u32, u32); 256] {
    let mut table = [(0u32, 0u32); 256];
    let (mut code, mut pos) = (0u32, 0usize);
    for k in 1..=16 {
        for _ in 0..codes[k] {
            table[values[pos] as usize] = (code, k as u32);
            pos += 1;
            code += 1;
        }
        code *= 2;
    }
    table
}

/// (category, bits) for a coefficient value -32767..32767.
#[inline]
fn category_bits(value: i32) -> (u32, u32) {
    if value == 0 {
        return (0, 0);
    }
    let magnitude = value.unsigned_abs();
    let cat = 32 - magnitude.leading_zeros();
    // jpeg-js: positive values as they are; negative ones as (2^cat - 1) + value.
    let bits = if value > 0 { value as u32 } else { ((1i32 << cat) - 1 + value) as u32 };
    (cat, bits)
}

struct Tables {
    y_table: [u8; 64],
    uv_table: [u8; 64],
    fd_y: [f64; 64],
    fd_uv: [f64; 64],
}

fn tables(quality: u32) -> Tables {
    let q = quality.clamp(1, 100) as i32;
    let sf = if q < 50 { 5000 / q } else { 200 - q * 2 };
    let (mut y_table, mut uv_table) = ([0u8; 64], [0u8; 64]);
    for i in 0..64 {
        // Math.floor((T * sf + 50) / 100) for non-negative integers is integer division.
        y_table[ZIGZAG[i]] = ((YQT[i] * sf + 50) / 100).clamp(1, 255) as u8;
        uv_table[ZIGZAG[i]] = ((UVQT[i] * sf + 50) / 100).clamp(1, 255) as u8;
    }
    let (mut fd_y, mut fd_uv) = ([0f64; 64], [0f64; 64]);
    let mut k = 0;
    for row in 0..8 {
        for col in 0..8 {
            fd_y[k] = 1.0 / (y_table[ZIGZAG[k]] as f64 * AASF[row] * AASF[col] * 8.0);
            fd_uv[k] = 1.0 / (uv_table[ZIGZAG[k]] as f64 * AASF[row] * AASF[col] * 8.0);
            k += 1;
        }
    }
    Tables { y_table, uv_table, fd_y, fd_uv }
}

/// Forward DCT (AAN, double) and quantisation, then zig-zag order: the 64 coefficients the entropy coder writes.
fn fdct_quant(data: &mut [f64; 64], fdtbl: &[f64; 64]) -> [i32; 64] {
    for r in 0..8 {
        let o = r * 8;
        let (d0, d1, d2, d3, d4, d5, d6, d7) = (data[o], data[o + 1], data[o + 2], data[o + 3], data[o + 4], data[o + 5], data[o + 6], data[o + 7]);
        let (tmp0, tmp7, tmp1, tmp6) = (d0 + d7, d0 - d7, d1 + d6, d1 - d6);
        let (tmp2, tmp5, tmp3, tmp4) = (d2 + d5, d2 - d5, d3 + d4, d3 - d4);
        let mut tmp10 = tmp0 + tmp3;
        let tmp13 = tmp0 - tmp3;
        let mut tmp11 = tmp1 + tmp2;
        let mut tmp12 = tmp1 - tmp2;
        data[o] = tmp10 + tmp11;
        data[o + 4] = tmp10 - tmp11;
        let z1 = (tmp12 + tmp13) * 0.707106781;
        data[o + 2] = tmp13 + z1;
        data[o + 6] = tmp13 - z1;
        tmp10 = tmp4 + tmp5;
        tmp11 = tmp5 + tmp6;
        tmp12 = tmp6 + tmp7;
        let z5 = (tmp10 - tmp12) * 0.382683433;
        let z2 = 0.5411961 * tmp10 + z5;
        let z4 = 1.306562965 * tmp12 + z5;
        let z3 = tmp11 * 0.707106781;
        let z11 = tmp7 + z3;
        let z13 = tmp7 - z3;
        data[o + 5] = z13 + z2;
        data[o + 3] = z13 - z2;
        data[o + 1] = z11 + z4;
        data[o + 7] = z11 - z4;
    }
    for c in 0..8 {
        let (d0, d1, d2, d3) = (data[c], data[c + 8], data[c + 16], data[c + 24]);
        let (d4, d5, d6, d7) = (data[c + 32], data[c + 40], data[c + 48], data[c + 56]);
        let (tmp0, tmp7, tmp1, tmp6) = (d0 + d7, d0 - d7, d1 + d6, d1 - d6);
        let (tmp2, tmp5, tmp3, tmp4) = (d2 + d5, d2 - d5, d3 + d4, d3 - d4);
        let mut tmp10 = tmp0 + tmp3;
        let tmp13 = tmp0 - tmp3;
        let mut tmp11 = tmp1 + tmp2;
        let mut tmp12 = tmp1 - tmp2;
        data[c] = tmp10 + tmp11;
        data[c + 32] = tmp10 - tmp11;
        let z1 = (tmp12 + tmp13) * 0.707106781;
        data[c + 16] = tmp13 + z1;
        data[c + 48] = tmp13 - z1;
        tmp10 = tmp4 + tmp5;
        tmp11 = tmp5 + tmp6;
        tmp12 = tmp6 + tmp7;
        let z5 = (tmp10 - tmp12) * 0.382683433;
        let z2 = 0.5411961 * tmp10 + z5;
        let z4 = 1.306562965 * tmp12 + z5;
        let z3 = tmp11 * 0.707106781;
        let z11 = tmp7 + z3;
        let z13 = tmp7 - z3;
        data[c + 40] = z13 + z2;
        data[c + 24] = z13 - z2;
        data[c + 8] = z11 + z4;
        data[c + 56] = z11 - z4;
    }
    let mut du = [0i32; 64];
    for i in 0..64 {
        let v = data[i] * fdtbl[i];
        // JavaScript's (v ± 0.5) | 0: truncation towards zero (values here are far inside the 32-bit range).
        let q = if v > 0.0 { (v + 0.5) as i32 } else { (v - 0.5) as i32 };
        du[ZIGZAG[i]] = q;
    }
    du
}

/// Most-significant bit first, with a 0x00 after every 0xFF (byte stuffing), as jpeg-js writes.
struct BitWriter {
    out: Vec<u8>,
    acc: u64,
    /// Bits waiting in `acc` (always fewer than 8 between calls).
    pending: u32,
}

impl BitWriter {
    #[inline]
    fn bits(&mut self, value: u32, length: u32) {
        if length == 0 {
            return;
        }
        self.acc = (self.acc << length) | (value as u64 & ((1u64 << length) - 1));
        self.pending += length;
        while self.pending >= 8 {
            self.pending -= 8;
            let byte = (self.acc >> self.pending) as u8;
            self.out.push(byte);
            if byte == 0xff {
                self.out.push(0);
            }
        }
        self.acc &= (1u64 << self.pending) - 1;
    }
    fn word(&mut self, value: u32) {
        self.out.push((value >> 8) as u8);
        self.out.push(value as u8);
    }
    /// jpeg-js pads the last byte with ones, and when the last byte is already complete it still writes a whole 0xFF
    /// (then its stuffed 0x00). Kept, so the bytes stay identical.
    fn pad(&mut self) {
        let fill = 8 - self.pending;
        self.bits((1 << fill) - 1, fill);
    }
}

fn write_block(w: &mut BitWriter, du: &[i32; 64], dc: i32, htdc: &[(u32, u32); 256], htac: &[(u32, u32); 256]) -> i32 {
    let diff = du[0] - dc;
    if diff == 0 {
        w.bits(htdc[0].0, htdc[0].1);
    } else {
        let (cat, bits) = category_bits(diff);
        w.bits(htdc[cat as usize].0, htdc[cat as usize].1);
        w.bits(bits, cat);
    }
    let mut end = 63;
    while end > 0 && du[end] == 0 {
        end -= 1;
    }
    if end == 0 {
        w.bits(htac[0].0, htac[0].1);
        return du[0];
    }
    let mut i = 1;
    while i <= end {
        let start = i;
        while du[i] == 0 && i <= end {
            i += 1;
        }
        let mut zeroes = i - start;
        if zeroes >= 16 {
            for _ in 0..(zeroes >> 4) {
                w.bits(htac[0xf0].0, htac[0xf0].1);
            }
            zeroes &= 0xf;
        }
        let (cat, bits) = category_bits(du[i]);
        let sym = (zeroes << 4) + cat as usize;
        w.bits(htac[sym].0, htac[sym].1);
        w.bits(bits, cat);
        i += 1;
    }
    if end != 63 {
        w.bits(htac[0].0, htac[0].1);
    }
    du[0]
}

/// The RGB-to-YCbCr look-up table, as jpeg-js builds it.
fn rgb_yuv() -> [i32; 2048] {
    let mut t = [0i32; 2048];
    for i in 0..256i32 {
        let u = i as usize;
        t[u] = 19595 * i;
        t[u + 256] = 38470 * i;
        t[u + 512] = 7471 * i + 0x8000;
        t[u + 768] = -11059 * i;
        t[u + 1024] = -21709 * i;
        t[u + 1280] = 32768 * i + 0x807fff;
        t[u + 1536] = -27439 * i;
        t[u + 1792] = -5329 * i;
    }
    t
}

/// Rows of 8 x 8 blocks transformed at once (in parallel where there are threads), then entropy coded in order.
const STRIP_BLOCK_ROWS: usize = 32;

/// Encode an 8-bit picture given by `pixel(x, y) -> [r, g, b]` (x < width, y < height) at quality 1..100.
fn encode_with<F>(width: usize, height: usize, quality: u32, pixel: F) -> Result<Vec<u8>, String>
where
    F: Fn(usize, usize) -> [u8; 3] + Sync,
{
    if width == 0 || height == 0 || width > 65535 || height > 65535 {
        return Err("The picture to encode is empty or too large.".into());
    }
    let t = tables(quality);
    let yuv = rgb_yuv();
    let (ydc, uvdc) = (huffman(&DC_LUM_CODES, &DC_LUM_VALUES), huffman(&DC_CHR_CODES, &DC_CHR_VALUES));
    let (yac, uvac) = (huffman(&AC_LUM_CODES, &AC_LUM_VALUES), huffman(&AC_CHR_CODES, &AC_CHR_VALUES));

    let mut w = BitWriter { out: Vec::with_capacity(width * height / 2 + 1024), acc: 0, pending: 0 };
    w.word(0xffd8);
    w.word(0xffe0);
    w.word(16);
    w.out.extend_from_slice(&[0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0]);
    w.word(1);
    w.word(1);
    w.out.extend_from_slice(&[0, 0]);
    w.word(0xffdb);
    w.word(132);
    w.out.push(0);
    w.out.extend_from_slice(&t.y_table);
    w.out.push(1);
    w.out.extend_from_slice(&t.uv_table);
    w.word(0xffc0);
    w.word(17);
    w.out.push(8);
    w.word(height as u32);
    w.word(width as u32);
    w.out.extend_from_slice(&[3, 1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1]);
    w.word(0xffc4);
    w.word(0x01a2);
    w.out.push(0);
    w.out.extend_from_slice(&DC_LUM_CODES[1..]);
    w.out.extend_from_slice(&DC_LUM_VALUES);
    w.out.push(0x10);
    w.out.extend_from_slice(&AC_LUM_CODES[1..]);
    w.out.extend_from_slice(&AC_LUM_VALUES);
    w.out.push(1);
    w.out.extend_from_slice(&DC_CHR_CODES[1..]);
    w.out.extend_from_slice(&DC_CHR_VALUES);
    w.out.push(0x11);
    w.out.extend_from_slice(&AC_CHR_CODES[1..]);
    w.out.extend_from_slice(&AC_CHR_VALUES);
    w.word(0xffda);
    w.word(12);
    w.out.extend_from_slice(&[3, 1, 0, 2, 0x11, 3, 0x11, 0, 0x3f, 0]);

    let blocks_x = width.div_ceil(8);
    let blocks_y = height.div_ceil(8);
    let (mut dcy, mut dcu, mut dcv) = (0i32, 0i32, 0i32);
    let mut row = 0;
    while row < blocks_y {
        let rows = STRIP_BLOCK_ROWS.min(blocks_y - row);
        // Transform and quantise this strip's blocks (Y, Cb, Cr per block), each block on its own.
        let coded: Vec<[[i32; 64]; 3]> = (0..rows * blocks_x)
            .into_par_iter()
            .map(|index| {
                let by = row + index / blocks_x;
                let bx = index % blocks_x;
                let (mut y, mut u, mut v) = ([0f64; 64], [0f64; 64], [0f64; 64]);
                for pos in 0..64 {
                    // Edge blocks repeat the last row and column, as jpeg-js does.
                    let px = (bx * 8 + (pos & 7)).min(width - 1);
                    let py = (by * 8 + (pos >> 3)).min(height - 1);
                    let [r, g, b] = pixel(px, py);
                    let (r, g, b) = (r as usize, g as usize, b as usize);
                    y[pos] = (((yuv[r] + yuv[g + 256] + yuv[b + 512]) >> 16) - 128) as f64;
                    u[pos] = (((yuv[r + 768] + yuv[g + 1024] + yuv[b + 1280]) >> 16) - 128) as f64;
                    v[pos] = (((yuv[r + 1280] + yuv[g + 1536] + yuv[b + 1792]) >> 16) - 128) as f64;
                }
                [fdct_quant(&mut y, &t.fd_y), fdct_quant(&mut u, &t.fd_uv), fdct_quant(&mut v, &t.fd_uv)]
            })
            .collect();
        for block in &coded {
            dcy = write_block(&mut w, &block[0], dcy, &ydc, &yac);
            dcu = write_block(&mut w, &block[1], dcu, &uvdc, &uvac);
            dcv = write_block(&mut w, &block[2], dcv, &uvdc, &uvac);
        }
        row += rows;
    }
    w.pad();
    w.word(0xffd9);
    Ok(w.out)
}

/// Encode RGBA (8 bits per channel, alpha ignored) at quality 1..100: the same bytes as `src/core/jpegEncode.ts`.
pub fn encode_rgba(data: &[u8], width: usize, height: usize, quality: u32) -> Result<Vec<u8>, String> {
    if data.len() < width * height * 4 {
        return Err("The picture to encode is empty or too large.".into());
    }
    encode_with(width, height, quality, |x, y| {
        let i = (y * width + x) * 4;
        [data[i], data[i + 1], data[i + 2]]
    })
}

/// 16-bit to 8-bit exactly as `rgb16ToRgba` (src/core/master16.ts): Math.round(v / 257).
#[inline]
fn to8(v: u16) -> u8 {
    // v / 257 rounded half up; v = 257k + r, so it is k, plus one when r >= 129 (r/257 >= 0.5 exactly at r = 128.5).
    let (k, r) = (v / 257, v % 257);
    (k + u16::from(r >= 129)) as u8
}

/// Encode a 16-bit RGB picture (row by row, R, G, B), each sample taken to 8 bits as the app does, at quality 1..100.
pub fn encode_rgb16(data: &[u16], width: usize, height: usize, quality: u32) -> Result<Vec<u8>, String> {
    if data.len() < width * height * 3 {
        return Err("The picture to encode is empty or too large.".into());
    }
    encode_with(width, height, quality, |x, y| {
        let i = (y * width + x) * 3;
        [to8(data[i]), to8(data[i + 1]), to8(data[i + 2])]
    })
}

/// The same, reading the `rgb16_bytes` layout's samples (u16 little-endian, R, G, B, row by row, after the 8-byte size)
/// in place, so a 45 MP picture is not copied again (what `inflight-jpeg` and the WebAssembly `kr_encode_jpeg16` take).
pub fn encode_rgb16_bytes(picture: &[u8], quality: u32) -> Result<Vec<u8>, String> {
    if picture.len() < 8 {
        return Err("The picture to encode is empty.".into());
    }
    let width = u32::from_le_bytes([picture[0], picture[1], picture[2], picture[3]]) as usize;
    let height = u32::from_le_bytes([picture[4], picture[5], picture[6], picture[7]]) as usize;
    if picture.len() != 8 + width * height * 6 {
        return Err(format!("The picture has the wrong size for {width} x {height}."));
    }
    let samples = &picture[8..];
    encode_with(width, height, quality, |x, y| {
        let i = (y * width + x) * 6;
        let at = |k: usize| to8(u16::from_le_bytes([samples[i + k], samples[i + k + 1]]));
        [at(0), at(2), at(4)]
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The same deterministic picture as src/core/jpegEncode.test.ts `picture()`.
    fn picture(width: usize, height: usize, seed: u32) -> Vec<u8> {
        let mut s = seed;
        let mut rand = || {
            s = s.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            s as f64 / 4_294_967_296.0
        };
        let clamp = |v: f64| -> u8 {
            // Uint8ClampedArray: round half to even, clamped.
            let c = v.clamp(0.0, 255.0);
            let f = c.floor();
            let d = c - f;
            (if d > 0.5 || (d == 0.5 && (f as u32) % 2 == 1) { f + 1.0 } else { f }) as u8
        };
        let mut data = vec![0u8; width * height * 4];
        for y in 0..height {
            for x in 0..width {
                let i = (y * width + x) * 4;
                let edge = if ((x >> 3) + (y >> 3)) % 2 == 1 { 200.0 } else { 30.0 };
                data[i] = clamp(x as f64 * 255.0 / (width.max(2) - 1) as f64 + rand() * 6.0);
                data[i + 1] = clamp(if x as f64 > width as f64 / 2.0 { edge } else { y as f64 * 255.0 / (height.max(2) - 1) as f64 });
                data[i + 2] = ((x * y) % 256) as u8;
                data[i + 3] = 255;
            }
        }
        data
    }

    fn sha256_hex(bytes: &[u8]) -> String {
        use sha2::{Digest, Sha256};
        Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
    }

    #[test]
    fn the_same_bytes_as_the_typescript_encoder_pinned_digest() {
        // src/core/jpegEncode.test.ts pins the same picture's JPEG to this digest.
        let jpeg = encode_rgba(&picture(301, 199, 7), 301, 199, 92).unwrap();
        assert_eq!(sha256_hex(&jpeg), "f4f30d46af099238e609d75a766faa541559f104f14e8bb80cae7700b11dccbf");
    }

    #[test]
    fn categories_match_jpeg_js() {
        assert_eq!(category_bits(1), (1, 1));
        assert_eq!(category_bits(-1), (1, 0));
        assert_eq!(category_bits(3), (2, 3));
        assert_eq!(category_bits(-3), (2, 0));
        assert_eq!(category_bits(-2), (2, 1));
        assert_eq!(category_bits(1023), (10, 1023));
        assert_eq!(category_bits(-1024), (11, 1023));
    }

    #[test]
    fn sixteen_bit_input_rounds_as_the_app_does() {
        for v in 0..=65535u16 {
            assert_eq!(to8(v), (v as f64 / 257.0).round() as u8, "{v}");
        }
        let rgba = picture(40, 24, 3);
        let rgb16: Vec<u16> = rgba.chunks(4).flat_map(|p| [p[0] as u16 * 257, p[1] as u16 * 257, p[2] as u16 * 257]).collect();
        assert_eq!(encode_rgb16(&rgb16, 40, 24, 90).unwrap(), encode_rgba(&rgba, 40, 24, 90).unwrap());
        let mut layout = Vec::new();
        layout.extend_from_slice(&40u32.to_le_bytes());
        layout.extend_from_slice(&24u32.to_le_bytes());
        for v in &rgb16 {
            layout.extend_from_slice(&v.to_le_bytes());
        }
        assert_eq!(encode_rgb16_bytes(&layout, 90).unwrap(), encode_rgba(&rgba, 40, 24, 90).unwrap());
        assert!(encode_rgb16_bytes(&layout[..layout.len() - 1], 90).is_err());
    }

    #[test]
    fn odd_sizes_and_bad_input() {
        for (w, h) in [(1, 1), (13, 7), (8, 1000)] {
            let jpeg = encode_rgba(&picture(w, h, 5), w, h, 50).unwrap();
            assert_eq!(&jpeg[..2], &[0xff, 0xd8]);
            assert_eq!(&jpeg[jpeg.len() - 2..], &[0xff, 0xd9]);
        }
        assert!(encode_rgba(&[], 0, 4, 90).is_err());
        assert!(encode_rgba(&[0; 8], 4, 4, 90).is_err());
    }
}
