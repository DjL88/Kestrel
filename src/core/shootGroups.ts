/**
 * InFlight V3 "Places": Choose's "Group by: Parts of the day | Subjects | None" (owner decision, wireframe comments
 * 30 Nov 2026). Wedding example: Ceremony, Signing, Cake cutting.
 *
 *  - PARTS OF THE DAY are runs of photos in capture order, split where the person paused (a long gap) or where the light
 *    and colour changed and stayed changed (V3's scenes, src/core/cullGrouping.ts, joined into larger parts). Photos
 *    with no capture time keep their import order and never start a part on their own.
 *  - SUBJECTS first gathers photos by what they show, when the subject labels pack said so (src/core/subjectKinds.ts:
 *    "Birds", "Aircraft"; a bird group with one sure species is named after it). Photos with no label are then gathered
 *    by how their subject looks: the subject's mean colour, its shape (width over height) and how much of the frame it
 *    fills; those groups are labelled approximate. Photos with neither go to one "No subject found" group, never guessed
 *    into another.
 *  - NONE is one group of everything.
 *  - CAMERA and LENS gather photos by the camera body or lens the file names (exactly as written there). Photos whose
 *    file names none go to one "Camera not known" / "Lens not known" group, never guessed.
 *  - PLACE gathers photos by the town their GPS position is near (src/core/placeName.ts, worked out on the device),
 *    shown as "Near Rhayader, Powys". Photos with no GPS, or nowhere named nearby, go to one "Place not known" group.
 *
 * The person can rename, split and merge any group. Those edits are kept as a short list of operations keyed by photo
 * ids (`GroupEdit[]`), and replayed over the automatic grouping every time it is worked out again (more photos arrive,
 * a photo is re-measured), so a name or a split survives. Names appear in Share and Jobs.
 *
 * Deterministic and pure: no DOM, no model. Unit-tested in shootGroups.test.ts.
 */

import { kindGroupName, type KindGroupName, type SubjectKind } from './subjectKinds';

export type GroupBy = 'parts' | 'subjects' | 'none' | 'camera' | 'lens' | 'place';

export const GROUP_BYS: readonly GroupBy[] = ['parts', 'subjects', 'none', 'camera', 'lens', 'place'];
export const isGroupBy = (value: unknown): value is GroupBy => (GROUP_BYS as readonly unknown[]).includes(value);

export interface ShootPhoto {
  id: string;
  /** Import order; ties are broken by it. */
  order: number;
  /** Capture time, ms since epoch, when the file says. */
  takenAt?: number;
  /** Mean colour of the whole frame, OKLab (V3Measures.meanLab). */
  meanLab?: readonly [number, number, number] | null;
  /** V3's scene index (cullGrouping), when known. */
  scene?: number;
  /** The trusted subject's look, or null when there is no trusted subject. */
  subject?: { meanLab: readonly [number, number, number]; aspect: number; coverage: number } | null;
  /** What the photo shows (src/core/subjectKinds.ts), from the subject labels pack; absent or null = not known. */
  kind?: SubjectKind | null;
  /** The species, only when the species pack is sure of it (a "may be" never names a group). */
  sureSpecies?: string | null;
  /** The camera body the file names ("NIKON Z 9"), when it does. */
  camera?: string;
  /** The lens the file names, when it does. */
  lens?: string;
  /** Where it was taken near, from its GPS position (src/core/placeName.ts placeGroupKey: "Rhayader, Powys"), when known. */
  place?: string;
}

export interface ShootGroup {
  /** Stable while its first photo stays its first photo: `g:` + that photo's id. */
  id: string;
  /** The person's name for it, or null (the UI then says "Part 1", "Subject 2", "No subject found"). */
  name: string | null;
  /**
   * A name from the files themselves (the camera or lens they name, or the place their GPS position is near), shown when
   * the person has not named the group. A place group ('groupPlace') is shown as "Near {label}".
   */
  label?: string;
  /** i18n key of the default name and its number. */
  defaultKey: 'groupPart' | 'groupSubject' | 'groupNoSubject' | 'groupAll' | 'groupKind' | 'groupNoCamera' | 'groupNoLens' | 'groupPlace' | 'groupNoPlace';
  /** For a 'groupKind' group: what it shows, and how it is named (one species, several, or the kind). */
  kindName?: KindGroupName;
  index: number;
  photoIds: string[];
  /** Subject groups are always approximate. */
  approximate: boolean;
  /** The first and last capture time in the group, when known. */
  startAt: number | null;
  endAt: number | null;
}

