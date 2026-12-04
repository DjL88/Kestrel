/** Messages between the V3 engine and its workers. Types only. */
import type { CubeLut } from '../../core/cubeLut';
import type { PhotoEdit } from '../../core/photoEdits';
import type { PhotoFraming } from '../../core/photoFraming';
import type { V3AutoResult, V3Box, V3Exif, V3ExportFormat, V3FormatId, V3FrameFit, V3Kind, V3Measures, V3PixelRect, V3SubjectResult } from '../contract';
import type { V3Hold } from './formats';
import type { OutlineGrid } from '../../core/subjectMaskFusion';

// ------------------------------------------------------------------ measure worker

/**
 * An analyse's progress once the edit worker has made its working copy and let the full-size picture go (its 'subject'
 * step): the engine then lets that photo's full-size slot go, so the next pick's develop runs beside this analyse.
 */
export const WORKING_COPY_MADE = 0.3;

export interface MeasureJob {
  type: 'measure';
  job: number;
  /** The original file (read for EXIF and, for RAW, its embedded preview). */
  file: Blob;
  name: string;
  kind: V3Kind;
  /** A picture to measure instead of the file (a decoded HEIC). */
  picture?: Blob;
  /** A RAW developed from its sensor data (the decoder's rgb16 layout, handed over), for a RAW with no preview inside. */
  sensor?: ArrayBuffer;
  /**
   * A linked RAW read by ranges on the page (desktop app, rangedMeasure.ts): the camera's mid copy and measuring preview,
   * used instead of extracting them from `file`, which is then only the original's head (for the EXIF).
   */
  prefetched?: { mid: Blob | null; preview: Blob | null };
}

export type MeasureReply =
  | { type: 'measured'; job: number; exif: V3Exif; measures: V3Measures; thumb: Blob; width: number; height: number }
  | { type: 'failed'; job: number; exif: V3Exif; problem: string };

/**
 * A screen-size preview for the large view, the side panel and Edit before the analyse: a RAW's embedded mid JPEG as
 * it is, or the picture (a decoded HEIC in `picture`) at most 2,048 px. `preview` is null when there is none.
 */
export interface ScreenJob { type: 'screen'; job: number; file: Blob; name: string; kind: V3Kind; picture?: Blob }

export interface ScreenReply { type: 'screen'; job: number; preview: Blob | null }

// ------------------------------------------------------------------ edit workers (two lanes: scheduler.ts)

/** The picture to work on: a developed RAW (the decoder's rgb16 layout, handed over) or a picture file to decode. */
export type EditSource = { buffer: ArrayBuffer } | { picture: Blob };

export interface AnalyseJob {
  type: 'analyse';
  job: number;
  id: string;
  source: EditSource;
  iso?: number;
  focusBox: V3Box | null;
  /** A recipe to show instead of the automatic one (restored from an earlier session, or a reload after eviction). */
  recipe: PhotoEdit | null;
  strength: number;
  /**
   * The subject outline the background pipeline drew with the optional SAM 2.1 pack (pipeline.ts mask, source 'model'),
   * when it is in: used in place of the classical subject, its edge tied to this picture again. Absent: classical.
   */
  outline?: OutlineGrid | null;
  /**
   * A model detector's subject box from the background pipeline (V3Found subject, source 'detector'), when one is in:
   * Zoom to eye looks for the eye inside it when there is no outline (eyePoint.ts). Never the AF point alone.
   */
  detectorBox?: V3Box | null;
  /**
   * Background lane: hand the 2560 px working copy back (transferred) so the engine can give it to the foreground lane,
   * and render "after" as a bitmap only when asked. The background lane keeps no copy.
   */
  handOver?: boolean;
  /**
   * The developed original's size when the source is a smaller develop (a RAW's half-size develop: the full develop's
   * size, which the decoder gives with it). Absent: the source is the original's size (read from it).
   */
  pixels?: { width: number; height: number };
  /**
   * The screen in device pixels (screen size × devicePixelRatio), when known: the working copy is made long enough that
   * the photo at Fit, even full screen, is never enlarged (rawSource.ts workingEdgeFor). Absent: WORKING_EDGE.
   */
  screen?: { width: number; height: number };
}

/** A working copy analysed in the other lane, handed over (transferred): this lane keeps it, nothing is developed again. */
export interface AdoptJob {
  type: 'adopt'; job: number; id: string; buffer: ArrayBuffer; width: number; height: number;
  /** The denoised stage made while analysing, with its key, so the first render does not denoise again. */
  stage?: { buffer: ArrayBuffer; key: string };
}

