/**
 * InFlight V3: the one contract every V3 part codes against.
 *
 * V3 is a second, deliberately small front end beside V2 (V2 is untouched). One flow:
 *   photos in (RAW incl. Nikon HE/HE*, HEIC where the browser can, JPEG, PNG, WebP, AVIF)
 *   -> measured on arrival, never auto-rejected
 *   -> best picks with variety
 *   -> the picks developed from the RAW sensor data at 16 bits
 *   -> one automatic edit: tone, colour, a classical subject mask, region-aware denoise
 *   -> review (before/after, mask shown, every change one Undo)
 *   -> export (full-size JPEG or 16-bit TIFF).
 *
 * HARD RULE: no learned model of any kind (no ONNX, no ORT, no third-party weights). Every
 * measurement here is classical maths that InFlight owns. `src/v3/noModels.test.ts` enforces it.
 *
 * Layering: pure maths lives in `src/core/` (unit-tested, no DOM). `src/v3/engine/` owns workers,
 * files and storage. `src/v3/ui/` owns React. UI talks to the engine only through `V3Engine`.
 */
import type { PhotoEdit } from '../core/photoEdits';
import type { SubjectGrid } from '../core/maskTypes';

// ---------------------------------------------------------------- formats and photos

/** What kind of original a file is. `heic` decodes only where the browser can (Safari, desktop app). */
export type V3Kind = 'raw' | 'jpeg' | 'heic' | 'png' | 'webp' | 'avif' | 'unsupported';

/** Where a photo is in the flow. Nothing is ever deleted or rejected by the app on its own. */
export type V3Stage = 'arriving' | 'measured' | 'unreadable';

/** The person's own decision. `null` = not decided. The app only suggests, the person decides. */
export type V3Decision = 'keep' | 'reject' | null;

/** The app's suggestion tier from measurements. Never a rejection: 'review' means a person should look. */
export type V3Tier = 'best' | 'good' | 'review';

export interface V3Exif {
  make?: string;
  model?: string;
  lens?: string;
  iso?: number;
  exposureTime?: number;
  fNumber?: number;
  focalLength?: number;
  /** Capture time, ms since epoch, when the file says. */
  takenAt?: number;
  orientation?: number;
  /** Camera AF point as fractions of the upright frame (Nikon AFInfo2 only today). A hint, never proof. */
  focusBox?: V3Box | null;
}

/** A box as fractions 0..1 of the upright picture. */
export interface V3Box { x: number; y: number; w: number; h: number }

/** Classical measurements of one photo, all from a <=512 px preview (fast, model-free). */
export interface V3Measures {
  /** 0..1, sharpness of the sharpest region (block Laplacian energy, noise-corrected). */
  peakSharpness: number;
  /** 0..1, sharpness inside the camera's focus box, when there is one. */
  focusSharpness: number | null;
  /** 0..1, overall exposure quality (mid-tone placement, not "bright is good"). */
  exposure: number;
  /** Share of pixels clipped to white / black, 0..1. */
  clippedHighlights: number;
  clippedShadows: number;
  /** Estimated noise sigma on 8-bit scale at the preview size. */
  noise: number;
  /** 0..1 subject separation (how clearly a sharp region stands out from a softer background). */
  separation: number;
  /** 64-bit difference hash as 16 hex chars, for near-duplicate grouping. */
  dhash: string;
  /** Mean colour (OKLab L,a,b) for scene changes. */
  meanLab: [number, number, number];
  /** Combined score 0..100 used for ranking; explained by `reasons`. */
  score: number;
  /** Plain-language reasons, as i18n keys in the `v3` area (e.g. 'reasonSharpSubject'). */
  reasons: string[];
}