export interface ShootGrouping { by: GroupBy; groups: ShootGroup[] }

/** An edit the person made, replayed over every regrouping. Groups are named by their first photo's id (the anchor). */
export type GroupEdit =
  | { op: 'rename'; by: GroupBy; anchor: string; name: string }
  | { op: 'split'; by: GroupBy; anchor: string; photoIds: string[] }
  | { op: 'merge'; by: GroupBy; anchor: string; into: string };

/** A pause of this long or more always starts a new part of the day. */
export const PART_GAP_MS = 20 * 60_000;
/** A change of light and colour starts a new part only after at least this pause. */
export const PART_CHANGE_GAP_MS = 3 * 60_000;
/** The OKLab distance between the frames before and after that counts as a change of light and colour. */
export const PART_COLOUR_DELTA = 0.1;
/** Frames on each side compared for a change (so one odd frame does not split). */
const CHANGE_WINDOW = 5;
/** Subject groups: how alike two subjects must be to share a group (a weighted distance, see subjectDistance). */
export const SUBJECT_JOIN_DISTANCE = 0.12;
export const MAX_NAME_LENGTH = 60;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const byTime = (a: ShootPhoto, b: ShootPhoto) => {
  const ta = finite(a.takenAt) ? a.takenAt : null, tb = finite(b.takenAt) ? b.takenAt : null;
  if (ta !== null && tb !== null && ta !== tb) return ta - tb;
  return a.order - b.order;
};

