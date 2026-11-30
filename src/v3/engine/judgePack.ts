/**
 * Judging V3's automatic edits with InFlight Swipe, on the phone.
 *
 * Out: `makeJudgePack` turns every pick that Auto edited (and nobody changed by hand) into one Swipe cards pack, a single
 * JSON file in Swipe's own `inflight-swipe-cards/1` format (`tools/swipe/CARDS-FORMAT.md`): an `edit` card per photo with
 * the before and after pictures (at most 1,024 px, re-encoded so no metadata goes along) carried inside the file, and
 * the recipe and steps saved with each answer but never shown. The pack is a download; nothing is uploaded.
 *
 * Back: Swipe's export (`inflight-swipe/1` JSONL) is read by `readVerdicts`, strictly: a file that is not a Swipe export,
 * or that has a line Swipe would not have written, is refused whole, so a tuning decision never rests on half a file.
 * `tallyVerdicts` then gives the share of each verdict per step kind (lift, contrast, cast fix, subject lift, denoise).
 *
 * The pure parts (manifest, reading, tallying) have no DOM and are unit-tested against Swipe's own parser.
 */
import type { PhotoEdit } from '../../core/photoEdits';
import type { V3Photo } from '../contract';

export const CARDS_FORMAT = 'inflight-swipe-cards/1';
export const SWIPE_EXPORT_FORMAT = 'inflight-swipe/1';
/** `candidate.source` on every card V3 makes: how an answer is known to be about a V3 automatic edit. */
export const JUDGE_SOURCE = 'inflight-v3-auto';
/** Swipe's pack pictures are at most this long on the long edge. */
export const PACK_LONG_EDGE = 1024;
const PACK_JPEG_QUALITY = 0.85;

/** Swipe's verdicts on an `edit` card (`tools/swipe/lib/cards.js`, TASK_CONTROLS.edit). */
export const EDIT_VERDICTS = ['good', 'bad', 'too_strong', 'too_weak', 'skip'] as const;
export type EditVerdict = (typeof EDIT_VERDICTS)[number];

/** The kinds of step the auto edit takes, for tuning. Every `did…` key from `src/core/autoDevelop.ts` maps to one. */
export const STEP_KINDS = ['lift', 'contrast', 'cast', 'subject', 'denoise', 'other'] as const;
export type StepKind = (typeof STEP_KINDS)[number];

const KIND_OF_STEP: Record<string, StepKind> = {
  didLift: 'lift', didDarken: 'lift', didShadows: 'lift', didHighlights: 'lift', didGuardHighlights: 'lift',
  didContrast: 'contrast',
  didWarmth: 'cast',
  didSubjectLift: 'subject', didSubjectDetail: 'subject',
  didDenoise: 'denoise', didBackgroundDenoise: 'denoise',
};

export function stepKind(key: string): StepKind {
  return KIND_OF_STEP[key] ?? 'other';
}

export interface JudgeStep { key: string; value?: number }

// ---------------------------------------------------------------- out: the cards pack

/** One edited pick, ready for the pack: its two pictures as data URLs, and what Auto did. */
export interface JudgeEntry {
  /** Opaque, from the before picture's bytes (never the file name). */
  itemId: string;
  beforeDataUrl: string;
  afterDataUrl: string;
  recipe: PhotoEdit;
  steps: readonly JudgeStep[];
}

export interface CardsManifest {
  format: typeof CARDS_FORMAT;
  round: number;
  items: {
    item_id: string;
    image: string;
    task: 'edit';
    candidate_id: string;
    candidate: { kind: 'before_after'; before: string; steps: JudgeStep[]; recipe: PhotoEdit; source: typeof JUDGE_SOURCE };
  }[];
  files: Record<string, string>;
}