export interface V3Photo {
  id: string;
  name: string;
  size: number;
  kind: V3Kind;
  stage: V3Stage;
  exif: V3Exif;
  /** Object URL of a small preview (<= 512 px) for the grid, once ready. */
  thumbUrl: string | null;
  measures: V3Measures | null;
  /** Burst / near-duplicate group id; photos alone have their own id. */
  groupId: string;
  /** Position inside the group (0 = best of the group by score). */
  groupRank: number;
  groupSize: number;
  /** Scene index (scenes split on a pause or a clear change of colour). */
  scene: number;
  tier: V3Tier | null;
  decision: V3Decision;
  /** Star rating 0..5 set by the person. */
  rating: number;
  /** True when this photo is one of the current picks. */
  picked: boolean;
  /** Edit state for picks. */
  edit: V3EditState;
  /** Plain message when unreadable (i18n key in the `v3` area). */
  problem: string | null;
}

// ---------------------------------------------------------------- the automatic edit

export type V3EditStatus =
  | 'none'          // not a pick, or not started
  | 'queued'
  | 'developing'    // RAW sensor decode (16-bit, full size)
  | 'editing'       // analysis, subject, auto recipe
  | 'ready'         // recipe applied, review preview ready
  | 'left-as-shot'  // checks did not pass; original look kept (reason given)
  | 'failed';

export interface V3SubjectResult {
  /** Subject weights on a coarse grid, the same `SubjectGrid` the V2 renderer understands. */
  grid: SubjectGrid;
  box: V3Box;
  /** 'high' only when sharpness, separation and the focus box agree. 'low' => no local edits are applied. */
  confidence: 'high' | 'medium' | 'low';
  /** How it was found, for the review screen (i18n key). */
  method: 'focus-and-separation' | 'focus-box' | 'sharp-region' | 'none';
  /** Share of the frame the subject covers, 0..1. */
  coverage: number;
}

export interface V3AutoResult {
  /** The full recipe, including subject/background masks and denoise. */
  recipe: PhotoEdit;
  /** What it did, in order, as i18n keys with numbers: [{ key: 'didLift', value: 1.2 }]. */
  steps: { key: string; value?: number }[];
  verdict: 'improved' | 'looks-good' | 'left-as-shot';
  /** Why left as shot (i18n key), when it was. */
  reason: string | null;
  subject: V3SubjectResult | null;
  /** Denoise applied: own camera-aware strength 0..2 globally, extra on the background. */
  denoise: { global: number; background: number; subject: number };
}

export interface V3EditState {
  status: V3EditStatus;
  /** 0..1 progress of the current step. */
  progress: number;
  auto: V3AutoResult | null;
  /** Current recipe (auto, then the person's changes). Undo history is in the engine. */
  recipe: PhotoEdit | null;
  /** Strength of the automatic edit behind the current recipe, 0..1 (follows Undo, Redo, Reset and reopening). */
  strength: number;
  /** Object URLs of the review previews (long edge ~2560 px), from the 16-bit develop. */
  beforeUrl: string | null;
  afterUrl: string | null;
  /** Mask overlay preview (subject in, background out) as an object URL, when there is a subject. */
  maskUrl: string | null;
  /** True when the review pictures came from the RAW sensor data (never the embedded JPEG). */
  fromSensor: boolean;
  /** Width × height of the developed original. */
  pixels: { width: number; height: number } | null;
  message: string | null;
}

// ---------------------------------------------------------------- picking

export interface V3PickRequest {
  /** How many to pick (owner wants 20 to 50, chosen after import; default from the shoot size). */
  count: number;
  /** One frame per burst before a second from the same burst. */
  spreadBursts: boolean;
  /** Share picks across scenes in proportion to their size. */
  spreadScenes: boolean;
}

export interface V3PickSummary {
  picked: number;
  of: number;
  scenes: number;
  bursts: number;
  /** Photos the person had kept or starred that were included first. */
  personFirst: number;
}

// ---------------------------------------------------------------- export

export type V3ExportFormat = 'jpeg' | 'tiff16';

/**
 * The ready-to-post formats (src/v3/engine/formats.ts): the whole picture at full size or 2048 px, Instagram 4:5 and
 * 1:1, a 9:16 story, 3:2 (2:3 for an upright picture) and 16:9. Shaped ones are cropped round the subject.
 */