function labDistance(a: readonly number[] | null | undefined, b: readonly number[] | null | undefined): number | null {
  if (!a || !b || a.length < 3 || b.length < 3 || ![a[0], a[1], a[2], b[0], b[1], b[2]].every(finite)) return null;
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function meanLab(photos: readonly ShootPhoto[]): [number, number, number] | null {
  let l = 0, a = 0, b = 0, n = 0;
  for (const p of photos) {
    const lab = p.meanLab;
    if (!lab || ![lab[0], lab[1], lab[2]].every(finite)) continue;
    l += lab[0]; a += lab[1]; b += lab[2]; n += 1;
  }
  return n ? [l / n, a / n, b / n] : null;
}

const timeRange = (photos: readonly ShootPhoto[]) => {
  const times = photos.map((p) => p.takenAt).filter(finite);
  return { startAt: times.length ? Math.min(...times) : null, endAt: times.length ? Math.max(...times) : null };
};

/** Unique ids, first entry wins. */
function unique(photos: readonly ShootPhoto[]): ShootPhoto[] {
  const seen = new Set<string>();
  return photos.filter((p) => typeof p.id === 'string' && p.id && !seen.has(p.id) && (seen.add(p.id), true));
}

/** Parts of the day, in capture order. */
export function partsOfDay(photos: readonly ShootPhoto[]): string[][] {
  const sorted = unique(photos).sort(byTime);
  const parts: string[][] = [];
  let current: ShootPhoto[] = [];
  let lastAt: number | null = null;
  for (let i = 0; i < sorted.length; i += 1) {
    const photo = sorted[i];
    const at = finite(photo.takenAt) ? photo.takenAt : null;
    let split = false;
    if (current.length && at !== null && lastAt !== null) {
      const gap = at - lastAt;
      if (gap >= PART_GAP_MS) split = true;
      else if (gap >= PART_CHANGE_GAP_MS) {
        const before = meanLab(current.slice(-CHANGE_WINDOW));
        const after = meanLab(sorted.slice(i, i + CHANGE_WINDOW));
        const delta = labDistance(before, after);
        if (delta !== null && delta > PART_COLOUR_DELTA) split = true;
      }
    }
    if (split) { parts.push(current.map((p) => p.id)); current = []; }
    current.push(photo);
    if (at !== null) lastAt = at;
  }
  if (current.length) parts.push(current.map((p) => p.id));
  return parts;
}

/**
 * How unlike two subjects look, 0 = the same. Colour (OKLab distance) counts most; shape (log of the aspect ratio) and
 * size (log of the coverage) a little. A plain classical comparison: it never says what the subject is.
 */
export function subjectDistance(a: NonNullable<ShootPhoto['subject']>, b: NonNullable<ShootPhoto['subject']>): number {
  const colour = labDistance(a.meanLab, b.meanLab) ?? 1;
  const shape = finite(a.aspect) && finite(b.aspect) && a.aspect > 0 && b.aspect > 0 ? Math.abs(Math.log(a.aspect / b.aspect)) : 1;
  const size = finite(a.coverage) && finite(b.coverage) && a.coverage > 0 && b.coverage > 0 ? Math.abs(Math.log(a.coverage / b.coverage)) : 1;
  return colour + 0.04 * shape + 0.02 * size;
}

/** Subject groups, biggest first; photos with no trusted subject last, in one group. */
export function subjectGroups(photos: readonly ShootPhoto[]): { groups: string[][]; noSubject: string[] } {
  const sorted = unique(photos).sort(byTime);
  const clusters: { members: ShootPhoto[]; centre: NonNullable<ShootPhoto['subject']> }[] = [];
  const noSubject: string[] = [];
  for (const photo of sorted) {
    const look = photo.subject;
    if (!look || !look.meanLab || ![look.meanLab[0], look.meanLab[1], look.meanLab[2]].every(finite)) { noSubject.push(photo.id); continue; }
    let best: (typeof clusters)[number] | null = null, bestDistance = Infinity;
    for (const cluster of clusters) {
      const d = subjectDistance(look, cluster.centre);
      if (d < bestDistance) { best = cluster; bestDistance = d; }
    }
    if (best && bestDistance <= SUBJECT_JOIN_DISTANCE) {
      best.members.push(photo);
      const n = best.members.length;
      const lab = best.centre.meanLab;
      best.centre = {
        meanLab: [lab[0] + (look.meanLab[0] - lab[0]) / n, lab[1] + (look.meanLab[1] - lab[1]) / n, lab[2] + (look.meanLab[2] - lab[2]) / n],
        aspect: Math.exp(Math.log(best.centre.aspect) + (Math.log(look.aspect) - Math.log(best.centre.aspect)) / n),
        coverage: Math.exp(Math.log(best.centre.coverage) + (Math.log(look.coverage) - Math.log(best.centre.coverage)) / n),
      };
    } else {
      clusters.push({ members: [photo], centre: { meanLab: [...look.meanLab] as [number, number, number], aspect: look.aspect > 0 ? look.aspect : 1, coverage: look.coverage > 0 ? look.coverage : 0.01 } });
    }
  }
  const groups = clusters.map((c) => c.members.map((p) => p.id));
  // Biggest first; equal sizes by their first photo in capture order (the order they were made in).
  const firstIndex = new Map(groups.map((g, i) => [g, i]));
  groups.sort((a, b) => b.length - a.length || firstIndex.get(a)! - firstIndex.get(b)!);
  return { groups, noSubject };
}

/** The automatic grouping, before the person's edits. */
export function autoGrouping(photos: readonly ShootPhoto[], by: GroupBy): ShootGrouping {
  const list = unique(photos);
  const byId = new Map(list.map((p) => [p.id, p]));
  const make = (ids: string[], defaultKey: ShootGroup['defaultKey'], index: number, approximate: boolean): ShootGroup => ({
    id: `g:${ids[0]}`, name: null, defaultKey, index, photoIds: ids, approximate, ...timeRange(ids.map((id) => byId.get(id)!)),
  });
  if (by === 'none') {
    const ids = list.slice().sort(byTime).map((p) => p.id);
    return { by, groups: ids.length ? [make(ids, 'groupAll', 1, false)] : [] };
  }
  if (by === 'parts') return { by, groups: partsOfDay(list).map((ids, i) => make(ids, 'groupPart', i + 1, false)) };
  if (by === 'camera' || by === 'lens' || by === 'place') {
    const named = new Map<string, string[]>();
    const unknown: string[] = [];
    for (const photo of list.slice().sort(byTime)) {
      const value = (by === 'camera' ? photo.camera : by === 'lens' ? photo.lens : photo.place)?.replace(/\s+/g, ' ').trim();
      if (!value) { unknown.push(photo.id); continue; }
      const ids = named.get(value);
      if (ids) ids.push(photo.id); else named.set(value, [photo.id]);
    }
    // Most photos first, then by name, so the order never jumps between loads.
    const out = [...named.entries()]
      .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
      .map(([value, ids], i): ShootGroup => ({ ...make(ids, by === 'place' ? 'groupPlace' : 'groupAll', i + 1, false), label: value }));
    if (unknown.length) out.push(make(unknown, by === 'camera' ? 'groupNoCamera' : by === 'lens' ? 'groupNoLens' : 'groupNoPlace', 1, false));
    return { by, groups: out };
  }
  // What the photos show first (labelled kinds, biggest first), then the look-alike groups of the rest.
  const byKind = new Map<SubjectKind, ShootPhoto[]>();
  const unlabelled: ShootPhoto[] = [];
  for (const photo of list.slice().sort(byTime)) {
    if (photo.kind) { const members = byKind.get(photo.kind) ?? []; members.push(photo); byKind.set(photo.kind, members); } else unlabelled.push(photo);
  }
  const kinds = [...byKind].sort((a, b) => b[1].length - a[1].length);
  const out: ShootGroup[] = kinds.map(([kind, members], i) => ({
    ...make(members.map((p) => p.id), 'groupKind', i + 1, false), kindName: kindGroupName(kind, members.map((p) => p.sureSpecies)),
  }));
  const { groups, noSubject } = subjectGroups(unlabelled);
  out.push(...groups.map((ids, i) => make(ids, 'groupSubject', i + 1, true)));
  if (noSubject.length) out.push(make(noSubject, 'groupNoSubject', 1, false));
  return { by, groups: out };
}

// ------------------------------------------------------------------ the person's edits

const cleanName = (name: string) => name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH);

