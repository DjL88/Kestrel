import { deviceMemoryBudget } from './deviceBudget';
import {
  loadOfflinePreview,
  loadOfflinePreviewPair,
  previewCacheKey,
  saveOfflinePreview,
  saveOfflinePreviewPair,
  MAX_RAW_DEVELOP_PREVIEW_BYTES,
  type OfflinePreviewPair,
} from './offlinePreviewCache';
import { THUMB_HEAD_BYTES, extractNefPreview, extractSmallRawPreview, extractThumbRawPreview, shownJpegSize } from '../core/nefPreview';
import { measureStep, timedWait } from './previewTiming';
import { thumbnailOffThread } from './pixelAnalysis';
import { unsupportedRawCompression, type UnsupportedRawCompression } from '../core/rawCompression';
import { PriorityReadQueue, type ReadPriority } from '../core/priorityReadQueue';
import { isHeifFile, isRawPreviewFile, looksLikeHeif } from '../core/rawFormats';
import { decodeHeifForDisplay } from './heifDecode';
import { DEVELOP_VERSION } from '../core/backgroundDevelop';
import {
  NativeRawUnsupportedError,
  type PreviewProvider,
  type RawDecoder,
} from '../core/platformBoundaries';
import type { PhotoFrame } from '../core/types';
import type { PictureSource } from '../core/pictureSource';
import { EXIF_HEAD_BYTES, headBlob, materialize, type RangeBlob } from './rangeBlob';
import type { LinkedRange } from './linkedOriginals';
import { diskPreviewStore, type DiskBuildRequest, type DiskBuildResult, type DiskPreviewLevel, type DiskPreviewStore } from './diskPreviewCache';
import type { RawCodec } from '../core/pictureSource';
import type { AsShotWhite } from '../core/asShotWhite';

/** A photo that stays on disk. openRange, when given, reads only part of it (a RAW's embedded preview). */
export interface LinkedInfo {
  read: () => Promise<Blob>; size: number; lastModified: number; openRange?: (options?: { headBytes?: number }) => Promise<LinkedRange>;
  /** Desktop app: where the original is, and the SHA-256 of the bytes added, so the app can make its disk previews itself. */
  path?: string; sha256?: string;
  /**
   * Quick add: the photo's whole fingerprint is still being checked, so `sha256` is absent and the app does not build disk
   * previews from the path yet (that needs the fingerprint). `read` and `openRange` check what was added instead.
   */
  pending?: import('../core/types').ImportIdentity;
}

/** What making one photo's disk previews found out, for the labels and the white-balance control. */
export interface DiskPreviewOutcome { codec?: RawCodec; white?: AsShotWhite | null }

// How many of each stay in memory comes from the device's memory budget (src/core/memoryBudget.ts): 24 and 8 on a
// standard device, fewer on a phone with little memory, more on a big desktop.
const MAX_FULL_PREVIEW_CACHE = deviceMemoryBudget().fullPreviews;
// Full-sensor JPEGs can be tens of MB each; a 500-photo session must not pin them all.
const MAX_DEVELOPED_FULL_CACHE = deviceMemoryBudget().developedRaws;
/** Preview addresses whose picture source is remembered (a few bytes each). */
const MAX_TAGGED_URLS = 4096;
const MAX_OFFLINE_PREVIEW_MEMORY = 24;
const THUMB_MAX_WIDTH = 400;
const REVIEW_MAX_WIDTH = 2200;
const MAX_CACHED_PREVIEW_BYTES = 1024 * 1024;
/** Disk previews of non-RAW photos (desktop app). Raise the number when they must be made again. */
const DISK_PICTURE_PREFIX = 'picture-v1:';
const SMART_MAX_EDGE = 2560;
const MAX_HANDED_PICTURE_BYTES = 16 * 1024 * 1024;
/** How long imported photos gather before one call reads them all from their paths. */
const DISK_PICTURE_BATCH_MS = 150;

export type { OfflinePreviewPair } from './offlinePreviewCache';

export interface OfflinePreviewCache {
  savePreviewPair(stableKey: string, previews: OfflinePreviewPair, maxBytes?: number): Promise<boolean>;
  loadPreviewPair(stableKey: string): Promise<OfflinePreviewPair | null>;
}

const persistentPreviewCache: OfflinePreviewCache = {
  savePreviewPair: saveOfflinePreviewPair,
  loadPreviewPair: loadOfflinePreviewPair,
};

export class BrowserRawDecoder implements RawDecoder {
  readonly isNativeAvailable = false;

  supportsExtension(filename: string): boolean {
    const lower = filename.toLowerCase();
    return isRawPreviewFile(filename);
  }

  async decodeFullRaw(_stableKey: string, filename: string): Promise<never> {
    throw new NativeRawUnsupportedError(filename);
  }
}

export class BrowserPreviewProvider implements PreviewProvider {
  constructor(
    private readonly offlinePreviewCache: OfflinePreviewCache = persistentPreviewCache,
    /** The desktop app's preview cache on disk (diskPreviewCache.ts); null in a browser and on phones. */
    private readonly diskPreviews: DiskPreviewStore | null = diskPreviewStore(),
  ) {}

  private localBlobs = new Map<string, Blob>();
  private thumbUrlCache = new Map<string, string>();
  /** Which original each cached thumbnail shows, so a newly developed picture replaces all of them. */
  private thumbFrameKeys = new Map<string, string>();
  private fullUrlCache = new Map<string, string>();
  private fullFrameKeys = new Map<string, string>();
  private fullUrlOrder: string[] = [];
  private offlineFullKeys = new Set<string>();
  private pendingThumbs = new Map<string, Promise<string>>();
  /** In-flight thumbnail results are valid only for their source revision. */
  private sourceRevisions = new Map<string, number>();
  /** Incrementing on clear prevents old in-flight work from reviving a deleted project. */
  private cacheEpoch = 0;
  private offlinePreviews = new Map<string, OfflinePreviewPair>();
  private offlinePreviewOrder: string[] = [];
  private pendingOfflinePreviews = new Map<string, Promise<OfflinePreviewPair | null>>();
  private offlinePreviewEpoch = 0;

  registerBlob(stableKey: string, blob: Blob): void {
    const previous = this.localBlobs.get(stableKey);
    // Explicit registration replaces the previous source, not just its cache.
    const wasLinked = this.linked.delete(stableKey);
    this.linkedOrder = this.linkedOrder.filter(key => key !== stableKey);
    this.localBlobs.set(stableKey, blob);
    if (wasLinked || previous !== blob) this.invalidateSourcePreviews(stableKey);
    if (this.offlineFullKeys.has(stableKey)) this.invalidateFullPreview(stableKey);
  }

  /** Photos that stay on the disk: how to read each one, and what it was like when added. Read only when needed. */
  private linked = new Map<string, LinkedInfo>();
  private linkedLoading = new Map<string, Promise<Blob | undefined>>();
  private linkedGeneration = new Map<string, number>();
  private linkedOrder: string[] = [];
  private readonly reads = new PriorityReadQueue(3);

  /** A selected photo must not wait behind thumbnails from a previous scroll location. */
  prioritizeOriginalRead(stableKey: string, priority: ReadPriority = 'selected'): void {
    this.reads.promote(stableKey, priority);
  }

  registerLinked(stableKey: string, info: LinkedInfo): void {
    const previous = this.linked.get(stableKey);
    // Equal size and mtime are not source identity. A new reader may point to
    // another drive, even when its metadata matches the previous registration.
    const changed = previous !== info && (previous !== undefined || this.localBlobs.has(stableKey));
    this.linked.set(stableKey, info);
    if (changed) {
      this.localBlobs.delete(stableKey);
      this.linkedOrder = this.linkedOrder.filter(key => key !== stableKey);
      this.invalidateSourcePreviews(stableKey);
    }
    // A newly accessible original must replace a low-resolution offline fallback.
    if (this.offlineFullKeys.has(stableKey)) this.invalidateFullPreview(stableKey);
  }

