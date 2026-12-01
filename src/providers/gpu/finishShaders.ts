/**
 * WGSL for the graphics processor's finish, ported from the exact CPU finish (src/core/master16.ts finishStageRgb16 and
 * what it calls: dehaze.ts, photoEdits.ts tonePixel and addDetail, curveMixer.ts mixPixel, colourGrade.ts gradePixel,
 * finishing.ts finishPixel and blurInterleaved). Not from the V2 draft shader (webglEdit.ts). Keep each in step with
 * its CPU original; the self-test (selfTest.ts) and tests/v3-dev-gpu-finish.spec.ts measure the difference.
 *
 * Every working picture holds whole 16-bit samples (0 to 65535) as f32, and each step ends with the CPU's
 * Math.round(value * 65535), so the steps hand on exactly what the CPU's Uint16Array would hold, apart from f32 maths.
 * Math.round is floor(x + 0.5) for the non-negative values here (WGSL round() rounds halves to even).
 */
import { CURVE_LUT_SIZE, MIXER_CENTRES, MIXER_HUE_DEGREES, MIXER_LUMINANCE_EV, MIXER_SATURATION } from '../../core/curveMixer';
import { DETAIL_CORE } from '../../core/photoEdits';
import { VIGNETTE_STOPS } from '../../core/finishing';
import { FINISH, TABLE, TONE } from './finishPlan';

void VIGNETTE_STOPS; // the plan already scales stops; imported so a change to the constant is seen here.

const f = (n: number) => (Number.isInteger(n) ? `${n}.0` : `${n}`);

/** Uniform shared by every compute pass: the tile, then three vectors whose meaning each pass documents. */
const PASS = /* wgsl */ `
struct Pass { x0: u32, y0: u32, w: u32, h: u32, a: vec4<f32>, b: vec4<i32>, c: vec4<f32> };
@group(0) @binding(0) var<uniform> pass_: Pass;
fn at(id: vec3<u32>) -> vec2<i32> { return vec2<i32>(i32(id.x + pass_.x0), i32(id.y + pass_.y0)); }
fn inside(id: vec3<u32>) -> bool { return id.x < pass_.w && id.y < pass_.h; }
fn round16(v: f32) -> f32 { return floor(v * 65535.0 + 0.5); }
`;

/** Packed 16-bit RGB (the stage's own Uint16Array, two samples a word, little-endian) to an rgba32float picture. */
export const UNPACK = /* wgsl */ `${PASS}
@group(0) @binding(1) var<storage, read> packed: array<u32>;
@group(0) @binding(2) var dst: texture_storage_2d<rgba32float, write>;
fn sample16(i: u32) -> f32 {
  let word = packed[i >> 1u];
  return f32(select(word & 0xffffu, word >> 16u, (i & 1u) == 1u));
}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  if (!inside(id)) { return; }
  let p = at(id);
  let s = (u32(p.y) * textureDimensions(dst).x + u32(p.x)) * 3u;
  textureStore(dst, p, vec4<f32>(sample16(s), sample16(s + 1u), sample16(s + 2u), 1.0));
}`;

/**
 * S1b, the whole-frame statistic dehaze needs: one invocation adds up one airlight block's samples in a fixed order, in
 * u32, so the sums are exact integers, equal to dehaze.ts airlight()'s, on any device. b.xy = blocks across and down.
 */
export const BLOCK_SUMS = /* wgsl */ `${PASS}
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var<storage, read_write> sums: array<u32>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let bw = u32(pass_.b.x);
  let bh = u32(pass_.b.y);
  if (id.x >= bw || id.y >= bh) { return; }
  let size = textureDimensions(src);
  // airlight(): pixel (x, y) is in block (floor(x * bw / width), floor(y * bh / height)).
  let x0 = (id.x * size.x + bw - 1u) / bw;
  let x1 = ((id.x + 1u) * size.x + bw - 1u) / bw;
  let y0 = (id.y * size.y + bh - 1u) / bh;
  let y1 = ((id.y + 1u) * size.y + bh - 1u) / bh;
  var r = 0u; var g = 0u; var b = 0u;
  for (var y = y0; y < y1; y++) {
    for (var x = x0; x < x1; x++) {
      let v = textureLoad(src, vec2<u32>(x, y), 0);
      r += u32(v.x); g += u32(v.y); b += u32(v.z);
    }
  }
  let k = (id.y * bw + id.x) * 4u;
  sums[k] = r; sums[k + 1u] = g; sums[k + 2u] = b; sums[k + 3u] = (x1 - x0) * (y1 - y0);
}`;