const anchorOf = (group: ShootGroup) => group.photoIds[0];

function findByAnchor(groups: ShootGroup[], anchor: string): number {
  return groups.findIndex((g) => g.photoIds.includes(anchor));
}

/** Apply the person's edits, in order, over a grouping. An edit whose photos are gone is skipped, never guessed. */
export function applyGroupEdits(grouping: ShootGrouping, edits: readonly GroupEdit[], photos: readonly ShootPhoto[]): ShootGrouping {
  const byId = new Map(unique(photos).map((p) => [p.id, p]));
  let groups = grouping.groups.map((g) => ({ ...g, photoIds: [...g.photoIds] }));
  for (const edit of edits) {
    if (!edit || edit.by !== grouping.by) continue;
    const at = findByAnchor(groups, edit.anchor);
    if (at < 0) continue;
    if (edit.op === 'rename') {
      const name = cleanName(edit.name);
      groups[at] = { ...groups[at], name: name || null };
    } else if (edit.op === 'split') {
      const moving = new Set(edit.photoIds.filter((id) => groups[at].photoIds.includes(id)));
      if (!moving.size || moving.size === groups[at].photoIds.length) continue;
      const stay = groups[at].photoIds.filter((id) => !moving.has(id));
      const go = groups[at].photoIds.filter((id) => moving.has(id));
      const remake = (ids: string[], base: ShootGroup, name: string | null): ShootGroup => ({
        ...base, id: `g:${ids[0]}`, name, photoIds: ids, ...timeRange(ids.map((id) => byId.get(id)).filter((p): p is ShootPhoto => !!p)),
      });
      groups.splice(at, 1, remake(stay, groups[at], groups[at].name), remake(go, groups[at], null));
    } else if (edit.op === 'merge') {
      const into = findByAnchor(groups, edit.into);
      if (into < 0 || into === at) continue;
      const target = groups[into], source = groups[at];
      const ids = [...target.photoIds, ...source.photoIds];
      const photosIn = ids.map((id) => byId.get(id)).filter((p): p is ShootPhoto => !!p);
      const ordered = grouping.by === 'parts' ? photosIn.sort(byTime).map((p) => p.id) : ids;
      const merged: ShootGroup = {
        ...target, id: `g:${ordered[0]}`, name: target.name ?? source.name, photoIds: ordered,
        approximate: target.approximate || source.approximate, ...timeRange(photosIn),
      };
      groups[into] = merged;
      groups = groups.filter((_, i) => i !== at);
    }
  }
  // Parts stay in time order; default numbers follow the final order of each kind.
  if (grouping.by === 'parts') groups.sort((a, b) => (a.startAt ?? Infinity) - (b.startAt ?? Infinity));
  const counters = new Map<string, number>();
  groups = groups.map((g) => {
    const n = (counters.get(g.defaultKey) ?? 0) + 1;
    counters.set(g.defaultKey, n);
    return { ...g, index: n };
  });
  return { by: grouping.by, groups };
}

/** The grouping the person sees: automatic, then their edits. */
export function shootGrouping(photos: readonly ShootPhoto[], by: GroupBy, edits: readonly GroupEdit[] = []): ShootGrouping {
  return applyGroupEdits(autoGrouping(photos, by), edits, photos);
}

/** Edits to record (the caller appends one and keeps the list with the session). */
export const renameEdit = (grouping: ShootGrouping, groupId: string, name: string): GroupEdit | null => {
  const group = grouping.groups.find((g) => g.id === groupId);
  return group ? { op: 'rename', by: grouping.by, anchor: anchorOf(group), name: cleanName(name) } : null;
};

