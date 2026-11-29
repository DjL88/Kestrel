import type { FocusPoint } from './exportFraming';
import type { PhotoSearchEvidence } from './photoSearch';
import type { EditHistory } from './editHistory';
import type { EditVersionTree } from './editBranches';
import type { PhotoFraming } from './photoFraming';
import type { PhotoEdit } from './photoEdits';
import type { EditStatus } from './editStatus';
import type { CameraFocus } from './cameraFocus';

export type CullDecision = 'unreviewed' | 'keep' | 'reject';

export type FilterState = 'all' | CullDecision;

/** Show only photos with a star rating at least, or exactly, this value. 0 means unrated. */
export interface RatingFilter {
  mode: 'atLeast' | 'exactly';
  value: number;
}

export type WorkspaceViewMode = 'loupe' | 'grid' | 'compare';

/** How the visible photos are ordered. Confidence falls back to last for photos auto-cull has not scored. */
export type SortOrder = 'captured-desc' | 'captured-asc' | 'rating-desc' | 'name-asc' | 'confidence-desc' | 'edited-desc';

export type DemoAssetKey =
  | 'red-kite'
  | 'kingfisher'
  | 'barn-owl'
  | 'collie-coco'
  | 'red-fox'
  | 'osprey';

export interface DemoFrameVariant {
  assetKey: DemoAssetKey;
  /** Subtle deterministic framing offset in normalized percent (-3..+3) */
  panX: number;
  /** Subtle deterministic framing offset in normalized percent (-3..+3) */
  panY: number;
  /** Subtle deterministic zoom crop factor (1.0..1.08) */
  cropScale: number;
  /** Simulated slight motion/focus softness in px (0 = tack sharp) */
  softnessPx: number;
  /** Subject label used strictly for demo shoot description, not AI inference */
  demoSceneLabel: string;
}

export interface ExifMetadata {
  rating?: number;
  rejectedByMetadata?: boolean;
  camera?: string;
  lens?: string;
  focalLengthMm?: number;
  /** The camera's own 35 mm equivalent focal length, when it records one. */
  focalLength35mm?: number;
  apertureF?: number;
  shutterSpeed?: string;
  iso?: number;
  capturedAtMs?: number;
  width?: number;
  height?: number;
  formatLabel?: string;
  isEmbeddedPreviewOnly?: boolean;
  /** Where the photo was taken, from the file's GPS. Personal: kept on this device, never put in a backup or sent anywhere. */
  gps?: { latitude: number; longitude: number };
  /** The true capture instant, when the file says it (GPS time, or a time-zone offset). Absent rather than guessed. */
  capturedAtUtcMs?: number;
  /** Exposure time in seconds, for checks such as motion blur. */
  exposureSeconds?: number;
  /** Exposure compensation the camera recorded, in stops. */
  exposureBiasEv?: number;
  /** The camera recorded Exposure mode "Auto bracket": this photo is one frame of an exposure bracket. */
  autoBracket?: boolean;
  /** The camera's own capture dates, as the file's EXIF records them. Exports copy these unchanged. */
  captureStamp?: CaptureStamp;
  /** Whether the file says it was already edited in another app (src/core/editStatus.ts). Absent for photos read before. */
  editStatus?: EditStatus;
  /** Where the camera says it focused (src/core/cameraFocus.ts). null: read, and the file does not say. Absent: not read yet. */
  cameraFocus?: CameraFocus | null;
}

/**
 * Capture dates exactly as the original's EXIF says them: "YYYY:MM:DD HH:MM:SS" wall clock, offsets "+HH:MM". Each
 * field is present only when the file has it. Never filled from a file's modified date or the export time.
 */
export interface CaptureStamp {
  original?: string;
  digitized?: string;
  offsetOriginal?: string;
  offsetDigitized?: string;
}

/** Quick add: what a photo's original looked like when it was added, before its whole fingerprint was known. */
export interface ImportIdentity {
  size: number;
  lastModified: number;
  /** SHA-256 of the first IMPORT_HEAD_BYTES (or the whole file when smaller), in lower-case hex. */
  headSha256: string;
}