/** Render the kept working copy with a recipe: an exact ImageBitmap (no JPEG round trip). */
export interface RenderJob {
  type: 'render'; job: number; id: string; recipe: PhotoEdit;
  /**
   * Only if the working copy is still kept: the lossless upgrade of a background pick's JPEG when it is opened. When the
   * copy has gone the reply is 'missing' as usual, and the engine keeps the JPEG rather than developing it again.
   */
  ifResident?: boolean;
  /**
   * A slider let go: when the kept stage was made for other stage settings (a Noise change, or Exposure across a half
   * stop of lift), finish this recipe on that kept stage at once and reply `stale` (said as Refining, never Exact); the
   * engine then asks again without `quick` for the exact picture on the new stage.
   */
  quick?: boolean;
}

/** Encode the last rendered picture of a photo as a JPEG (for object URLs). Low priority. */
export interface EncodeJob { type: 'encode'; job: number; id: string }

/** The GPU draft's proxy of a photo's denoised stage (proxy.ts). */
export interface ProxyJob { type: 'proxy'; job: number; id: string; recipe: PhotoEdit; edge: number }

/**
 * Start a 100% detail session: the full-size picture (handed over) is staged once for this recipe (detailTile.ts).
 * Without `source`, the worker stages again from the unstaged full-size picture it kept for this photo (a Noise or
 * Heal change), with no new develop; it answers 'missing' when it kept none.
 */
export interface DetailOpenJob {
  type: 'detail-open'; job: number; id: string; source?: EditSource; recipe: PhotoEdit;
  /** Keep the unstaged full-size picture too, so a Noise or Heal change restages with no develop (roomy devices only). */
  keepSource?: boolean;
  /**
   * The source is this region of the full-size develop, not all of it (regionDetail.ts): its top-left on the full
   * picture and the full picture's size. Tiles are asked for in the full picture's pixels, and served only where the
   * region holds them with context (`regionCovers`); else the reply is 'outside'.
   */
  region?: { x: number; y: number; fullWidth: number; fullHeight: number };
  /**
   * The desktop app: the source (or the kept full develop, with no source) is the whole picture, but stage only the
   * region around these tiles and the subject (regionDetail.ts regionFor, master16.ts editStageRgb16Area), and keep the
   * whole develop so a pan past it stages the next region with no new develop.
   */
  area?: { rects: V3PixelRect[]; subject: V3Box | null; step: number };
}

/** Exact 100% tiles of the open detail session. */
/** `step` (canvasView.ts detailStep): tiles at 1/step of the original pixels per side, for a view between Fit and 100%; absent is 1. */
export interface DetailTilesJob { type: 'tile'; job: number; id: string; recipe: PhotoEdit; rects: V3PixelRect[]; step?: number; stream?: boolean }

export interface ExportJob {
  type: 'export';
  job: number;
  source: EditSource;
  recipe: PhotoEdit;
  /** The base frame (Edit's Frame tab), applied before the edit, as master16 `frameAndEditRgb16` does. */
  framing?: PhotoFraming;
  format: V3ExportFormat;
  quality: number;
  /** Every format to make from this one develop (formats.ts plans each on the edited picture). */
  formats: V3FormatId[];
  /** What the crops hold: the subject (medium/high confidence) and the camera's AF box. */
  hold: V3Hold;
}

/**
 * The pipeline's SAM 2.1 outline arrived after this photo's edit was analysed with the classical subject (Edit waits
 * only a moment for it): find the subject again from the kept working copy with the outline, as `analyse` would have.
 * Answers `outlined` (subject null when the outline was not usable here) or `missing` (no working copy kept).
 */
export interface OutlineJob { type: 'outline'; job: number; id: string; outline: OutlineGrid; focusBox: V3Box | null; detectorBox?: V3Box | null }

/** One file from an export job. */
export interface ExportedOutput { format: V3FormatId; file: Blob; width: number; height: number; fit: V3FrameFit }

/** Let go of working copies (one photo or all), or the detail session. Runs at once, never queued. */
/** Let go: everything of a photo (or all), only its detail session, or (`sourceOnly`) only the kept unstaged copy. */
export interface ForgetJob { type: 'forget'; id?: string; detailOnly?: boolean; sourceOnly?: boolean }

/**
 * Not a job: the tone helpers this edit lane may use from its next render on, from the core budget
 * (src/core/v3LaneBudget.ts). Sent when the lane starts and whenever the budget changes; never queued or answered.
 */
export interface ThreadsJob { type: 'threads'; toneHelpers: number }

/**
 * Not a job: the tone helpers this edit lane may use from its next render on, from the core budget
 * (src/core/v3LaneBudget.ts). Sent when the lane starts and whenever the budget changes; never queued or answered.
 */
export interface ThreadsJob { type: 'threads'; toneHelpers: number }