  /** Quick add: a linked photo whose whole fingerprint is not known yet (see LinkedInfo.pending). */
  registerPendingLinked(stableKey: string, info: Omit<LinkedInfo, 'sha256' | 'pending'> & { pending: import('../core/types').ImportIdentity }): void {
    this.registerLinked(stableKey, info);
  }

  /** Where the background check reads a Quick add photo from: its path (desktop) or the file held here (browser). */
  pendingOriginalSource(stableKey: string): { path: string } | { blob: Blob } | null {
    const linked = this.linked.get(stableKey);
    if (linked) return linked.pending && !linked.sha256 && linked.path ? { path: linked.path } : null;
    const blob = this.localBlobs.get(stableKey);
    return blob ? { blob } : null;
  }

  /**
   * The background check proved a Quick add photo's whole fingerprint: from now on its readers check that fingerprint,
   * and the app may build disk previews from its path. Pictures already shown stay (they came from the same bytes), so
   * nothing flickers. Does nothing for a photo registered again since (another reader, another drive).
   */
  confirmLinkedFingerprint(stableKey: string, sha256: string, verified: Pick<LinkedInfo, 'read' | 'openRange'>): boolean {
    const linked = this.linked.get(stableKey);
    if (!linked?.pending || linked.sha256) return false;
    linked.sha256 = sha256;
    linked.read = verified.read;
    linked.openRange = verified.openRange;
    delete linked.pending;
    return true;
  }

  /** Retry a reconnected disk without changing catalogue decisions or edits. */
  retryLinkedOriginal(stableKey: string): void {
    if (!this.linked.has(stableKey)) return;
    this.linkedGeneration.set(stableKey, (this.linkedGeneration.get(stableKey) ?? 0) + 1);
    this.linkedLoading.delete(stableKey);
    this.localBlobs.delete(stableKey);
    this.invalidateSourcePreviews(stableKey);
  }

  getOriginal(stableKey: string): Blob | undefined {
    return this.localBlobs.get(stableKey);
  }

  /** A source reader tied to this registration. Linked photos are read from disk
   * every time so a cached preview or Blob cannot vouch for a changed file. */
  verifiedOriginalReader(stableKey: string) {
    const epoch = this.cacheEpoch;
    const generation = this.linkedGeneration.get(stableKey);
    const link = this.linked.get(stableKey);
    const blob = this.localBlobs.get(stableKey);
    const isCurrent = () => this.cacheEpoch === epoch && this.linkedGeneration.get(stableKey) === generation &&
      this.linked.get(stableKey) === link && (link !== undefined || this.localBlobs.get(stableKey) === blob);
    return {
      isCurrent,
      read: async () => {
        if (!isCurrent()) return undefined;
        const original = link ? await this.reads.run(link.read, 'selected', stableKey) : blob;
        return isCurrent() ? original : undefined;
      },
    };
  }

  /**
   * The first bytes of the original, for reading its metadata later. A held original is sliced; a linked one is read by
   * range, never whole, so a 50 MB RAW costs one megabyte. undefined when the original is not reachable now.
   */
  async readOriginalHead(stableKey: string, bytes = EXIF_HEAD_BYTES): Promise<Blob | undefined> {
    const held = this.localBlobs.get(stableKey);
    if (held) return held.slice(0, Math.min(held.size, bytes));
    const link = this.linked.get(stableKey);
    if (!link?.openRange) return undefined;
    const range = await link.openRange();
    try {
      return await headBlob(range.blob, bytes);
    } finally {
      await range.close().catch(() => undefined);
    }
  }

  /** The original, reading it from the disk first if it is a linked one. Only a few linked photos are held at once. */
  async ensureOriginal(stableKey: string, priority: ReadPriority = 'background'): Promise<Blob | undefined> {
    const held = this.localBlobs.get(stableKey);
    if (held) return held;
    const link = this.linked.get(stableKey);
    if (!link) return undefined;
    const pending = this.linkedLoading.get(stableKey);
    if (pending) {
      this.prioritizeOriginalRead(stableKey, priority);
      return pending;
    }
    const generation = this.linkedGeneration.get(stableKey) ?? 0;
    const task = this.reads.run(link.read, priority, stableKey).then((blob) => {
      // A previous drive read must not resurrect an old original after relinking.
      if ((this.linkedGeneration.get(stableKey) ?? 0) !== generation || this.linked.get(stableKey) !== link) return undefined;
      this.localBlobs.set(stableKey, blob);
      this.linkedOrder = this.linkedOrder.filter((key) => key !== stableKey);
      this.linkedOrder.push(stableKey);
      while (this.linkedOrder.length > 6) {
        const oldest = this.linkedOrder.shift()!;
        if (oldest !== stableKey) this.localBlobs.delete(oldest);
      }
      return blob;
    }).catch(() => undefined).finally(() => {
      if (this.linkedLoading.get(stableKey) === task) this.linkedLoading.delete(stableKey);
    });
    this.linkedLoading.set(stableKey, task);
    return task;
  }

  /** Size and time of the original without reading it. */
  originalInfo(stableKey: string): { size: number; lastModified?: number } | undefined {
    const blob = this.localBlobs.get(stableKey);
    if (blob) return { size: blob.size, lastModified: (blob as File).lastModified };
    return this.linked.get(stableKey);
  }

  private unsupported = new Map<string, Promise<UnsupportedRawCompression | null>>();

  /**
   * A DNG whose main image uses a compression InFlight can't read yet (JPEG XL), from its header only: the held original,
   * or a ranged read of a linked one (never a full read). Null when it is readable, not a DNG, or not connected.
   */
  unsupportedCompression(frame: PhotoFrame): Promise<UnsupportedRawCompression | null> {
    if (frame.isDemo || !/.dng$/i.test(frame.filename)) return Promise.resolve(null);
    const key = `${frame.stableKey}|${frame.originalSha256 ?? ''}`;
    let known = this.unsupported.get(key);
    if (!known) {
      known = (async () => {
        const held = this.localBlobs.get(frame.stableKey);
        if (held) return unsupportedRawCompression(held);
        const range = await this.linked.get(frame.stableKey)?.openRange?.().catch(() => null);
        if (!range) return null;
        const found = await unsupportedRawCompression(range.blob as unknown as Blob);
        return await range.verify() ? found : null;
      })().catch(() => null);
      this.unsupported.set(key, known);
    }
    return known;
  }

  hasBlob(stableKey: string): boolean {
    return this.localBlobs.has(stableKey) || this.linked.has(stableKey);
  }

  private offlineCacheKey(frame: PhotoFrame): string {
    const info = this.originalInfo(frame.stableKey);
    const parts = frame.stableKey.split('::');
    const storedSize = Number(parts.at(-2));
    const storedModified = Number(parts.at(-1));
    return previewCacheKey({
      stableKey: frame.stableKey,
      filename: frame.filename,
      fileSize: info?.size ?? (Number.isFinite(storedSize) && storedSize > 0 ? storedSize : undefined),
      lastModified: info?.lastModified ?? (Number.isFinite(storedModified) && storedModified >= 0 ? storedModified : undefined),
    });
  }

