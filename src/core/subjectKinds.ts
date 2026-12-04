/**
 * What kind of subject a photo shows, in plain words, from the SigLIP 2 subject labels (src/core/subjectLabels.ts) and,
 * when known, the species name (BioCLIP 2 on the best and picks). Used by Choose's "Group by: Subjects", its subject
 * chips and the tiles. Pure: no model, no DOM.
 *
 * Honest by construction:
 *  - a photo with no label (no labels pack, or the reading was unsure) has no kind: it is never guessed into one;
 *  - a species name is always a suggestion, never a fact. The share is relative among the names the species pack knows
 *    (src/providers/speciesValidator.ts rankWithValidator), NOT a calibrated probability: at SPECIES_SURE_SHARE or more
 *    the name is shown on its own with a "suggested, not a certainty" tip; below that (but named at all, which the
 *    pipeline already holds to its own bar) it is "may be …"; 'unknown' says nothing;
 *  - a group is named after a species only when every photo in it has that same sure species.
 */

/** The kinds a photo can be grouped under, in the order chips are listed when counts tie. Never rename an id. */
export const SUBJECT_KINDS = [
  'bird', 'mammal', 'animal', 'dog', 'cat', 'horse', 'insect', 'butterfly', 'aircraft', 'helicopter', 'vehicle', 'boat', 'train',
  'person', 'flower', 'plant', 'landscape', 'seascape', 'sky', 'night-sky', 'building', 'scene',
] as const;
export type SubjectKind = (typeof SUBJECT_KINDS)[number];

/**
 * A label id (or the group answer the labels reader gives when two close labels share a group) to the kind it is
 * grouped under. Every bird label is a bird: the species, when known, tells them apart.
 */
const KIND_OF_LABEL: Readonly<Record<string, SubjectKind>> = {
  bird: 'bird', raptor: 'bird', seabird: 'bird', waterbird: 'bird', songbird: 'bird',
  mammal: 'mammal', animal: 'animal', dog: 'dog', cat: 'cat', horse: 'horse',
  insect: 'insect', butterfly: 'butterfly',
  aircraft: 'aircraft', helicopter: 'helicopter', vehicle: 'vehicle', boat: 'boat', train: 'train',
  person: 'person', flower: 'flower', plant: 'plant',
  landscape: 'landscape', seascape: 'seascape', sky: 'sky', 'night-sky': 'night-sky', building: 'building', scene: 'scene',
};

/** Kinds a species name can belong to (a species is never shown for an aircraft or a landscape). */
const LIVING: ReadonlySet<SubjectKind> = new Set(['bird', 'mammal', 'animal', 'dog', 'cat', 'horse', 'insect', 'butterfly', 'flower', 'plant']);

/**
 * A clear lead among the known names (relative share, not a probability): from here the name is shown without "may be",
 * still as a suggestion (its tip says so). Between the pipeline's own bar and this it is "may be".
 */
export const SPECIES_SURE_SHARE = 0.85;

export interface KindLabel { label: string; score?: number }
export interface SpeciesGuess { common: string; scientific: string; share: number }

/**
 * A plant or flower label is kept as its own kind only when it is clear: at least this SigLIP 2 cosine (the reader's own
 * floor is 0.06, src/core/subjectLabels.ts) and this lead over the next label. Below that it is the setting, a "Scene".
 * Owner's Windows test, 4 Dec 2026: empty-branch frames from a bird shoot were grouped as "Plants", and Plants, Scenes
 * and Landscapes overlapped. Not calibrated: conservative cut-offs, like the reader's.
 */
export const PLANT_CLEAR_COSINE = 0.12;
export const PLANT_CLEAR_LEAD = 0.02;

/** Kinds folded into "Scene": a landscape always, a plant or flower unless its label is clear. */
function foldedKind(kind: SubjectKind, labels: readonly KindLabel[]): SubjectKind {
  if (kind === 'landscape') return 'scene';
  if (kind !== 'plant' && kind !== 'flower') return kind;
  const best = labels[0]?.score, next = labels[1]?.score ?? 0;
  const clear = typeof best === 'number' && Number.isFinite(best) && best >= PLANT_CLEAR_COSINE && best - next >= PLANT_CLEAR_LEAD;
  return clear ? kind : 'scene';
}

