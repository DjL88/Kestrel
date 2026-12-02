# InFlight V3: original architecture and build contract

> **Historical (29 November 2026).** The original serial, model-free design below is not the current release baseline. Start with the [current V3 architecture notes and release checklist](RELEASE-CHECKLIST.md), then verify the source and live coordination board before changing the pipeline.

Status: in build on branch `claude/inflight-v3` (29 Nov 2026). V2 is untouched. V3 is served at `/V2Proto/v3.html`
(and `/V2Proto/v3`) from the same private, owner-only V2Proto build, so it needs no new hosting, auth or service.

## The one flow

```
Choose files / drop a folder
  → every photo measured on arrival (≤512 px preview, worker pool, no model)       src/core/cullSignals.ts
  → bursts, near-duplicates and scenes grouped (time + difference hash + colour)    src/core/cullGrouping.ts
  → tiers: Best / Good / Review (never "reject"; the person decides)                 src/core/shootPicks.ts
  → "Edit my best N" (20–50, suggested from the shoot) with variety                 src/core/shootPicks.ts + varietyPick.ts
  → each pick developed from the RAW sensor data at 16 bits (HE/HE* included)       src/providers/rawWasm.ts (existing)
  → classical subject mask (focus + separation + AF box, guided-filter edges)       src/core/classicalSubject.ts
  → one automatic edit: tone, colour, subject lift, region-aware denoise            src/core/autoDevelop.ts
  → review: before/after, mask overlay, what it did, strength, a few sliders, Undo  src/v3/ui
  → export full-size JPEG or 16-bit TIFF                                            src/v3/engine/export.ts
```

## Rules

- **No learned models.** Nothing in `src/v3/**`, `src/core/cullSignals.ts`, `cullGrouping.ts`, `shootPicks.ts`,
  `classicalSubject.ts` or `autoDevelop.ts` may import onnxruntime, any `*Model*`/detector/embedder/species/vision
  module, or fetch `/models/*`. `src/v3/noModels.test.ts` scans the import graph and fails on any of them.
- Pure maths in `src/core/` (no DOM, no `document`, no `window`; `OffscreenCanvas` only in `src/v3/engine`).
  Core never imports `src/v3`.
- Originals are read, never written. Export is a download (browser) — no file-system write APIs.
- Never auto-reject. Uncertain subject ⇒ no local edits (whole-frame only), said plainly.
- British English, every user-visible string from the `v3` i18n area (`src/i18n/areas/v3`), 14 full translations.
- No colour-only cues; keyboard for everything; reduced motion respected.

## Core APIs (exact; engine and UI code against these)

