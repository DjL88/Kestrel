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
 * MODELS: every measurement V3 needs is classical maths that InFlight owns, and V3 works fully with every model off.
 * Optional, licence-cleared model packs (owner decisions of 30 Nov 2026) are reached only through the licence-gated
 * door (src/providers/v3Models/) and the pipeline's runners; `src/v3/noModels.test.ts` enforces it.
 *
 * Layering: pure maths lives in `src/core/` (unit-tested, no DOM). `src/v3/engine/` owns workers,
 * files and storage. `src/v3/ui/` owns React. UI talks to the engine only through `V3Engine`.
 */
import type { PhotoEdit } from '../core/photoEdits';
import type { Mask, SubjectGrid } from '../core/maskTypes';
import type { PhotoFraming } from '../core/photoFraming';
import type { HealSpot } from '../core/heal';
import type { PlaceName } from '../core/placeName';
import type { SubjectName } from '../core/subjectName';
import type { EditPart } from './engine/editParts';
import type { CaptureStamp } from '../core/types';

/** A photo's subject name with how sure it is and who gave it (src/core/subjectName.ts). Never "may be …" in the name. */
export type V3SubjectName = SubjectName;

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
  /**
   * The star rating the camera (or an earlier app) wrote into the file, 0..5, read from XMP first and then the TIFF
   * Rating tag. Absent = the file says nothing (unknown stays unknown). Never written back to the original.
   */
  cameraRating?: number;
  /**
   * A mark the file carries: 'rejected' when its XMP rating is -1 (shown as information only, it never sets a decision:
   * the app never rejects). 'protected' is reserved for formats that carry an in-file protect mark; none is read yet,
   * because the common one (Nikon's in-camera protect) is a file-system attribute a browser cannot see.
   */
  cameraFlag?: 'protected' | 'rejected';
  /**
   * The GPS position the file records (decimal degrees), when it has a valid one. Kept on this device only: it is used to
   * name the place (V3Photo.place) and is never written into a saved file.
   */
  gps?: { latitude: number; longitude: number };
  /**
   * The capture dates exactly as the file wrote them (camera clock, and its time-zone offset when the file has one), for
   * Share › "Include camera details". Absent when the file has none: an export never claims a date it was not given.
   */
  capture?: CaptureStamp;
}

/**
 * Where a photo was taken NEAR, in words, from its GPS position and V2's offline place table (src/core/placeName.ts).
 * Worked out once when the photo is measured and kept with its measures.
 */
export type V3Place = PlaceName;

/** A box as fractions 0..1 of the upright picture. */
export interface V3Box { x: number; y: number; w: number; h: number }

/** A point as fractions 0..1 of the upright picture. */
export interface V3Point { x: number; y: number }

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
  /** Restored projects never reuse another project's stored recipe or export settings. */
  backupProjectId?: string;
  backupMatched?: boolean;
  id: string;
  name: string;
  size: number;
  kind: V3Kind;
  stage: V3Stage;
  exif: V3Exif;
  /** Object URL of a small preview (<= 512 px) for the grid, once ready. */
  thumbUrl: string | null;
  /**
   * Object URL of a screen-size preview (a RAW's embedded mid JPEG, about 1,600 px; otherwise the picture at most
   * 2,048 px) for the large view, the side panel and Edit before the analyse; asked for with `screenPreview`. Only a
   * few are kept at a time: absent or null means show `thumbUrl`.
   */
  screenUrl?: string | null;
  measures: V3Measures | null;
  /** Burst / near-duplicate group id; photos alone have their own id. */
  groupId: string;
  /** Position inside the group (0 = best of the group by score). */
  groupRank: number;
  groupSize: number;
  /** Scene index (scenes split on a pause or a clear change of colour). */
  scene: number;
  tier: V3Tier | null;
  /**
   * True when the subject models found nothing in this photo but found a subject in another photo of its scene (the bird
   * flew off the branch): never Best, its tile says "No subject found". Kept, never set aside. Absent otherwise.
   */
  noSubject?: boolean;
  /**
   * The other file of this photo's RAW + JPEG pair (same name, same folder, same capture time: one shot), else absent.
   * Both files are kept; the RAW is the one culled and edited, the JPEG is its camera rendering beside it.
   */
  pairedWith?: string;
  decision: V3Decision;
  /** Star rating 0..5 set by the person. */
  rating: number;
  /** True when this photo is one of the current picks. */
  picked: boolean;
  /** Edit state for picks. */
  edit: V3EditState;
  /** Plain message when unreadable (i18n key in the `v3` area). */
  problem: string | null;
  /**
   * The place names for its GPS position: absent while not worked out (or the file has no GPS, see exif.gps), an empty
   * object when no named place is close enough, else the nearest town, region and country. Never a guess.
   */
  place?: V3Place | null;
  /** A second version of a photo ("Copy 2"): the original's id. Absent or null for an original. */
  copyOf?: string | null;
  /** The copy's number (2, 3, …), shown as "Copy 2". Absent for an original. */
  copyNumber?: number;
  /**
   * False while the choices kept from an earlier session (decision, stars, pick, edit) are still being read back; true
   * once they are back or there were none. Absent where an engine has nothing to read back.
   */
  restored?: boolean;
  /**
   * What the background pipeline (engine/pipeline.ts) has ready for this photo, so the interface can say "ready to edit".
   * Absent until the photo is measured and the pipeline has taken it.
   */
  ready?: V3Readiness;
  /**
   * What the background pipeline found, once it has (absent before, and with every model off it holds only what the
   * camera's AF point gives). Never a guess: unknown stays null.
   */
  found?: V3Found;
  /**
   * What the subject is called: the person's own name when they gave one (always sure, never overwritten by a model),
   * else the species pack's suggestion with `sure` false below the sure share. Absent or null: not known.
   */
  subjectName?: V3SubjectName | null;
  /** Keywords the person gave ("Birds > Kingfisher" paths, src/core/keywordsCollections.ts). Absent: none. */
  keywords?: string[];
  /** Manual collections this photo is in (names only: a link, never a copy). Absent: none. */
  collections?: string[];
  /**
   * A NEW photo made in this session from several (a panorama or a focus stack): how, from which photos, and its recipe.
   * Absent for every photo that was added from a file.
   */
  made?: V3Made;
}

