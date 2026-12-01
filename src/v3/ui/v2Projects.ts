import { legacyOriginalKey, originalSourceKey } from '../../core/originalSourceKey';
/**
 * InFlight V2's projects, brought into V3 once (InFlight is V3 only since 1 Dec 2026). V2's catalogue stays exactly where
 * it was (IndexedDB `kestrel-cull-v1`, read only here, never written or deleted), so nothing is lost if this is stopped
 * part way, and the next start simply tries again.
 *
 * Each V2 project becomes a V3 project with the same name and dates. For every photo whose file can be identified (the
 * desktop app's path, checked on disk now; or the copy V2 kept in the browser) its keep or set-aside, stars and V2 edit
 * are written under V3's own key for that file, so opening the project (desktop) or adding the same photos again (web)
 * brings them back. A choice V3 already holds for a file is never overwritten. Photos whose file cannot be identified are
 * counted, never guessed: the wrong file is never attached. Demo photos, removed photos, V2's second versions and
 * projects in Recently deleted are not carried.
 *
 * Reused from V2: the catalogue's database, store and key names (src/providers/browserCatalogueStore.ts, checked equal by
 * v2Projects.test.ts; not imported, because that module reaches V2's culling engine and its model paths, which V3 must
 * never load, src/v3/noModels.test.ts) and the parts of core's `CullingState`/`PhotoFrame` it reads (checked to fit by
 * v2Projects.test.ts).
 */
import type { PhotoEdit } from '../../core/photoEdits';
import type { PhotoFraming } from '../../core/photoFraming';
import { photoKey, sanitisePersisted, type PersistedPhoto } from '../engine/helpers';
import { nameOfPath, type V3FileLocation, type V3FileStat } from '../engine/locations';
import type { LocationStore, PhotoStore } from '../engine/persistence';
import { readProjects, writeProjects, type V3ProjectRecord, type V3ProjectsState } from './projects';

/** V2's catalogue (src/providers/browserCatalogueStore.ts): never renamed there, and only read here. */
export const V2_DB_NAME = 'kestrel-cull-v1';
export const V2_STORE_CATALOGUE = 'catalogue';
export const V2_STORE_FILES = 'localFiles';
export const V2_PROJECT_PREFIX = 'project:';
/** Set once every V2 project has been brought across (or there were none). */
export const V2_CARRIED_KEY = 'inflight.v3.v2-projects-carried.v1';

/**
 * The parts of V2's project record (core `CullingState` and `PhotoFrame`, src/core/types.ts) read here, written out
 * because core/types.ts names V2's similarity model in a type, which V3's model walk would follow.
 */
export interface PhotoFrame {
  stableKey: string;
  filename: string;
  decision: 'unreviewed' | 'keep' | 'reject';
  rating?: number;
  edit?: PhotoEdit;
  framing?: PhotoFraming;
  isDemo: boolean;
  sourcePath?: string;
  originalMismatch?: true;
  removedAt?: number;
  virtualCopy?: unknown;
}
export interface CullingState {
  shoot: { id: string; title: string; createdAt: number; lastUpdatedAt: number; trashedAt?: number };
  frames: PhotoFrame[];
}

/** What is known about one V2 photo's file: from its path on disk now, or from the copy V2 kept. */
export interface V2FileFact { name: string; size: number; lastModified: number; path?: string }

export interface CarriedProject {
  record: V3ProjectRecord;
  /** V3 photo key → what was decided, only for photos with something to keep. */
  photos: [string, PersistedPhoto][];
  /** Desktop app: where the photos are, so the project reopens them. */
  files: V3FileLocation[];
  /** Photos whose file could not be identified (moved, deleted, or never kept): counted, not guessed. */
  unmatched: number;
}

export const v3IdForV2Project = (v2Id: string) => `v2-${v2Id}`;

/** The V2 photos a V3 project carries: real, not removed, not a V2 second version. */
const carriedFrames = (state: CullingState): PhotoFrame[] =>
  (Array.isArray(state.frames) ? state.frames : []).filter((frame) => frame && !frame.isDemo && !frame.removedAt && !frame.virtualCopy);

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/**
 * One V2 project as a V3 project (pure). Null for a project in Recently deleted, a demo-only or empty project, or a
 * record that is not a project. `factFor` says which file a photo is, or null when that is not known.
 */