### `src/core/cullSignals.ts`
```ts
export interface CullBox { x: number; y: number; w: number; h: number }          // fractions 0..1
export interface CullMeasures {
  peakSharpness: number; focusSharpness: number | null; exposure: number;
  clippedHighlights: number; clippedShadows: number; noise: number; separation: number;
  dhash: string; meanLab: [number, number, number];
}
export function measureForCull(rgba: Uint8ClampedArray, width: number, height: number, focusBox?: CullBox | null): CullMeasures;
export function scoreCull(m: CullMeasures, iso?: number, options?: { raw?: boolean }): { score: number; reasons: string[] };   // score 0..100; raw: a dark subject the RAW can recover costs little
export function dhashDistance(a: string, b: string): number;                                      // 0..64
```
Reason keys (all exist in the `v3` area): `reasonSharpSubject`, `reasonSoft`, `reasonFocusMissed`, `reasonFocusHit`,
`reasonWellExposed`, `reasonDark`, `reasonBright`, `reasonClipped`, `reasonNoisy`, `reasonStandsOut`, `reasonTooPlain`.
Optional extra measure `coarseContrast` (spread of the block means after a plane fit): with nothing sharp and
`coarseContrast < 3` the frame is too plain to judge (V1's "flat" rule: lens cap, white card, plain sky) and says
`reasonTooPlain`, never `reasonSoft`. The score is unchanged.

### `src/core/cullGrouping.ts`
```ts
export interface GroupInput { id: string; order: number; takenAt?: number; dhash: string; meanLab: [number, number, number]; score: number;
  camera?: string; decision?: 'keep' | 'reject' | null; rating?: number }
export interface GroupPlace { groupId: string; groupRank: number; groupSize: number; scene: number }
export function groupShoot(items: readonly GroupInput[]): Map<string, GroupPlace>;
```
Burst: consecutive by time (gap ≤ 1.5 s) or, with no time, consecutive by order; split when the difference hash
distance > 18. Near-duplicates (distance ≤ 6) join a group even across a small time gap (≤ 10 s). Scene: new when the
gap ≥ 60 s or the mean OKLab colour jumps (ΔE > 0.12) between groups. From V1: two known, different camera bodies are
never grouped (a frame continues the latest burst from its own body; a missing tag is unknown, not different). Rank
within a group: the person's own choice first (stars, then kept), rejected last, then by score.

### `src/core/varietyPick.ts`
Copied byte-for-byte from `origin/v2.2` (exports `scenesOf`, `pickWithVariety`, `shareOut`, `SCENE_PAUSE_MS`,
`SCENE_PAUSE_FACTOR`), with its test, so the later V2.2 merge is a no-op on this file.

### `src/core/shootPicks.ts`
```ts
export type ShootTier = 'best' | 'good' | 'review';
export interface PickItem { id: string; order: number; score: number; decision: 'keep' | 'reject' | null; rating: number; groupId: string; groupRank: number; scene: number; takenAt?: number }
export function tierFor(score: number, groupRank: number): ShootTier;
export function suggestedPickCount(total: number): number;      // 20..50, or about a tenth of a small shoot, never > total
export function choosePicks(items: readonly PickItem[], request: { count: number; spreadBursts: boolean; spreadScenes: boolean }):
  { ids: string[]; summary: { picked: number; of: number; scenes: number; bursts: number; personFirst: number } };
```
Rejected photos are never picked. Kept or starred photos come first (by rating, then score). Then variety.

### `src/core/classicalSubject.ts`
```ts
export interface SubjectFindInput { rgba: Uint8ClampedArray; width: number; height: number; focusBox?: { x: number; y: number; w: number; h: number } | null }
export interface SubjectFound {
  grid: SubjectGrid;                 // from maskTypes, ready for createSubjectMask
  weights: Float32Array;             // width*height of the input, 0..1, soft edges
  box: { x: number; y: number; w: number; h: number };
  confidence: 'high' | 'medium' | 'low';
  method: 'focus-and-separation' | 'focus-box' | 'sharp-region' | 'none';
  coverage: number;
}
export function findSubjectClassical(input: SubjectFindInput): SubjectFound | null;
```
Input ≤ 1024 px long edge. Method: block focus map (Laplacian energy, noise-corrected) + colour distinctness from a
border background model + focus-box prior → seed → largest connected region → guided-filter refinement
(`guidedFilterColour`) → grid. Validation refuses masks that are too small (< 0.3 %), too large (> 80 %), touching
most of the border, or ragged; refused ⇒ `null` or `'low'`.

### `src/core/autoDevelop.ts`
```ts
export interface AutoDevelopInput { rgba: Uint8ClampedArray; width: number; height: number; iso?: number; subject: SubjectFound | null }
export interface AutoDevelopResult {
  recipe: PhotoEdit; steps: { key: string; value?: number }[];
  verdict: 'improved' | 'looks-good' | 'left-as-shot'; reason: string | null;
  denoise: { global: number; background: number; subject: number };
}
export function autoDevelop(input: AutoDevelopInput): AutoDevelopResult;
export function recipeAtStrength(auto: PhotoEdit, strength: number): PhotoEdit;   // 0..1 blend from DEFAULT_EDIT
```
Builds on `naturalAuto`, `planAuto`, `guardHighlights`, `stageNaturalRecipe`, `proposeSubjectAwareAuto`,
`superviseAutoRender`, `denoiseBudget`. Denoise: `denoiseOwn` (global, from ISO and the exposure lift), plus a
background mask (inverted subject, feathered) with extra `denoiseLuminance`, and the subject protected. With a
`'low'`/null subject: whole-frame only. Step keys: `didLift`, `didDarken`, `didShadows`, `didHighlights`,
`didContrast`, `didWarmth`, `didTint`, `didBlacks`, `didVibrance`, `didSubjectLift`, `didSubjectDetail`, `didDenoise`,
`didBackgroundDenoise`, `didGuardHighlights`, `didNothing`.

What a basic editor does, measured on the CC0 bench (PR for edit-plan items 1–6):
- Every lift carries a highlight shoulder (`rolloff`, photoEdits.ts): the top of the range is compressed instead of
  clipped, so a bright sky no longer caps the lift. Absent `rolloff` renders byte for byte as before.
- A lit subject on a frame that is dark all round is lifted as an underexposed frame (aim between subject and frame).
- The natural gate judges background crunch against the background's own lift (`crunchAgainstLift`), because V3's
  lifts always carry denoise; the checks render the lift with the luminance filter standing in for the own denoise.
- A well-exposed frame gets the minimal correct edit (`autoFinish.ts`): black and white points, contrast on a flat
  frame, crowded highlights pulled in, and a colour cast taken out only from a confident neutral patch.
- No haloes: the guard's shortfall is no longer pushed into the subject mask; `superviseAutoRender(…, { haloBand: true })`
  rejects a wide halo band; a `sharp-region` covering more than 40 % of the frame is a landscape (low confidence).
- Denoise (own and colour `denoise`) from ISO 1600 even without a lift; ISO is read from CR3, RAF and RW2 too.

## Engine (`src/v3/engine/`) — implements `V3Engine` from `src/v3/contract.ts`
- `createV3Engine(): V3Engine` (`src/v3/engine/engine.ts`).
- Intake: `File` handles kept in memory (originals never copied to storage). Kind from extension + magic bytes
  (`src/core/rawFormats.ts`). EXIF via `parseImageExif`. Grid preview: RAW → `extractThumbRawPreview`, else the file;
  HEIC → `decodeHeifForDisplay` (or `unsupported` with a plain reason).
- Measure pool: module workers (`hardwareConcurrency − 1`, 2..6) decode the preview with `createImageBitmap`
  (resize ≤ 512) on `OffscreenCanvas`, run `measureForCull`, return measures + a JPEG thumb.
- Develop/edit: one at a time (RAW develop needs ~2 GB). RAW → `developRaw16InBrowser` → `parseRgb16`.
  Non-RAW → decoded 8-bit expanded to 16-bit. An edit worker holds a 2560 px working copy per pick, finds the
  subject, runs `autoDevelop`, renders before/after/mask JPEGs with `frameAndEditRgb16` (same maths as export).
  Re-renders keep the photo's denoised stage (`stagedRender.ts`: `editStageRgb16` once, `finishStageRgb16` per slider
  move), value for value the export maths.
- Export: re-develop full size, `frameAndEditRgb16`, then `encodeTiff16` or JPEG via `OffscreenCanvas.convertToBlob`.
- Persistence: decisions, ratings, picks and recipes in IndexedDB `inflight-v3` keyed by name + size + lastModified.

## UI (`src/v3/ui/`, `src/v3/main.tsx`, `v3.html`)
Four calm screens: **Add photos** → **Choose** (windowed grid by scene, burst stacks, tiers with words and icons,
keyboard P/X/U, 1–5, arrows) → **Edit best** (pick count slider 20–50, queue progress, before/after hold-to-compare,
mask overlay, "what it did", strength, Exposure/Contrast/Shadows/Highlights/Whites/Blacks/Warmth/Tint/Vibrance/Noise
sliders, Undo/Redo/Reset)
→ **Export**. Uses V2 tokens (`.inflight-v2` + `tokens.css`).