/**
 * One box pass along a row (a.x = 0) or a column (a.x = 1), channel by channel, radius b[c] (0 copies the channel),
 * edges clamped. a.y = 0: the average in f32 (photoEdits/dehaze boxBlur). a.y = 1: whole samples, the average rounded
 * down, as blurInterleaved writes into its Uint16Array.
 */
export const BOX = /* wgsl */ `${PASS}
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var dst: texture_storage_2d<rgba32float, write>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  if (!inside(id)) { return; }
  let p = at(id);
  let size = vec2<i32>(textureDimensions(src));
  let dirStep = select(vec2<i32>(1, 0), vec2<i32>(0, 1), pass_.a.x > 0.5);
  let whole = pass_.a.y > 0.5;
  var out = textureLoad(src, p, 0);
  for (var c = 0; c < 4; c++) {
    let r = pass_.b[c];
    if (r <= 0) { continue; }
    var sum = 0.0;
    var sumWhole = 0u;
    for (var k = -r; k <= r; k++) {
      let q = clamp(p + dirStep * k, vec2<i32>(0, 0), size - vec2<i32>(1, 1));
      let v = textureLoad(src, q, 0)[c];
      sum += v;
      sumWhole += u32(v);
    }
    let window = 2 * r + 1;
    out[c] = select(sum / f32(window), f32(sumWhole / u32(window)), whole);
  }
  textureStore(dst, p, out);
}`;

/** The dark channel, min(R, G, B) / 65535, into x (for dehaze's softened dark channel). */
export const DARK = /* wgsl */ `${PASS}
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var dst: texture_storage_2d<rgba32float, write>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  if (!inside(id)) { return; }
  let p = at(id);
  let v = textureLoad(src, p, 0);
  let d = min(v.x, min(v.y, v.z)) / 65535.0;
  textureStore(dst, p, vec4<f32>(d, d, d, d));
}`;

/** dehaze.ts applyDehaze. a = airlight RGB and its peak; c = (amount, omega, k, minimum transmission); soft.x = softened dark. */
export const DEHAZE = /* wgsl */ `${PASS}
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var soft: texture_2d<f32>;
@group(0) @binding(3) var dst: texture_storage_2d<rgba32float, write>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  if (!inside(id)) { return; }
  let p = at(id);
  let v = textureLoad(src, p, 0);
  let air = pass_.a.xyz;
  let dark = min(v.x, min(v.y, v.z)) / 65535.0;
  var out = v;
  if (pass_.c.x < 0.0) {
    let w = pass_.c.z * (0.4 + 0.6 * dark);
    for (var c = 0; c < 3; c++) { out[c] = floor(clamp(v[c] + (air[c] * 65535.0 - v[c]) * w, 0.0, 65535.0) + 0.5); }
  } else {
    let t = max(pass_.c.w, 1.0 - pass_.c.y * min(textureLoad(soft, p, 0).x, dark) / pass_.a.w);
    for (var c = 0; c < 3; c++) { out[c] = round16(clamp((v[c] / 65535.0 - air[c]) / t + air[c], 0.0, 1.0)); }
  }
  textureStore(dst, p, out);
}`;