export function carryV2Project(state: CullingState, factFor: (frame: PhotoFrame) => V2FileFact | null): CarriedProject | null {
  const shoot = state?.shoot;
  if (!shoot || typeof shoot.id !== 'string' || !shoot.id || shoot.trashedAt) return null;
  const frames = carriedFrames(state);
  if (!frames.length) return null;
  const photos: [string, PersistedPhoto][] = [];
  const files: V3FileLocation[] = [];
  const seen = new Set<string>();
  let unmatched = 0;
  let picks = 0;
  let edited = 0;
  for (const frame of frames) {
    const fact = factFor(frame);
    if (!fact || !fact.name || !isCount(fact.size) || !isCount(fact.lastModified)) { unmatched += 1; continue; }
    const key = photoKey(fact);
    if (seen.has(key)) continue;
    seen.add(key);
    if (fact.path) files.push({ path: fact.path, name: fact.name, size: fact.size, lastModified: fact.lastModified });
    const decision = frame.decision === 'keep' || frame.decision === 'reject' ? frame.decision : null;
    const rating = typeof frame.rating === 'number' && Number.isInteger(frame.rating) ? Math.min(5, Math.max(0, frame.rating)) : 0;
    // V2's edit is the whole recipe: it comes back as V3's recipe at full strength. Only a kept, edited photo is a pick,
    // so V3 renders that edit; nothing else is handed to Auto that V2 had not edited.
    const kept = sanitisePersisted({
      decision, rating, picked: false, recipe: frame.edit ?? null, strength: 1, framing: frame.edit ? frame.framing : undefined,
    });
    if (!kept) continue;
    const photo: PersistedPhoto = { ...kept, picked: kept.recipe !== null && decision === 'keep' };
    if (photo.picked) picks += 1;
    if (photo.recipe) edited += 1;
    if (photo.decision || photo.rating || photo.recipe) photos.push([key, photo]);
  }
  const createdAt = isCount(shoot.createdAt) ? shoot.createdAt : 0;
  const record: V3ProjectRecord = {
    id: v3IdForV2Project(shoot.id),
    title: (typeof shoot.title === 'string' && shoot.title.trim() ? shoot.title.trim() : shoot.id).slice(0, 120),
    createdAt,
    lastUpdatedAt: isCount(shoot.lastUpdatedAt) ? shoot.lastUpdatedAt : createdAt,
    photoCount: frames.length,
    picks,
    edited,
    cover: null,
  };
  return { record, photos, files, unmatched };
}

/** The V3 project list with V2's projects added after V3's own; a project already brought across is left alone. */
export function withCarriedProjects(state: V3ProjectsState, carried: readonly CarriedProject[]): V3ProjectsState {
  const known = new Set(state.projects.map((p) => p.id));
  const added = carried.map((c) => c.record).filter((r) => !known.has(r.id) && (known.add(r.id), true));
  return added.length ? { ...state, projects: [...state.projects, ...added] } : state;
}

// ------------------------------------------------------------------------------------------------ reading V2's catalogue

/** A V2 photo's kept copy (browser), read back as a File: only its name, size and time are used. */
const fileFact = (value: unknown): V2FileFact | null => {
  if (!value || typeof value !== 'object') return null;
  const v = value as { name?: unknown; size?: unknown; lastModified?: unknown };
  return typeof v.name === 'string' && isCount(v.size) && isCount(v.lastModified) ? { name: v.name, size: v.size, lastModified: v.lastModified } : null;
};

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
}

/** V2's catalogue, opened read only; null when this device never had one (nothing is created to find out). */
function openV2Catalogue(): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(V2_DB_NAME);
    let missing = false;
    let blocked = false;
    req.onupgradeneeded = () => { missing = true; req.transaction?.abort(); };
    req.onsuccess = () => {
      const db = req.result;
      if (blocked || !db.objectStoreNames.contains(V2_STORE_CATALOGUE)) { db.close(); resolve(null); return; }
      resolve(db);
    };
    req.onerror = () => {
      if (missing && req.error?.name === 'AbortError') resolve(null);
      else reject(req.error);
    };
    req.onblocked = () => { blocked = true; reject(new Error('The previous catalogue is busy.')); };
  });
}

export interface V2Catalogue {
  states: CullingState[];
  /** The copy V2 kept of a photo (browser), by its stable key; null when none was kept. */
  keptCopy(stableKey: string): Promise<V2FileFact | null>;
  close(): void;
}

