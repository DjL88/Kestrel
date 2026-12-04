/**
 * Choose's "Group by: Parts of the day | Subjects | None" (and Camera, Lens, Place in the ⋯ menu) on V3 photos, over the pure grouping in
 * src/core/shootGroups.ts. This file adapts V3 photos to it, keeps the person's renames, splits and merges, and works out
 * each subject's look (colour, shape, size) from the grid preview with the classical subject finder. With the subject
 * labels pack, photos are first grouped by what they show (src/core/subjectKinds.ts: "Birds", "Aircraft", a species when
 * every sure one agrees); look-alike groups of the rest stay labelled approximate. Pure except the small storage helpers (try/catch, a
 * window that cannot store still works).
 */
import type { SubjectFound } from '../../core/classicalSubject';
import { toOklab } from '../../core/colourCheck';
import {
  isGroupBy, readGroupEdits, shootGrouping, type GroupBy, type GroupEdit, type ShootGroup, type ShootGrouping, type ShootPhoto,
} from '../../core/shootGroups';
import type { V3Photo } from '../contract';
import { isSubjectKind, kindGroupName, settledKinds, kindWordKey, type SubjectKind } from '../../core/subjectKinds';
import { modelSubjectName, sureSubjectName } from '../../core/subjectName';
import { sortPhotos, type ChooseSort } from './filters';
import { placeGroupKey } from '../../core/placeName';

export type SubjectLook = NonNullable<ShootPhoto['subject']>;

/** A photo's place in the shoot (its import order), for sorting and ties. */
export type OrderOf = (photo: V3Photo) => number;

/** The camera body and lens a photo's file names: make and model joined (the make left out when the model repeats it). */
export function cameraOf(photo: Pick<V3Photo, 'exif'>): { camera?: string; lens?: string } {
  const make = photo.exif.make?.trim() ?? '', model = photo.exif.model?.trim() ?? '', lens = photo.exif.lens?.trim() ?? '';
  const camera = model && make && !model.toLowerCase().startsWith(make.toLowerCase().split(/\s+/)[0]) ? `${make} ${model}` : (model || make);
  return { ...(camera ? { camera } : {}), ...(lens ? { lens } : {}) };
}

/** V3 photos as the grouping sees them. A photo whose subject look is not known has none (never guessed). */
export function shootPhotos(photos: readonly V3Photo[], looks: ReadonlyMap<string, SubjectLook | null>): ShootPhoto[] {
  const kinds = shootKinds(photos);
  return photos.map((photo, order) => ({
    id: photo.id,
    order,
    ...(typeof photo.exif.takenAt === 'number' && Number.isFinite(photo.exif.takenAt) ? { takenAt: photo.exif.takenAt } : {}),
    meanLab: photo.measures?.meanLab ?? null,
    scene: photo.scene,
    subject: looks.get(photo.id) ?? null,
    ...subjectOf(photo, kinds.get(photo.id)),
    ...cameraOf(photo),
    ...placeOf(photo),
  }));
}

/** Where a photo was taken near, as Group by Place gathers it (src/core/placeName.ts); nothing when not known. */
export function placeOf(photo: Pick<V3Photo, 'place'>): { place?: string } {
  const key = placeGroupKey(photo.place);
  return key ? { place: key } : {};
}

/**
 * Every photo's kind settled across its burst or look-alike run (src/core/subjectKinds.ts settledKinds): a lone insect
 * reading in a run of birds is a bird.
 */
export function shootKinds(photos: readonly Pick<V3Photo, 'id' | 'groupId' | 'found' | 'subjectName'>[]): Map<string, SubjectKind | null> {
  return settledKinds(photos.map((photo) => ({ id: photo.id, groupId: photo.groupId, kind: subjectOf(photo).kind ?? null })));
}

/**
 * A photo's kind and sure name (src/core/subjectKinds.ts, src/core/subjectName.ts); nothing when not known. The
 * person's own name counts as sure; an unsure suggestion never names a group, so unsure photos stay marked.
 */
export function subjectOf(photo: Pick<V3Photo, 'found' | 'subjectName'>, settled?: SubjectKind | null): { kind: ShootPhoto['kind']; sureSpecies: string | null } {
  const stored = isSubjectKind(photo.found?.kind) ? photo.found!.kind as SubjectKind : null;
  // A stored landscape (read before 4 Dec 2026) is a Scene, as kindOfLabels now says.
  const kind = (settled !== undefined ? settled : stored === 'landscape' ? 'scene' : stored) as ShootPhoto['kind'];
  const name = photo.subjectName !== undefined ? photo.subjectName : modelSubjectName(photo.found?.species ?? null, kind ?? null);
  return { kind, sureSpecies: sureSubjectName(name) };
}