  /** Save small, nondestructive source previews for linked originals; never persist the original itself. */
  async cacheOfflinePreviews(stableKey: string, filename: string, original: Blob | RangeBlob): Promise<boolean> {
    // The offline cache holds embedded previews only (sensor development happens when a photo is edited): without one there is nothing to cache (the photo stays
    // usable from its original). Reading the whole RAW just to fail in createImageBitmap was the slowest import path.
    const source = isRawPreviewFile(filename) ? await extractNefPreview(original as Blob)
      : await isHeifOriginal(filename, original) ? await this.heifPicture(await materialize(original)) : original;
    if (!source) return false;
    // Ranged originals hand back only the preview's bytes; turn just those into a real Blob for decoding.
    const bitmap = await createImageBitmap(await materialize(source, 'image/jpeg'));
    try {
      const thumbnail = await encodePreview(bitmap, THUMB_MAX_WIDTH);
      const previews = {
        thumbnail,
        review: await encodePreview(bitmap, REVIEW_MAX_WIDTH, MAX_CACHED_PREVIEW_BYTES - thumbnail.size),
      };
      const info = this.originalInfo(stableKey);
      const cacheKey = previewCacheKey({
        stableKey,
        filename,
        fileSize: info?.size ?? original.size,
        lastModified: info?.lastModified ?? (typeof File !== 'undefined' && original instanceof File ? original.lastModified : undefined),
      });
      if (!isRawPreviewFile(filename)) this.queueDiskPicture(stableKey, filename, cacheKey, bitmap);
      const saved = await this.offlinePreviewCache.savePreviewPair(cacheKey, previews);
      if (!saved) this.rememberOfflinePreview(cacheKey, previews);
      return saved;
    } finally {
      bitmap.close();
    }
  }

  /** The disk previews of a JPEG, PNG, TIFF or HEIF photo (desktop app): a separate key from a RAW's develop. */
  private diskPictureKey(frame: PhotoFrame): string {
    return `${DISK_PICTURE_PREFIX}${this.offlineCacheKey(frame)}`;
  }

  /** The desktop app can keep disk previews of this non-RAW photo: a linked file whose bytes are known by hash. */
  private canStoreDiskPicture(stableKey: string, filename: string): boolean {
    const linked = this.linked.get(stableKey);
    return Boolean(this.diskPreviews && !isRawPreviewFile(filename) && linked?.path && linked.sha256);
  }

  /** Photos waiting to be read from their paths in one call, so the app makes several at once. */
  private diskPictureBatch: { request: DiskBuildRequest; stableKey: string }[] = [];
  private diskPictureTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * Make a non-RAW photo's disk previews, in the background and best-effort (the IndexedDB copy is already there).
   * A JPEG, PNG or TIFF is read by the app from its path, a few photos per call. A HEIF only the system viewer can open,
   * so the page hands over the picture it already decoded, at the smart preview's 2,560 px, never the original.
   */
  private queueDiskPicture(stableKey: string, filename: string, cacheKey: string, bitmap: ImageBitmap): void {
    const store = this.diskPreviews;
    if (!store || !this.canStoreDiskPicture(stableKey, filename)) return;
    const key = `${DISK_PICTURE_PREFIX}${cacheKey}`;
    const linked = this.linked.get(stableKey)!;
    if (isHeifFile(filename)) {
      // encodePreview draws the bitmap before its first wait, so the caller may close it straight after this call.
      void encodePreview(bitmap, SMART_MAX_EDGE, MAX_HANDED_PICTURE_BYTES)
        .then((picture) => this.linked.get(stableKey) === linked ? store.store(key, picture) : undefined)
        .then((result) => { if (result?.status === 'built') this.announceDiskPicture(stableKey); })
        .catch(() => undefined);
      return;
    }
    this.diskPictureBatch.push({ stableKey, request: { key, path: linked.path!, size: linked.size > 0 ? linked.size : undefined, sha256: linked.sha256! } });
    if (this.diskPictureTimer) return;
    this.diskPictureTimer = setTimeout(() => {
      this.diskPictureTimer = null;
      const batch = this.diskPictureBatch.splice(0);
      void store.build(batch.map((item) => item.request)).then((results) => {
        for (const item of batch) {
          if (results.find((result) => result.key === item.request.key)?.status === 'built') this.announceDiskPicture(item.stableKey);
        }
      }).catch(() => undefined);
    }, DISK_PICTURE_BATCH_MS);
  }

  /** Forget remembered offline fallbacks for this photo, so a view without the original asks for the smart preview. */
  private announceDiskPicture(stableKey: string): void {
    if (this.offlineFullKeys.has(stableKey)) this.invalidateFullPreview(stableKey);
  }

  /** A non-RAW photo's stored disk preview (desktop app), or null. */
  private async diskPicture(frame: PhotoFrame, level: DiskPreviewLevel): Promise<Blob | null> {
    if (!this.diskPreviews || isRawPreviewFile(frame.filename)) return null;
    return this.diskPreviews.read(this.diskPictureKey(frame), level).catch(() => null);
  }

  /** Decoded HEIF pictures, tied to the original they came from, so each original is decoded once while it is held. */
  private heifPictures = new WeakMap<Blob, Promise<Blob>>();

  /** A HEIF original that this device can display. Rejects when the file cannot be decoded. */
  private heifPicture(original: Blob): Promise<Blob> {
    let picture = this.heifPictures.get(original);
    if (!picture) {
      picture = decodeHeifForDisplay(original);
      this.heifPictures.set(original, picture);
    }
    return picture;
  }

  async getThumbnailUrl(frame: PhotoFrame, priority: ReadPriority = 'visible'): Promise<string> {
    if (frame.isDemo && frame.demoVariant) {
      const { DEMO_ASSET_URLS } = await import('./demoAssets');
      return DEMO_ASSET_URLS[frame.demoVariant.assetKey];
    }

    const cached = this.thumbUrlCache.get(frame.id);
    if (cached && this.thumbFrameKeys.get(frame.id) === frame.stableKey) return cached;
    if (cached) {
      if (cached.startsWith('blob:')) URL.revokeObjectURL(cached);
      this.thumbUrlCache.delete(frame.id);
      this.pendingThumbs.delete(frame.id);
    }

    const existingPromise = this.pendingThumbs.get(frame.id);
    if (existingPromise) {
      this.prioritizeOriginalRead(frame.stableKey, priority);
      return existingPromise;
    }

    const revision = this.sourceRevisions.get(frame.stableKey) ?? 0;
    const epoch = this.cacheEpoch;
    const task = this.buildLocalThumbnailUrl(frame, priority, revision, epoch).finally(() => {
      if (this.pendingThumbs.get(frame.id) === task) this.pendingThumbs.delete(frame.id);
    });
    this.pendingThumbs.set(frame.id, task);
    return task;
  }

  /** Pictures developed from the RAW sensor data, kept for this session. They stand in for the embedded preview. */
  private developed = new Map<string, Blob>();
  private developing = new Map<string, symbol>();

  isDeveloped(stableKey: string): boolean { return this.developed.has(stableKey); }

  /** Which picture each preview address shows, recorded when the address is made (src/core/pictureSource.ts). */
  private urlSources = new Map<string, PictureSource>();

  private tagUrl(url: string, source: PictureSource): string {
    this.urlSources.set(url, source);
    // Addresses are never reused; forget the oldest once many have been made.
    while (this.urlSources.size > MAX_TAGGED_URLS) {
      const oldest = this.urlSources.keys().next().value;
      if (oldest === undefined) break;
      this.urlSources.delete(oldest);
    }
    return url;
  }

  /** What a preview address made by this provider shows; undefined for an address it did not make (a demo asset). */
  pictureSourceOf(url: string | undefined): PictureSource | undefined {
    return url ? this.urlSources.get(url) : undefined;
  }