/**
 * How a photo made from several was made. Its picture is a new 16-bit PNG: the originals were only read, and nothing in
 * it was generated (every pixel is a weighted average of real pixels of the sources).
 */
export interface V3Made {
  how: 'panorama' | 'focus-stack';
  /** The source photos' ids and names, in the order they were combined. */
  fromIds: string[];
  from: string[];
  /** 'raw-develop' when a RAW source was developed at full size from its sensor data (never its embedded preview). */
  picture: 'original' | 'raw-develop';
  /** The stitcher's or the stacker's record (src/core/panoramaRecipe.ts, focusStackRecipe.ts). */
  recipe: import('../core/panoramaRecipe').PanoramaRecipe | import('../core/focusStackRecipe').FocusStackRecipe;
}

/**
 * A full-size picture of a photo for combining (`mergeSource`): an original's own file, or a RAW's full-size 16-bit develop
 * from its sensor data in the decoder's layout (u32 width, u32 height, RGB u16). Never a preview or an embedded JPEG.
 */
export type V3MergeSource = { kind: 'picture'; blob: Blob } | { kind: 'rgb16'; buffer: ArrayBuffer };

/**
 * What the background pipeline found for one photo (engine/pipeline.ts), for Choose's subject groups and chips, the
 * tiles, Masks and Share's framing.
 */
export interface V3Found {
  /** What the photo shows (SigLIP 2 label ids, best first). Empty when no labels pack ran or the reading was unsure. */
  labels: string[];
  /** The kind the photo is grouped under (src/core/subjectKinds.ts), or null when not known. */
  kind: string | null;
  /** The species, only when the species pack named it; `share` says how sure (see SPECIES_SURE_SHARE). */
  species: { common: string; scientific: string; share: number } | null;
  /**
   * The refined subject box: the extent of the subject outline when the outline pack drew it ('outline'), else the
   * subject finder's box fused with the AF point ('detector'), else the AF point alone ('focus-point'); null = none.
   */
  subject: {
    box: V3Box; source: 'outline' | 'detector' | 'focus-point'; confidence: 'high' | 'medium' | 'low';
    /** 'rough-box': drawn by SAM 2.1 from the classical subject's rough box (no finder box: an aircraft the detector has no class for). Never above medium. */
    prompt?: 'rough-box';
  } | null;
  /**
   * Where the models that answered ran: 'device', 'cloud' (opt-in cloud analysis, src/providers/cloudAnalyse.ts), or
   * 'both'. Absent when no model answered.
   */
  analysedIn?: 'device' | 'cloud' | 'both';
}

/**
 * One background pipeline step for one photo: 'done' (a licensed model answered), 'classical' (no model, a refused or
 * failed model: the model-free answer is used), 'skipped' (not needed for this photo, e.g. species for an ordinary
 * frame), 'failed' (the step failed and Edit will do it when opened).
 */
export type V3StageState = 'waiting' | 'running' | 'done' | 'classical' | 'skipped' | 'failed';

