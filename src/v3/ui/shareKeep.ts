/**
 * Share's finish kept between sessions (owner: "the finish should stay with the photo"). Each photo's Share set-up
 * (its formats, reframing, overlay, watermark and border, and which version shows) is kept in IndexedDB
 * `inflight-v3-share`, keyed by the photo's file (name, size and when it was taken, plus "Copy N" for a second
 * version), the same way the engine keeps decisions and edits per file (`engine/persistence.ts`). Adding the same photos
 * again, or reopening the project, brings the finish back.
 *
 * Never the photo or its pixels. An own logo (PNG or SVG) is kept ONCE under its own key and each set-up names it, so
 * "All 2,000 photos" with one logo stores the logo once, not 2,000 times. Everything read back is checked
 * (`cleanPhotoShare`); storage that fails (a private window) just means this window only, as before.
 */
import { cleanPhotoShare, type PhotoShare } from '../../core/shareDoc';
import type { KeyValueBackend } from '../engine/persistence';
import type { V3Photo } from '../contract';

export const SHARE_DB = 'inflight-v3-share';
export const SHARE_STORE = 'photos';
const WRITE_DELAY_MS = 500;
const MARK_PREFIX = 'mark:';
const RECORD_VERSION = 1;

/** The key a photo's set-up is kept under: its file, as the engine knows it again when the photo is added again. */
export function shareKey(photo: Pick<V3Photo, 'name' | 'size' | 'exif' | 'copyNumber'>): string {
  const taken = photo.exif.takenAt ?? '';
  return `${photo.name}|${photo.size}|${taken}${photo.copyNumber ? `#copy${photo.copyNumber}` : ''}`;
}

/**
 * Logos already named, by their data. The same logo reaches every photo it was applied to, so "All 2,000 photos"
 * hashes it once, not 2,000 times on every change. Small and bounded: a person has a few logos at most.
 */
const refCache = new Map<string, string>();
const REF_CACHE_MAX = 16;

/** A short, stable name for a logo's data (FNV-1a over the text, with its length). */
export function markRef(data: string): string {
  const cached = refCache.get(data);
  if (cached !== undefined) return cached;
  const ref = hashMark(data);
  if (refCache.size >= REF_CACHE_MAX) refCache.delete(refCache.keys().next().value as string);
  refCache.set(data, ref);
  return ref;
}

function hashMark(data: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < data.length; i += 1) {
    const c = data.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return `${data.length.toString(36)}-${h1.toString(36)}-${h2.toString(36)}`;
}

/** What is stored for one photo: its set-up without logo data, and which logo each shape uses. */
export interface KeptRecord { v: number; share: PhotoShare; marks: Record<string, string> }

/** A set-up made ready to keep: logo data moved out to `logos` (ref → data URL). */
export function packShare(share: PhotoShare): { record: KeptRecord; logos: Map<string, string> } {
  const logos = new Map<string, string>();
  const marks: Record<string, string> = {};
  const finish: PhotoShare['finish'] = {};
  for (const [id, f] of Object.entries(share.finish)) {
    const data = f.watermark.imageData;
    if (data) {
      const ref = markRef(data);
      logos.set(ref, data);
      marks[id] = ref;
      const { imageData: _dropped, ...watermark } = f.watermark;
      finish[id] = { ...f, watermark };
    } else {
      finish[id] = f;
    }
  }
  return { record: { v: RECORD_VERSION, share: { ...share, finish }, marks }, logos };
}

/** A kept record read back: checked, with each logo put back (a shape whose logo is gone shows no logo). */
export function unpackShare(value: unknown, logoOf: (ref: string) => string | null): PhotoShare | null {
  if (!value || typeof value !== 'object') return null;
  const r = value as Partial<KeptRecord>;
  if (r.v !== RECORD_VERSION || !r.share || typeof r.share !== 'object') return null;
  const marks = r.marks && typeof r.marks === 'object' ? r.marks : {};
  const raw = r.share as PhotoShare;
  const finish: Record<string, unknown> = {};
  for (const [id, f] of Object.entries(raw.finish && typeof raw.finish === 'object' ? raw.finish : {})) {
    const ref = typeof marks[id] === 'string' ? marks[id] : null;
    const data = ref ? logoOf(ref) : null;
    finish[id] = data && f && typeof f === 'object' ? { ...f, watermark: { ...(f as { watermark?: object }).watermark, imageData: data } } : f;
  }
  return cleanPhotoShare({ ...raw, finish });
}

export interface ShareKeep {
  /** The kept set-ups of these keys (only those found). */
  load(keys: readonly string[]): Promise<Map<string, PhotoShare>>;
  /** Keep these set-ups (written shortly after, coalesced; unchanged ones are not written again). */
  keep(entries: readonly (readonly [string, PhotoShare])[]): void;
  flush(): Promise<void>;
}

/** The store over any key-value backend (IndexedDB in the app, a Map in tests); with none, it keeps nothing. */
export function openShareKeep(backend: KeyValueBackend | null): ShareKeep {
  const written = new Map<string, string>();
  /** The set-up object last kept per key: a photo the change did not touch is the same object, so it is skipped at once. */
  const seen = new Map<string, PhotoShare>();
  const pending = new Map<string, KeptRecord>();
  const logos = new Map<string, string>();
  const logosWritten = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = async () => {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!backend) { pending.clear(); return; }
    const batch = [...pending.entries()];
    pending.clear();
    // Logos first, so a record never names a logo that is not stored yet.
    for (const [ref, data] of logos) {
      if (logosWritten.has(ref)) continue;
      try { await backend.put(MARK_PREFIX + ref, data); logosWritten.add(ref); } catch { /* this window only */ }
    }
    for (const [key, record] of batch) {
      try { await backend.put(key, record); } catch { written.delete(key); seen.delete(key); }
    }
  };
  return {
    async load(keys) {
      const found = new Map<string, PhotoShare>();
      if (!backend) return found;
      const cache = new Map<string, string | null>();
      for (const key of keys) {
        let value: unknown;
        try { value = await backend.get(key); } catch { continue; }
        if (!value) continue;
        const refs = Object.values((value as Partial<KeptRecord>).marks ?? {}).filter((x): x is string => typeof x === 'string');
        for (const ref of refs) {
          if (cache.has(ref)) continue;
          let data: unknown = null;
          try { data = await backend.get(MARK_PREFIX + ref); } catch { /* the logo is gone */ }
          const ok = typeof data === 'string' && /^data:image\//.test(data) ? data : null;
          cache.set(ref, ok);
          if (ok) { logos.set(ref, ok); logosWritten.add(ref); }
        }
        const share = unpackShare(value, (ref) => cache.get(ref) ?? null);
        if (share) {
          found.set(key, share);
          written.set(key, JSON.stringify(packShare(share).record));
        }
      }
      return found;
    },
    keep(entries) {
      for (const [key, share] of entries) {
        if (seen.get(key) === share) continue;
        seen.set(key, share);
        const packed = packShare(share);
        const text = JSON.stringify(packed.record);
        if (written.get(key) === text) continue;
        written.set(key, text);
        pending.set(key, packed.record);
        for (const [ref, data] of packed.logos) logos.set(ref, data);
      }
      if (pending.size && !timer) timer = setTimeout(() => { void flush(); }, WRITE_DELAY_MS);
    },
    flush,
  };
}