/** FNV-1a, 64 bits as two 32-bit halves, as 16 hex characters. Stable and synchronous; not a security hash. */
export function shortHash(input: string | Uint8Array): string {
  let h1 = 0x811c9dc5; let h2 = 0xcbf29ce4;
  const n = input.length;
  for (let i = 0; i < n; i += 1) {
    const c = typeof input === 'string' ? input.charCodeAt(i) : input[i];
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c ^ (h1 >>> 7), 0x01000193) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

const cleanSteps = (steps: readonly JudgeStep[]): JudgeStep[] =>
  steps.map((s) => (typeof s.value === 'number' && Number.isFinite(s.value) ? { key: s.key, value: s.value } : { key: s.key }));

/**
 * The manifest Swipe reads. A card is `edit:<item>:<candidate>`; the candidate id comes from the recipe, so after tuning
 * the same photo with a new recipe is a new card (Swipe skips cards it has already been answered).
 */
export function buildCardsManifest(entries: readonly JudgeEntry[], round = 0): CardsManifest {
  const items: CardsManifest['items'] = [];
  const files: Record<string, string> = {};
  const seen = new Set<string>();
  for (const e of entries) {
    const candidateId = `e${shortHash(JSON.stringify(e.recipe))}`;
    const key = `${e.itemId}:${candidateId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const before = `${e.itemId}.${candidateId}.before.jpg`;
    const after = `${e.itemId}.${candidateId}.after.jpg`;
    files[before] = e.beforeDataUrl;
    files[after] = e.afterDataUrl;
    items.push({
      item_id: e.itemId, image: after, task: 'edit', candidate_id: candidateId,
      candidate: { kind: 'before_after', before, steps: cleanSteps(e.steps), recipe: e.recipe, source: JUDGE_SOURCE },
    });
  }
  return { format: CARDS_FORMAT, round, items, files };
}

/** Which picks go in a pack, and why the rest are left out. Only Auto's own edit is judged, never a hand change. */
export function judgeablePicks(picks: readonly V3Photo[]): { photos: V3Photo[]; changedByHand: number; notEdited: number } {
  const photos: V3Photo[] = []; let changedByHand = 0; let notEdited = 0;
  for (const p of picks) {
    const e = p.edit;
    if (e.status !== 'ready' || !e.auto || !e.beforeUrl || !e.afterUrl) { notEdited += 1; continue; }
    if (e.strength !== 1 || JSON.stringify(e.recipe) !== JSON.stringify(e.auto.recipe)) { changedByHand += 1; continue; }
    photos.push(p);
  }
  return { photos, changedByHand, notEdited };
}

const pad = (n: number) => String(n).padStart(2, '0');
export function packFileName(now: Date): string {
  return `inflight-v3-judge-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.json`;
}

/** A review preview (an object URL this page made) as a small, metadata-free JPEG. Never reads anything off the device. */
async function smallJpeg(objectUrl: string): Promise<Blob> {
  if (!objectUrl.startsWith('blob:')) throw new Error('judgePack: only pictures made on this device are packed');
  const bitmap = await createImageBitmap(await (await fetch(objectUrl)).blob());
  try {
    const scale = Math.min(1, PACK_LONG_EDGE / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale)); const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const g = canvas.getContext('2d');
    if (!g) throw new Error('judgePack: no 2D canvas');
    g.imageSmoothingQuality = 'high';
    g.drawImage(bitmap, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', PACK_JPEG_QUALITY));
    if (!blob) throw new Error('judgePack: could not encode');
    return blob;
  } finally {
    bitmap.close();
  }
}

const dataUrlOf = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

export interface JudgePackResult { blob: Blob; fileName: string; cards: number; changedByHand: number; notEdited: number; failed: number }

/** Builds the one-file pack in the browser. The caller downloads it. */
export async function makeJudgePack(picks: readonly V3Photo[], now = new Date()): Promise<JudgePackResult> {
  const { photos, changedByHand, notEdited } = judgeablePicks(picks);
  const entries: JudgeEntry[] = []; let failed = 0;
  for (const p of photos) {
    try {
      const before = await smallJpeg(p.edit.beforeUrl!);
      const after = await smallJpeg(p.edit.afterUrl!);
      entries.push({
        itemId: `v3-${shortHash(new Uint8Array(await before.arrayBuffer()))}`,
        beforeDataUrl: await dataUrlOf(before), afterDataUrl: await dataUrlOf(after),
        recipe: p.edit.auto!.recipe, steps: p.edit.auto!.steps,
      });
    } catch {
      failed += 1;
    }
  }
  const manifest = buildCardsManifest(entries);
  return { blob: new Blob([JSON.stringify(manifest)], { type: 'application/json' }), fileName: packFileName(now), cards: manifest.items.length, changedByHand, notEdited, failed };
}

// ---------------------------------------------------------------- back: Swipe's verdicts

export interface JudgedEdit { itemId: string; candidateId: string; verdict: EditVerdict; steps: JudgeStep[]; ts: string }

export type ReadVerdicts =
  | { ok: true; verdicts: JudgedEdit[]; otherCards: number }
  | { ok: false; problem: 'notSwipeExport' | 'badLine' | 'badEditRecord'; line?: number };

const isStep = (s: unknown): s is JudgeStep => !!s && typeof s === 'object' && typeof (s as JudgeStep).key === 'string' && (s as JudgeStep).key !== ''
  && ((s as JudgeStep).value === undefined || (typeof (s as JudgeStep).value === 'number' && Number.isFinite((s as JudgeStep).value)));

/**
 * Reads a Swipe export, strictly. The first line must be Swipe's header; every other line a verdict or an undo record.
 * Undone verdicts are dropped and repeats (the same record imported twice) count once, as Swipe itself folds them.
 * Cards from other Swipe modes are counted and left out; a V3 edit record with anything unexpected refuses the file.
 * When the same card was answered more than once (a re-show, or two sittings), the latest answer stands.
 */
export function readVerdicts(text: string): ReadVerdicts {
  const lines = text.split(/\r?\n/).map((l, i) => ({ l: l.trim(), n: i + 1 })).filter((x) => x.l);
  if (!lines.length) return { ok: false, problem: 'notSwipeExport' };
  const parsed: { obj: Record<string, unknown>; n: number }[] = [];
  for (const { l, n } of lines) {
    try {
      const obj = JSON.parse(l) as unknown;
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, problem: 'badLine', line: n };
      parsed.push({ obj: obj as Record<string, unknown>, n });
    } catch {
      return { ok: false, problem: parsed.length ? 'badLine' : 'notSwipeExport', line: n };
    }
  }
  const [head, ...rest] = parsed;
  if (head.obj.type !== 'header' || head.obj.format !== SWIPE_EXPORT_FORMAT) return { ok: false, problem: 'notSwipeExport' };

  const byId = new Map<string, { obj: Record<string, unknown>; n: number }>();
  const undone = new Set<string>();
  for (const r of rest) {
    const { obj, n } = r;
    if (typeof obj.id !== 'string' || !obj.id) return { ok: false, problem: 'badLine', line: n };
    if (obj.type === 'undo') {
      if (typeof obj.undoes !== 'string') return { ok: false, problem: 'badLine', line: n };
      undone.add(obj.undoes);
    } else if (obj.type === 'verdict') {
      if (!byId.has(obj.id)) byId.set(obj.id, r);
    } else return { ok: false, problem: 'badLine', line: n };
  }

  const latest = new Map<string, JudgedEdit>(); let otherCards = 0;
  for (const [id, { obj, n }] of byId) {
    if (undone.has(id)) continue;
    const c = obj.candidate as Record<string, unknown> | null | undefined;
    const ours = obj.task === 'edit' && !!c && typeof c === 'object' && c.source === JUDGE_SOURCE;
    if (!ours) { otherCards += 1; continue; }
    const verdict = obj.verdict as EditVerdict;
    const steps = c.steps;
    if (c.kind !== 'before_after' || typeof obj.item_id !== 'string' || !obj.item_id || typeof c.candidate_id !== 'string' || !c.candidate_id
      || !EDIT_VERDICTS.includes(verdict) || !Array.isArray(steps) || !steps.every(isStep) || typeof obj.ts !== 'string') {
      return { ok: false, problem: 'badEditRecord', line: n };
    }
    const card = `${obj.item_id}:${c.candidate_id}`;
    const judged: JudgedEdit = { itemId: obj.item_id, candidateId: c.candidate_id, verdict, steps: cleanSteps(steps), ts: obj.ts };
    const before = latest.get(card);
    if (!before || before.ts <= judged.ts) latest.set(card, judged);
  }
  const verdicts = [...latest.values()].sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
  return { ok: true, verdicts, otherCards };
}

export type VerdictCounts = Record<EditVerdict, number>;

export interface VerdictTally {
  /** Every judged edit, by verdict. */
  all: VerdictCounts;
  /** Edits that took at least one step of a kind, by verdict. A photo with lift and denoise counts under both. */
  byKind: Record<StepKind, VerdictCounts>;
}

const zero = (): VerdictCounts => ({ good: 0, bad: 0, too_strong: 0, too_weak: 0, skip: 0 });

export function tallyVerdicts(verdicts: readonly JudgedEdit[]): VerdictTally {
  const all = zero();
  const byKind = Object.fromEntries(STEP_KINDS.map((k) => [k, zero()])) as Record<StepKind, VerdictCounts>;
  for (const v of verdicts) {
    all[v.verdict] += 1;
    for (const kind of new Set(v.steps.map((s) => stepKind(s.key)))) byKind[kind][v.verdict] += 1;
  }
  return { all, byKind };
}

/** Answered edits (skips left out), and the whole-number percentage of each answer among them. Null when none. */
export function shares(c: VerdictCounts): { answered: number; good: number; bad: number; too_strong: number; too_weak: number } | null {
  const answered = c.good + c.bad + c.too_strong + c.too_weak;
  if (!answered) return null;
  const pct = (n: number) => Math.round((n / answered) * 100);
  return { answered, good: pct(c.good), bad: pct(c.bad), too_strong: pct(c.too_strong), too_weak: pct(c.too_weak) };
}