export interface PhotoFrame {
  id: string;
  /** Stable catalogue identifier (relative path / deterministic key across relinks) */
  stableKey: string;
  /** SHA-256 of the originally imported file bytes; required to authenticate browser reselects. Older projects may not have this. */
  originalSha256?: string;
  /**
   * Quick add (preview): the photo was added before its whole original was fingerprinted. While set, `originalSha256` is
   * absent and the photo is NOT a proven identity: nothing that compares identities may treat two pending photos (or a
   * pending photo and a legacy one) as the same original. The background check sets `originalSha256` and clears this.
   */
  fingerprintPending?: true;
  /** What was known about the original when it was added in Quick add: its size, modified time and a fingerprint of its
   * first bytes. The background check refuses the original when any of these differ. Absent once the check has finished. */
  importIdentity?: ImportIdentity;
  /** The background check found the original was not the file that was added (Quick add). The photo stays unproven. */
  originalMismatch?: true;
  filename: string;
  sequenceIndex: number;
  decision: CullDecision;
  edit?: PhotoEdit;
  editHistory?: EditHistory;
  /** Saved non-destructive edit versions; only recipes/metadata, never original pixels. */
  editVersions?: EditVersionTree;
  /** Named checkpoints (recipes only), validated by readCheckpoints in editBranches.ts. */
  editCheckpoints?: unknown;
  /** Persisted V2 edit-group names, selection and non-destructive recipes; validated by readEditGroups. */
  v2EditGroups?: unknown;
  /** Per-format action history, validated at the V2 boundary. */
  formatHistory?: unknown;
  /** Edit recipe when the user last requested a file download, stored locally. */
  lastExport?: { at: number; edit?: PhotoEdit; framing?: PhotoFraming };
  framing?: PhotoFraming;
  focusPoint?: FocusPoint;
  rating?: number;
  /** A focus stack made in InFlight: this photo is the new linked file, and this is the record of its sources. */
  focusStack?: import('./focusStackRecipe').FocusStackRecipe;
  /** A panorama stitched in InFlight: this photo is the new linked file, and this is the record of its sources. */
  panorama?: import('./panoramaRecipe').PanoramaRecipe;
  /** An HDR merge made in InFlight: this photo is the new linked file, and this is the record of its bracket. */
  hdrMerge?: import('./hdrMergeRecipe').HdrMergeRecipe;
  virtualCopy?: { originalFrameId: string; number: number };
  /** This photo was brought back from another editor (src/core/externalEdit.ts): where it came from. Checked with `readExternalEdit`. */
  externalEdit?: import('./externalEdit').ExternalEditRecord;
  /** A preview fetched from a shared project's cloud store, standing in for an original this device does not have. Its shared identity is the owner's original, never this file. */
  cloudPhoto?: { projectId: string; photoKey: string; /** The owner's original has been fetched and now stands behind this photo. */ hasOriginal?: boolean };
  subjectNames?: string[];
  /** Labels such as a species, kept with the photo so projects can be searched by them. Always a suggestion the user can edit. */
  tags?: string[];
  /** Quiet local OCR and corroborated subject evidence. Separate from the photographer's tags and camera EXIF. */
  searchEvidence?: PhotoSearchEvidence;
  /** Plain-language tags InFlight worked out by itself (place, light, weather, style, genre, vehicle). See `photoTags.ts`. */
  photoTags?: import('./photoTags').PhotoTagSet;
  /** What the photo is mainly of, chosen by the user. */
  subjectKind?: import('./subjectTags').SubjectKind;
  /** Set when two independent readings of the photo (scene reading and object detector) disagreed about its subject, for
   * example a bird against an aircraft. While set, no automatic species name is shown or added. Cleared when a later
   * check agrees or when the user sets the subject themselves. Never changes a decision, rating or edit. */
  subjectDisputed?: boolean;
  /** Tags the app added by itself and the user has not yet kept. Always also in `tags`. */
  autoTags?: string[];
  /** Names the user removed from this photo, so the app never adds them to it again. */
  declinedTags?: string[];
  /** Set once the species model has looked at this photo, so it is not looked at again. */
  speciesChecked?: boolean;
  /** The built-in kind check has looked at this photo (used when no species model is offered; src/core/autoTags.ts
   * kindCandidates). Says nothing about a species name. */
  kindChecked?: boolean;
  /** Which version of the species scan last reported on this photo (src/core/autoTags.ts SPECIES_SCAN_VERSION). */
  speciesScanVersion?: number;
  /** Where the automatic species name was matched against (the project's place when it was named). Absent on older photos: not known. */
  speciesArea?: import('./speciesArea').SpeciesArea;
  /** The species model's own best guess when it was not sure enough to name the photo alone, kept only at or above
   * src/core/speciesNearby.ts GUESS_FLOOR. Lets sure shots taken at the same moment confirm it. Never shown as a name by itself. */
  speciesGuess?: import('./speciesNearby').SpeciesGuess;
  /** The automatic name came from sure shots taken at the same moment that agreed with this photo's own guess. */
  speciesNearby?: boolean;
  /** What kind of vehicle or aircraft the photo probably shows, read on this device (ids only; words follow the language).
   * A suggestion: never changes a decision, rating or edit. Malformed values are ignored, never shown. */
  vehicle?: import('./vehicleRecognition').VehicleReading;
  /** The person said this photo is not a vehicle, so no vehicle reading is ever added to it again. */
  vehicleDeclined?: boolean;
  /**
   * On-device image embedding (DINOv2), used only to refine burst grouping. Absent until the background pass runs.
   * A cache: anything malformed is ignored by `decodeEmbedding`, never a reason to refuse a restore.
   */
  visualEmbedding?: import('./visualSimilarity').StoredEmbedding;
  /** The CLIP ViT-B/32 picture vector the scene-tag pass already works out, kept so photos can be found by a description
   * in words (`textSearch.ts`). Made on this device from the photo's analysis picture; never sent anywhere. */
  pictureVector?: import('./textSearch').StoredVector;
  /** How confident the last auto-cull scan was in this photo, and its score (0-100). Set when a scan looks at the
   * photo, whether or not its suggestion was applied; absent for a photo no scan has looked at yet. Purely
   * informational (sort/review), never changes `decision` on its own. */
  cullConfidence?: 'high' | 'medium' | 'low';
  /** The camera's as-shot white, estimated by InFlight's RAW decoder from the file's own metadata when it developed the
   * sensor data. Absent for JPEGs and for RAWs developed before this was recorded. Never the camera maker's own figure. */
  asShotWhite?: import('./asShotWhite').AsShotWhite;
  /** How the RAW's sensor data is compressed, read from the file's own headers once it was developed (Nikon HE/HE* or
   * 'other'). Absent when not yet read; then nothing names a codec. Only ever adds words to a label. */
  rawCodec?: import('./pictureSource').RawCodec;
  cullScore?: number;
  /** The raw numbers the last cull scan measured on this photo (x-std-rescore, src/core/cullObservationStore.ts), so
   * a threshold or scorer change can judge it again without a new scan. Untrusted when read back: always parsed. */
  cullObservation?: import('./cullObservationStore').StoredCullObservation;
  /** The person chose to see this burst's frames one by one (set on every frame of the burst). Never changes a decision. */
  burstUngrouped?: boolean;
  burstGroupId: string | null;
  burstIndex: number;
  burstCount: number;
  exif: ExifMetadata;
  isDemo: boolean;
  demoVariant?: DemoFrameVariant;
  sourceKind: 'demo' | 'file' | 'directory-handle';
  /** Desktop app: where the original is on the disk. It is read from there, never copied into the app or changed. */
  sourcePath?: string;
  /** The V2 text and watermark overlay for this photo (rows of text, fonts, placement). The shape belongs to src/v2, which
   * validates it on read; core only keeps it with the photo so it is saved, backed up and exported with the project. */
  overlay?: unknown;
  /** The V2 crop for each format of this photo (zoom, position, flips, rotation), by format id. The shape belongs to src/v2, which
   * validates it on read; core only keeps it with the photo. Each format has its own crop and never affects another photo. */
  sizeCrops?: unknown;
  /** The V2 Curated Look last applied to this photo, so the panel can say which one it is. Cleared by Reset. Display only: the look's effect is in `edit`. */
  appliedLookId?: string;
  /** Where each format's artboard sits on the V2 "All formats" board, by format id. Validated on read by `readBoard` (v2 engineClient). */
  boardPositions?: unknown;
  /** This photo's own format set: built-in formats switched off and custom or duplicated formats. Read with `readFormats` (v2 engineClient). */
  formats?: unknown;
  /** Per-format "linked" overrides (paper-clipped to the active edit group vs independent), by format id. The shape belongs
   * to src/v2, which validates it on read with `readSizeLinked`; core only keeps it with the photo. */
  sizeLinked?: unknown;
  /** This photo's video pan/zoom (Ken Burns) settings, when it is a video. The shape belongs to src/v2, which validates it
   * on read with `readVideoZoom` (v2 engineClient); core only keeps it with the photo. */
  videoZoom?: unknown;
  /** Whether this photo's edit is split into two panes, and how far each is panned. Validated on read by
   * `readSplitFrames`/`readSplitPanOffset` (v2 engineClient); core only keeps it with the photo. */
  splitFrames?: unknown;
  splitPanOffset?: unknown;
  /** Individual output formats selected for a linked two-pane split. */
  formatSplits?: unknown;
  /** Set when the photo was removed from the library. The original file is never touched, and Restore clears this. */
  removedAt?: number;
}

