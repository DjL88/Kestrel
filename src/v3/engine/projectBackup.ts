/** Portable recipes, not a copy of the original files, cache, paths or account. */
import { validWhiteBalance } from '../../core/asShotWhite';
import { validCalibration } from '../../core/calibration';
import { validCaptureSharpen } from '../../core/captureSharpen';
import { validGrade, validChannelCurves } from '../../core/colourGrade';
import { validCurve, validMixer } from '../../core/curveMixer';
import { validDenoiseZones } from '../../core/denoiseZones';
import { cleanLutRef } from '../../core/cubeLut';
import { validGrain, validVignette } from '../../core/finishing';
import { validGlow } from '../../core/glow';
import { validZoomBurst } from '../../core/zoomBurstEdit';
import { validDefringe, validLateralCa } from '../../core/fringe';
import { validHeal } from '../../core/heal';
import { validLens } from '../../core/lensCorrection';
import { validMasks } from '../../core/maskTypes';
import { validTrueDetailAi } from '../../core/trueDetailAi';
import { Sha256Stream } from '../../core/sha256';
import { sanitisePersisted, type PersistedPhoto } from './helpers';
import { indexedDbBackend } from './persistence';

const FORMAT = 'inflight-project';
export const BACKUP_EXT = '.inflight.json';
export const BACKUP_LIMIT = 64 * 1024 * 1024;
export const BACKUP_PHOTO_LIMIT = 5000;
const DIGEST = /^[a-f0-9]{64}$/;
const SCOPED = /^restore-[a-f0-9-]{36}$/;

export interface BackupPhoto {
  name: string;
  size: number;
  sha256: string;
  edit: PersistedPhoto;
  copies: { number: number; edit: PersistedPhoto }[];
}
export interface ProjectBackup { format: typeof FORMAT; version: 1; title: string; photos: BackupPhoto[] }

export const restoredProjectId = (id: string | null | undefined): string | null => id && SCOPED.test(id) ? id : null;
export const restoredPhotoKey = (project: string, key: string): string => JSON.stringify(['restore', project, key]);
const backupKey = (photo: Pick<BackupPhoto, 'name' | 'size' | 'sha256'>): string => JSON.stringify([photo.name, photo.size, photo.sha256]);
export const restoredMatchKey = (project: string, photo: BackupPhoto): string => restoredPhotoKey(project, backupKey(photo));

export async function fingerprint(file: Blob, signal?: AbortSignal): Promise<string> {
  const hash = new Sha256Stream();
  const block = 1024 * 1024;
  for (let offset = 0; offset < file.size; offset += block) {
    signal?.throwIfAborted();
    hash.update(new Uint8Array(await file.slice(offset, offset + block).arrayBuffer()));
  }
  signal?.throwIfAborted();
  return hash.digest();
}

/** Only start reading bytes when a backup has a likely candidate. Whole-file proof decides; dates and paths do not. */
export async function matchBackup(backup: ProjectBackup, file: Pick<File, 'name' | 'size'>, read: () => Promise<Blob>, signal?: AbortSignal): Promise<BackupPhoto | null> {
  const candidates = backup.photos.filter((photo) => photo.name === file.name && photo.size === file.size);
  if (!candidates.length) return null;
  const original = await read();
  if (original.size !== file.size) return null;
  const digest = await fingerprint(original, signal);
  return candidates.find((photo) => photo.sha256 === digest) ?? null;
}

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const refuse = (): never => { throw new Error('Invalid InFlight backup'); };
const safeName = (name: unknown): name is string => typeof name === 'string' && name.length > 0 && name.length <= 255 && !/[/\\\u0000-\u001f]/.test(name);