/** photoEdits.ts tonePixel on master16's applyToneRgb16 (TO_LINEAR in, Math.round(out * 65535) out). */
export const TONE_SHADER = /* wgsl */ `${PASS}
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var dst: texture_storage_2d<rgba32float, write>;
@group(0) @binding(3) var<storage, read> P: array<f32>;
@group(0) @binding(4) var<storage, read> TBL: array<f32>;
@group(0) @binding(5) var<storage, read> CURVES: array<f32>;
const CURVE_LAST = ${CURVE_LUT_SIZE - 1}u;

fn encodeLinear(v: f32) -> f32 {
  if (!(v > 0.0)) { return 0.0; }
  if (v >= 1.0) { return 1.0; }
  let at = v * 65536.0;
  let low = u32(floor(at));
  let a = TBL[${TABLE.encodeFine}u + low];
  return a + (TBL[${TABLE.encodeFine}u + low + 1u] - a) * (at - floor(at));
}
fn lumaIndex(v: f32) -> u32 { return u32(clamp(floor(v * 16384.0 + 0.5), 0.0, 16384.0)); }
fn fromLinearLuma(v: f32) -> f32 { return TBL[${TABLE.encodeLuma}u + lumaIndex(v)]; }
fn toLinearLuma(v: f32) -> f32 { return TBL[${TABLE.decodeLuma}u + lumaIndex(v)]; }
fn smoothstep2(low: f32, high: f32, x: f32) -> f32 {
  let t = min(1.0, max(0.0, (x - low) / (high - low)));
  return t * t * (3.0 - 2.0 * t);
}
fn shoulder(x: f32, knee: f32, head: f32) -> f32 {
  if (x <= knee) { return x; }
  if (x >= head) { return 1.0; }
  let slope = (head - knee) / (1.0 - knee);
  let t = (x - knee) / (head - knee);
  return knee + (1.0 - knee) * ((slope * t) / (1.0 + (slope - 1.0) * t));
}
fn curveAt(v: f32, table: u32) -> f32 {
  let base = table * ${CURVE_LUT_SIZE}u;
  if (!(v > 0.0)) { return CURVES[base]; }
  if (v >= 1.0) { return CURVES[base + CURVE_LAST]; }
  let at = v * f32(CURVE_LAST);
  let low = u32(floor(at));
  let a = CURVES[base + low];
  return a + (CURVES[base + low + 1u] - a) * (at - floor(at));
}
fn hueOf(r: f32, g: f32, b: f32, high: f32, delta: f32) -> f32 {
  var hue: f32;
  if (high == r) { hue = 60.0 * (((g - b) / delta) % 6.0); }
  else if (high == g) { hue = 60.0 * ((b - r) / delta + 2.0); }
  else { hue = 60.0 * ((r - g) / delta + 4.0); }
  return select(hue, hue + 360.0, hue < 0.0);
}
fn smooth1(t: f32) -> f32 { return t * t * (3.0 - 2.0 * t); }
var<private> CENTRES: array<f32, 8> = array<f32, 8>(${MIXER_CENTRES.map(f).join(', ')});
fn mixPixel(rIn: f32, gIn: f32, bIn: f32) -> vec3<f32> {
  let red = max(0.0, rIn); let green = max(0.0, gIn); let blue = max(0.0, bIn);
  let er = encodeLinear(red); let eg = encodeLinear(green); let eb = encodeLinear(blue);
  let eHigh = max(er, max(eg, eb));
  let eDelta = eHigh - min(er, min(eg, eb));
  let guard = smoothstep2(0.02, 0.15, select(0.0, eDelta / eHigh, eHigh > 0.0));
  let high = max(red, max(green, blue));
  let delta = high - min(red, min(green, blue));
  if (guard == 0.0 || delta <= 0.0) { return vec3<f32>(red, green, blue); }
  let seen = hueOf(er, eg, eb, eHigh, eDelta);
  var index = 7;
  for (var i = 0; i < 7; i++) { if (seen >= CENTRES[i] && seen < CENTRES[i + 1]) { index = i; break; } }
  let start = CENTRES[index];
  let end = select(CENTRES[min(index + 1, 7)], 360.0, index == 7);
  let t = smooth1((seen - start) / (end - start));
  let next = (index + 1) % 8;
  let m = ${TONE.mixer}u;
  let hueShift = (P[m + u32(index)] * (1.0 - t) + P[m + u32(next)] * t) * guard;
  let satShift = (P[m + 8u + u32(index)] * (1.0 - t) + P[m + 8u + u32(next)] * t) * guard;
  let lumShift = (P[m + 16u + u32(index)] * (1.0 - t) + P[m + 16u + u32(next)] * t) * guard;
  let hue = hueOf(red, green, blue, high, delta);
  let newHue = (((hue + hueShift * ${f(MIXER_HUE_DEGREES)}) % 360.0) + 360.0) % 360.0;
  let newSat = min(1.0, max(0.0, (delta / high) * (1.0 + satShift * ${f(MIXER_SATURATION)})));
  let value = high * exp2(lumShift * ${f(MIXER_LUMINANCE_EV)});
  let c = value * newSat;
  let h = newHue / 60.0;
  let x = c * (1.0 - abs((h % 2.0) - 1.0));
  let mm = value - c;
  var rgb = vec3<f32>(0.0, 0.0, 0.0);
  if (h < 1.0) { rgb = vec3<f32>(c, x, 0.0); } else if (h < 2.0) { rgb = vec3<f32>(x, c, 0.0); }
  else if (h < 3.0) { rgb = vec3<f32>(0.0, c, x); } else if (h < 4.0) { rgb = vec3<f32>(0.0, x, c); }
  else if (h < 5.0) { rgb = vec3<f32>(x, 0.0, c); } else { rgb = vec3<f32>(c, 0.0, x); }
  return rgb + vec3<f32>(mm, mm, mm);
}
fn gradePixel(o: vec3<f32>) -> vec3<f32> {
  let g = ${TONE.grade}u;
  let luma = 0.2126 * o.x + 0.7152 * o.y + 0.0722 * o.z;
  let pivot = P[g + 9u];
  let shadow = 1.0 - smoothstep2(0.0, pivot, luma);
  let highlight = smoothstep2(pivot, 1.0, luma);
  let midtone = max(0.0, 1.0 - shadow - highlight);
  var out = o;
  for (var c = 0u; c < 3u; c++) {
    out[c] = min(1.0, max(0.0, o[c] + shadow * P[g + c] + midtone * P[g + 3u + c] + highlight * P[g + 6u + c]));
  }
  return out;
}
fn tonePixel(rIn: f32, gIn: f32, bIn: f32) -> vec3<f32> {
  var red = rIn * P[${TONE.gain}u];
  var green = gIn * P[${TONE.gain + 1}u];
  var blue = bIn * P[${TONE.gain + 2}u];
  if (P[${TONE.useCalib}u] > 0.5) {
    let k = ${TONE.calib}u;
    let r = red; let g = green; let b = blue;
    red = max(0.0, P[k] * r + P[k + 1u] * g + P[k + 2u] * b);
    green = max(0.0, P[k + 3u] * r + P[k + 4u] * g + P[k + 5u] * b);
    blue = max(0.0, P[k + 6u] * r + P[k + 7u] * g + P[k + 8u] * b);
  }
  if (P[${TONE.useShoulder}u] > 0.5) {
    let peak = max(red, max(green, blue));
    let knee = P[${TONE.knee}u];
    if (peak > knee) {
      let k = shoulder(peak, knee, P[${TONE.head}u]) / peak;
      red *= k; green *= k; blue *= k;
    }
  }
  let highlights = P[${TONE.highlights}u];
  let shadows = P[${TONE.shadows}u];
  let blackPoint = P[${TONE.blackPoint}u];
  let whitePoint = P[${TONE.whitePoint}u];
  if (highlights != 0.0 || shadows != 0.0 || blackPoint != 0.0 || whitePoint != 1.0) {
    let range = whitePoint - blackPoint;
    red = (red - blackPoint) / range; green = (green - blackPoint) / range; blue = (blue - blackPoint) / range;
    let perceived = encodeLinear(0.2126 * red + 0.7152 * green + 0.0722 * blue);
    let factor = max(0.0, 1.0 + shadows * (1.0 - smoothstep2(0.0, 0.6, perceived)) + highlights * smoothstep2(0.4, 1.0, perceived));
    red *= factor; green *= factor; blue *= factor;
  }
  var luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  let brightness = P[${TONE.brightness}u];
  if (brightness != 0.0 && luminance > 0.0 && luminance < 1.0) {
    let e = fromLinearLuma(luminance);
    let lifted = e + 4.0 * brightness * e * (1.0 - e);
    let requested = toLinearLuma(lifted) / luminance;
    let peak = max(red, max(green, blue));
    let factor = select(requested, min(requested, max(1.0, 0.992 / peak)), requested > 1.0 && peak > 0.0);
    red *= factor; green *= factor; blue *= factor; luminance *= factor;
  }
  let colour = P[${TONE.colour}u];
  let mono = colour == -1.0;
  var saturation = select(1.0 + colour, 0.0, mono);
  let vibrance = P[${TONE.vibrance}u];
  if (!mono && vibrance != 0.0) {
    let high = max(red, max(green, blue));
    let chroma = select(0.0, (high - min(red, min(green, blue))) / high, high > 0.0);
    saturation += vibrance * (1.0 - min(1.0, chroma));
  }
  red = luminance + (red - luminance) * saturation;
  green = luminance + (green - luminance) * saturation;
  blue = luminance + (blue - luminance) * saturation;
  if (P[${TONE.useMixer}u] > 0.5) {
    let mixed = mixPixel(red, green, blue);
    red = mixed.x; green = mixed.y; blue = mixed.z;
  }
  var out = vec3<f32>(encodeLinear(red), encodeLinear(green), encodeLinear(blue));
  let contrast = P[${TONE.contrast}u];
  if (contrast != 1.0) {
    for (var c = 0u; c < 3u; c++) { out[c] = min(1.0, max(0.0, 0.5 + (out[c] - 0.5) * contrast)); }
  }
  if (P[${TONE.useGrade}u] > 0.5) { out = gradePixel(out); }
  let mode = P[${TONE.curveMode}u];
  if (mode > 1.5) {
    out = vec3<f32>(curveAt(out.x, 0u), curveAt(out.y, 1u), curveAt(out.z, 2u));
  } else if (mode > 0.5) {
    out = vec3<f32>(curveAt(out.x, 0u), curveAt(out.y, 0u), curveAt(out.z, 0u));
  }
  return out;
}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  if (!inside(id)) { return; }
  let p = at(id);
  let v = textureLoad(src, p, 0);
  let lin = vec3<f32>(TBL[${TABLE.toLinear}u + u32(v.x)], TBL[${TABLE.toLinear}u + u32(v.y)], TBL[${TABLE.toLinear}u + u32(v.z)]);
  let o = tonePixel(lin.x, lin.y, lin.z);
  textureStore(dst, p, vec4<f32>(round16(o.x), round16(o.y), round16(o.z), 1.0));
}`;