/** Split a part of the day at a photo: that photo and every later one in the part start a new part. */
export function splitAtEdit(grouping: ShootGrouping, groupId: string, photoId: string): GroupEdit | null {
  const group = grouping.groups.find((g) => g.id === groupId);
  const at = group ? group.photoIds.indexOf(photoId) : -1;
  if (!group || at <= 0) return null;
  return { op: 'split', by: grouping.by, anchor: anchorOf(group), photoIds: group.photoIds.slice(at) };
}

/** Split the chosen photos out of a group into a new one (any grouping). */
export function splitOffEdit(grouping: ShootGrouping, groupId: string, photoIds: readonly string[]): GroupEdit | null {
  const group = grouping.groups.find((g) => g.id === groupId);
  if (!group) return null;
  const moving = photoIds.filter((id) => group.photoIds.includes(id));
  if (!moving.length || moving.length === group.photoIds.length) return null;
  return { op: 'split', by: grouping.by, anchor: anchorOf(group), photoIds: moving };
}

/** Merge one group into another (the other keeps its name, or takes this one's if it has none). */
export function mergeEdit(grouping: ShootGrouping, groupId: string, intoId: string): GroupEdit | null {
  const group = grouping.groups.find((g) => g.id === groupId), into = grouping.groups.find((g) => g.id === intoId);
  if (!group || !into || group === into) return null;
  return { op: 'merge', by: grouping.by, anchor: anchorOf(group), into: anchorOf(into) };
}

/** Saved edits, read back safely: anything malformed is dropped. */
export function readGroupEdits(value: unknown): GroupEdit[] {
  if (!Array.isArray(value)) return [];
  const isBy = isGroupBy;
  const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 512;
  return value.flatMap((raw): GroupEdit[] => {
    if (!raw || typeof raw !== 'object') return [];
    const e = raw as Record<string, unknown>;
    if (!isBy(e.by) || !isId(e.anchor)) return [];
    if (e.op === 'rename' && typeof e.name === 'string') return [{ op: 'rename', by: e.by, anchor: e.anchor, name: cleanName(e.name) }];
    if (e.op === 'split' && Array.isArray(e.photoIds) && e.photoIds.every(isId)) return [{ op: 'split', by: e.by, anchor: e.anchor, photoIds: [...e.photoIds] as string[] }];
    if (e.op === 'merge' && isId(e.into)) return [{ op: 'merge', by: e.by, anchor: e.anchor, into: e.into }];
    return [];
  }).slice(-500);
}

/** The name to show: the person's, or the default ("Part 2"), filled from British English drafts or the caller's words. */
export function groupLabel(group: ShootGroup, words: Readonly<Record<string, string>> = SHOOT_GROUP_WORDS_EN): string {
  if (group.name) return group.name;
  if (group.defaultKey === 'groupPlace' && group.label) return (words.groupPlace ?? 'Near {where}').replace('{where}', group.label);
  if (group.label) return group.label;
  if (group.defaultKey === 'groupKind' && group.kindName) {
    const name = group.kindName;
    if (name.form === 'species') return name.species;
    // Partly named: never the bare name, which would claim the unnamed photos too.
    if (name.form === 'named') return (words.chGroupNamedOf ?? '{species} · named on {named} of {count}').replace('{species}', name.species).replace('{named}', String(name.named)).replace('{count}', String(name.count));
    return name.kind;
  }
  const template = words[group.defaultKey] ?? group.defaultKey;
  return template.replace('{n}', String(group.index));
}

/** British English drafts, for the integrator to add to src/i18n/areas/v3 (choose.ts). */
export const SHOOT_GROUP_WORDS_EN: Readonly<Record<string, string>> = {
  groupBy: 'Group by',
  groupByParts: 'Parts of the day',
  groupByPartsHint: 'Found from pauses and changes of light and colour',
  groupBySubjects: 'Subjects',
  groupBySubjectsHint: 'Photos whose subject looks alike in colour and shape. Approximate: nothing is recognised.',
  groupByNone: 'None',
  groupPart: 'Part {n}',
  groupSubject: 'Subject {n} (approximate)',
  groupNoSubject: 'No subject found',
  groupAll: 'All photos',
  groupNoCamera: 'Camera not known',
  groupNoLens: 'Lens not known',
  groupPlace: 'Near {where}',
  groupNoPlace: 'Place not known',
  groupRename: 'Rename',
  groupSplit: 'Split here',
  groupMerge: 'Merge with…',
};
