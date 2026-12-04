/**
 * Colour lookup tables from .cube files (Adobe / Resolve text format), as a creative look on top of the edit.
 *
 * A LUT is never copied into a photo's recipe: the recipe keeps a small reference `{ id, name, amount }` (`LutRef`), the
 * table is kept once on this device (src/providers/lutStore.ts) and handed to each edit worker. The id is a hash of the
 * parsed table, so the same file always gives the same id and a recipe can never point at a different table.
 *
 * Applied after tone, detail and masks and before vignette and grain, on display-encoded (sRGB) values, the same pass for
 * the screen, the 100% tiles and every export (master16.ts `finishAfterToneRgb16`), so the preview equals the export.
 * A LUT made for log or another colour space is applied as given: it will look wrong, and the UI says LUTs expect
 * ordinary display pictures. Nothing is guessed about what a LUT was made for.
 */

/** Largest 3D grid accepted (65 is the largest common size). */
export const MAX_3D_SIZE = 65;
/** Largest 1D table accepted. */
export const MAX_1D_SIZE = 65536;
/** Largest .cube file read, in bytes (a 65-point 3D LUT is about 8 MB of text). */
export const MAX_CUBE_BYTES = 12 * 1024 * 1024;
const NAME_LIMIT = 60;

export interface CubeLut {
  id: string;
  name: string;
  kind: '1d' | '3d';
  size: number;
  domainMin: [number, number, number];
  domainMax: [number, number, number];
  /** RGB triples. 3D: red changes fastest, then green, then blue (the .cube order). 1D: one row per step. */
  table: Float32Array;
}

/** What a recipe keeps: the table's id, its name for the person, and how much of it (0 to 1). */
export interface LutRef { id: string; name: string; amount: number }

export type CubeError = 'empty' | 'tooBig' | 'noSize' | 'badSize' | 'badLine' | 'wrongCount' | 'badDomain' | 'both';
export type CubeResult = { ok: true; lut: CubeLut } | { ok: false; error: CubeError; line?: number };