/** The grouping the person sees: automatic, then their own edits replayed. */
export function chooseGrouping(photos: readonly V3Photo[], by: GroupBy, edits: readonly GroupEdit[], looks: ReadonlyMap<string, SubjectLook | null>): ShootGrouping {
  return shootGrouping(shootPhotos(photos, looks), by, edits);
}

export interface ChooseSection {
  group: ShootGroup;
  /** The photos of this group the filter shows, in the chosen order. */
  photos: V3Photo[];
}

/** The shown photos, split into their groups (in the grouping's order), each group sorted. Empty groups are left out. */
export function chooseSections(shown: readonly V3Photo[], grouping: ShootGrouping, sort: ChooseSort, order: OrderOf): ChooseSection[] {
  const at = new Map<string, number>();
  grouping.groups.forEach((group, index) => { for (const id of group.photoIds) at.set(id, index); });
  const buckets: V3Photo[][] = grouping.groups.map(() => []);
  const loose: V3Photo[] = [];
  for (const photo of shown) {
    const index = at.get(photo.id);
    if (index === undefined) loose.push(photo); else buckets[index].push(photo);
  }
  const sections = grouping.groups
    .map((group, index) => ({ group, photos: sortPhotos(buckets[index], sort, order) }))
    .filter((section) => section.photos.length > 0);
  // A photo the grouping does not know yet (it arrived a moment ago) is never hidden: it goes with the last group.
  if (loose.length) {
    if (sections.length) sections[sections.length - 1].photos.push(...sortPhotos(loose, sort, order));
    else sections.push({ group: { id: 'g:loose', name: null, defaultKey: 'groupAll', index: 1, photoIds: loose.map((p) => p.id), approximate: false, startAt: null, endAt: null }, photos: sortPhotos(loose, sort, order) });
  }
  return sections;
}

/** Counts for a group's header: all its photos (not only the filtered ones), and how many are measured Best. */
export function groupStats(group: ShootGroup, byId: ReadonlyMap<string, V3Photo>): { count: number; best: number } {
  let best = 0;
  for (const id of group.photoIds) if (byId.get(id)?.tier === 'best') best += 1;
  return { count: group.photoIds.length, best };
}

/**
 * A subject's look from the classical finder's result on the grid preview: the mean OKLab colour of the pixels that are
 * clearly subject (weight above a half), its shape (width over height in pixels) and how much of the frame it fills.
 * Low confidence or nothing found gives null: the photo goes to "No subject found", never guessed into a group.
 */