export interface ShootDescriptor {
  /** Absent on legacy photography projects. */
  /** 'tethered': a live shoot, where photos arrive from the camera (USB, camera Wi-Fi, a watched folder) as they are taken. */
  projectType?: 'photography' | 'collage' | 'album' | 'tethered';
  id: string;
  title: string;
  sourceKind: 'demo' | 'local-files' | 'local-folder';
  totalFrames: number;
  folderName?: string;
  needsFolderRegrant?: boolean;
  needsFileReselect?: boolean;
  createdAt: number;
  lastUpdatedAt: number;
  /** Set when the project is archived. Archived projects are hidden from the main list and can be restored. */
  archivedAt?: number;
  /** Set when the project is deleted. It stays in Recently deleted for TRASH_KEEP_MS and can be restored until then. */
  trashedAt?: number;
  /** True for the Quick edits bucket, where single photos are opened without making a project first. */
  inbox?: boolean;
  /** The Flight mode chosen for this project. Absent on older projects, which follow Settings' default. */
  assistMode?: 'solo' | 'copilot' | 'autopilot';
  /** Cloud edits for this project (src/core/cloudEditsChoice.ts). Absent means Nothing. */
  cloudEdits?: import('./cloudEditsChoice').CloudEditsChoice;
  /** Photos a Cloud edits run has already sent, so no photo is sent (or counted against the month) twice. */
  cloudEditsDone?: string[];
  /** Optional multi-page collage / print album composition; sources remain ordinary non-destructive frames. */
  collage?: import('./collage').CollageDocument;
}