/** photoEdits.ts lumaRows: display luma 0 to 1 into every channel, so one box pass can blur it at three radii. */
export const LUMA = /* wgsl */ `${PASS}
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var dst: texture_storage_2d<rgba32float, write>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  if (!inside(id)) { return; }
  let p = at(id);
  let v = textureLoad(src, p, 0);
  let l = (0.2126 * v.x + 0.7152 * v.y + 0.0722 * v.z) / 65535.0;
  textureStore(dst, p, vec4<f32>(l, l, l, l));
}`;

/** photoEdits.ts addDetail. blurs = (sharpen blur, texture blur, clarity blur, luma); a = (sharpen, texture, clarity). */
export const DETAIL = /* wgsl */ `${PASS}
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var blurs: texture_2d<f32>;
@group(0) @binding(3) var dst: texture_storage_2d<rgba32float, write>;
fn coreDetail(band: f32) -> f32 { return band * band * band / (band * band + ${f(DETAIL_CORE * DETAIL_CORE)}); }
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  if (!inside(id)) { return; }
  let p = at(id);
  let v = textureLoad(src, p, 0);
  let b = textureLoad(blurs, p, 0);
  let l = b.w;
  let sharpen = pass_.a.x; let texture = pass_.a.y; let clarity = pass_.a.z;
  var add = 0.0;
  if (sharpen != 0.0) { add += sharpen * (l - b.x); }
  if (texture != 0.0) { add += texture * select(l - b.y, coreDetail(b.x - b.y), texture > 0.0); }
  if (clarity != 0.0) { add += clarity * 4.0 * l * (1.0 - l) * select(l - b.z, coreDetail(b.x - b.z), clarity > 0.0); }
  var out = v;
  for (var c = 0; c < 3; c++) { out[c] = round16(min(1.0, max(0.0, v[c] / 65535.0 + add))); }
  textureStore(dst, p, out);
}`;

