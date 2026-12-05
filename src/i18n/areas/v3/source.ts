import { motionBlurWords } from './motionBlurWords';
/**
 * InFlight V3: every word the small four-screen app shows (Add photos, Choose, Edit best, Export). British English, the
 * source for every translation. Placeholders in braces ({count}, {done}) are filled in by `src/v3/ui/text.ts`; keep their
 * names in every language. Reason, step and message keys are the ones the V3 engine and core modules return.
 *
 * Each V3 package also keeps its own words in a fragment file beside this one (`places.ts` for the shell, and later
 * `choose.ts`, `edit.ts`, `adjust.ts`, `tools.ts`, `export.ts`), spread in at the end, so packages never edit the same
 * lines. A fragment exports its British English words and `<name>Drafts` for every full language (see `FragmentDrafts`).
 */
import { brightDetail } from './brightDetail';
import { menusEditPanel } from './menusEditPanel';
import { menusView } from './menusView';
import { menusChoose } from './menusChoose';
import { menusShare } from './menusShare';
import { explainEdit } from './explainEdit';
import { drives } from './drives';
import { byoAi } from './byoAi';
import { startup } from './startup';
import { lutWords } from './lutWords';
import { importListing } from './importListing';
import { shareMenus } from './shareMenus';
import { homeWords } from './homeWords';
import { syncWords } from './syncWords';
import { plans } from './plans';
import { combine } from './combine';
import { liveShoot } from './liveShoot';
import { jobControls } from './jobControls';
import { copyTo } from './copyTo';
import { shareOverlay } from './shareOverlay';
import { usage } from './usage';
import { photoBar } from './photoBar';
import { lrPreset } from './lrPreset';
import { tagFilter } from './tagFilter';
import { edit } from './edit';
import { places } from './places';
import { choose } from './choose';
import { share } from './share';
import { adjust } from './adjust';
import { tools } from './tools';
import { account } from './account';
import { accountScreen } from './accountScreen';
import { bursts } from './bursts';
import { shareVideo } from './shareVideo';
import { zoomSave } from './zoomSave';
import { projectsMore } from './projectsMore';
import { shareKeep } from './shareKeep';
import { packs } from './packs';
import { found } from './found';
import { canvas } from './canvas';
import { round2 } from './round2';
import { saving } from './saving';
import { shareFinish } from './shareFinish';
import { cloudJobs } from './cloudJobs';
import { cloudSources } from './cloudSources';
import { shareSplit } from './shareSplit';
import { learning } from './learning';
import { editRoute } from './editRoute';
import { relink } from './relink';
import { hybrid } from './hybrid';
import { prewarm } from './prewarm';
import { graphics } from './graphics';
import { autoCorrect } from './autoCorrect';
import { cloudAnalyse } from './cloudAnalyse';
import { ownAi } from './ownAi';
import { eyeModel } from './eyeModel';
import { offline } from './offline';
import { styles } from './styles';
import { styleLearn } from './styleLearn';
import { placeNames } from './placeNames';
import { maskAtmosphereWords } from './maskAtmosphereWords';
import { finishTools } from './finishTools';
import { chooseParity } from './chooseParity';
import { projectAdd } from './projectAdd';
import { cameraDetails } from './cameraDetails';
import { subjects } from './subjects';
import { keywords } from './keywords';
import { reopenWords } from './reopenWords';
import { clientPicksWords } from './clientPicksWords';
import { driveShareWords } from './driveShareWords';
import { accountMenu } from './accountMenu';
import { settingsTabs } from './settingsTabs';
import { lensFringe } from './lensFringe';
import { whiteBalance } from './whiteBalance';
import { commandSearch } from './commandSearch';
import { styleAreas } from './styleAreas';
import { builtInStyleWords } from './builtInStyleWords';

/** The languages every fragment must draft (the full languages; regional ones fall back to these). */
export type DraftLanguage = 'cy' | 'gd' | 'ga' | 'fr' | 'de' | 'es' | 'nl' | 'it' | 'pt' | 'da' | 'sv' | 'nb' | 'fi' | 'is';