  /** The camera's full-size JPEGs found for the zoom (fullCameraPreview), newest last; a few MB each, so only two. */
  private cameraPreviews = new Map<string, { from: Blob | LinkedInfo; generation: number; task: Promise<Blob | null> }>();

  /**
   * The camera's own largest JPEG inside a RAW, for the zoomed-in part of an unedited photo while its full-size develop is
   * made (FrameImage): from the original already read into this session, else read from just that part of the linked
   * file. A linked file is checked as its tile thumbnail is (the size and modified time it was added with, before and
   * after the read), not fingerprinted: this picture is only shown, labelled as the camera preview, and nothing is
   * developed, exported or attached from it, while a fingerprint is a whole read of a 30-60 MB RAW that would compete
   * with the full develop being read at the same moment. Found once per original and kept (two at most), so asking again
   * (a new develop revision, a remount, a revisit) reads nothing more. Null on any doubt, for a file that is not a RAW,
   * or for a demo. Never reads a whole original for this and never develops anything.
   */
  fullCameraPreview(frame: PhotoFrame): Promise<Blob | null> {
    if (frame.isDemo || !isRawPreviewFile(frame.filename)) return Promise.resolve(null);
    const key = frame.stableKey;
    const local = this.localBlobs.get(key);
    const linked = local ? undefined : this.linked.get(key);
    const from = local ?? linked;
    if (!from) return Promise.resolve(null);
    const generation = this.linkedGeneration.get(key) ?? 0;
    const known = this.cameraPreviews.get(key);
    if (known && known.from === from && known.generation === generation) {
      this.cameraPreviews.delete(key);
      this.cameraPreviews.set(key, known);
      return known.task;
    }
    const isCurrent = () => (this.linkedGeneration.get(key) ?? 0) === generation &&
      (local ? this.localBlobs.get(key) === local : this.linked.get(key) === linked);
    const task = (async () => {
      const preview = local ? await extractNefPreview(local).catch(() => null) : await this.statCheckedPreview(linked!);
      return preview && isCurrent() ? preview : null;
    })();
    const entry = { from, generation, task };
    this.cameraPreviews.set(key, entry);
    // A failure is not kept: the next ask tries again (a drive reconnected, say).
    void task.then((found) => { if (!found && this.cameraPreviews.get(key) === entry) this.cameraPreviews.delete(key); });
    while (this.cameraPreviews.size > 2) {
      const oldest = this.cameraPreviews.keys().next().value;
      if (oldest === undefined) break;
      this.cameraPreviews.delete(oldest);
    }
    return task;
  }

  /** The largest embedded JPEG of a linked RAW, read by range and checked by size and modified time only (no fingerprint). */
  private async statCheckedPreview(linked: LinkedInfo): Promise<Blob | null> {
    if (!linked.openRange) return null;
    let range: LinkedRange | null = null;
    try {
      range = await linked.openRange();
      if (!range.unchanged) return null;
      const preview = await extractNefPreview(range.blob as unknown as Blob);
      if (!preview) return null;
      const bytes = await materialize(preview, 'image/jpeg');
      return await range.unchanged() ? bytes : null;
    } catch {
      return null;
    } finally {
      await range?.close().catch(() => undefined);
    }
  }

  /**
   * Screen-sized pictures developed in the background from the RAW sensor data (src/core/backgroundDevelop.ts), stored
   * beside the embedded previews and keyed by the original's identity and the develop's version. Tiles and the first
   * moments in the editor show these instead of the camera's own JPEG.
   */
  private developedReviews = new Map<string, OfflinePreviewPair | null>();
  /** Fires `developed` (detail: the original's stable key) when a background-developed picture is ready. */
  readonly events = new EventTarget();

  private developedCacheKey(frame: PhotoFrame): string {
    return `developed-v${DEVELOP_VERSION}:${this.offlineCacheKey(frame)}`;
  }

  /** The stored developed picture, or null. Read once per original per session, then remembered. */
  async developedReview(frame: PhotoFrame): Promise<OfflinePreviewPair | null> {
    const key = this.developedCacheKey(frame);
    if (this.developedReviews.has(key)) return this.developedReviews.get(key) ?? null;
    // The desktop app's disk previews first (made from the file's path), then this browser's IndexedDB copy.
    const pair = await this.diskPair(key) ?? await this.offlinePreviewCache.loadPreviewPair(key).catch(() => null);
    // Another call may have stored a fresh one meanwhile; keep that.
    if (!this.developedReviews.get(key)) this.developedReviews.set(key, pair);
    return this.developedReviews.get(key) ?? null;
  }

  private async diskPair(key: string): Promise<OfflinePreviewPair | null> {
    if (!this.diskPreviews) return null;
    const [thumbnail, review] = await Promise.all([this.diskPreviews.read(key, 'thumb'), this.diskPreviews.read(key, 'review')]).catch(() => [null, null]);
    return thumbnail && review ? { thumbnail, review } : null;
  }

  /**
   * The 2,560 px smart preview on disk (desktop app), developed from the RAW's sensor data. The editor works on it like
   * any preview, so a photo stays editable while its drive is unplugged; export still needs the original.
   */
  async smartPreview(frame: PhotoFrame): Promise<Blob | null> {
    if (!this.diskPreviews || !isRawPreviewFile(frame.filename)) return null;
    return this.diskPreviews.read(this.developedCacheKey(frame), 'smart').catch(() => null);
  }

  /** The desktop app can make this photo's disk previews from its path: a linked RAW whose bytes are known by hash. */
  canBuildDiskPreviews(frame: PhotoFrame): boolean {
    const linked = this.linked.get(frame.stableKey);
    return Boolean(this.diskPreviews && isRawPreviewFile(frame.filename) && linked?.path && linked.sha256);
  }

  /**
   * Disk builds already asked for, by cache key, so read-ahead and the photo's own turn share one develop. An entry is
   * kept until that photo's own turn takes it, so the next photos' turns find theirs done and the following call
   * develops a fresh group together.
   */
  private diskBuilds = new Map<string, Promise<DiskBuildResult | undefined>>();

