/**
 * InFlight V4: the one contract between the screens and the engine (INFLIGHT-PLAN.md, Part 4).
 *
 * Screens never touch files, workers or pixels; they call `Engine`. Every measurement is a value with a confidence,
 * or plainly unknown. Every edit is a small reversible step on a recipe; Undo pops one step. Originals are only read.
 */

// ------------------------------------------------------------------ measurements

/** A measured value with how sure we are, or an honest "unknown" with the reason in words. */
export type Measured<T> =
  | { known: true; value: T; confidence: 'high' | 'medium' | 'low' }
  | { known: false; reason: string };

export const unknown = (reason: string): { known: false; reason: string } => ({ known: false, reason });
export const known = <T>(value: T, confidence: 'high' | 'medium' | 'low'): Measured<T> => ({ known: true, value, confidence });

/** A box as fractions 0..1 of the upright picture. */
export interface Box { x: number; y: number; w: number; h: number }

export interface Measures {
  /** 0..1 sharpness of the sharpest part (noise-corrected local contrast). */
  sharpness: Measured<number>;
  /** 0..1 how sharp the subject area is compared with the sharpest area; unknown without a subject. */
  subjectSharpness: Measured<number>;
  /** Mean lightness 0..1 (OKLab L). */
  lightness: number;
  clippedHighlights: number;
  clippedShadows: number;
  /** Noise level, 8-bit sigma at the measuring size. */
  noise: Measured<number>;
  /** Where the subject probably is, from classical sharpness and contrast. Never a species or a category. */
  subject: Measured<Box>;
  /** 64-bit difference hash, hex. */
  dhash: string;
  /** Mean OKLab colour, for scene changes. */
  meanLab: [number, number, number];
}

// ------------------------------------------------------------------ photos

export type Kind = 'raw' | 'jpeg' | 'png' | 'webp' | 'avif' | 'heic' | 'tiff' | 'unsupported';

export interface Exif {
  make?: string;
  model?: string;
  lens?: string;
  iso?: number;
  exposureTime?: number;
  fNumber?: number;
  focalLength?: number;
  takenAt?: number;
  orientation?: number;
}

/** The app's suggestion, in words. Never a rejection: "Have a look" means a person should decide. */
export type Tier = 'best' | 'good' | 'look';

export interface Photo {
  id: string;
  name: string;
  size: number;
  kind: Kind;
  exif: Exif;
  state: 'reading' | 'ready' | 'unreadable';
  problem: string | null;
  thumbUrl: string | null;
  measures: Measures | null;
  /** Burst group (photos taken close together that look alike). */
  burst: { id: string; size: number; rank: number };
  tier: Tier | null;
  /** One-line reasons for the tier, in words. */
  reasons: string[];
  /** The person's decision. The app never sets it. */
  decision: 'keep' | 'skip' | null;
  stars: number;
  /** Whether the edit has been changed from the original. */
  edited: boolean;
}

// ------------------------------------------------------------------ recipe

/** Global sliders. Every value is 0 at neutral. Ranges in `RANGES`. */
export interface Sliders {
  exposure: number;   // EV
  contrast: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  temperature: number; // relative, -1 cooler .. +1 warmer
  tint: number;        // -1 green .. +1 magenta
  vibrance: number;
  saturation: number;
  texture: number;
  clarity: number;
  dehaze: number;
  sharpen: number;     // 0..1
  noise: number;       // 0..1 luminance noise reduction
  colourNoise: number; // 0..1
}

export const SLIDER_KEYS = ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'temperature', 'tint', 'vibrance', 'saturation', 'texture', 'clarity', 'dehaze', 'sharpen', 'noise', 'colourNoise'] as const;
export type SliderKey = (typeof SLIDER_KEYS)[number];