export async function readV2Catalogue(): Promise<V2Catalogue | null> {
  const db = await openV2Catalogue();
  if (!db) return null;
  try {
    const range = IDBKeyRange.bound(V2_PROJECT_PREFIX, `${V2_PROJECT_PREFIX}￿`);
    const rows = await request(db.transaction(V2_STORE_CATALOGUE, 'readonly').objectStore(V2_STORE_CATALOGUE).getAll(range));
    const states = (rows as unknown[]).filter((row): row is CullingState => !!row && typeof row === 'object' && 'shoot' in row);
    const hasFiles = db.objectStoreNames.contains(V2_STORE_FILES);
    return {
      states,
      async keptCopy(stableKey) {
        if (!hasFiles || !stableKey) return null;
        return fileFact(await request(db.transaction(V2_STORE_FILES, 'readonly').objectStore(V2_STORE_FILES).get(stableKey)));
      },
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

// ------------------------------------------------------------------------------------------------ bringing them across

export interface CarryDeps {
  catalogue: () => Promise<V2Catalogue | null>;
  /** Desktop app: what is at each path now (null where nothing is, or not the desktop app). */
  stat: ((paths: readonly string[]) => Promise<(V3FileStat | null)[]>) | null;
  photos: PhotoStore;
  locations: LocationStore;
  storage: Pick<Storage, 'getItem' | 'setItem'> | null;
}

export interface CarryResult { projects: number; photos: number; unmatched: number }

const NOTHING: CarryResult = { projects: 0, photos: 0, unmatched: 0 };

/**
 * Brings every V2 project into V3 once. Fails soft: without V2's catalogue or storage, nothing happens and V3 opens as
 * usual. Only after everything is written is it marked done, so a stop part way is tried again next time; a second run
 * skips what is already there.
 */
export async function bringV2ProjectsAcross(deps: CarryDeps): Promise<CarryResult> {
  try {
    if (!deps.storage || deps.storage.getItem(V2_CARRIED_KEY) === '1') return NOTHING;
  } catch {
    return NOTHING;
  }
  const catalogue = await deps.catalogue().catch(() => undefined);
  if (catalogue === undefined) return NOTHING;
  if (!catalogue) {
    try { deps.storage.setItem(V2_CARRIED_KEY, '1'); } catch { /* tried again next time */ }
    return NOTHING;
  }
  try {
    const already = new Set(readProjects(deps.storage).projects.map((p) => p.id));
    const carried: CarriedProject[] = [];
    for (const state of catalogue.states) {
      if (!state.shoot || already.has(v3IdForV2Project(state.shoot.id))) continue;
      const frames = carriedFrames(state);
      // Desktop app: the path V2 read the photo from, as it is on disk now. Otherwise the copy V2 kept in the browser.
      const paths = frames.map((frame) => (typeof frame.sourcePath === 'string' && frame.sourcePath ? frame.sourcePath : null));
      const wanted = paths.filter((p): p is string => p !== null);
      const stats = deps.stat && wanted.length ? await deps.stat(wanted) : [];
      const byPath = new Map(wanted.map((path, i) => [path, stats[i] ?? null]));
      const facts = new Map<PhotoFrame, V2FileFact | null>();
      for (const [i, frame] of frames.entries()) {
        const path = paths[i];
        const stat = path ? byPath.get(path) : null;
        const parts = frame.stableKey.split('::');
        const size = Number(parts.at(-2));
        const lastModified = Number(parts.at(-1));
        const record = path && size > 0 && lastModified > 0 ? { name: nameOfPath(path), size, lastModified } : null;
        const known = record && (frame.stableKey === legacyOriginalKey(record) ||
          frame.stableKey === originalSourceKey({ ...record, path: path! })) ? record : null;
        const same = known && !frame.originalMismatch && stat?.size === known.size && stat.lastModified === known.lastModified;
        facts.set(frame, same ? { ...known, path: path! } : await catalogue.keptCopy(frame.stableKey) ?? known);
      }
      const project = carryV2Project(state, (frame) => facts.get(frame) ?? null);
      if (project) carried.push(project);
    }
    let photos = 0;
    for (const project of carried) {
      for (const [key, value] of project.photos) {
        // A choice V3 already holds for this file wins: V3 is where the person has worked since.
        if (await deps.photos.read(key)) continue;
        deps.photos.write(key, value);
        photos += 1;
      }
      if (project.files.length) deps.locations.write(project.record.id, { files: project.files, dropped: [] });
    }
    await deps.photos.flush();
    await deps.locations.flush();
    // The normal stores fail soft. Read back before publishing the project list or marking the migration complete.
    for (const project of carried) {
      for (const [key] of project.photos) if (!await deps.photos.read(key)) return NOTHING;
      if (project.files.length) {
        const saved = await deps.locations.read(project.record.id);
        if (saved.files.length !== project.files.length) return NOTHING;
      }
    }
    const next = withCarriedProjects(readProjects(deps.storage), carried);
    if (!writeProjects(next, deps.storage)) return NOTHING;
    deps.storage.setItem(V2_CARRIED_KEY, '1');
    return { projects: carried.length, photos, unmatched: carried.reduce((n, p) => n + p.unmatched, 0) };
  } catch {
    return NOTHING;
  } finally {
    catalogue.close();
  }
}