export interface V3Readiness {
  /** Subject boxes, fused with the camera AF point. */
  subject: V3StageState;
  /** What the photo shows (labels). */
  labels: V3StageState;
  /** Species, for the best and the picks. */
  species: V3StageState;
  /** Subject mask, for the picks and the best. */
  mask: V3StageState;
  /** Half-size develop of a picked RAW. */
  develop: V3StageState;
  /** The automatic edit. */
  edit: V3StageState;
  /** Every step Edit waits on is finished: Edit opens at once. */
  readyToEdit: boolean;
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
  method: 'focus-and-separation' | 'focus-box' | 'sharp-region' | 'subject-outline' | 'none';
  /** Share of the frame the subject covers, 0..1. */
  coverage: number;
  /**
   * An eye inside the subject (core/eyeFinder.ts, model-free), as fractions 0..1 of the upright picture, for Zoom to eye.
   * Only a distinct ('likely') eye is kept, and only one found inside a region known to be the animal (`within`: the SAM
   * 2.1 outline, a model detector's box, the area round the AF point, or a compact classical subject; eyePoint.ts). Only
   * where to look: never a claim that the eye is sharp or in focus. null = looked, none found; absent or undefined = not
   * looked for (no such region, damaged input, or a result from before eyes were looked for). 'possible' and a missing
   * `within` come only from results saved before 1 Dec 2026 and are not used.
   */
  eye?: (V3Point & { confidence: 'likely' | 'possible'; within?: 'outline' | 'detector' | 'focus' | 'subject' }) | null;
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
  /** Share of the analysed develop, 0 to 1, at pure white in every channel (src/core/highlightRecovery.ts). */
  whiteShare?: number;
}

/**
 * The eight named parts of the automatic edit, each switchable on its own (see `setAutoPart`):
 * lift (exposure, shadows), highlights (highlights, rolloff), cast (warmth, tint), points (blacks, whites),
 * finish (contrast, vibrance), noise (the whole-photo own denoise), background (the background-denoise mask pair),
 * subject (the subject-lift mask, only at high confidence), separation (the background gently darker on a trusted
 * subject, so the subject stands out; kept only when Auto's render check passes).
 */
export type V3AutoPart = 'lift' | 'highlights' | 'cast' | 'points' | 'finish' | 'noise' | 'background' | 'subject' | 'separation';

/**
 * What the picture on screen is: 'preview' while only a fast draft exists (or a change has not been rendered yet),
 * 'refining' while the exact 16-bit render is being made, 'exact' once the exact picture (same maths as the export) landed.
 */
export type V3RenderState = 'preview' | 'refining' | 'exact';