/**
 * The kind of the best label (the list is best first), or null when there is no label or it is not one we know.
 * Landscapes, and plants or flowers without a clear label, are grouped as "Scene" (see PLANT_CLEAR_COSINE).
 */
export function kindOfLabels(labels: readonly KindLabel[] | null | undefined): SubjectKind | null {
  const best = labels?.[0]?.label;
  const kind = best ? KIND_OF_LABEL[best] ?? null : null;
  return kind && labels ? foldedKind(kind, labels) : kind;
}

/** Small living kinds the whole-frame labels give a small or blurred bird (owner, 4 Dec 2026: kingfishers as Insects). */
const SMALL_LIVING: ReadonlySet<SubjectKind> = new Set(['insect', 'butterfly']);

/**
 * Kinds settled across a burst or look-alike run (photos sharing a group id). A frame labelled a small living kind
 * (insect, butterfly) whose other frames in the same run are, by a clear majority of at least two, one other moving
 * kind, takes that kind: the run is one subject, and a small or blurred bird reads as an insect. A frame with no kind is
 * never given one, a run with no clear majority is left as it is, and nothing else is changed. Pure.
 */
export function settledKinds<P extends { id: string; groupId?: string | null; kind: SubjectKind | null }>(photos: readonly P[]): Map<string, SubjectKind | null> {
  const out = new Map<string, SubjectKind | null>();
  const runs = new Map<string, P[]>();
  for (const photo of photos) {
    out.set(photo.id, photo.kind);
    if (photo.groupId) { const run = runs.get(photo.groupId) ?? []; run.push(photo); runs.set(photo.groupId, run); }
  }
  for (const run of runs.values()) {
    if (run.length < 3) continue;
    const counts = new Map<SubjectKind, number>();
    for (const p of run) if (p.kind && isMovingKind(p.kind) && !SMALL_LIVING.has(p.kind)) counts.set(p.kind, (counts.get(p.kind) ?? 0) + 1);
    const [lead, second] = [...counts].sort((a, b) => b[1] - a[1]);
    if (!lead || lead[1] < 2 || (second && second[1] * 2 > lead[1])) continue;
    const small = run.filter((p) => p.kind && SMALL_LIVING.has(p.kind)).length;
    if (small >= lead[1]) continue;
    for (const p of run) if (p.kind && SMALL_LIVING.has(p.kind)) out.set(p.id, lead[0]);
  }
  return out;
}

/** Kinds that describe a photo's background or setting rather than a subject the finder boxed. */
const BACKGROUND_KINDS: ReadonlySet<SubjectKind> = new Set(['landscape', 'seascape', 'sky', 'night-sky', 'building', 'scene', 'plant', 'flower']);
/** Kinds the subject finder (RF-DETR's COCO classes) sees well: a whole-frame label of these needs its box. */
const FINDER_SEES: ReadonlySet<SubjectKind> = new Set(['person', 'vehicle']);
/** The finder's labels for living subjects (src/core/objectDetection.ts SUBJECT_CLASSES). */
const FINDER_LIVING: ReadonlySet<string> = new Set(['bird', 'cat', 'dog', 'horse', 'sheep', 'cow', 'elephant', 'bear', 'zebra', 'giraffe']);

/**
 * The subject labels (SigLIP 2 on the whole frame) as far as the subject finder lets them stand; an empty list (unknown)
 * where it contradicts them. Unknown stays unknown (CLAUDE.md): the labels' cut-offs are not calibrated yet
 * (src/core/subjectLabels.ts), and the whole frame of a small bird on river rocks reads as the river, the sky or a
 * branch. Owner's Windows test, 1 Dec 2026: dippers and kingfishers labelled "Plant", "Person" and "Vehicle", a camera
 * "Vehicle", and no species named because the river label made the photo non-living.
 *
 * - The finder boxed a bird or an animal: a background label (landscape, the sea, the sky, a building, a plant or a
 *   flower), a person, a car or a boat describes the setting or is wrong, so it is dropped (the finder sees boats well,
 *   so a boat it called a bird is the water around it; owner's Windows test, 3 Dec 2026: birds labelled Boats). An
 *   aircraft label stands (a distant aircraft is often boxed as a bird, and `livingSubjectFrom` trusts the labels
 *   there), unless a living label is near-tied with it: then the box and that label agree, and it leads. Any animal
 *   label stands.
 * - The finder looked and boxed nothing: a person or a car is not claimed, since it sees both well. Background labels
 *   and an aircraft (a speck it missed) stand.
 * - No finder answer on this device (`finderRan` false: switched off, not installed, failed): the labels stand alone.
 */
