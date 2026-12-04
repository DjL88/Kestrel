/**
 * XMP sidecars in V3 (V2's File › XMP, made simpler): `.xmp` files that come in with the photos (Add a folder, a drop,
 * or chosen with the photos) are read, and their stars and picks are brought in where the person has not chosen yet;
 * "Save XMP" writes the open shoot's stars and picks as `.xmp` files named like the photos, for Lightroom and other apps.
 *
 * Reused from V2: the packet writer (core `sidecarXmpPacket`, the one V2 and every export use), the reader with its
 * safety checks (core `readPhotoSidecar`: no DOCTYPE or entities, 1 MB at most), V2's name rules (core `safeExportName`,
 * no reserved Windows names) and its store-only ZIP (fflate). V2's rule that a sidecar is matched by its name alone, so
 * a name that fits more than one photo is never guessed, is kept.
 *
 * Never reads or writes an original, never rejects for the person (a reject in another app is left for them to decide,
 * as V3 treats the reject mark inside a file), and never replaces a choice the person has made.
 */
import { zipSync } from 'fflate';
import { safeExportName } from '../../core/exportPlace';
import { readPhotoSidecar, type ImportedPhotoSidecar } from '../../core/photoSidecar';
import { keywordsForXmp } from '../../core/keywordsCollections';
import { sidecarXmpPacket } from '../../core/tiffExportMetadata';
import type { PhotoFrame } from '../../core/types';
import type { V3Photo } from '../contract';
import { kindFromName } from '../engine/helpers';

export const isSidecarName = (name: string): boolean => /\.xmp$/i.test(name);

/** The `.xmp` files out of what was added; the rest are the photos, in their order. */
export function splitSidecars<F extends { name: string }>(files: readonly F[]): { photos: F[]; sidecars: F[] } {
  const photos: F[] = [];
  const sidecars: F[] = [];
  for (const file of files) (isSidecarName(file.name) ? sidecars : photos).push(file);
  return { photos, sidecars };
}

/** A name's stem as the disk compares it: no extension, NFC, any case. */
export const stemOf = (name: string): string => name.replace(/\.[^.]+$/, '').normalize('NFC').toLowerCase();

/**
 * The photo name a sidecar `<stem>.xmp` speaks for, among the names that are (or are about to be) open. A RAW with its
 * camera JPEG is one shot: the RAW's name (the engine passes a decision to its JPEG). Anything else with that stem
 * more than once (two folders, two RAWs) is 'ambiguous' and never guessed; nothing with it is null.
 */
export function sidecarTarget(stem: string, names: readonly string[]): string | 'ambiguous' | null {
  const same = [...new Set(names)].filter((name) => stemOf(name) === stem);
  if (same.length === 0) return null;
  if (same.length === 1) return same[0];
  const raws = same.filter((name) => kindFromName(name) === 'raw');
  const jpegs = same.filter((name) => kindFromName(name) === 'jpeg');
  return same.length === 2 && raws.length === 1 && jpegs.length === 1 ? raws[0] : 'ambiguous';
}

/** What one sidecar says that V3 can use. */
export interface SidecarWords { rating?: number; decision?: ImportedPhotoSidecar['decision'] }

/** Read one `.xmp` with V2's checked reader; null when it is not a sidecar V3 can use. */
export async function readSidecar(file: File, parse: typeof readPhotoSidecar = readPhotoSidecar): Promise<SidecarWords | null> {
  try {
    // The reader matches the sidecar's name to the photo's; here the name is the match, so it is its own.
    const words = await parse(file, { filename: file.name } as PhotoFrame);
    return { ...(words.rating !== undefined ? { rating: words.rating } : {}), ...(words.decision ? { decision: words.decision } : {}) };
  } catch {
    return null;
  }
}

export type SidecarPhoto = Pick<V3Photo, 'id' | 'name' | 'stage' | 'decision' | 'rating' | 'keywords'> & { copyOf?: string | null; restored?: boolean };

/** What to do with one sidecar now: wait for its photo, use it, or leave it (said once at the end). */
export type SidecarStep =
  | { kind: 'wait' }
  | { kind: 'skip' }
  | { kind: 'apply'; id: string; rating: number | null; keep: boolean; rejectLeft: boolean };