export function subjectLook(found: SubjectFound | null, rgba: Uint8ClampedArray, width: number, height: number): SubjectLook | null {
  if (!found || found.confidence === 'low' || !(width > 0 && height > 0)) return null;
  const { weights, box } = found;
  if (weights.length < width * height || !(box.w > 0 && box.h > 0)) return null;
  let l = 0, a = 0, b = 0, n = 0;
  for (let i = 0; i < width * height; i += 1) {
    if (weights[i] <= 0.5) continue;
    const [L, A, B] = toOklab(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
    l += L; a += A; b += B; n += 1;
  }
  if (n === 0) return null;
  return { meanLab: [l / n, a / n, b / n], aspect: (box.w * width) / (box.h * height), coverage: found.coverage };
}

// ------------------------------------------------------------------ remembered in this browser

// Version 2: edits are stored by each photo's file (name, size, capture time), never by the engine's photo id, which
// starts again at p1 on every page load and would put an old rename or split on the wrong photos.
const EDITS_KEY = 'inflight.v3.choose.groupEdits.v2';

/** A photo's lasting key: the same file gives the same key after a reload or in a later shoot. */
export function photoKey(photo: Pick<V3Photo, 'name' | 'size' | 'exif'>): string {
  return `${photo.name}|${photo.size}|${photo.exif?.takenAt ?? ''}`;
}

/** Edits by photo id → the same edits by lasting key (for storing). Edits that name an unknown photo are dropped. */
export function editsToKeys(edits: readonly GroupEdit[], photos: readonly V3Photo[]): GroupEdit[] {
  const keyOf = new Map(photos.map((p) => [p.id, photoKey(p)]));
  return mapEdits(edits, (id) => keyOf.get(id) ?? null);
}

/** Stored edits by lasting key → edits by the photo ids of this session. Edits whose photos are not here are left out. */
export function editsFromKeys(stored: readonly GroupEdit[], photos: readonly V3Photo[]): GroupEdit[] {
  const idOf = new Map<string, string>();
  for (const p of photos) if (!idOf.has(photoKey(p))) idOf.set(photoKey(p), p.id);
  return mapEdits(stored, (key) => idOf.get(key) ?? null);
}

function mapEdits(edits: readonly GroupEdit[], map: (value: string) => string | null): GroupEdit[] {
  return edits.flatMap((edit): GroupEdit[] => {
    const anchor = map(edit.anchor);
    if (!anchor) return [];
    if (edit.op === 'rename') return [{ ...edit, anchor }];
    if (edit.op === 'merge') { const into = map(edit.into); return into ? [{ ...edit, anchor, into }] : []; }
    const photoIds = edit.photoIds.map(map).filter((id): id is string => id !== null);
    return photoIds.length ? [{ ...edit, anchor, photoIds }] : [];
  });
}
const BY_KEY = 'inflight.v3.choose.groupBy';

/** The stored edits, by lasting key (editsFromKeys turns them into this session's ids). */
export function loadGroupEdits(): GroupEdit[] {
  try { return readGroupEdits(JSON.parse(localStorage.getItem(EDITS_KEY) ?? '[]')); } catch { return []; }
}

export function saveGroupEdits(edits: readonly GroupEdit[]): void {
  try { localStorage.setItem(EDITS_KEY, JSON.stringify(edits.slice(-500))); } catch { /* kept for this window only */ }
}

export function loadGroupBy(): GroupBy {
  try {
    const value = localStorage.getItem(BY_KEY);
    return isGroupBy(value) ? value : 'parts';
  } catch { return 'parts'; }
}

export function saveGroupBy(by: GroupBy): void {
  try { localStorage.setItem(BY_KEY, by); } catch { /* kept for this window only */ }
}

/**
 * The name of the group a photo is in, for Share and Jobs (owner: names appear there). Uses the saved edits and the
 * grouping the person last chose; null when it is the whole shoot or unknown.
 */
export function groupNameFor(photos: readonly V3Photo[], photoId: string, words: Readonly<Record<string, string>>): string | null {
  const by = loadGroupBy();
  if (by === 'none') return null;
  const grouping = chooseGrouping(photos, by, editsFromKeys(loadGroupEdits(), photos), new Map());
  const group = grouping.groups.find((g) => g.photoIds.includes(photoId));
  return group ? groupName(group, words) : null;
}

/** The name to show: the person's own, else "Part 2", "Subject 1 (approximate)", "No subject found". */
export function groupName(group: ShootGroup, words: Readonly<Record<string, string>>, pluralSpecies: (name: string) => string = (n) => n): string {
  if (group.name) return group.name;
  if (group.defaultKey === 'groupPlace' && group.label) return (words.groupPlace ?? 'Near {where}').replace('{where}', group.label);
  if (group.label) return group.label;
  if (group.defaultKey === 'groupKind' && group.kindName) {
    const name = group.kindName;
    if (name.form === 'species') return pluralSpecies(name.species);
    if (name.form === 'named') {
      return (words.chGroupNamedOf ?? '{species} · named on {named} of {count}')
        .replace('{species}', pluralSpecies(name.species)).replace('{named}', String(name.named)).replace('{count}', String(name.count));
    }
    const kind = words[kindWordKey(name.kind)] ?? name.kind;
    return name.form === 'kinds' ? (words.chGroupKinds ?? '{kind} · {count}').replace('{kind}', kind).replace('{count}', String(name.count)) : kind;
  }
  return (words[group.defaultKey] ?? group.defaultKey).replace('{n}', String(group.index));
}

/**
 * A Subjects chip's words: the kind ("Birds") and its photo count, or, when the kind's named photos all agree, the
 * species as its group says it ("White-throated Dippers · named on 38 of 102", which carries its own count, so no second
 * one). The same rule as the groups (kindGroupName): a "may be" never names it, two sure species keep the kind.
 */
export function subjectChipWords(kind: SubjectKind, photos: readonly Pick<V3Photo, 'id' | 'groupId' | 'found' | 'subjectName'>[], words: Readonly<Record<string, string>>,
  pluralSpecies: (name: string) => string = (n) => n, kinds: ReadonlyMap<string, SubjectKind | null> = shootKinds(photos)): { label: string; count: number | null } {
  const mine = photos.map((photo) => subjectOf(photo, kinds.get(photo.id))).filter((photo) => photo.kind === kind);
  const name = kindGroupName(kind, mine.map((photo) => photo.sureSpecies));
  const group = { id: `chip:${kind}`, photoIds: [], defaultKey: 'groupKind', index: 1, kindName: name } as unknown as ShootGroup;
  if (name.form === 'named') return { label: groupName(group, words, pluralSpecies), count: null };
  if (name.form === 'species') return { label: groupName(group, words, pluralSpecies), count: mine.length };
  return { label: words[kindWordKey(kind)] ?? kind, count: mine.length };
}