/**
 * Sent to each edit worker before any job, never queued: whether a worker it starts itself (its tone helpers) can load
 * on this host (desktopShell.ts `canNestWorkers`). When it cannot, the own denoise runs on the edit worker's thread.
 */
export interface EditHostMessage {
  type: 'host';
  nestedWorkers: boolean;
  /**
   * The page can make a working copy's stage with the Rust edit stage on every core (`NativeStageAsk`): the desktop app
   * with the 'rust-stage' flag on (src/providers/editStage.ts). Off or absent: the TypeScript stage, as before.
   */
  nativeStage?: boolean;
}

/**
 * Not a reply to a job: the edit worker asks the page for a working copy's stage (lens, fringes, healing, own denoise,
 * colour and luminance noise) from the Rust edit stage, which only the page can reach (the desktop app's command
 * `edit_stage_rgb16`). The same samples as the TypeScript stage within 1 in 65535 (crates/kestrel-edit/tests/parity.rs).
 * `buffer` is the picture's samples (width x height x 3, u16), handed over.
 */
export interface NativeStageAsk {
  type: 'native-stage';
  ask: number;
  width: number;
  height: number;
  buffer: ArrayBuffer;
  recipe: PhotoEdit;
  lens?: { x: number; y: number; r?: number };
}

/** The page's answer to a `NativeStageAsk`: the staged samples (handed over), or a plain error; the worker then stages in TypeScript. */
export interface NativeStageAnswer { type: 'native-staged'; ask: number; buffer?: ArrayBuffer; width?: number; height?: number; error?: string }

/**
 * Sent to each edit worker before any job where it cannot start its own tone helpers (the app shells): the page has
 * started them and hands over one end of a channel to each (tonePool.ts `portHelper`). Never queued or answered.
 */
/** Not a job: a .cube table a recipe refers to (src/core/cubeLut.ts), sent once to each edit worker before the first job that needs it. */
export interface LutMessage { type: 'lut'; lut: CubeLut }

export interface EditHelperPorts { type: 'helper-ports'; ports: MessagePort[] }

export type EditJob = AnalyseJob | AdoptJob | OutlineJob | RenderJob | EncodeJob | ProxyJob | DetailOpenJob | DetailTilesJob | ExportJob | ForgetJob;

export type EditReply =
  /** The worker has begun this job (its time limit starts now). `waitedMs`: how long it waited in the lane's queue. */
  | { type: 'started'; job: number; waitedMs?: number }
  | { type: 'progress'; job: number; step: 'decoding' | 'subject' | 'auto' | 'rendering' | 'encoding' | 'staging'; progress: number }
  | {
    type: 'analysed'; job: number; id: string; auto: V3AutoResult; recipe: PhotoEdit;
    before: Blob; after: Blob; mask: Blob | null; pixels: { width: number; height: number };
    /** The exact "after" as a bitmap (foreground lane). */
    bitmap?: ImageBitmap;
    /** The working copy handed over (background lane, `handOver`). */
    working?: { buffer: ArrayBuffer; width: number; height: number; stage?: { buffer: ArrayBuffer; key: string } };
  }
  | { type: 'adopted'; job: number; id: string }
  /** The subject from a late outline (`OutlineJob`) with its overlay, or null when the outline was not usable here. */
  | { type: 'outlined'; job: number; id: string; subject: V3SubjectResult | null; mask: Blob | null }
  | { type: 'rendered'; job: number; id: string; bitmap: ImageBitmap; width: number; height: number; ms: number; stale?: boolean }
  | { type: 'encoded'; job: number; id: string; after: Blob }
  | {
    type: 'proxied'; job: number; id: string; bitmap: ImageBitmap; width: number; height: number; edge: number;
    stageKey: string; maskAlphas: { id: string; alpha: Uint8Array }[];
  }
  | { type: 'detail-ready'; job: number; id: string; width: number; height: number; ms: number }
  | { type: 'tile-part'; job: number; id: string; rect: V3PixelRect; bitmap: ImageBitmap }
  | { type: 'tiles'; job: number; id: string; tiles: { rect: V3PixelRect; bitmap: ImageBitmap }[]; ms: number }
  /** A region detail session doesn't hold these tiles (with their context): develop the region around them. */
  | { type: 'outside'; job: number; id: string }
  /** The worker no longer holds this photo's working copy (or its detail stage no longer matches): develop it again. */
  | { type: 'missing'; job: number; id: string }
  /** A newer job for the same photo replaced this one before it ran (scheduler.ts). */
  | { type: 'superseded'; job: number }
  | { type: 'exported'; job: number; files: ExportedOutput[] }
  | { type: 'error'; job: number; message: string };