export interface V3EditState {
  status: V3EditStatus;
  /**
   * The highlights are being brought back (src/core/highlightRecovery.ts): the photo stays editable on the develop it
   * has, and the new one is swapped in when ready. `startedAt` (performance.now()) for the seconds shown, `expectedMs`
   * from the last one on this device (an estimate, for the progress bar only). Absent or null when not.
   */
  brightDetail?: { startedAt: number; expectedMs: number } | null;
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
  /**
   * A better subject outline (the SAM 2.1 pack's) arrived after this photo was edited with the classical subject, and
   * the picture uses that subject: Edit › Masks offers "Use it" (`useBetterSubject`, one Undo step). Absent or false:
   * nothing on offer.
   */
  betterSubject?: boolean;
  /** True when the review pictures came from the RAW sensor data (never the embedded JPEG). */
  fromSensor: boolean;
  /** Width × height of the developed original (for a RAW reviewed from its half-size develop, the full develop's size). */
  pixels: { width: number; height: number } | null;
  message: string | null;
  /** What the picture shown is (see V3RenderState). Absent on states made before this field existed = 'exact'. */
  renderState?: V3RenderState;
  /** performance.now() when the current exact picture landed, or null. */
  exactAt?: number | null;
  /**
   * Where the time went for the current edit, in performance.now() ms (the pixel readout, ?debug=pixels): when it was
   * queued, when it got the one full-size lock and started, how long the develop and the analyse took.
   */
  timing?: { queuedAt?: number; startedAt?: number; developMs?: number; analyseMs?: number };
  /** Monotonic number of the exact picture (`exactBitmap`), so a view can tell a new one from the last. */
  exactSeq?: number;
  /** Auto parts present in this photo's automatic edit, each with whether it is switched on. Empty until edited. */
  autoParts?: { part: V3AutoPart; on: boolean }[];
  /** The base frame (crop, straighten, turns) the export and every Share shape start from; null = the whole picture. */
  framing?: PhotoFraming | null;
  /**
   * How this pick is prepared, kept with it (and across reloads): true = by hand ("Edit by hand": opened as shot, Auto is
   * one button), false = with Auto. Absent until it is first prepared.
   */
  byHand?: boolean;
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

/** The edit a clean file was requested with, even if the editor moves on before it is made. */
export interface V3ExportEdit {
  recipe: PhotoEdit;
  framing: PhotoFraming | null;
  /** A clean file of an unedited pick needs only its full-size source, not an automatic review edit. */
  sourceOnly?: true;
}

export interface V3ExportRequest {
  photoIds: string[];
  /** Already edited photos at the Save press; photos without an edit are prepared once when needed. */
  editsAtSave?: ReadonlyMap<string, V3ExportEdit>;
  format: V3ExportFormat;
  /** Long edge in px, or null for full size. Used only when `formats` is absent. */
  longEdge: number | null;
  /** JPEG quality 0.5..1. */
  quality: number;
  /** Several formats of each photo in one go, from one develop. Absent = one whole-picture file at `longEdge`. */
  formats?: V3FormatId[];
  /**
   * Per photo and format, the person's own reframing inside the base frame: centre (0..1 of the framed picture) and
   * zoom (>= 1, 1 = the largest crop of that shape). Carried to the job for the Share board (P7) to apply.
   */
  framingOverrides?: Record<string, Partial<Record<V3FormatId, { cx: number; cy: number; zoom: number }>>>;
  /** Photos the person was told are held for them and not included, named in the job's receipt. */
  held?: string[];
  /** A name for the job in the Jobs bar, when the caller has one (e.g. a group name). */
  name?: string;
  /**
   * Where the files go when the caller has already asked (Share saves its own files too, so the desktop app asks for
   * one folder for both). Absent = the job asks itself (a download in a browser, one folder question on the desktop).
   */
  saveTo?: { save(blob: Blob, fileName: string, entryKey?: string): Promise<void>; readonly where: string | null };
  /**
   * Opt-in cloud processing for this export: only when cloud processing is on in Settings AND the person confirmed this
   * job for exactly these photos (src/core/processingTarget.ts). Absent: everything runs on this device. A photo the
   * service cannot do is made on this device instead, never dropped.
   */
  cloud?: V3CloudRoute;
  /**
   * Share › "Include camera details": the original's camera, lens, exposure and capture dates in each saved JPEG
   * (src/core/exportExif.ts). Off unless the person turns it on; never location.
   */
  cameraDetails?: boolean;
}

/** Where and how an export may use the processing service (services/processing/). */
export interface V3CloudRoute {
  endpoint: string;
  service: import('../core/processingTarget').ProcessingServiceAbout;
  /** The photos the person confirmed for the cloud; every other photo in the export runs on this device. */
  photoIds: readonly string[];
  /** A bearer token for the service, or null. Never stored by the engine. */
  token?: string | null;
  /** Read before each file is sent: switching cloud off in Settings stops anything more leaving the device. */
  stillOn: () => boolean;
  /** Told how long a two-step upload took (bytes, ms), for the next break-even estimate. */
  onSent?: (bytes: number, ms: number) => void;
}

/** What the cloud part of an export did, for its receipt. */
export interface V3CloudTally {
  /** Photos sent (some or all of their bytes left this device). */
  sent: number;
  /** Files that came back from the service and were saved. */
  returned: number;
  /** Photos the service could not do that were then made on this device, each with the service's reason (plain words). */
  fellBack: { id: string; name: string; reason: string }[];
  /** Answers in which the service stated it kept no copy. */
  copiesDeletedConfirmed: number;
  /** Photos in the export that ran on this device from the start. */
  onDevice: number;
  /** Why the most recent photo came back to this device (`connection lost`, `took too long`, ...), for the receipt. */
  lastFallback?: 'offline' | 'timeout' | 'refused' | 'error' | 'switched-off' | 'no-runs';
}

/** One file saved by an export. */
export interface V3ExportedFile {
  id: string;
  format: V3FormatId;
  name: string;
  width: number;
  height: number;
  fit: V3FrameFit;
  /** Where it was made. Absent on older receipts: this device. */
  place?: 'device' | 'cloud';
}

export interface V3ExportProgress {
  /** Photos finished (saved or failed). */
  done: number;
  total: number;
  current: string | null;
  failed: { id: string; message: string }[];
  /** Files saved so far, in order. */
  files?: V3ExportedFile[];
  /** Present when the export used the cloud. */
  cloud?: V3CloudTally;
  /** Where they were really written: a folder on this computer (desktop app); null = handed to the browser as downloads. */
  savedTo?: string | null;
}

/**
 * What a save job really saved, for its receipt: `count` files written (desktop) or handed to the browser (web), and
 * where: a file or folder on this computer, or null for browser downloads. Absent while nothing has been saved.
 */
export interface V3SavedFiles { count: number; where: string | null }

// ---------------------------------------------------------------- jobs (the Jobs bar and its receipts)

export type V3JobKind = 'import' | 'edit-best' | 'export' | 'video' | 'share' | 'learn-style' | 'batch' | 'merge';
export type V3JobStatus = 'running' | 'paused' | 'done' | 'failed' | 'stopped';
export type V3JobStep = 'waiting' | 'developing' | 'editing' | 'saving';
/** What a job or the 100% detail waits for: the photo being looked at closely, an export, a photo being edited. */
export type V3WaitingFor = 'detail' | 'export' | 'edit';

/**
 * Long work owned by the engine, so it keeps running when the person leaves a place, with a receipt when it ends.
 * Messages are i18n keys in the `v3` area; numbers are separate so the UI words them.
 */
export interface V3Job {
  id: string;
  kind: V3JobKind;
  /** A name the caller gave (e.g. "Ceremony"), else null and the UI names it by kind. */
  name: string | null;
  status: V3JobStatus;
  /** Items finished (done or failed) and the whole. Progress = done / total (0 when total is 0). */
  done: number;
  total: number;
  /** The photo being worked on now. */
  currentId: string | null;
  currentName: string | null;
  /** Wall-clock ms (Date.now()). */
  startedAt: number;
  endedAt: number | null;
  /** Each failure named with its reason (i18n key). */
  failed: { id: string; name: string; message: string }[];
  /** Photos held for the person (unsure, or not included), named. */
  held: { id: string; name: string }[];
  /** Export only: files saved so far. */
  files: V3ExportedFile[];
  /**
   * What the job is doing with its current item, so a long photo never shows a frozen 0%: waiting for the one-at-a-time
   * full-size work (and for what), developing, editing or saving. Absent or null when not known.
   */
  step?: V3JobStep | null;
  waitingFor?: V3WaitingFor | null;
  /** How far through the current item, 0..1 (the bar shows done + part of total). */
  part?: number;