/** cyrb53-style 53-bit hash over the table's float bits and size: stable, fast, no crypto needed. */
function tableId(kind: string, size: number, min: number[], max: number[], table: Float32Array): string {
  let h1 = 0xdeadbeef ^ size, h2 = 0x41c6ce57 ^ (kind === '3d' ? 3 : 1);
  const mix = (v: number) => {
    h1 = Math.imul(h1 ^ v, 2654435761);
    h2 = Math.imul(h2 ^ v, 1597334677);
  };
  const bits = new Uint32Array(table.buffer, table.byteOffset, table.length);
  for (let i = 0; i < bits.length; i += 1) mix(bits[i]);
  const extra = new Float32Array([...min, ...max]);
  for (const b of new Uint32Array(extra.buffer)) mix(b);
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `cube-${kind}-${size}-${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

export const cleanLutName = (name: unknown): string => (typeof name === 'string'
  ? name.trim().replace(/\.cube$/i, '').replace(/[\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, NAME_LIMIT) : '');

/**
 * Parse and check a .cube file. Refuses (with a reason) anything malformed: no size, a size out of range, a data line
 * that is not three finite numbers, the wrong number of rows, or a domain whose minimum is not below its maximum.
 */
export function parseCube(text: string, fileName = ''): CubeResult {
  if (text.length > MAX_CUBE_BYTES) return { ok: false, error: 'tooBig' };
  let title = '';
  let size1 = 0, size3 = 0;
  let min: [number, number, number] = [0, 0, 0], max: [number, number, number] = [1, 1, 1];
  let table: Float32Array | null = null;
  let count = 0;
  let expected = 0;
  let lineNo = 0;
  let start = 0;
  const len = text.length;
  while (start <= len) {
    let end = text.indexOf('\n', start);
    if (end < 0) end = len;
    lineNo += 1;
    const raw = text.slice(start, end);
    start = end + 1;
    const hash = raw.indexOf('#');
    const line = (hash >= 0 ? raw.slice(0, hash) : raw).trim();
    if (!line) { if (end === len) break; continue; }
    const first = line.charCodeAt(0);
    const numeric = (first >= 48 && first <= 57) || first === 45 || first === 43 || first === 46;
    if (!numeric) {
      const space = line.search(/\s/);
      const key = (space < 0 ? line : line.slice(0, space)).toUpperCase();
      const rest = space < 0 ? '' : line.slice(space + 1).trim();
      if (table) return { ok: false, error: 'badLine', line: lineNo };
      if (key === 'TITLE') title = rest.replace(/^"|"$/g, '');
      else if (key === 'LUT_3D_SIZE' || key === 'LUT_1D_SIZE') {
        const n = Number(rest);
        if (!Number.isInteger(n)) return { ok: false, error: 'badSize', line: lineNo };
        if (key === 'LUT_3D_SIZE') size3 = n; else size1 = n;
      } else if (key === 'DOMAIN_MIN' || key === 'DOMAIN_MAX') {
        const v = rest.split(/\s+/).map(Number);
        if (v.length !== 3 || !v.every(Number.isFinite)) return { ok: false, error: 'badDomain', line: lineNo };
        if (key === 'DOMAIN_MIN') min = v as [number, number, number]; else max = v as [number, number, number];
      } else if (key === 'LUT_1D_INPUT_RANGE' || key === 'LUT_3D_INPUT_RANGE') {
        const v = rest.split(/\s+/).map(Number);
        if (v.length !== 2 || !v.every(Number.isFinite)) return { ok: false, error: 'badDomain', line: lineNo };
        min = [v[0], v[0], v[0]]; max = [v[1], v[1], v[1]];
      } else return { ok: false, error: 'badLine', line: lineNo };
      if (end === len) break;
      continue;
    }
    if (!table) {
      if (size1 && size3) return { ok: false, error: 'both' };
      if (!size1 && !size3) return { ok: false, error: 'noSize', line: lineNo };
      if (size3 && (size3 < 2 || size3 > MAX_3D_SIZE)) return { ok: false, error: 'badSize' };
      if (size1 && (size1 < 2 || size1 > MAX_1D_SIZE)) return { ok: false, error: 'badSize' };
      if (!(min[0] < max[0] && min[1] < max[1] && min[2] < max[2])) return { ok: false, error: 'badDomain' };
      expected = size3 ? size3 * size3 * size3 : size1;
      table = new Float32Array(expected * 3);
    }
    const parts = line.split(/\s+/);
    if (parts.length !== 3) return { ok: false, error: 'badLine', line: lineNo };
    if (count >= expected) return { ok: false, error: 'wrongCount', line: lineNo };
    for (let c = 0; c < 3; c += 1) {
      const v = Number(parts[c]);
      if (!Number.isFinite(v)) return { ok: false, error: 'badLine', line: lineNo };
      table[count * 3 + c] = v;
    }
    count += 1;
    if (end === len) break;
  }
  if (!table) return { ok: false, error: size1 || size3 ? 'wrongCount' : 'empty' };
  if (count !== expected) return { ok: false, error: 'wrongCount' };
  const kind = size3 ? '3d' : '1d';
  const size = size3 || size1;
  const name = cleanLutName(title) || cleanLutName(fileName) || 'LUT';
  return { ok: true, lut: { id: tableId(kind, size, min, max, table), name, kind, size, domainMin: min, domainMax: max, table } };
}

/** A safe reference from a stored or incoming recipe, or undefined. */
export function cleanLutRef(value: unknown): LutRef | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { id, name, amount } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !/^cube-(1d|3d)-\d{1,5}-[0-9a-f]{16}$/.test(id)) return undefined;
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return undefined;
  return { id, name: cleanLutName(name) || 'LUT', amount: Math.min(1, Math.max(0, amount)) };
}

export const lutIsOn = (ref: LutRef | undefined): ref is LutRef => Boolean(ref && ref.amount > 0);

// --- The tables this thread knows -------------------------------------------------------------------------------

const known = new Map<string, CubeLut>();
/** Make a parsed table available to edits on this thread (the page or an edit worker). */
export function registerLut(lut: CubeLut): void { known.set(lut.id, lut); }
export function lutById(id: string): CubeLut | undefined { return known.get(id); }
export function forgetLut(id: string): void { known.delete(id); }

// --- Applying ---------------------------------------------------------------------------------------------------

/** One display-encoded pixel (0 to 1 per channel) through the table, written to `out`. Trilinear in 3D. */
export function lookupLut(lut: CubeLut, r: number, g: number, b: number, out: Float32Array | number[]): void {
  const { size, table, domainMin: lo, domainMax: hi } = lut;
  const n = size - 1;
  const fr = Math.min(n, Math.max(0, ((r - lo[0]) / (hi[0] - lo[0])) * n));
  const fg = Math.min(n, Math.max(0, ((g - lo[1]) / (hi[1] - lo[1])) * n));
  const fb = Math.min(n, Math.max(0, ((b - lo[2]) / (hi[2] - lo[2])) * n));
  if (lut.kind === '1d') {
    const fs = [fr, fg, fb];
    for (let c = 0; c < 3; c += 1) {
      const i0 = Math.min(n - 1, Math.floor(fs[c]));
      const t = fs[c] - i0;
      out[c] = table[i0 * 3 + c] * (1 - t) + table[(i0 + 1) * 3 + c] * t;
    }
    return;
  }
  const r0 = Math.min(n - 1, Math.floor(fr)), g0 = Math.min(n - 1, Math.floor(fg)), b0 = Math.min(n - 1, Math.floor(fb));
  const tr = fr - r0, tg = fg - g0, tb = fb - b0;
  const sg = size, sb = size * size;
  const base = r0 + g0 * sg + b0 * sb;
  for (let c = 0; c < 3; c += 1) {
    const at = (o: number) => table[(base + o) * 3 + c];
    const c00 = at(0) * (1 - tr) + at(1) * tr;
    const c10 = at(sg) * (1 - tr) + at(sg + 1) * tr;
    const c01 = at(sb) * (1 - tr) + at(sb + 1) * tr;
    const c11 = at(sb + sg) * (1 - tr) + at(sb + sg + 1) * tr;
    const c0 = c00 * (1 - tg) + c10 * tg;
    const c1 = c01 * (1 - tg) + c11 * tg;
    out[c] = c0 * (1 - tb) + c1 * tb;
  }
}

/**
 * Put the recipe's LUT on display-encoded 16-bit RGB, blended by its amount. Does nothing when there is no LUT, the
 * amount is 0, or the table is not on this thread (the UI says so; nothing is guessed in its place). Each pixel on its
 * own, so strips and tiles give the same values as the whole picture.
 */
export function applyLutRgb16(data: Uint16Array, ref: LutRef | undefined, channels = 3): boolean {
  if (!lutIsOn(ref)) return false;
  const lut = lutById(ref.id);
  if (!lut) return false;
  const a = Math.min(1, ref.amount);
  const k = 1 - a;
  const plan = planFor(lut);
  if (plan.kind === '1d') {
    const [o0, o1, o2] = plan.out;
    for (let i = 0; i + 2 < data.length; i += channels) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      data[i] = Math.round(Math.min(65535, Math.max(0, r * k + o0[r] * a)));
      data[i + 1] = Math.round(Math.min(65535, Math.max(0, g * k + o1[g] * a)));
      data[i + 2] = Math.round(Math.min(65535, Math.max(0, b * k + o2[b] * a)));
    }
    return true;
  }
  const ir = plan.cell[0], ig = plan.cell[1], ib = plan.cell[2], fr = plan.frac[0], fg = plan.frac[1], fb = plan.frac[2];
  const t = plan.scaled;
  const sg = lut.size * 3, sb = lut.size * lut.size * 3;
  for (let i = 0; i + 2 < data.length; i += channels) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const p0 = ir[r] + ig[g] + ib[b];
    const tr = fr[r], tg = fg[g], tb = fb[b];
    const ur = 1 - tr, ug = 1 - tg, ub = 1 - tb;
    const p1 = p0 + sg, p2 = p0 + sb, p3 = p2 + sg;
    for (let c = 0; c < 3; c += 1) {
      const c0 = (t[p0 + c] * ur + t[p0 + 3 + c] * tr) * ug + (t[p1 + c] * ur + t[p1 + 3 + c] * tr) * tg;
      const c1 = (t[p2 + c] * ur + t[p2 + 3 + c] * tr) * ug + (t[p3 + c] * ur + t[p3 + 3 + c] * tr) * tg;
      data[i + c] = Math.round(Math.min(65535, Math.max(0, data[i + c] * k + (c0 * ub + c1 * tb) * a)));
    }
  }
  return true;
}

type Plan =
  | { kind: '1d'; out: [Float32Array, Float32Array, Float32Array] }
  | { kind: '3d'; cell: [Int32Array, Int32Array, Int32Array]; frac: [Float32Array, Float32Array, Float32Array]; scaled: Float32Array };
const plans = new WeakMap<CubeLut, Plan>();

/**
 * Per-level tables for 16-bit input, made once per LUT: in 1D the output of every level; in 3D each level's grid cell
 * (as a table offset) and position inside it. The same maths as `lookupLut`, without a division per sample.
 */
function planFor(lut: CubeLut): Plan {
  const kept = plans.get(lut);
  if (kept) return kept;
  const n = lut.size - 1;
  const pos = (c: number, v: number) => Math.min(n, Math.max(0, ((v / 65535 - lut.domainMin[c]) / (lut.domainMax[c] - lut.domainMin[c])) * n));
  let plan: Plan;
  if (lut.kind === '1d') {
    const out = [0, 1, 2].map((c) => {
      const o = new Float32Array(65536);
      for (let v = 0; v < 65536; v += 1) {
        const f = pos(c, v);
        const i0 = Math.min(n - 1, Math.floor(f));
        const t = f - i0;
        o[v] = (lut.table[i0 * 3 + c] * (1 - t) + lut.table[(i0 + 1) * 3 + c] * t) * 65535;
      }
      return o;
    }) as [Float32Array, Float32Array, Float32Array];
    plan = { kind: '1d', out };
  } else {
    const stride = [3, lut.size * 3, lut.size * lut.size * 3];
    const cell = [0, 1, 2].map(() => new Int32Array(65536)) as [Int32Array, Int32Array, Int32Array];
    const frac = [0, 1, 2].map(() => new Float32Array(65536)) as [Float32Array, Float32Array, Float32Array];
    for (let c = 0; c < 3; c += 1) {
      for (let v = 0; v < 65536; v += 1) {
        const f = pos(c, v);
        const i0 = Math.min(n - 1, Math.floor(f));
        cell[c][v] = i0 * stride[c];
        frac[c][v] = f - i0;
      }
    }
    const scaled = new Float32Array(lut.table.length);
    for (let i = 0; i < scaled.length; i += 1) scaled[i] = lut.table[i] * 65535;
    plan = { kind: '3d', cell, frac, scaled };
  }
  plans.set(lut, plan);
  return plan;
}

/** The same on 8-bit RGBA (a canvas), for small previews. */
export function applyLutRgba8(pixels: Uint8ClampedArray, ref: LutRef | undefined): boolean {
  if (!lutIsOn(ref)) return false;
  const lut = lutById(ref.id);
  if (!lut) return false;
  const a = Math.min(1, ref.amount);
  const out = new Float32Array(3);
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i] / 255, g = pixels[i + 1] / 255, b = pixels[i + 2] / 255;
    lookupLut(lut, r, g, b, out);
    pixels[i] = Math.round((r + (out[0] - r) * a) * 255);
    pixels[i + 1] = Math.round((g + (out[1] - g) * a) * 255);
    pixels[i + 2] = Math.round((b + (out[2] - b) * a) * 255);
  }
  return true;
}