/** A fragment's drafts: every key in every full language, so a missing sentence is a type error. */
export type FragmentDrafts<Words> = Record<DraftLanguage, { [K in keyof Words]: string }>;

export const source = {
  appName: "InFlight",
  tagline: "Add your photos. InFlight finds your best, edits them carefully, and you check each one.",
  privacy: "Your original is never changed, and nothing is uploaded.",

  // Steps
  stepsLabel: "Steps",
  stepAdd: "Add",
  stepChoose: "Choose",
  stepEdit: "Edit best",
  stepExport: "Export",
  startAgain: "Start again",
  startAgainConfirm: "Forget these photos in this window? Your originals stay exactly as they are.",
  startAgainYes: "Yes, start again",
  cancel: "Cancel",
  close: "Close",

  // Add photos
  addPhotos: "Add photos",
  addFolder: "Add a folder",
  addMore: "Add more photos",
  continueChoose: "Carry on choosing",
  dropHint: "You can also drop photos or a folder anywhere on this page.",
  dropHere: "Drop to add these photos",
  acceptedHeading: "Photos it can open",
  acceptedRaw: "RAW files from most cameras, including Nikon High Efficiency (HE and HE*)",
  acceptedJpeg: "JPEG",
  acceptedHeic: "HEIC, where this browser can open it",
  acceptedHeicNo: "HEIC cannot be opened in this browser",
  acceptedOther: "PNG, WebP and AVIF",
  rawUnavailable: "This browser cannot develop RAW files, so RAW photos show the small picture stored inside the file.",
  reading: "Reading your photos…",

  // Choose: header and filters
  photoCountOne: "1 photo",
  photoCountOther: "{count} photos",
  measuring: "Measuring {done} of {total}",
  allMeasured: "All {total} measured",
  unreadableCount: "Could not read: {count}",
  filtersLabel: "Show",
  filterAll: "All",
  filterBest: "Best",
  filterGood: "Good",
  filterReview: "Review",
  filterKept: "Kept",
  filterRejected: "Rejected",
  filterPicks: "Picks",
  groupBursts: "Group bursts",
  emptyFilter: "No photos here yet.",
  gridLabel: "Photos",
  tierWaiting: "Measuring",
  tierBest: "Best",
  tierGood: "Good",
  tierReview: "Review",
  burstOf: "Burst of {count}",
  showBurst: "Show the whole burst",
  hideBurst: "Group the burst again",
  decisionKept: "Kept",
  decisionRejected: "Rejected",
  pickedBadge: "Pick",
  starsOf: "{count} of 5 stars",
  noStars: "No stars",
  unreadable: "Could not read",

  // Choose: the selected photo
  selectedLabel: "Selected photo",
  nothingSelected: "Choose a photo to see what the measurements say.",
  measuresHeading: "What the measurements say",
  score: "Score {score} of 100",
  stillMeasuring: "Still measuring this photo.",
  keep: "Keep",
  reject: "Reject",
  unflag: "Unflag",
  rating: "Stars",
  rateStars: "Give {count} stars",
  clearStars: "Remove stars",
  openLarge: "Open large",
  closeLarge: "Back to the grid",
  previousPhoto: "Previous photo",
  nextPhoto: "Next photo",
  addToPicks: "Add to picks",
  removeFromPicks: "Remove from picks",
  noPreview: "No preview yet",
  keysHelp: "Keys: P keep, X reject, U unflag, 1 to 5 stars, 0 no stars, arrows to move, Space to open large.",
  exifIso: "ISO {value}",
  exifShutter: "{value} s",
  exifAperture: "f/{value}",
  exifFocal: "{value} mm",

  // Reasons from the measurements, and why an edit was left out
  reasonSharpSubject: "The subject is sharp",
  reasonSoft: "The photo looks soft",
  reasonFocusMissed: "Not sharp where the camera focused",
  reasonFocusHit: "Sharp where the camera focused",
  reasonWellExposed: "Well exposed",
  reasonDark: "The subject is dark",
  reasonBright: "The subject is bright",
  reasonSharpSomewhere: "Part of the photo is sharp",
  reasonFrameDark: "The photo is dark",
  reasonFrameBright: "The photo is bright",
  reasonTooPlain: "Too plain to judge sharpness",
  reasonSharpBesideFocus: "Sharp just beside where the camera focused",
  reasonPanning: "Panned shot: the streaked background is intended",
  reasonClipped: "Some areas are pure white or pure black",
  reasonNoisy: "Noise is easy to see",
  reasonStandsOut: "The subject stands out from the background",
  reasonWouldClip: "The edit would have turned bright areas pure white",
  reasonWouldLoseDetail: "The edit would have lost fine detail",
  reasonColourShift: "The edit would have changed the colours too much",
  reasonNoSafeEdit: "No change passed the checks",

  // Problems with a file
  problemCouldNotRead: "This file could not be read.",
  problemUnsupportedFormat: "This kind of file cannot be opened here.",
  problemHeicNotSupported: "This browser cannot open HEIC photos. Safari or the desktop app can.",
  problemCouldNotDecode: "The picture in this file could not be opened.",
  problemNoPreview: "This RAW file has no picture inside it that can be shown.",
  problemMeasureTimedOut: "Measuring this photo took too long, so it was skipped.",

  // Pick my best
  pickHeading: "Pick my best",
  pickCount: "How many",
  pickHint: "Your kept and starred photos come first. Then the best of each burst and scene.",
  pickStillMeasuring: "Some photos are still being measured. Picking now leaves them out.",
  editBest: "Edit my best {count}",
  noPhotosToPick: "There are no measured photos to pick yet.",

  // Edit best: summary
  summaryReady: "{ready} of your {total} photos are ready to check",
  summaryPicked: "Picked the best, with variety. Bursts: {bursts}. Scenes: {scenes}.",
  summaryPersonFirst: "Your {count} kept or starred photos came first.",
  summaryEdited: "Edited with Auto. {edited} edited, {left} left as shot because the checks did not pass. Each is one Undo.",
  summaryEditedAll: "Edited with Auto: {edited}. Each is one Undo.",
  summaryWorking: "Editing {done} of {total}…",
  summaryFailed: "Could not be edited: {count}. You can try each one again.",


  // Edit best: the list of picks
  picksList: "Your picks",
  statusNone: "Not started",
  statusQueued: "Waiting",
  statusDeveloping: "Developing",
  statusEditing: "Editing",
  statusReady: "Ready",
  statusLeftAsShot: "Left as shot",
  statusFailed: "Could not edit",
  msgDeveloping: "Developing from the RAW sensor data…",
  msgEditing: "Finding the subject and editing…",
  msgLeftAsShot: "Left as shot, because the checks did not pass.",
  msgEditingPreviewNotRaw: "This picture is not from the RAW sensor data, so the edit is shown on a preview.",
  msgDevelopedPortable: "Developed in the app's portable decoder",
  msgRawDevelopFailed: "The RAW file could not be developed.",
  msgDevelopTimedOut: "Developing the RAW file took too long.",
  msgEditFailed: "The edit could not be made.",
  msgEditTimedOut: "The edit took too long.",
  msgEditNotSupported: "This edit cannot be made at full quality here.",
  msgCouldNotDecode: "The picture could not be opened.",
  msgCouldNotEncode: "The edited picture could not be saved.",
  msgExportFailed: "This photo could not be exported.",
  msgExportRawFailed: "The RAW file could not be developed for export.",
  msgExportNeedsRawDecoder: "This browser cannot develop RAW files, so this photo cannot be exported here.",
  msgExportEditNotSupported: "This edit cannot be exported at full quality.",
  msgExportTimedOut: "Exporting this photo took too long.",
  msgExportCancelled: "Not exported, because the export was stopped.",
  msgPhotoNotFound: "This photo is no longer here.",
  noPicks: "No picks yet. Go back to Choose and pick your best.",
  waitingTurn: "This pick is waiting its turn.",
  editNow: "Edit this one now",
  previousPick: "Previous pick",
  nextPick: "Next pick",
  pickPosition: "Pick {index} of {total}",

  // Edit best: the picture
  holdBefore: "Hold to see before",
  holdKey: "Or hold the \\ key.",
  before: "Before",
  after: "After",
  showMask: "Show subject mask",
  fromSensor: "From the RAW sensor data, 16-bit",
  pixels: "{width} × {height} pixels",

  // Screens, zoom and gestures (phone and tablet)
  stepDone: "done",
  dropZone: "Drop photos or a folder here",
  howHeading: "How it works",
  howAdd: "Add photos or a folder. They stay where they are.",
  howChoose: "Every photo is measured and sorted into Best, Good and Review. You decide what to keep.",
  howEdit: "Your best photos are edited carefully. Hold the photo to compare it with the original.",
  howExport: "Save full-size copies. Your originals are never changed.",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  zoomFit: "Fit",
  zoomLevel: "Zoom {value}%",
  zoomKeys: "+ and - zoom, 0 fits.",
  gestureHintEdit: "Swipe for the next pick, pinch to zoom, and hold the photo to see before.",
  gestureHintChoose: "Swipe for the next photo and pinch to zoom.",
  photoPosition: "{index} of {total}",

  // Edit best: what it did
  whatItDid: "What it did",
  verdictImproved: "Improved",
  verdictLooksGood: "It already looked good, so little was changed.",
  verdictLeftAsShot: "Left as shot",
  didLift: "Brightened the photo",
  didDarken: "Darkened the photo slightly",
  didShadows: "Opened up the shadows",
  didHighlights: "Brought back detail in bright areas",
  didContrast: "Adjusted the contrast",
  didWarmth: "Corrected the colour temperature",
  didTint: "Took out a colour cast",
  didBlacks: "Set the black and white points",
  didVibrance: "Added a little colour",
  didSubjectLift: "Brightened the subject",
  didSubjectDetail: "Brought out detail in the subject",
  didDenoise: "Reduced noise",
  didBackgroundDenoise: "Reduced noise more in the background",
  didGuardHighlights: "Held back so bright areas stay detailed",
  didNothing: "Changed nothing, because the photo already looks right",
  subjectFocusAndSeparation: "Subject found from focus and separation",
  subjectFocusBox: "Subject found from the camera's focus point",
  subjectSharpRegion: "Subject found from the sharpest area",
  subjectNone: "No clear subject, so only whole-photo changes",
  subjectSure: "How sure: {level}",
  confidenceHigh: "sure",
  confidenceMedium: "fairly sure",
  confidenceLow: "unsure",
  subjectCoverage: "The subject fills about {percent}% of the frame.",

  // Edit best: controls
  strength: "Strength",
  percent: "{value}%",
  fineTune: "Fine-tune",
  sliderExposure: "Exposure",
  sliderShadows: "Shadows",
  sliderHighlights: "Highlights",
  sliderContrast: "Contrast",
  sliderWhites: "Whites",
  sliderBlacks: "Blacks",
  sliderWarmth: "Warmth",
  sliderTint: "Tint",
  sliderVibrance: "Vibrance",
  sliderNoise: "Noise reduction",
  undo: "Undo",
  redo: "Redo",
  resetOriginal: "Reset to original",
  goExport: "Go to export",
  editKeysHelp: "Keys: left and right arrows move between picks, hold \\ for before, M for the mask, Ctrl+Z to undo.",

  // Export
  exportHeading: "Export",
  exportChoose: "Photos to export",
  selectReady: "Select all ready",
  selectNone: "Select none",
  formatHeading: "Format",
  formatJpegFull: "JPEG, full size",
  formatJpeg2048: "JPEG, 2048 pixels on the long edge",
  formatTiff: "16-bit TIFF, full size",
  quality: "JPEG quality",
  exportOne: "Export 1 photo",
  exportMany: "Export {count} photos",
  exportStop: "Stop",
  exportNote: "Each photo is developed again at full size with its edit, then saved as a download.",
  exportNothing: "Choose at least one photo.",
  exportProgress: "Exported {done} of {total}",
  exportNow: "Now: {name}",
  exportDone: "Done. Exported: {done}.",
  exportStopped: "Stopped. Exported: {done}.",
  exportFailedHeading: "Could not export",
  exportWaiting: "Waiting",
  exportWorking: "Exporting",
  exportSaved: "Saved",
  exportFailed: "Failed",

  // Export: ready-to-post formats, several in one go
  formatsHeading: "Formats",
  formatsNote: "Choose as many as you like; each photo is developed once for all of them. Shaped formats are cropped round the subject, and a subject is never cut to fit.",
  fmtFull: "Whole picture, full size",
  fmtLong2048: "Whole picture, 2048 pixels on the long edge",
  fmtIg45: "Instagram post, 4:5",
  fmtIg11: "Instagram square, 1:1",
  fmtStory: "Story or reel, 9:16",
  fmtR32: "3:2 (2:3 for an upright photo)",
  fmtR169: "Widescreen, 16:9",
  fmtSize: "{width} × {height} pixels, or smaller when the photo is",
  fmtFullSize: "The photo's own size",
  fileTypeHeading: "File type",
  fileJpeg: "JPEG",
  fileTiff: "16-bit TIFF",
  exportFilesCount: "{count} files in all",
  exportPickFormat: "Choose at least one format.",
  exportLightNote: "Smaller files are made smaller in light, so bright highlights keep their brightness, then sharpened lightly for screens without clipping anything to white or black.",
  filesHeading: "Files saved",
  filePixels: "{width} × {height} px",
  fitWhole: "Whole picture",
  fitSubject: "Cropped round the subject",
  fitTight: "Cropped round the subject, with little room: worth a look",
  fitKeptWhole: "Whole picture kept: the subject is larger than this format can show, so it was not cut",
  fitFocus: "No subject found: placed on the camera's focus point",
  fitCentred: "No subject found: the middle of the picture",

  // Something went wrong
  errorHeading: "Something went wrong",
  errorBody: "Your originals are safe. Reload the page to carry on.",
  reload: "Reload",

  // The shell (package P3): places, Jobs, messages, keys, Settings, docking, Add.
  ...places,
  // Choose (package P4).
  ...choose,

  // Edit (package P5): the canvas, picks grid, panel tabs, Auto tab, checks, histogram, compare and live preview.
  ...edit,

  // Share (package P7): the Formats canvas, finishing, Carousel and Collage.
  ...share,

  // Adjust, Frame, Masks and History (package P6a).
  ...adjust,

  // Edit's More tools (package P6b): point curve, colour mixer, spot heal, Detail at 100%, Copy to similar.
  ...tools,

  // Projects home, optional account and Pro (kept from V2, switched off).
  ...account,
  // Choose: the burst compare at 100% and the one-line shoot summary.
  ...bursts,
  // Share › Video and the custom Collage (owner-approved wireframes, 30 Nov 2026).
  ...shareVideo,
  ...zoomSave,
  ...projectsMore,
  // Share: Save as Files or ZIP, each platform's size, Save again (V2's saving choices, 1 Dec 2026).
  ...shareKeep,
  // Optional model packs: names, the one-line consent on first use, and the built-in fallback line.
  ...packs,
  // What the background pipeline found: subject kinds, species, readiness, Masks taps, Settings › Models.
  ...found,
  ...canvas,

  // Round 2 (owner feedback, 30 Nov): open any photo in Edit, Best of bursts vs Picked, Jobs list, sources, logo.
  ...round2,
  ...saving,
  // Share round 2: V2's overlays, watermark library, borders, platform shapes, prints, carousel editor, export first.
  ...shareFinish,
  // Edit learning: Tuned to your edits on the Auto tab, and Settings › Learning from your edits.
  ...learning,

  // Edit my best with or without the batch Auto, Edit's Auto button, and Share saves counted in files (30 Nov 2026).
  ...editRoute,
  // Desktop app: a project's photos reopened from where they are, and Relink for the ones that moved.
  ...relink,
  // Opt-in cloud processing for Share saves: Settings, the per-save confirmation, where each photo ran.
  ...cloudJobs,
  // The hybrid pipeline: which stages may use cloud processing, where each stage's work ran, the offline badge.
  ...hybrid,
  // Pre-warm: getting the likely picks ready before Edit.
  ...prewarm,
  // Settings › Graphics processor (Auto / Off) for the edit picture.
  ...graphics,
  // Settings › Auto Correct: tidy camera and lens names.
  ...autoCorrect,
  ...cloudAnalyse,
  ...ownAi,
  ...eyeModel,
  // Offline, said calmly: what needs a connection and what still works here (owner, 1 Dec 2026).
  ...offline,

  // Styles: looks on top of Auto, your own styles, and community styles from an owner-approved pack (30 Nov 2026).
  ...styles,
  // Place names from GPS, worked out on this device: This photo, Edit, Share's {Place}, Group by Place, Settings.
  ...placeNames,
  // Opt-in cloud processing for Share saves: Settings, the per-save confirmation, where each photo ran.
  ...cloudJobs,
  // Settings › Learn my style from my library.
  ...styleLearn,
  // Edit › More › Colour grading and Effects: V2's controls back (1 Dec 2026).
  ...maskAtmosphereWords,
  ...finishTools,
  // Choose: V2's culling refinements back, simpler (Undo, Search, Stars, Undecided, N, Move on).
  ...chooseParity,
  // Add: this project or a new one, and renaming the open project where its name is shown (owner, 1 Dec 2026).
  ...projectAdd,
  // Share › Include camera details in saved JPEGs (P0.6).
  ...cameraDetails,
  // Subject names with a "Not sure" marker you can type over, changing several photos at once, Settings › About.
  ...subjects,
  // Keywords and manual collections (Lightroom parity).
  ...keywords,
  // Add: sign in to Dropbox or OneDrive, look through folders and choose photos (read only, opened where they are).
  ...cloudSources,
  // Settings › Account once signed in: the email and whether it is verified, the plan, offline lines (V2's panels keep theirs).
  ...accountScreen,
  // The account menu at the foot of the rail and in the phone's ⋯ menu (owner, 1 Dec 2026).
  ...accountMenu,
  ...settingsTabs,
  // Share: grid split, the watermark on carousels, collages and videos, and what each save makes (1 Dec 2026).
  ...shareSplit,
  ...whiteBalance,
  ...lensFringe,
  ...commandSearch,
  ...styleAreas,
  // Colour LUTs (.cube) in Styles, and the before/after label on style previews (B4/B6).
  ...lutWords,
  ...importListing,
  ...shareMenus,
  ...builtInStyleWords,
  // Reopening in a browser that keeps no file handles: photos from the device said plainly.
  ...reopenWords,
  // Export › Send to a client for picks (Pro).
  ...clientPicksWords,
  ...driveShareWords,
  ...photoBar,
  ...lrPreset,
  ...tagFilter,
  ...usage,
  ...shareOverlay,
  ...liveShoot,
  // Jobs: Stop asks once in the row; Choose's "Edit this next" (owner, 2 Dec 2026).
  ...jobControls,
  ...copyTo,
  ...combine,
  ...plans,
  ...drives,
  ...byoAi,
  // Before InFlight starts: this device's web engine is too old to read photos (src/v3/main.tsx).
  ...startup,
  // The home screen's Carry on card, Your subjects and Places (owner's board, 1 Dec 2026).
  ...homeWords,
  ...syncWords,
  ...brightDetail,
  ...menusEditPanel,
  ...menusView,
  ...menusChoose,
  ...menusShare,
  ...explainEdit,
  ...motionBlurWords,
};
