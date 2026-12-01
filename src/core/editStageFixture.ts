import type { Rgb16Image } from './master16';
import type { PhotoEdit } from './photoEdits';

/**
 * Synthetic pictures for the edit-stage parity check between `editStageRgb16` (TypeScript) and crates/kestrel-edit
 * (Rust). No photo: integer-only maths, so `crates/kestrel-edit/tests/parity.rs` (`synthetic`) makes the identical
 * picture. Gradients for the noise model, a checkerboard and thin bright and purple lines for edges and fringes, and
 * noise that grows with brightness, like a sensor's.
 */
export function syntheticRgb16(width: number, height: number, seed: number): Rgb16Image {
  let state = seed >>> 0 || 1;
  const next = () => { state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0; return state; };
  const data = new Uint16Array(width * height * 3);
  const clamp = (v: number) => Math.max(0, Math.min(65535, v));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let level = 2000 + Math.floor((x * 50000) / Math.max(1, width - 1));
    if ((((x >> 5) + (y >> 5)) & 1) === 1) level = Math.floor((level * 3) / 4);
    let r = level + ((y * 7) % 3000) - 1500, g = level, b = level - ((x * 11) % 2500) + 1250;
    if (x % 41 === 0) { r = 52000; g = 30000; b = 56000; } else if (x % 41 === 1) { r = 64000; g = 64000; b = 64000; }
    const amp = 200 + Math.floor(level / 40);
    const i = (y * width + x) * 3;
    data[i] = clamp(r + (next() % (2 * amp + 1)) - amp);
    data[i + 1] = clamp(g + (next() % (2 * amp + 1)) - amp);
    data[i + 2] = clamp(b + (next() % (2 * amp + 1)) - amp);
  }
  return { width, height, data };
}

export interface StageCase {
  name: string;
  width: number;
  height: number;
  seed: number;
  edit: PhotoEdit;
  lensCentre?: { x: number; y: number; r?: number };
  /** The rows whose staged samples are kept in the fixture (all rows when absent). */
  rows?: number[];
}

const spots: PhotoEdit['heal'] = [
  { id: 'a', x: 0.3, y: 0.4, sx: 0.55, sy: 0.45, r: 0.06, mode: 'heal' },
  { id: 'b', x: 0.7, y: 0.6, sx: 0.62, sy: 0.3, r: 0.04, mode: 'clone', feather: 0 },
  { id: 'c', x: 0.1, y: 0.9, sx: 0.2, sy: 0.85, r: 0.05, mode: 'heal', feather: 1 },
  { id: 'hidden', x: 0.5, y: 0.5, sx: 0.1, sy: 0.1, r: 0.1, mode: 'clone', hidden: true },
  { id: 'edge', x: 0.98, y: 0.02, sx: 0.9, sy: 0.1, r: 0.05, mode: 'heal' },
];

/** A recipe with the stage fields set and everything else neutral. */
export const edit = (fields: Partial<PhotoEdit>): PhotoEdit => ({ exposure: 0, warmth: 0, colour: 0, ...fields });

/** The checked-in cases (crates/kestrel-edit/tests/fixtures). Small: the big pictures are measured locally only. */
export const STAGE_CASES: StageCase[] = [
  {
    name: 'geometry', width: 96, height: 72, seed: 7,
    edit: edit({ lens: { distortion: 0.5, vignetting: 0.6, profile: { name: 'Synthetic', distortion: { model: 'ptlens', k: [0.01, -0.03, 0.02], scale: 1 }, vignetting: { k: [-0.2, 0.05, -0.01], scale: 1 } } }, lateralCa: { red: 0.8, blue: -0.6 }, defringe: { purple: 0.9, green: 0.6 }, heal: spots }),
    lensCentre: { x: 0.47, y: 0.53 },
  },
  {
    name: 'pincushion-poly5', width: 80, height: 64, seed: 11,
    edit: edit({ lens: { distortion: -0.7, profile: { name: 'Synthetic 5', distortion: { model: 'poly5', k: [0.02, -0.01], scale: 1.1 } } }, lateralCa: { red: -0.3, blue: 0.9 } }),
  },
  {
    name: 'noise', width: 200, height: 150, seed: 23,
    edit: edit({ denoiseOwn: 1.2, exposure: 0.5, denoise: 1.4, denoiseLuminance: 1.2, denoiseZones: { shadows: 1.2, highlights: 0.4 } }),
    rows: [0, 1, 2, 3, 37, 74, 75, 111, 146, 147, 148, 149],
  },
  {
    name: 'whole-stage-tiles', width: 560, height: 540, seed: 99,
    edit: edit({ denoiseOwn: 1, denoise: 0.8, denoiseLuminance: 0.6, lens: { distortion: 0.3, vignetting: 0.4 }, lateralCa: { red: 0.5, blue: -0.5 }, defringe: { purple: 0.7, green: 0.4 }, heal: spots }),
    lensCentre: { x: 0.5, y: 0.48, r: 0.7 },
    rows: [0, 1, 255, 479, 480, 509, 510, 511, 512, 513, 514, 539],
  },
];

/** Rows of a picture, R G B samples each, one after the other. */
export function pickRows(image: Rgb16Image, rows: number[] | undefined): Uint16Array {
  const list = rows ?? Array.from({ length: image.height }, (_, y) => y);
  const out = new Uint16Array(list.length * image.width * 3);
  list.forEach((y, k) => out.set(image.data.subarray(y * image.width * 3, (y + 1) * image.width * 3), k * image.width * 3));
  return out;
}