export function labelsTheSubjectAllows<L extends KindLabel>(labels: readonly L[] | null, subject: { label: string | null; source: string } | null,
  finderRan: boolean): L[] | null {
  if (!labels) return null;
  const kind = kindOfLabels(labels);
  if (!kind || !finderRan) return [...labels];
  const boxed = subject && (subject.source === 'detector' || subject.source === 'detector-at-focus') ? subject.label?.toLowerCase() ?? null : null;
  if (boxed && FINDER_LIVING.has(boxed)) {
    if (BACKGROUND_KINDS.has(kind) || FINDER_SEES.has(kind) || kind === 'boat') return [];
    // Owner's Windows test, 4 Dec 2026: kingfishers labelled Insects and Butterflies. The finder boxed a bird: a bird
    // label among the near-tied ones leads; with none, an insect reading is not claimed (unknown, never a wrong kind).
    if (boxed === 'bird' && SMALL_LIVING.has(kind)) {
      const bird = labels.findIndex((label) => KIND_OF_LABEL[label.label] === 'bird');
      return bird > 0 ? [labels[bird], ...labels.filter((_, i) => i !== bird)] : [];
    }
    // Owner's Windows test, 3 Dec 2026: birds labelled Aircraft. When a living label is also among the near-tied labels,
    // the finder's box and that label agree, so it leads; a distant aircraft with no living reading keeps its label.
    if (kind === 'aircraft' || kind === 'helicopter') {
      const living = labels.findIndex((label) => { const k = KIND_OF_LABEL[label.label]; return k !== undefined && LIVING.has(k) && !BACKGROUND_KINDS.has(k); });
      if (living > 0) return [labels[living], ...labels.filter((_, i) => i !== living)];
    }
    return [...labels];
  }
  if (!boxed && FINDER_SEES.has(kind)) return [];
  return [...labels];
}

export const isSubjectKind = (value: unknown): value is SubjectKind => typeof value === 'string' && (SUBJECT_KINDS as readonly string[]).includes(value);

/** Can a photo of this kind carry a species name? (Unknown kind: yes, the species model only runs on living subjects' crops.) */
export const kindTakesSpecies = (kind: SubjectKind | null): boolean => kind === null || LIVING.has(kind);

/** Is this a living kind (one a species name can belong to)? Unknown kind: no. */
export const isLivingKind = (kind: SubjectKind | null): boolean => kind !== null && LIVING.has(kind);

export type SpeciesShown = { name: string; sure: true } | { name: string; sure: false } | null;

/** How a species is shown: plainly when sure, "may be" when named below the sure share, nothing when unknown. */
export function speciesShown(species: SpeciesGuess | 'unknown' | null | undefined, kind: SubjectKind | null = null): SpeciesShown {
  if (!species || species === 'unknown' || !kindTakesSpecies(kind)) return null;
  const name = species.common?.trim();
  if (!name || !Number.isFinite(species.share)) return null;
  return { name, sure: species.share >= SPECIES_SURE_SHARE };
}

/**
 * The English plural of a common name for a group heading ("Atlantic Puffin" → "Atlantic Puffins"). Conservative: the
 * last word only, the usual rules and a few irregular birds and animals; a name it cannot be sure of is left as it is.
 */