/**
 * One waiting sidecar against the photos now. Its photo must be read and its choices kept from an earlier session must
 * be back (the engine's `restored`, which is separate from the read: a cold store can answer after the measure), so the
 * person's own choices win; `finished` says nothing more is being added, so a photo that never came is given up on.
 * Stars come in only where the photo has none, a pick only where nothing is decided; a reject is never applied.
 */
export function sidecarStep(target: string, words: SidecarWords, photos: readonly SidecarPhoto[], finished: boolean): SidecarStep {
  const matches = photos.filter((photo) => !photo.copyOf && photo.name === target);
  if (matches.length > 1) return { kind: 'skip' };
  const photo = matches[0];
  if (!photo) return finished ? { kind: 'skip' } : { kind: 'wait' };
  if (photo.stage === 'arriving') return { kind: 'wait' };
  if (photo.stage === 'unreadable') return { kind: 'skip' };
  if (photo.restored === false) return { kind: 'wait' };
  const rating = words.rating !== undefined && words.rating > 0 && photo.rating === 0 ? words.rating : null;
  const keep = words.decision === 'keep' && photo.decision === null;
  const rejectLeft = words.decision === 'reject' && photo.decision === null;
  return { kind: 'apply', id: photo.id, rating, keep, rejectLeft };
}

const RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

/**
 * The sidecars to save for the open shoot: one per shot with stars or a decision (a RAW's camera JPEG shares the RAW's
 * sidecar), named `<photo stem>.xmp`. A name another photo also has (two folders) is not saved, and counted: a sidecar
 * is matched by name alone, so it would speak for the wrong photo.
 */
export function sidecarsToSave(photos: readonly SidecarPhoto[]): { files: { name: string; bytes: Uint8Array }[]; sameName: number } {
  const live = photos.filter((photo) => !photo.copyOf && photo.stage !== 'unreadable');
  const byStem = new Map<string, SidecarPhoto[]>();
  for (const photo of live) byStem.set(stemOf(photo.name), [...(byStem.get(stemOf(photo.name)) ?? []), photo]);
  const files: { name: string; bytes: Uint8Array }[] = [];
  let sameName = 0;
  for (const [stem, group] of byStem) {
    const target = sidecarTarget(stem, group.map((photo) => photo.name));
    const said = (photo: SidecarPhoto) => photo.rating > 0 || photo.decision !== null || Boolean(photo.keywords?.length);
    if (target === null) continue;
    if (target === 'ambiguous') { sameName += group.filter(said).length; continue; }
    const named = group.filter((one) => one.name === target);
    if (named.length > 1) { sameName += group.filter(said).length; continue; }
    const photo = named[0];
    if (!said(photo)) continue;
    const name = `${photo.name.replace(/\.[^.]+$/, '')}.xmp`;
    if (safeExportName(name) !== name || RESERVED.test(name)) { sameName += 1; continue; }
    const pick = photo.decision === 'keep' ? 1 : photo.decision === 'reject' ? -1 : 0;
    files.push({ name, bytes: sidecarXmpPacket(photo.rating, pick, keywordsForXmp(photo.keywords)) });
  }
  return { files, sameName };
}

/** One `.xmp`, or a store-only ZIP of them (V2's), named after the shoot. Null when there is nothing to save. */
export function sidecarDownload(files: readonly { name: string; bytes: Uint8Array }[], shootName: string): { blob: Blob; name: string } | null {
  if (!files.length) return null;
  if (files.length === 1) return { name: files[0].name, blob: new Blob([new Uint8Array(files[0].bytes)], { type: 'application/rdf+xml' }) };
  const entries: Record<string, Uint8Array> = Object.create(null);
  for (const file of files) entries[file.name] = file.bytes;
  const stem = safeExportName(`${shootName.trim() || 'InFlight'} XMP.zip`);
  return { name: stem, blob: new Blob([new Uint8Array(zipSync(entries, { level: 0 }))], { type: 'application/zip' }) };
}