export type V3FormatId = 'full' | 'long2048' | 'ig45' | 'ig11' | 'story' | 'r32' | 'r169';

/**
 * How one file was framed, said to the person:
 * whole: the whole picture; subject: round the subject with room; tight: the whole subject, with little room;
 * kept-whole: the subject is larger than this shape can show, so the whole picture was kept rather than cut;
 * focus: no subject found, slid to keep the camera's focus point; centred: no subject or focus point, the middle.
 */
export type V3FrameFit = 'whole' | 'subject' | 'tight' | 'kept-whole' | 'focus' | 'centred';

export interface V3ExportRequest {
  photoIds: string[];
  format: V3ExportFormat;
  /** Long edge in px, or null for full size. Used only when `formats` is absent. */
  longEdge: number | null;
  /** JPEG quality 0.5..1. */
  quality: number;
  /** Several formats of each photo in one go, from one develop. Absent = one whole-picture file at `longEdge`. */
  formats?: V3FormatId[];
}

/** One file saved by an export. */
export interface V3ExportedFile {
  id: string;
  format: V3FormatId;
  name: string;
  width: number;
  height: number;
  fit: V3FrameFit;
}

export interface V3ExportProgress {
  /** Photos finished (saved or failed). */
  done: number;
  total: number;
  current: string | null;
  failed: { id: string; message: string }[];
  /** Files saved so far, in order. */
  files?: V3ExportedFile[];
}

// ---------------------------------------------------------------- the engine

export interface V3Snapshot {
  photos: V3Photo[];
  /** Counts for headers and the summary. */
  counts: { total: number; measured: number; arriving: number; unreadable: number; picks: number; edited: number };
  importing: boolean;
  lastPick: V3PickSummary | null;
  /** The RAW decoder runs in this browser (WASM present). */
  canDevelopRaw: boolean;
  /** HEIC decodes in this browser: null until a HEIC has been tried (unknown stays unknown). */
  canDecodeHeic: boolean | null;
}

export interface V3Engine {
  /** Current state; the same object until something changes. */
  snapshot(): V3Snapshot;
  /** Subscribe to changes; returns an unsubscribe function. */
  subscribe(listener: () => void): () => void;

  /** Add files (from a picker or a drop). Starts measuring at once; previews appear as they are ready. */
  addFiles(files: readonly File[]): void;
  /** Forget all photos in this session (originals are never touched). */
  clear(): void;

  setDecision(id: string, decision: V3Decision): void;
  setRating(id: string, rating: number): void;

  /** Choose the picks with variety. Person's keeps/stars first. Returns the summary. */
  pick(request: V3PickRequest): V3PickSummary;
  /** Add or remove one photo from the picks by hand. */
  setPicked(id: string, picked: boolean): void;
  /** Suggested pick count for the current shoot (between 20 and 50, or a tenth of a small shoot). */
  suggestedCount(): number;

  /** Develop and auto-edit every pick (best first), one at a time. */
  editPicks(): void;
  /** Develop and auto-edit one photo now (moves it to the front of the queue). */
  editNow(id: string): void;
  /** Change the recipe by hand (one Undo step per call). Re-renders the review preview. */
  updateRecipe(id: string, patch: Partial<PhotoEdit>): void;
  /** Overall strength of the automatic edit, 0..1 (1 = as proposed). */
  setStrength(id: string, strength: number): void;
  undo(id: string): void;
  redo(id: string): void;
  /** Go back to the original look (one Undo step). */
  resetEdit(id: string): void;

  /** Export; resolves when every file is saved (download in a browser, folder in the desktop app). */
  exportPhotos(request: V3ExportRequest, onProgress: (p: V3ExportProgress) => void, signal?: AbortSignal): Promise<V3ExportProgress>;

  /** Stop all background work (page leaving). */
  dispose(): void;
}