export function pluralEn(name: string): string {
  const trimmed = name.trim();
  const match = /^(.*?)([A-Za-z]+)$/.exec(trimmed);
  if (!match) return trimmed;
  const [, head, last] = match;
  const lower = last.toLowerCase();
  const irregular: Record<string, string> = {
    goose: 'geese', mouse: 'mice', ox: 'oxen', deer: 'deer', sheep: 'sheep', grouse: 'grouse', moose: 'moose', bison: 'bison',
    fish: 'fish', salmon: 'salmon', trout: 'trout', quail: 'quail', person: 'people', child: 'children', wolf: 'wolves',
  };
  const keepCase = (word: string) => (last[0] === last[0].toUpperCase() ? word[0].toUpperCase() + word.slice(1) : word);
  if (irregular[lower]) return head + keepCase(irregular[lower]);
  if (/(s|x|z|ch|sh)$/.test(lower)) return `${trimmed}es`;
  if (/[^aeiou]y$/.test(lower)) return `${head}${last.slice(0, -1)}ies`;
  return `${trimmed}s`;
}

/** What a kind group is called, as the caller words it (an i18n key per form). */
export type KindGroupName =
  | { form: 'kind'; kind: SubjectKind }
  | { form: 'species'; kind: SubjectKind; species: string }
  /** Every sure name in the group is this one, but not every photo has one: "White-throated Dippers · named on 38 of 102". */
  | { form: 'named'; kind: SubjectKind; species: string; named: number; count: number }
  | { form: 'kinds'; kind: SubjectKind; count: number };

/**
 * The name of one kind group from the sure species of its photos (one entry per photo, null when not sure): every photo
 * the same sure species → the species ("Puffins"); some photos named, all the same, the rest unnamed → the species with
 * how many carry it ("White-throated Dippers · named on 38 of 102", owner's decision 1 Dec 2026: the species model runs
 * on the best and the picks only, so a whole shoot is rarely named); two or more sure species → the kind with a count
 * ("Birds · 3 kinds"); otherwise the kind ("Birds"). A "may be" counts as unnamed and never names the group, and an
 * unnamed photo is never claimed: the count says so.
 */
export function kindGroupName(kind: SubjectKind, sureSpecies: readonly (string | null | undefined)[]): KindGroupName {
  if (!kindTakesSpecies(kind)) return { form: 'kind', kind };
  const names = new Set(sureSpecies.map((s) => s?.trim()).filter((s): s is string => Boolean(s)));
  const everyOne = sureSpecies.length > 0 && sureSpecies.every((s) => Boolean(s?.trim()));
  if (names.size === 1 && everyOne) return { form: 'species', kind, species: [...names][0] };
  if (names.size === 1) {
    const named = sureSpecies.filter((s) => Boolean(s?.trim())).length;
    return { form: 'named', kind, species: [...names][0], named, count: sureSpecies.length };
  }
  if (names.size > 1) return { form: 'kinds', kind, count: names.size };
  return { form: 'kind', kind };
}

/** Kinds present in a shoot with their counts, biggest first (ties in SUBJECT_KINDS order), for the chips. */
export function kindCounts(kinds: readonly (SubjectKind | null | undefined)[]): { kind: SubjectKind; count: number }[] {
  const counts = new Map<SubjectKind, number>();
  for (const kind of kinds) if (kind) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  return [...counts].map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => b.count - a.count || SUBJECT_KINDS.indexOf(a.kind) - SUBJECT_KINDS.indexOf(b.kind));
}

/** Words key for a kind's plural name in src/i18n/areas/v3/found.ts ('night-sky' → 'kindNightSky'). */
export const kindWordKey = (kind: SubjectKind): string =>
  `kind${kind.split('-').map((part) => part[0].toUpperCase() + part.slice(1)).join('')}`;

/** A subject that moves and can leave the frame: living, but not a plant or flower. */
export const isMovingKind = (kind: SubjectKind | null): boolean => kind !== null && LIVING.has(kind) && !BACKGROUND_KINDS.has(kind);
/** A still background kind (plant, flower, landscape, sky, building, scene): what is left when a moving subject leaves. */
export const isStillKind = (kind: SubjectKind | null): boolean => kind !== null && BACKGROUND_KINDS.has(kind);