export interface DecisionHistoryEntry {
  frameId: string;
  batch?: { frameId: string; prevDecision: CullDecision; nextDecision: CullDecision }[];
  /** True when this step removed photos from the library, so undo restores them. */
  removal?: boolean;
  prevDecision: CullDecision;
  nextDecision: CullDecision;
  prevSelectedId: string | null;
  nextSelectedId: string | null;
}

export interface CullingState {
  /** Non-destructive layout referencing only this project's frame IDs. */
  composition?: import('./composition').Composition;
  /** Helpers chosen when the project was created. Absent on projects made before the wizard. */
  settings?: import('./projectSettings').ProjectSettings;
  shoot: ShootDescriptor;
  frames: PhotoFrame[];
  selectedFrameId: string | null;
  compareRightFrameId: string | null;
  filter: FilterState;
  searchQuery: string;
  ratingFilter?: RatingFilter | null;
  /** Exact-match EXIF filters, from the same consolidated Filter control as search and rating. */
  cameraFilter?: string | null;
  lensFilter?: string | null;
  sortOrder?: SortOrder;
  keeperTarget: number;
  autoAdvance: boolean;
  undoStack: DecisionHistoryEntry[];
  redoStack: DecisionHistoryEntry[];
}

export interface CullCounts {
  all: number;
  unreviewed: number;
  keep: number;
  reject: number;
}