  /** Export only, when it used the cloud: where its photos ran. */
  cloud?: V3CloudTally;
  /** Lines a place's own job adds to its receipt (a Share save: each file it saved, by photo and format). */
  notes?: string[];
  /** Export and video: what was really saved, and where (absent = the job does not report saving, or saved nothing). */
  saved?: V3SavedFiles;
  /** Originals are only ever read. Always true; stated so a receipt can say so. */
  originalsUntouched: true;
  /** Seen by the person (the Jobs bar's "Done" marker clears). */
  seen: boolean;
}

/**
 * Long work a place hands the engine (Share › Video): it runs as a job in the snapshot, so it shows in the Jobs bar,
 * keeps going when the person leaves the place, can be stopped there, and ends with a receipt. `run` reports progress
 * and returns the failures named with i18n keys; it must stop soon after `signal` aborts.
 */
export interface V3TaskRequest {
  /**
   * 'share': a Share Formats or Carousel save, whose job and receipt count written files. Formats can add a line for
   * each output format. Export and Share jobs run ahead of the edit queue (preparing needed photos at their priority).
   * 'learn-style': Settings › Learn my style from my library (reads files only; saves nothing).
   * 'batch': a change to several photos at once (Set subject…, Apply edits to selected…): its receipt says what changed.
   * 'merge': several photos combined into a new one (a panorama or a focus stack); it can be stopped.
   */
  kind: 'video' | 'export' | 'share' | 'learn-style' | 'batch' | 'merge';
  /** Shown in the Jobs bar ("Video · DSC_4412.NEF"). */
  name: string;
  total: number;
  /**
   * `saved`: the files really written (or handed to the browser) and where, for the receipt; omitted = nothing saved.
   * `notes`: lines for the receipt (what was saved, e.g. one line per format), shown under its summary.
   */
  run(report: (done: number, total: number) => void, signal: AbortSignal): Promise<{ failed: { id: string; name: string; message: string }[]; saved?: V3SavedFiles; notes?: string[]; cloud?: V3CloudTally }>;
}

// ---------------------------------------------------------------- fast pictures for the editor

/** A photo's proxy for the GPU draft: the denoised working stage at <= edge px, plus an 8-bit alpha per mask. */
export interface V3Proxy {
  id: string;
  bitmap: ImageBitmap;
  width: number;
  height: number;
  /** The long-edge cap it was made at (2048 on a computer, 1280 on a phone). */
  edge: number;
  /** One alpha plane per active mask in the recipe, width × height bytes (0..255), in recipe order. */
  maskAlphas: { id: string; alpha: Uint8Array }[];
  /** The recipe stage it was made from: a new proxy is needed when this changes (noise, heal, lens). */
  stageKey: string;
}

/** A 1:1 crop from the camera's own full-size preview, for checking focus before any editing. */
export interface V3FocusCrop {
  bitmap: ImageBitmap;
  /** The crop as fractions of the upright preview. */
  box: V3Box;
  /**
   * What it is centred on, said plainly: the camera's AF point, the found subject, the middle, or 'requested' (the
   * caller's own centre, e.g. the burst compare lining frames up; the caller says what that place is).
   */
  centredOn: 'focus-point' | 'subject' | 'centre' | 'requested';
  /** 'embedded': the camera's JPEG inside a RAW. 'file': the picture file itself (a JPEG, PNG...). */
  source: 'embedded' | 'file';
  /** Size of the preview it was cut from. */
  previewWidth: number;
  previewHeight: number;
}

/** A rectangle in pixels of the developed full-size picture (before framing). */
export interface V3PixelRect { x: number; y: number; width: number; height: number }

/** One 100% detail tile from the full develop, exact (same maths as the export). */
export interface V3DetailTile {
  id: string;
  rect: V3PixelRect;
  bitmap: ImageBitmap;
}

// ---------------------------------------------------------------- the engine

export interface V3DetailProgress {
  id: string;
  progress: number;
  step?: 'waiting' | 'developing' | 'staging' | 'failed';
  waitingFor?: V3WaitingFor | null;
  startedAt?: number;
  /** Failed only: why (an i18n key). */
  message?: string | null;
}

/**
 * The job id for editing your best as a whole, for Stop and Pause on the editing Jobs works out from the photos (when no
 * engine job is reported for it): `stopJob(EDITING_ALL_JOB)` takes every queued pick out of the queue, and
 * `pauseJob(EDITING_ALL_JOB, paused)` holds the background editing, whatever started it.
 */
export const EDITING_ALL_JOB = 'editing-all';

/** A project membership entry; no file path or image data. */
export interface RemovedProjectPhoto { key: string; name: string }

export interface V3Snapshot {
  /** Photos already loaded but removed from this shoot, including their versions. */
  removedLoaded?: number;
  photos: V3Photo[];
  /** Local photo edits and choices only (not export, project locations or account sync). */
  saveState?: 'saved' | 'saving' | 'failed';
  /** Counts for headers and the summary. */
  counts: { total: number; measured: number; arriving: number; unreadable: number; picks: number; edited: number };
  importing: boolean;
  lastPick: V3PickSummary | null;
  /** The RAW decoder runs in this browser (WASM present). */
  canDevelopRaw: boolean;
  /** HEIC decodes in this browser: null until a HEIC has been tried (unknown stays unknown). */
  canDecodeHeic: boolean | null;
  /** Jobs, newest first (import receipts, editing your best, exports). */
  jobs: V3Job[];
  /** Background editing of picks is paused (Pause on Editing your best). */
  editingPaused?: boolean;
  /** Pre-warm: the likely picks being got ready before the person chooses (absent when none are, or it is off). */
  prewarm?: { done: number; total: number };
  /**
   * Full-size detail for 100% on a photo: being made (progress 0..1 where it is known), or failed (with the reason), or
   * null when none is being made. `step` says what is happening in words the UI can say honestly: waiting (for what),
   * developing or staging (with `startedAt`, ms on the performance clock, so the UI can say how long it has run).
   */
  detailProgress: V3DetailProgress | null;
}

/**
 * A photo the desktop app linked by its path rather than handing the page its bytes: read when needed, never held, never
 * written. A browser never offers these (it gives a page no paths), so the web adds plain Files exactly as before.
 */
export interface V3LinkedFile {
  /** The original's absolute path on this computer. */
  path: string;
  name: string;
  size: number;
  lastModified: number;
  /** The whole original, read now. Refuses a file whose size or time on disk is no longer the one recorded. */
  read(): Promise<File>;
  /** The first bytes only (format check), without reading the whole original. */
  head(bytes: number): Promise<Uint8Array>;
  /**
   * The original for reading by byte ranges (size, slice, arrayBuffer), without reading all of it; `done` releases it and
   * refuses a file whose size or time on disk changed meanwhile. Absent where ranged reading is not offered.
   */
  openRanges?(): Promise<{ blob: { readonly size: number; slice(start?: number, end?: number): unknown; arrayBuffer(): Promise<ArrayBuffer> }; done(): Promise<void> }>;
  /**
   * The desktop app's native full-size 16-bit develop of this original, read by the app itself (the RAW never crosses the
   * bridge), with the same checks as `read`. Absent where there is no native decoder.
   */
  developFullNative?(signal?: AbortSignal): Promise<ArrayBuffer>;
  /** `developFullNative` with the highlights brought back `ev` (below 0; src/core/highlightRecovery.ts). */
  developRecoveryNative?(ev: number, signal?: AbortSignal): Promise<ArrayBuffer>;
}

/** `unedited`: the same full-size develop finished with no edit (the Before view at full detail, matched to After's resolution). */
export interface V3DetailTilesOptions { unedited?: boolean }

export interface V3Engine {
  /** Current state; the same object until something changes. */
  snapshot(): V3Snapshot;
  /** Subscribe to changes; returns an unsubscribe function. */
  subscribe(listener: () => void): () => void;
  /** Retry the pending local photo changes without reapplying or rerendering them. */
  retryPhotoSave?(): Promise<void>;