  /**
   * Make this photo's disk previews in the desktop app, from its path (no bytes cross into the page), together with up
   * to a few more from `alongside` on the app's own threads. Then match the camera's orientation, as the page-side
   * develop does, and tell the tiles to redraw. Rejects in plain words when the photo could not be developed.
   */
  async buildDiskPreviews(frame: PhotoFrame, alongside: readonly PhotoFrame[] = [], signal?: AbortSignal): Promise<DiskPreviewOutcome> {
    const store = this.diskPreviews;
    if (!store || !this.canBuildDiskPreviews(frame)) throw new Error(`${frame.filename} has no path for a disk preview.`);
    const stableKey = frame.stableKey;
    const linked = this.linked.get(stableKey)!;
    const epoch = this.cacheEpoch;
    const revision = this.sourceRevisions.get(stableKey) ?? 0;
    const isCurrent = () => !signal?.aborted && epoch === this.cacheEpoch && revision === (this.sourceRevisions.get(stableKey) ?? 0)
      && this.linked.get(stableKey) === linked;
    const key = this.developedCacheKey(frame);

    const batch = this.diskBuilds.has(key) ? [] : [frame, ...alongside].filter((item, index, all) =>
      all.findIndex((other) => other.stableKey === item.stableKey) === index && this.canBuildDiskPreviews(item)
      && !this.diskBuilds.has(this.developedCacheKey(item)));
    if (batch.length) {
      const requests = batch.map((item) => {
        const info = this.linked.get(item.stableKey)!;
        return { key: this.developedCacheKey(item), path: info.path!, size: info.size > 0 ? info.size : undefined, sha256: info.sha256! };
      });
      const call = store.build(requests);
      for (const request of requests) {
        const task = call.then((results) => results.find((result) => result.key === request.key));
        // A failed call is asked again on that photo's own turn.
        task.catch(() => { if (this.diskBuilds.get(request.key) === task) this.diskBuilds.delete(request.key); });
        this.diskBuilds.set(request.key, task);
      }
    }
    const own = this.diskBuilds.get(key);
    const result = await own;
    if (this.diskBuilds.get(key) === own) this.diskBuilds.delete(key);
    if (!result || result.status === 'failed') throw new Error(result?.error ?? `${frame.filename} could not be developed.`);
    if (!isCurrent()) throw new Error(`The source for ${frame.filename} changed while developing it.`);

    if (result.status === 'built') {
      // The sensor data is stored sideways-on and some cameras' flags say "normal" for an upright portrait: the camera's
      // own preview, read from just its part of the file, is the guide.
      const thumbnail = await store.read(key, 'thumb');
      const embedded = await this.embeddedPreview(stableKey, linked);
      if (thumbnail && embedded) {
        const { previewTurn } = await import('./rawDevelop');
        const turn = await previewTurn(thumbnail, embedded);
        if (turn !== 0 && isCurrent()) await store.rotate(key, turn).catch(() => undefined);
      }
    }
    const review = await store.read(key, 'review');
    const { readAsShotWhiteFromBlob } = await import('../core/asShotWhite');
    const white = review ? await readAsShotWhiteFromBlob(review).catch(() => null) : null;
    if (!isCurrent()) throw new Error(`The source for ${frame.filename} changed while developing it.`);
    this.developedReviews.delete(key);
    this.announceDeveloped(stableKey, revision);
    return { codec: result.codec, white };
  }

  /** The camera's own preview from a linked RAW, read from just that part of the file; null on any doubt. */
  /**
   * The camera's small embedded JPEG of a linked RAW, for its tile: the file must be the size it was when imported (the
   * range opener checks that) and must not change while it is read (size and modified time). Not fingerprinted: a
   * thumbnail is labelled as the camera's preview, and nothing is developed, exported or attached from it.
   */
  private async embeddedThumbnail(stableKey: string, linked: LinkedInfo): Promise<Blob | null> {
    if (!linked.openRange) return null;
    let range: LinkedRange | null = null;
    try {
      range = await linked.openRange({ headBytes: THUMB_HEAD_BYTES });
      if (!range.unchanged) return null;
      const blob = range.blob as unknown as Blob;
      const preview = await extractThumbRawPreview(blob) ?? await extractNefPreview(blob);
      if (!preview) return null;
      const bytes = await materialize(preview, 'image/jpeg');
      return await range.unchanged() && this.linked.get(stableKey) === linked ? bytes : null;
    } catch {
      return null;
    } finally {
      await range?.close().catch(() => undefined);
    }
  }

  private async embeddedPreview(stableKey: string, linked: LinkedInfo, nativeCheckOnly = false): Promise<Blob | null> {
    if (!linked.openRange) return null;
    let range: LinkedRange | null = null;
    try {
      range = await linked.openRange();
      // The app's own fingerprint first, so where it cannot fingerprint nothing is read in pieces across the bridge.
      if (nativeCheckOnly && (!range.verifyNatively || !range.unchanged || await range.verifyNatively() !== true)) return null;
      const preview = await extractNefPreview(range.blob as unknown as Blob);
      if (!preview) return null;
      const bytes = await materialize(preview, 'image/jpeg');
      const verified = nativeCheckOnly ? await range.unchanged!() : await range.verify();
      return verified && this.linked.get(stableKey) === linked ? bytes : null;
    } catch {
      return null;
    } finally {
      await range?.close().catch(() => undefined);
    }
  }

  /** A developed picture replaced the embedded preview: views showing this original ask again. */
  private announceDeveloped(stableKey: string, revision: number | undefined): void {
    // An explicit full develop stays preferred.
    if (!this.developed.has(stableKey)) {
      this.sourceRevisions.set(stableKey, (revision ?? 0) + 1);
      this.invalidateFullPreview(stableKey);
    }
    for (const [frameId, url] of this.thumbUrlCache) {
      if (this.thumbFrameKeys.get(frameId) !== stableKey) continue;
      URL.revokeObjectURL(url);
      this.thumbUrlCache.delete(frameId);
    }
    this.events.dispatchEvent(new CustomEvent('developed', { detail: stableKey }));
  }

  /** Keep a picture developed from the RAW, made small, and tell the tiles showing this original to redraw. */
  async storeDevelopedPicture(frame: PhotoFrame, original: Blob, picture: Blob, signal?: AbortSignal): Promise<boolean> {
    const stableKey = frame.stableKey;
    const epoch = this.cacheEpoch;
    const revision = this.sourceRevisions.get(stableKey);
    const isCurrent = () => !signal?.aborted && epoch === this.cacheEpoch && revision === this.sourceRevisions.get(stableKey)
      && this.localBlobs.get(stableKey) === original;
    if (!isCurrent()) return false;

    const key = this.developedCacheKey(frame);
    const bitmap = await createImageBitmap(picture);
    let pair: OfflinePreviewPair;
    try {
      if (!isCurrent()) return false;
      const thumbnail = await encodePreview(bitmap, THUMB_MAX_WIDTH);
      // A RAW's own develop keeps its full 2,200 px at quality 0.82 (MAX_RAW_DEVELOP_PREVIEW_BYTES); embedded previews stay at 1 MB.
      pair = { thumbnail, review: await encodePreview(bitmap, REVIEW_MAX_WIDTH, MAX_RAW_DEVELOP_PREVIEW_BYTES - thumbnail.size) };
    } finally {
      bitmap.close();
    }
    if (!isCurrent()) return false;

    this.developedReviews.set(key, pair);
    await this.offlinePreviewCache.savePreviewPair(key, pair, MAX_RAW_DEVELOP_PREVIEW_BYTES).catch(() => false);
    if (!isCurrent()) return false;
    // Replace the embedded preview, including one still being read.
    this.announceDeveloped(stableKey, revision);
    return true;
  }

  /** A changed/reconnected original invalidates all caches, including in-flight thumbnail work. */
  private invalidateSourcePreviews(stableKey: string): void {
    // A pending disk read must never resurrect bytes from the prior linked original.
    this.linkedGeneration.set(stableKey, (this.linkedGeneration.get(stableKey) ?? 0) + 1);
    this.linkedLoading.delete(stableKey);
    this.sourceRevisions.set(stableKey, (this.sourceRevisions.get(stableKey) ?? 0) + 1);
    this.invalidateDevelopment(stableKey);
    this.invalidateFullPreview(stableKey);
    for (const [frameId, key] of this.thumbFrameKeys) {
      if (key !== stableKey) continue;
      const url = this.thumbUrlCache.get(frameId);
      if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
      this.thumbUrlCache.delete(frameId);
      this.pendingThumbs.delete(frameId);
    }
    this.events.dispatchEvent(new CustomEvent('preview-invalidated', { detail: stableKey }));
  }

  private invalidateDevelopment(stableKey: string): void {
    this.developed.delete(stableKey);
    this.developing.delete(stableKey);
  }