const sliders = new Set([
  'exposure', 'warmth', 'colour', 'tint', 'rolloff', 'brightness', 'contrast', 'highlights', 'shadows',
  'whites', 'blacks', 'vibrance', 'texture', 'clarity', 'sharpen', 'deblur', 'denoise', 'denoiseLuminance',
  'denoiseOwn', 'recoveryEv', 'dehaze',
]);
const recipeChecks = new Map<string, (v: unknown) => boolean>(Object.entries({
  whiteBalance: validWhiteBalance, calibration: validCalibration, captureSharpen: validCaptureSharpen,
  grade: validGrade, channelCurves: validChannelCurves, curve: validCurve, mixer: validMixer,
  denoiseZones: validDenoiseZones, grain: validGrain, glow: validGlow, zoomBurst: validZoomBurst, vignette: validVignette, defringe: validDefringe,
  lateralCa: validLateralCa, heal: validHeal, lens: validLens, masks: validMasks, trueDetailAi: validTrueDetailAi,
  upscale: (v: unknown) => v === 2 || v === 4, lut: (v: unknown) => cleanLutRef(v) !== undefined,
}));
const validRecipe = (v: unknown) => object(v) && Object.entries(v).every(([key, value]) =>
  sliders.has(key) ? typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 32
    : recipeChecks.get(key)?.(value) === true);

/** Reject unsupported or contradictory documents rather than reporting a partial import as a successful backup. */
export function parseBackup(text: string): ProjectBackup {
  if (text.length > BACKUP_LIMIT) refuse();
  const raw: unknown = JSON.parse(text, (key, value: unknown) =>
    key === '__proto__' || key === 'prototype' || key === 'constructor' ? refuse() : value);
  if (!object(raw)) return refuse();
  if (raw.format !== FORMAT || raw.version !== 1 || typeof raw.title !== 'string' || !raw.title.trim() || raw.title.length > 120
    || !Array.isArray(raw.photos) || !raw.photos.length || raw.photos.length > BACKUP_PHOTO_LIMIT) return refuse();
  const seen = new Set<string>();
  const cleanEdit = (v: unknown) => {
    if (!object(v)) return refuse();
    if (v.recipe !== null && !validRecipe(v.recipe) || v.manual !== undefined && !validRecipe(v.manual)
      || v.auto !== undefined && (!object(v.auto) || !validRecipe(v.auto.recipe))) return refuse();
    const edit = sanitisePersisted(v);
    if (!edit || v.recipe !== null && !edit.recipe || typeof v.picked !== 'boolean'
      || typeof v.rating !== 'number' || v.rating !== edit.rating || v.decision !== edit.decision
      || v.strength !== edit.strength || v.auto !== undefined && !edit.auto) return refuse();
    return edit;
  };
  const photos = raw.photos.map((p: unknown): BackupPhoto => {
    if (!object(p) || !safeName(p.name) || typeof p.size !== 'number' || !Number.isSafeInteger(p.size) || p.size <= 0
      || typeof p.sha256 !== 'string' || !DIGEST.test(p.sha256) || !Array.isArray(p.copies) || p.copies.length > 98) return refuse();
    const nums = new Set<number>();
    const copies = p.copies.map((c: unknown) => {
      if (!object(c) || typeof c.number !== 'number' || !Number.isInteger(c.number) || c.number < 2 || c.number > 99 || nums.has(c.number)) return refuse();
      nums.add(c.number);
      return { number: c.number, edit: cleanEdit(c.edit) };
    });
    const edit = cleanEdit(p.edit);
    if ((edit.copies?.length ?? 0) !== nums.size || edit.copies?.some((n) => !nums.has(n))) return refuse();
    const photo = { name: p.name, size: p.size, sha256: p.sha256, edit, copies };
    const key = backupKey(photo);
    if (seen.has(key)) return refuse();
    seen.add(key);
    return photo;
  });
  return { format: FORMAT, version: 1, title: raw.title.trim(), photos };
}

export function makeBackup(title: string, photos: BackupPhoto[]): Blob {
  const text = JSON.stringify({ format: FORMAT, version: 1, title, photos });
  const blob = new Blob([text], { type: 'application/json' });
  if (blob.size > BACKUP_LIMIT) refuse();
  parseBackup(text);
  return blob;
}

const catalogue = () => indexedDbBackend('inflight-v3-project-backups', 'projects', true);
export async function saveBackupSeed(id: string, backup: ProjectBackup): Promise<void> {
  const db = catalogue();
  if (!db || !restoredProjectId(id)) return refuse();
  await db.put(id, backup);
}
export async function loadBackupSeed(id: string): Promise<ProjectBackup | null> {
  const raw = await catalogue()?.get(id);
  // This store only receives already-checked documents through saveBackupSeed.
  return (raw as ProjectBackup | undefined) ?? null;
}
export async function deleteBackupSeed(id: string): Promise<void> {
  if (restoredProjectId(id)) await catalogue()?.remove(id);
}