/** finishing.ts finishPixel: vignette (with its edge blur from `soft`) and grain, anchored to the photo. */
export const FINISH_SHADER = /* wgsl */ `${PASS}
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var soft: texture_2d<f32>;
@group(0) @binding(3) var dst: texture_storage_2d<rgba32float, write>;
@group(0) @binding(4) var<storage, read> F: array<f32>;
@group(0) @binding(5) var<storage, read> COLS: array<vec4<f32>>;
@group(0) @binding(6) var<storage, read> ROWS: array<vec4<f32>>;
fn toLinear(v: f32) -> f32 { return select(pow((v + 0.055) / 1.055, 2.4), v / 12.92, v <= 0.04045); }
fn toEncoded(v: f32) -> f32 {
  if (v <= 0.0) { return 0.0; }
  if (v >= 1.0) { return 1.0; }
  if (v <= 0.0031308) { return v * 12.92; }
  return 1.055 * pow(v, 1.0 / 2.4) - 0.055;
}
fn smoothstep2(low: f32, high: f32, x: f32) -> f32 {
  let t = min(1.0, max(0.0, (x - low) / (high - low)));
  return t * t * (3.0 - 2.0 * t);
}
fn lattice(ix: i32, iy: i32) -> f32 {
  var h: u32 = bitcast<u32>(ix) * 374761393u + bitcast<u32>(iy) * 668265263u;
  h = (h ^ (h >> 13u)) * 1274126177u;
  h = h ^ (h >> 16u);
  return f32(h) / 4294967295.0;
}
fn grainNoise(ix: i32, fx: f32, iy: i32, fy: f32) -> f32 {
  let sx = fx * fx * (3.0 - 2.0 * fx);
  let sy = fy * fy * (3.0 - 2.0 * fy);
  let a = lattice(ix, iy); let b = lattice(ix + 1, iy); let c = lattice(ix, iy + 1); let d = lattice(ix + 1, iy + 1);
  return ((a + (b - a) * sx) * (1.0 - sy) + (c + (d - c) * sx) * sy) * 2.0 - 1.0;
}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  if (!inside(id)) { return; }
  let p = at(id);
  let v = textureLoad(src, p, 0);
  var out = v.xyz / 65535.0;
  let fx = (f32(p.x) + 0.5) * F[${FINISH.fdx}u];
  let fy = (f32(p.y) + 0.5) * F[${FINISH.fdy}u];
  if (F[${FINISH.useVignette}u] > 0.5) {
    let u = 2.0 * fx - 1.0; let w = 2.0 * fy - 1.0;
    let roundness = F[${FINISH.roundness}u];
    var distance = sqrt((u * u + w * w) / 2.0);
    if (roundness > 0.0) {
      let circle = length(vec2<f32>(u * F[${FINISH.longW}u], w * F[${FINISH.longH}u])) * F[${FINISH.circle}u];
      distance += (circle - distance) * roundness;
    } else if (roundness < 0.0) {
      distance += (max(abs(u), abs(w)) - distance) * -roundness;
    }
    var weight = smoothstep2(F[${FINISH.start}u], F[${FINISH.end}u], distance);
    let stops = F[${FINISH.stops}u];
    let useColour = F[${FINISH.useColour}u] > 0.5;
    let highlights = F[${FINISH.highlights}u];
    if (weight > 0.0 && highlights > 0.0 && (stops < 0.0 || useColour)) {
      let luma = 0.2126 * out.x + 0.7152 * out.y + 0.0722 * out.z;
      weight *= 1.0 - highlights * smoothstep2(0.55, 0.95, luma);
    }
    if (weight > 0.0) {
      let gain = exp2(stops * weight);
      let s = textureLoad(soft, p, 0).xyz / 65535.0;
      for (var c = 0u; c < 3u; c++) {
        var light = toLinear(out[c]);
        if (F[${FINISH.useSoft}u] > 0.5) { light += (toLinear(s[c]) - light) * weight; }
        if (useColour) { light += (F[${FINISH.colour}u + c] - light) * F[${FINISH.mix}u] * weight; }
        out[c] = toEncoded(light * gain);
      }
    }
  }
  if (F[${FINISH.useGrain}u] > 0.5) {
    let luma = 0.2126 * out.x + 0.7152 * out.y + 0.0722 * out.z;
    let col = COLS[p.x];
    let row = ROWS[p.y];
    var noise = grainNoise(i32(col.x), col.y, i32(row.x), row.y);
    let roughness = F[${FINISH.roughness}u];
    if (roughness > 0.0) {
      noise = noise * (1.0 - 0.45 * roughness) + 0.75 * roughness * grainNoise(i32(col.z), col.w, i32(row.z), row.w);
    }
    let delta = F[${FINISH.grainAmount}u] * (0.35 + 2.6 * luma * (1.0 - luma)) * noise;
    out = clamp(out + vec3<f32>(delta, delta, delta), vec3<f32>(0.0), vec3<f32>(1.0));
  }
  textureStore(dst, p, vec4<f32>(round16(out.x), round16(out.y), round16(out.z), 1.0));
}`;

/** Draw the finished picture (whole 16-bit samples) onto the canvas, one canvas pixel per picture pixel. No read-back. */
export const PRESENT = /* wgsl */ `
@group(0) @binding(0) var picture: texture_2d<f32>;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  let xy = vec2<f32>(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4<f32>(xy * 2.0 - 1.0, 0.0, 1.0);
}
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let v = textureLoad(picture, vec2<i32>(pos.xy), 0);
  return vec4<f32>(v.xyz / 65535.0, 1.0);
}`;