  /** Isolate restored-project edits from the existing catalogue. Set before opening any originals in that project. */
  projectPhotoRemoval?(id: string): RemovedProjectPhoto | null;
  setRemovedPhotoKeys?(keys: readonly string[]): void;
  setBackupProject?(id: string | null): void;
  /** Metadata-only snapshot of the open shoot, checking the original bytes for later recovery. */
  backupProject?(title: string): Promise<Blob>;

  /** Add files (from a picker or a drop). Starts measuring at once; previews appear as they are ready. */
  addFiles(files: readonly (File | V3LinkedFile)[], options?: {
    /** Explicit Stop only: keys of incomplete selections not kept by another import. */
    onStopped?: (keys: ReadonlySet<string>) => void;
  }): void;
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

  /**
   * Develop and auto-edit every pick (best first), one at a time: "Editing your best". With `{ auto: false }` (Edit by
   * hand) nothing is queued: each pick is prepared only when it is on screen, opened as shot, and Auto is one button.
   */
  editPicks(options?: { auto?: boolean }): void;
  /**
   * The remembered Choose setting "Auto edit all", given at start and whenever it changes: how a pick that has no route
   * of its own yet is prepared when it is first opened. Never changes a pick that has one.
   */
  setEditRoute(auto: boolean): void;
  /** How many photos are developed at once now, and why (the pixel/queue readout, ?debug=pixels). Null until first sized. */
  developPool(): V3DevelopPool | null;
  /** Auto for this one photo (Edit's Auto button): full Strength, every part on, hand changes kept. One Undo step; never starts the batch. */
  autoEdit(id: string): void;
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