export const RANGES: Record<SliderKey, [number, number]> = {
  exposure: [-4, 4], contrast: [-1, 1], highlights: [-1, 1], shadows: [-1, 1], whites: [-1, 1], blacks: [-1, 1],
  temperature: [-1, 1], tint: [-1, 1], vibrance: [-1, 1], saturation: [-1, 1], texture: [-1, 1], clarity: [-1, 1],
  dehaze: [-1, 1], sharpen: [0, 1], noise: [0, 1], colourNoise: [0, 1],
};

export const NEUTRAL: Sliders = {
  exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0, temperature: 0, tint: 0, vibrance: 0,
  saturation: 0, texture: 0, clarity: 0, dehaze: 0, sharpen: 0, noise: 0, colourNoise: 0,
};

export interface Recipe {
  sliders: Sliders;
  /** Changes only inside the subject area (feathered). Empty when there is no trusted subject. */
  subject: { exposure: number; texture: number } | null;
  /** Crop as fractions of the upright picture; null = full frame. */
  crop: Box | null;
}

export const ORIGINAL: Recipe = { sliders: NEUTRAL, subject: null, crop: null };

/** One Undo step: what changed, in words for the history list, and the recipe after it. */
export interface Step { label: string; recipe: Recipe }

// ------------------------------------------------------------------ edit state

export interface EditView {
  status: 'idle' | 'working' | 'ready' | 'failed';
  recipe: Recipe;
  /** The automatic edit's explanation, one line per change, when Auto was used. */
  autoNotes: string[];
  /** The automatic edit's own values, so each change can be switched off and on. */
  autoRecipe: Recipe | null;
  history: { labels: string[]; position: number };
  beforeUrl: string | null;
  afterUrl: string | null;
  /** Developed size, and whether pixels came from the RAW sensor data or a JPEG/PNG. */
  pixels: { width: number; height: number } | null;
  /** The photo's own full size, which exports keep (never downsized). */
  full: { width: number; height: number } | null;
  source: 'sensor' | 'file' | null;
  message: string | null;
  /** The shown preview's pixels, small (≤320 px), for advice and overlays. */
  look: { data: Uint8ClampedArray; width: number; height: number; subject: Float32Array | null } | null;
}

// ------------------------------------------------------------------ export

export type ExportFormat = 'jpeg' | 'tiff16';
export interface ExportRequest { ids: string[]; format: ExportFormat; quality: number; longEdge: number | null }
export interface ExportProgress { done: number; total: number; current: string | null; failed: { id: string; message: string }[] }

/** A bulk job on the Jobs list: what it is, how far it has got, and its receipt when it ends. */
export interface Job { id: string; label: string; state: 'running' | 'done' | 'stopped'; progress: ExportProgress; startedAt: number; endedAt: number | null }

// ------------------------------------------------------------------ the engine

export interface Snapshot {
  projectName: string;
  photos: Photo[];
  counts: { total: number; ready: number; reading: number; unreadable: number; kept: number };
}

export interface Engine {
  snapshot(): Snapshot;
  subscribe(listener: () => void): () => void;
  addFiles(files: readonly File[]): void;
  setDecision(id: string, decision: Photo['decision']): void;
  setStars(id: string, stars: number): void;
  /** Keep every "Best" photo the person has not decided on. One step the person asked for. */
  keepAllBest(): number;

  /** Open a photo for editing (develops its working copy). */
  openEdit(id: string): Promise<void>;
  edit(id: string): EditView;
  /** Apply a change as one Undo step. */
  change(id: string, label: string, recipe: Recipe): void;
  /** The automatic edit, as one Undo step, with an explanation. */
  auto(id: string): void;
  undo(id: string): void;
  redo(id: string): void;
  /** Copy this photo's recipe to others (one step each). */
  copyRecipe(from: string, to: readonly string[]): void;

  exportPhotos(request: ExportRequest, onProgress: (p: ExportProgress) => void, signal?: AbortSignal): Promise<ExportProgress>;
  /** The edited picture at review size as a blob (for the framed copy). */
  reviewBlob(id: string): Promise<Blob | null>;
  clear(): void;
  dispose(): void;
}