  /** Install only a result that still belongs to the current original and decode request. */
  async developFromOriginal(
    stableKey: string,
    develop: (original: Blob) => Promise<Blob>,
  ): Promise<'ready' | 'missing' | 'superseded'> {
    const request = Symbol();
    this.developing.set(stableKey, request);
    try {
      const original = await this.ensureOriginal(stableKey, 'selected');
      if (this.developing.get(stableKey) !== request) return 'superseded';
      if (!original) return 'missing';
      const picture = await develop(original);
      if (this.developing.get(stableKey) !== request) return 'superseded';
      this.developed.delete(stableKey);
      this.developed.set(stableKey, picture);
      this.invalidateFullPreview(stableKey);
      // Keep several full-sized RAWs for rapid edit/compare, but release older
      // ones. Small disk-backed review thumbnails are held separately.
      while (this.developed.size > MAX_DEVELOPED_FULL_CACHE) {
        const oldest = this.developed.keys().next().value;
        if (!oldest) break;
        this.developed.delete(oldest);
        this.invalidateFullPreview(oldest);
        this.events.dispatchEvent(new CustomEvent('preview-invalidated', { detail: oldest }));
      }
      // The cached preview URL was revoked: views holding it must ask again.
      this.events.dispatchEvent(new CustomEvent('developed', { detail: stableKey }));
      return 'ready';
    } catch (error) {
      if (this.developing.get(stableKey) !== request) return 'superseded';
      throw error;
    } finally {
      if (this.developing.get(stableKey) === request) this.developing.delete(stableKey);
    }
  }

  private invalidateFullPreview(key: string): void {
    const stale = this.fullUrlCache.get(key);
    if (stale) URL.revokeObjectURL(stale);
    this.fullUrlCache.delete(key);
    this.offlineFullKeys.delete(key);
    this.fullUrlOrder = this.fullUrlOrder.filter((item) => item !== key);
  }

  /**
   * Keep the most recently used full previews only. An evicted URL is revoked, so say so (`full-preview-released`,
   * detail: the stable key): anything that kept it, such as V2's All formats board, must ask again, or it draws a
   * broken image. Thumbnails are untouched, so this is not `preview-invalidated`.
   */
  private trimFullPreviews(): void {
    while (this.fullUrlOrder.length > MAX_FULL_PREVIEW_CACHE) {
      const oldest = this.fullUrlOrder.shift();
      if (!oldest) continue;
      const stale = this.fullUrlCache.get(oldest);
      this.fullUrlCache.delete(oldest);
      this.offlineFullKeys.delete(oldest);
      if (!stale) continue;
      URL.revokeObjectURL(stale);
      this.events.dispatchEvent(new CustomEvent('full-preview-released', { detail: oldest }));
    }
  }

  /**
   * A linked RAW shows its embedded preview, so read just that part of the file instead of all of it. Any doubt (no
   * ranged access, no preview, the file changed or was relinked meanwhile) falls back to the full read below.
   */
  private async rangedRawPreview(frame: PhotoFrame, key: string): Promise<string | null> {
    const linked = this.linked.get(key);
    if (!linked?.openRange || !isRawPreviewFile(frame.filename) || this.localBlobs.has(key) || this.developed.has(key)) return null;
    const generation = this.linkedGeneration.get(key) ?? 0;
    let range: LinkedRange | null = null;
    try {
      range = await linked.openRange();
      const preview = await extractNefPreview(range.blob as unknown as Blob);
      if (!preview) return null;
      const bytes = await materialize(preview, 'image/jpeg');
      if (!await range.verify()) return null;
      if ((this.linkedGeneration.get(key) ?? 0) !== generation || this.developed.has(key) || this.localBlobs.has(key) || this.linked.get(key) !== linked) return null;
      const ready = this.fullUrlCache.get(key);
      if (ready) return ready;
      const url = this.tagUrl(URL.createObjectURL(bytes), 'camera-preview');
      this.fullUrlCache.set(key, url);
      this.offlineFullKeys.delete(key);
      this.fullUrlOrder.push(key);
      this.trimFullPreviews();
      return url;
    } catch {
      return null;
    } finally {
      await range?.close().catch(() => undefined);
    }
  }

  /** Preview work already running for an original, so the canvas, read-ahead and background passes share one read. */
  private pendingFull = new Map<string, { task: Promise<string>; epoch: number; revision: number }>();

  async getFullPreviewUrl(frame: PhotoFrame, priority: ReadPriority = 'visible'): Promise<string> {
    if (frame.isDemo && frame.demoVariant) {
      const { DEMO_ASSET_URLS } = await import('./demoAssets');
      return DEMO_ASSET_URLS[frame.demoVariant.assetKey];
    }
    // Several callers ask for the same photo at once (the canvas, the background tagger and embedding passes, tap to
    // select). Each used to read and unpack the file again in parallel, which slowed the one on screen. They now join
    // the request already running for the same source revision; a relink or replacement starts a new one.
    const key = frame.stableKey;
    const epoch = this.cacheEpoch;
    const revision = this.sourceRevisions.get(key) ?? 0;
    const running = this.pendingFull.get(key);
    if (running && running.epoch === epoch && running.revision === revision) {
      this.fullFrameKeys.set(frame.id, key);
      this.prioritizeOriginalRead(key, priority);
      return running.task;
    }
    const task = this.buildFullPreviewUrl(frame, priority);
    this.pendingFull.set(key, { task, epoch, revision });
    const forget = () => { if (this.pendingFull.get(key)?.task === task) this.pendingFull.delete(key); };
    task.then(forget, forget);
    return task;
  }