  // ------------------------------------------------ Places additions (P1). Each change is one Undo step.

  /** Switch one part of the automatic edit on or off. Strength never brings back a part switched off. */
  setAutoPart(id: string, part: V3AutoPart, on: boolean): void;
  /** Use the better subject outline on offer (`V3EditState.betterSubject`): Auto's subject masks follow it, one Undo step. */
  useBetterSubject(id: string): void;
  /** Switch several parts at once (Turn all off / on): one Undo step. */
  setAutoParts(id: string, parts: readonly V3AutoPart[], on: boolean): void;
  /** The base frame (Edit's Frame tab); null = the whole picture. Carried to the export. */
  setFraming(id: string, framing: PhotoFraming | null): void;
  /** The local areas (masks) of the recipe, replaced as a whole. */
  setMasks(id: string, masks: Mask[]): void;
  /** Spot heal spots, replaced as a whole. */
  setHeal(id: string, spots: HealSpot[]): void;
  /**
   * Copy this photo's hand changes and part switches to others: one Undo step on each. Returns how many changed. With
   * `parts`, only those parts (engine/editParts.ts) are copied and each photo keeps its own changes in the rest; 'crop'
   * copies the frame too. Without, every hand change and switch is copied and each photo keeps its own frame.
   */
  copyEditTo(id: string, ids: readonly string[], parts?: readonly EditPart[]): number;
  /**
   * Name the subject of these photos as the person's own (sure, never overwritten by a model run), or null to drop the
   * person's name so the species pack's suggestion shows again. Kept with each photo. Returns how many photos changed.
   */
  setSubjectNames(changes: readonly { id: string; name: string | null }[]): number;
  /**
   * Set these photos' keywords and/or manual collections (whole lists; a field left out is unchanged). Kept with each
   * photo in the catalogue only, never written into an original. Returns how many photos changed.
   */
  setTags(changes: readonly { id: string; keywords?: readonly string[]; collections?: readonly string[] }[]): number;
  /**
   * A second version to edit differently: it shares the original file (never copied or written), starts from this
   * photo's current edit, is a pick, and sits right after the original. Returns the new photo's id, or null.
   */
  makeCopy(id: string): string | null;
  /**
   * The full-size picture of a photo for combining several into one: an original's own file, or (a RAW) its full-size
   * develop from the sensor data, made in turn with the other full-size work. Refuses with an i18n key (a HEIC, an
   * unreadable photo, a RAW this browser cannot develop); never falls back to a preview. A copy gives its original's.
   */
  mergeSource(id: string, signal?: AbortSignal): Promise<V3MergeSource>;
  /** Add a photo made from several (a new file, never an original), placed right after the last of its sources. Its id, or null. */
  addMade(file: File, made: V3Made): string | null;
  /**
   * Take a photo made from several back out of the session (Undo); true when it went. Only a made photo, never one added
   * from a file; false while it is still being read (asked again a moment later).
   */
  removeMade(id: string): boolean;

  /** The GPU draft's proxy for a photo, or null when it has no working copy yet (edit it first). */
  proxy(id: string, edge?: number): Promise<V3Proxy | null>;
  /**
   * The photo's screen-size preview (see `V3Photo.screenUrl`), made on demand and kept in a small LRU; `neighbours`
   * are made next. Earlier requests not yet started for other photos are dropped. Null when there is none (a RAW with
   * no mid preview inside, an unreadable file): the thumbnail stays.
   */
  screenPreview(id: string, neighbours?: readonly string[]): Promise<string | null>;
  /**
   * The camera's as-shot white balance of a RAW (kelvin and Duv), for Edit's Temperature in kelvin: an estimate from the
   * file's own white-balance coefficients and colour matrix (crates/kestrel-raw `as_shot_white_of`), read once per file
   * without developing. Null for a JPEG, HEIC or PNG, a RAW that gives none, or a build without the RAW decoder: the
   * editor then keeps relative Warmth. A version shares its original's answer.
   */
  asShotWhite(id: string): Promise<{ kelvin: number; duv: number } | null>;
  /** A 1:1 crop of the camera's own full-size preview round the focus point or subject; null when there is none. */
  focusCrop(id: string, size?: number, centre?: V3Point | null): Promise<V3FocusCrop | null>;
  /**
   * Exact 100% tiles of the full-size develop for these rectangles (full-size pixels). The first call develops the
   * whole picture once (slow, progress in `snapshot().detailProgress`); later tiles are fast. Superseded calls resolve empty.
   * `step` > 1 (a power of two, canvasView.ts `detailStep`) makes each tile at 1/step of the original's pixels per side,
   * for a zoom between Fit and 100%: the rect stays in full-size pixels and the bitmap is that much smaller.
   */
  /** With onTile, ownership of each streamed bitmap passes to the receiver; those tiles aren't returned again. */
  detailTiles(id: string, rects: readonly V3PixelRect[], step?: number, onTile?: (tile: V3DetailTile) => void, options?: V3DetailTilesOptions): Promise<V3DetailTile[]>;
  /**
   * The person stopped looking at 100% (zoomed out, held Before, changed photo): requests still waiting resolve empty
   * and the one-at-a-time lock is let go. Where the device says it has room (8 GB or more), the full-size stage of the
   * photo on screen is kept, so zooming in again is instant; otherwise it is let go.
   */
  cancelDetail(id?: string): void;
  /** The exact picture of a photo's current recipe as a bitmap (no JPEG round trip), or null until rendered. */
  exactBitmap(id: string): ImageBitmap | null;

  /** A slider or handle is being dragged: new background work waits until 1 s after it ends. */
  setInteracting(active: boolean): void;
  /** The photo on screen and its neighbours: it goes to the fast lane, neighbours are prepared next. */
  setFocus(id: string | null, neighbours?: readonly string[]): void;
  /** Culling: these photos (on screen first, then ahead in viewing order) are measured before the rest of the import. */
  setCullAhead?(ids: readonly string[]): void;

  /**
   * Start an export as a job that survives leaving the place; returns the job id. Progress is in the snapshot. Exports
   * go ahead of the edit queue: while one runs, editing waits, and a photo it needs that is not edited yet is edited
   * first, at the export's priority.
   */
  startExport(request: V3ExportRequest): string;
  /**
   * For a Share save (a `startTask` of kind 'export' or 'share'): make sure this photo is edited, ahead of the edit queue, and
   * resolve with its current state (null when it is not in the session). A photo that cannot be edited resolves as is.
   */
  prepareForExport(id: string, signal?: AbortSignal): Promise<V3Photo | null>;
  /** The export work of `exportPhotos` without a job of its own: for use inside a task, which shows the progress. */
  exportNow(request: V3ExportRequest, onProgress: (p: V3ExportProgress) => void, signal?: AbortSignal): Promise<V3ExportProgress>;
  /** Start a place's own long work (a Share video) as a job; returns the job id. Stopped with `stopJob`. */
  startTask(request: V3TaskRequest): string;
  /** Stop a job after the current file (export) or photo (editing your best). */
  stopJob(jobId: string): void;
  /** Pause or resume editing your best. */
  pauseJob(jobId: string, paused: boolean): void;
  /** Mark every job as seen (the Done marker clears). */
  markJobsSeen(): void;
  /** Remove a finished job's receipt. */
  dismissJob(jobId: string): void;

  /** Stop all background work (page leaving). */
  dispose(): void;
}

/** The develop pool now (src/core/v3LaneBudget.ts `developPoolSize`), for the pixel/queue readout. */
export interface V3DevelopPool {
  /** Photos developed at once. */
  size: number;
  /** Where the memory figure came from: measured free memory, the browser's report, or unknown. */
  memoryFrom: 'measured' | 'device' | 'unknown';
  /** Develops running now. */
  running: number;
}