  private async buildFullPreviewUrl(frame: PhotoFrame, priority: ReadPriority): Promise<string> {

    // Virtual copies have different edit recipes but share the same unedited source.
    const key = frame.stableKey;
    // A recently viewed full RAW stays in the bounded cache; older photos
    // are redeveloped only when revisited, never silently exported from a thumbnail.
    const live = this.developed.get(key);
    if (live) {
      this.developed.delete(key);
      this.developed.set(key, live);
    }
    const revision = this.sourceRevisions.get(key) ?? 0;
    const epoch = this.cacheEpoch;
    this.fullFrameKeys.set(frame.id, key);
    const cached = this.fullUrlCache.get(key);
    if (cached) {
      // Refresh LRU position
      this.fullUrlOrder = this.fullUrlOrder.filter((item) => item !== key);
      this.fullUrlOrder.push(key);
      return cached;
    }

    // A developed review survives restart in IndexedDB. Prefer it to the
    // camera's embedded JPEG; do not treat it as a sensor-quality RAW master.
    if (!this.developed.has(key) && isRawPreviewFile(frame.filename)) {
      const saved = await this.developedReview(frame);
      // On the desktop the 2,560 px smart preview is the editor's picture until a full develop: it is there with the
      // drive unplugged, so the photo stays editable. Export still asks for the original (isOfflineFallback).
      const smart = saved?.review ? await this.smartPreview(frame) : null;
      if (saved?.review && epoch === this.cacheEpoch && revision === (this.sourceRevisions.get(key) ?? 0)) {
        const ready = this.fullUrlCache.get(key);
        if (ready) return ready;
        const url = this.tagUrl(URL.createObjectURL(smart ?? saved.review), 'raw-review');
        this.fullUrlCache.set(key, url);
        this.offlineFullKeys.add(key);
        this.fullUrlOrder.push(key);
        this.trimFullPreviews();
        return url;
      }
    }

    const ranged = await this.rangedRawPreview(frame, key);
    if (ranged) return ranged;

    const blob = await this.ensureOriginal(key, priority);
    const cacheKey = this.offlineCacheKey(frame);
    const cachedPreviews = await this.loadOfflinePreviews(cacheKey);
    // A relink or replacement may land while a slow original/offline read runs.
    // Never install a URL for the superseded source revision.
    if (epoch !== this.cacheEpoch) return '';
    if (revision !== (this.sourceRevisions.get(key) ?? 0)) return this.buildFullPreviewUrl(frame, priority);
    if (!blob) {
      // The original drive may be disconnected. Show a cached preview,
      // never imply this is suitable for full-resolution export or RAW editing.
      const raw = isRawPreviewFile(frame.filename);
      const fullDevelop = this.developed.get(key);
      const savedDevelop = !fullDevelop && !cachedPreviews?.review && raw ? (await this.developedReview(frame))?.review : undefined;
      // A JPEG or HEIF on the desktop: the 2,560 px smart preview from the disk cache, so it stays editable unplugged.
      const smartPicture = raw ? null : await this.diskPicture(frame, 'smart');
      const offline = fullDevelop ?? smartPicture ?? cachedPreviews?.review ?? savedDevelop ?? await loadOfflinePreview(cacheKey);
      if (!offline) return '';
      const offlineSource: PictureSource = !raw ? 'original' : fullDevelop ? 'raw-full' : savedDevelop ? 'raw-review' : 'camera-preview';
      if (epoch !== this.cacheEpoch) return '';
      if (revision !== (this.sourceRevisions.get(key) ?? 0)) return this.buildFullPreviewUrl(frame, priority);
      const cachedFallback = this.fullUrlCache.get(key);
      if (cachedFallback) return cachedFallback;
      const fallbackUrl = this.tagUrl(URL.createObjectURL(offline), offlineSource);
      this.fullUrlCache.set(key, fallbackUrl);
      // Without the linked original, even a previously developed bitmap is only a review fallback.
      this.offlineFullKeys.add(key);
      this.fullUrlOrder.push(key);
      this.trimFullPreviews();
      return fallbackUrl;
    }

    const developed = this.developed.get(key);
    let previewBlob: Blob | null = developed ?? blob;
    let reviewFallback = false;
    let shownSource: PictureSource = developed ? 'raw-full' : 'original';
    if (blob && !developed && isRawPreviewFile(frame.filename)) {
      shownSource = 'camera-preview';
      previewBlob = await extractNefPreview(blob);
      // Development, relinking or a project switch may finish while extraction is in flight.
      if (this.localBlobs.get(key) !== blob || this.developed.get(key) !== developed) {
        return this.hasBlob(key) ? this.buildFullPreviewUrl(frame, priority) : '';
      }
      if (!previewBlob) {
        const savedDevelop = cachedPreviews?.review ? undefined : (await this.developedReview(frame))?.review;
        previewBlob = cachedPreviews?.review ?? savedDevelop ?? null;
        if (savedDevelop) shownSource = 'raw-review';
        reviewFallback = Boolean(previewBlob);
      }
      // Last resort: the camera's small preview (such as a JPEG XL DNG's 256 px one), labelled as the camera preview.
      if (!previewBlob) previewBlob = await extractSmallRawPreview(blob);
    } else if (blob && await isHeifOriginal(frame.filename, blob)) {
      // An undecodable HEIF has no picture to show; the interface says so rather than showing anything else.
      previewBlob = await this.heifPicture(blob).catch(() => null);
    }
    if (!previewBlob) return '';
    if (epoch !== this.cacheEpoch) return '';
    if (revision !== (this.sourceRevisions.get(key) ?? 0)) return this.buildFullPreviewUrl(frame, priority);
    // A concurrent request for a virtual copy may already have cached this source.
    const ready = this.fullUrlCache.get(key);
    if (ready) return ready;

    const objectUrl = this.tagUrl(URL.createObjectURL(previewBlob), shownSource);
    this.fullUrlCache.set(key, objectUrl);
    if (reviewFallback) this.offlineFullKeys.add(key);
    else this.offlineFullKeys.delete(key);
    this.fullUrlOrder.push(key);

    this.trimFullPreviews();

    return objectUrl;
  }

  /** A cached review image is safe for viewing, never for exporting as an original. */
  isOfflineFallback(stableKey: string): boolean {
    return this.offlineFullKeys.has(stableKey);
  }

  releaseFrame(frameId: string): void {
    const thumb = this.thumbUrlCache.get(frameId);
    if (thumb && thumb.startsWith('blob:')) {
      URL.revokeObjectURL(thumb);
    }
    this.thumbUrlCache.delete(frameId);

    const key = this.fullFrameKeys.get(frameId);
    this.fullFrameKeys.delete(frameId);
    // A virtual copy may still be using this source URL.
    if (key && ![...this.fullFrameKeys.values()].includes(key)) this.invalidateFullPreview(key);
  }

  clear(): void {
    this.cacheEpoch += 1;
    this.diskPictureBatch = [];
    if (this.diskPictureTimer) clearTimeout(this.diskPictureTimer);
    this.diskPictureTimer = null;
    this.offlinePreviewEpoch += 1;
    this.pendingFull.clear();
    this.cameraPreviews.clear();
    for (const url of this.thumbUrlCache.values()) {
      if (url.startsWith('blob:')) URL.revokeObjectURL(url);
    }
    for (const url of this.fullUrlCache.values()) {
      if (url.startsWith('blob:')) URL.revokeObjectURL(url);
    }
    this.thumbUrlCache.clear();
    this.fullUrlCache.clear();
    this.fullFrameKeys.clear();
    this.fullUrlOrder = [];
    this.offlineFullKeys.clear();
    this.localBlobs.clear();
    this.linked.clear();
    this.linkedLoading.clear();
    this.linkedGeneration.clear();
    this.linkedOrder = [];
    this.developed.clear();
    this.developing.clear();
    this.developedReviews.clear();
    this.diskBuilds.clear();
    this.thumbFrameKeys.clear();
    this.pendingThumbs.clear();
    this.sourceRevisions.clear();
    this.offlinePreviews.clear();
    this.offlinePreviewOrder = [];
    this.pendingOfflinePreviews.clear();
  }

  private rememberThumbnailUrl(frame: PhotoFrame, url: string, revision: number, epoch: number): string {
    if (epoch !== this.cacheEpoch || revision !== (this.sourceRevisions.get(frame.stableKey) ?? 0) ||
        this.thumbFrameKeys.get(frame.id) !== frame.stableKey) {
      if (url.startsWith('blob:')) URL.revokeObjectURL(url);
      return '';
    }
    this.thumbUrlCache.set(frame.id, url);
    return url;
  }

  private async buildLocalThumbnailUrl(frame: PhotoFrame, priority: ReadPriority, revision: number, epoch: number): Promise<string> {
    this.thumbFrameKeys.set(frame.id, frame.stableKey);
    if (isRawPreviewFile(frame.filename)) {
      const developed = await this.developedReview(frame);
      if (developed) {
        const url = this.tagUrl(URL.createObjectURL(developed.thumbnail), 'raw-review');
        return this.rememberThumbnailUrl(frame, url, revision, epoch);
      }
    }
    const cacheKey = this.offlineCacheKey(frame);
    const shownAs: PictureSource = isRawPreviewFile(frame.filename) ? 'camera-preview' : 'original';
    const offline = await this.diskPicture(frame, 'thumb') ?? await loadOfflinePreview(cacheKey);
    if (offline) {
      const url = this.tagUrl(URL.createObjectURL(offline), shownAs);
      return this.rememberThumbnailUrl(frame, url, revision, epoch);
    }
    // A linked RAW's thumbnail is the camera's small embedded JPEG: one read of the front of the file (a Nikon Z8's
    // 640 x 424 one ends at about 243 KB), never the whole RAW and never its fingerprint, which read all 30-60 MB of
    // every photo before its tile could show (owner's test: "Preparing 8 thumbnails 0/8" for over a minute). It is
    // labelled as the camera's preview; develop, export and the other steps that use the original still check its
    // fingerprint. On any doubt the full read below runs, exactly as before.
    const linked = this.linked.get(frame.stableKey);
    if (isRawPreviewFile(frame.filename) && linked && !this.localBlobs.has(frame.stableKey)) {
      const preview = await timedWait('thumb:ranged-preview', () => this.embeddedThumbnail(frame.stableKey, linked));
      if (preview) return this.rememberThumbnailUrl(frame, await this.shrinkThumbnail(preview, cacheKey, shownAs, frame, revision, epoch), revision, epoch);
    }
    const blob = await timedWait('thumb:read-original', () => this.ensureOriginal(frame.stableKey, priority), { size: linked?.size });
    if (!blob) {
      const cached = await this.loadOfflinePreviews(cacheKey);
      if (!cached) return '';
      const url = this.tagUrl(URL.createObjectURL(cached.thumbnail), shownAs);
      return this.rememberThumbnailUrl(frame, url, revision, epoch);
    }

    let sourceBlob: Blob = blob;
    if (isRawPreviewFile(frame.filename)) {
      const extracted = await extractNefPreview(blob);
      if (extracted) sourceBlob = extracted;
      else {
        const cached = await this.loadOfflinePreviews(cacheKey);
        if (cached) {
          const url = this.tagUrl(URL.createObjectURL(cached.thumbnail), shownAs);
          return this.rememberThumbnailUrl(frame, url, revision, epoch);
        }
        // Last resort: the camera's small preview (such as a JPEG XL DNG's 256 px one), labelled as the camera preview.
        const small = await extractSmallRawPreview(blob);
        if (!small) return '';
        sourceBlob = small;
      }
    } else if (await isHeifOriginal(frame.filename, blob)) {
      try {
        sourceBlob = await this.heifPicture(blob);
      } catch {
        // Never hand the undecodable original to an <img>: the tile shows that it could not be decoded.
        return '';
      }
    }

    return this.rememberThumbnailUrl(frame, await this.shrinkThumbnail(sourceBlob, cacheKey, shownAs, frame, revision, epoch), revision, epoch);
  }

  /**
   * The thumbnail from a picture: decoded and shrunk to THUMB_MAX_WIDTH by the browser off the page when the picture's
   * size is known (a Nikon Z 8's camera preview is the full 45 MP), else decoded whole and shrunk as before, then a
   * small JPEG. Kept for next time. On any failure the picture itself is shown.
   */
  private async shrinkThumbnail(sourceBlob: Blob, cacheKey: string, shownAs: PictureSource, frame: PhotoFrame, revision: number, epoch: number): Promise<string> {
    const start = performance.now();
    try {
      const size = await shownJpegSize(sourceBlob).catch(() => null);
      // Decoded, shrunk and encoded in a worker, so a thumbnail never holds the interface; on the page if that fails.
      const made = await thumbnailOffThread(sourceBlob, THUMB_MAX_WIDTH, 0.82, size).catch(() => null);
      if (made) {
        if (epoch === this.cacheEpoch && revision === (this.sourceRevisions.get(frame.stableKey) ?? 0)) void saveOfflinePreview(cacheKey, made);
        measureStep('thumb:shrink', start, { worker: true, bytes: sourceBlob.size });
        return this.tagUrl(URL.createObjectURL(made), shownAs);
      }
      const shrinkWhileDecoding = size !== null && size.width > THUMB_MAX_WIDTH;
      const bitmap = shrinkWhileDecoding
        ? await createImageBitmap(sourceBlob, { resizeWidth: THUMB_MAX_WIDTH, resizeHeight: Math.max(1, Math.round(size.height * THUMB_MAX_WIDTH / size.width)), resizeQuality: 'high' })
        : await createImageBitmap(sourceBlob);
      const scale = Math.min(1, THUMB_MAX_WIDTH / Math.max(1, bitmap.width));
      const targetW = Math.max(1, Math.round(bitmap.width * scale));
      const targetH = Math.max(1, Math.round(bitmap.height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        bitmap.close();
        return this.tagUrl(URL.createObjectURL(sourceBlob), shownAs);
      }

      ctx.drawImage(bitmap, 0, 0, targetW, targetH);
      bitmap.close();

      const thumbBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.82)
      );
      if (thumbBlob && epoch === this.cacheEpoch && revision === (this.sourceRevisions.get(frame.stableKey) ?? 0)) void saveOfflinePreview(cacheKey, thumbBlob);
      measureStep('thumb:shrink', start, { shrinkWhileDecoding, bytes: sourceBlob.size });
      return this.tagUrl(URL.createObjectURL(thumbBlob ?? sourceBlob), shownAs);
    } catch {
      return this.tagUrl(URL.createObjectURL(sourceBlob), shownAs);
    }
  }

  private async loadOfflinePreviews(stableKey: string): Promise<OfflinePreviewPair | null> {
    const cached = this.offlinePreviews.get(stableKey);
    if (cached) {
      this.rememberOfflinePreview(stableKey, cached);
      return cached;
    }
    if (!this.offlinePreviewCache) return null;
    const pending = this.pendingOfflinePreviews.get(stableKey);
    if (pending) return pending;
    const epoch = this.offlinePreviewEpoch;
    let task: Promise<OfflinePreviewPair | null>;
    task = this.offlinePreviewCache.loadPreviewPair(stableKey).then((previews) => {
      if (epoch !== this.offlinePreviewEpoch) return null;
      if (previews) this.rememberOfflinePreview(stableKey, previews);
      return previews;
    }).finally(() => {
      if (this.pendingOfflinePreviews.get(stableKey) === task) this.pendingOfflinePreviews.delete(stableKey);
    });
    this.pendingOfflinePreviews.set(stableKey, task);
    return task;
  }

  private rememberOfflinePreview(stableKey: string, previews: OfflinePreviewPair): void {
    this.offlinePreviews.set(stableKey, previews);
    this.offlinePreviewOrder = this.offlinePreviewOrder.filter((key) => key !== stableKey);
    this.offlinePreviewOrder.push(stableKey);
    while (this.offlinePreviewOrder.length > MAX_OFFLINE_PREVIEW_MEMORY) {
      const oldest = this.offlinePreviewOrder.shift();
      if (oldest) this.offlinePreviews.delete(oldest);
    }
  }
}

/**
 * Whether an original needs the HEIF decoder: a .heic/.heif/.hif file, or a photo named as a JPEG, PNG or WebP whose
 * bytes are HEIF (some phones and transfer tools export HEIC under a .jpg name).
 */
async function isHeifOriginal(filename: string, original: Blob | RangeBlob): Promise<boolean> {
  if (isHeifFile(filename)) return true;
  if (isRawPreviewFile(filename)) return false;
  try {
    return looksLikeHeif(new Uint8Array(await original.slice(0, 64).arrayBuffer()));
  } catch {
    return false;
  }
}

async function encodePreview(bitmap: ImageBitmap, maxDimension: number, maxBytes = MAX_CACHED_PREVIEW_BYTES): Promise<Blob> {
  const minimum = maxDimension === REVIEW_MAX_WIDTH ? 800 : THUMB_MAX_WIDTH;
  for (let dimension = maxDimension; ; dimension = Math.max(minimum, Math.round(dimension * 0.8))) {
    const scale = Math.min(1, dimension / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not prepare an offline photo preview.');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.82, 0.68, 0.54]) {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (!blob) throw new Error('Could not save an offline photo preview.');
      if (blob.size <= maxBytes) return blob;
    }
    if (dimension === minimum) break;
  }
  throw new Error('The offline review preview exceeds the local cache size limit.');
}
