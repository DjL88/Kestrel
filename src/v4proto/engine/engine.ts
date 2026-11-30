/**
 * The V4 engine (main thread): the only thing the screens talk to. It reads files (originals are only read), sends
 * measuring and developing to workers, keeps each photo's recipe history (one step per change), remembers
 * decisions and recipes in this browser (IndexedDB), and exports.
 *
 * RAW files: measured from the preview the camera embedded, developed from the sensor data through the RAW adapter
 * (src/providers/rawWasm, the WebAssembly build of crates/kestrel-raw). When that adapter cannot run, the embedded
 * preview is used and the screen says "Embedded preview only". Never claimed otherwise.
 */
import exifr from 'exifr';
import { extractRawPreview, extractSmallRawPreview } from '../../core/nefPreview';
import { developRaw16InBrowser, webRawAvailable } from '../../providers/rawWasm';
import { choose } from '../choose/choose';
import type { AutoResult } from '../develop/auto';
import { DEFAULT_STYLE, detailsText, type DetailsStyle } from '../advice/overlay';
import type { ExportDetails } from './worker';
import { DEFAULT_FORMATS, FORMATS, formatCrop, printPpi, splitPanels, type FormatId, type Framing } from './formats';
import { openStore, photoKey, type EarlierWork, type Saved } from './store';
import {
  ORIGINAL, type Box, type EditView, type Engine, type Exif, type ExportProgress, type ExportRequest, type Kind,
  type Photo, type Recipe, type Snapshot, type Step, type Job,
} from './types';
import type { Pixels16, Source } from './worker';

const RAW_EXT = /\.(nef|nrw|cr2|cr3|crw|arw|srf|sr2|raf|orf|rw2|pef|dng|srw|x3f|3fr|iiq|erf|mef|mos|raw)$/i;

export function kindOf(name: string, type: string): Kind {
  const lower = name.toLowerCase();
  if (RAW_EXT.test(lower)) return 'raw';
  if (/\.jpe?g$/.test(lower) || type === 'image/jpeg') return 'jpeg';
  if (/\.png$/.test(lower)) return 'png';
  if (/\.webp$/.test(lower)) return 'webp';
  if (/\.avif$/.test(lower)) return 'avif';
  if (/\.hei[cf]$/.test(lower)) return 'heic';
  if (/\.tiff?$/.test(lower)) return 'tiff';
  return 'unsupported';
}

class WorkerClient {
  private worker: Worker;
  private next = 1;
  private waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  busy = 0;
  constructor() {
    this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (event) => {
      const reply = event.data;
      const entry = this.waiting.get(reply.job);
      if (!entry) return;
      this.waiting.delete(reply.job);
      this.busy -= 1;
      if (reply.type === 'error') entry.reject(new Error(reply.message)); else entry.resolve(reply);
    };
  }
  ask<T>(message: Record<string, unknown>, transfer: Transferable[] = []): Promise<T> {
    const job = this.next++;
    this.busy += 1;
    return new Promise<T>((resolve, reject) => {
      this.waiting.set(job, { resolve, reject });
      this.worker.postMessage({ ...message, job }, transfer);
    });
  }
  terminate() { this.worker.terminate(); }
}

interface Rec {
  photo: Photo;
  file: File;
  key: string;
  order: number;
  auto: AutoResult | null;
  history: Step[];
  position: number;
  view: EditView;
  framing: Partial<Record<FormatId, Framing>>;
  formats: FormatId[] | null;
  title: string;
  renderSeq: number;
  opened: boolean;
}

const emptyView = (): EditView => ({
  status: 'idle', recipe: ORIGINAL, autoNotes: [], autoRecipe: null, history: { labels: [], position: 0 }, beforeUrl: null, afterUrl: null,
  pixels: null, full: null, source: null, message: null, look: null,
});

export function createEngine(): Engine & {
  framing(id: string): Partial<Record<FormatId, Framing>>;
  /** Merges into the format's framing; null puts the format back to its automatic framing. */
  setFraming(id: string, format: FormatId, change: Partial<Framing> | null): void;
  earlier(): Promise<EarlierWork>;
  /** Remember where picked files live, so earlier work can reopen them (where the browser allows it). */
  rememberHandles(pairs: readonly { file: File; handle: FileSystemFileHandle }[]): Promise<void>;
  /** The files from earlier work, after the person allows access again. Call from a click. */
  reopenEarlier(): Promise<File[]>;
  forgetEarlier(): Promise<void>;
  /** Bulk jobs this session, newest first. */
  jobs(): readonly Job[];
  startJob(label: string, total: number): { now(current: string): void; done(failed?: { id: string; message: string }): void; finish(state?: Job['state']): void };
  developed(id: string, longEdge: number | null): Promise<Blob>;
  saveFile(blob: Blob, name: string): void;
  /** How details (title, camera settings, your mark) go on exports: one style for the shoot. */
  details(): DetailsStyle;
  setDetails(change: Partial<DetailsStyle>): void;
  titleOf(id: string): string;
  setTitle(id: string, title: string): void;
  formatsFor(id: string): FormatId[];
  filesFor(id: string, list?: readonly FormatId[]): number;
  setFormatsFor(id: string, formats: FormatId[]): void;
  exportFormats(ids: readonly string[], formats: readonly FormatId[] | null, quality: number, onProgress: (p: ExportProgress) => void, signal?: AbortSignal): Promise<ExportProgress>;
} {
  const recs: Rec[] = [];
  let jobList: Job[] = [];
  const DETAILS_KEY = 'inflight.v4.details';
  const byId = new Map<string, Rec>();
  const listeners = new Set<() => void>();
  const measurers = [new WorkerClient(), new WorkerClient()];
  const developer = new WorkerClient();
  const store = openStore();
  const rawOk = webRawAvailable();
  let snap: Snapshot | null = null;
  let order = 0;
  let measuringQueue: Rec[] = [];
  let pumping = 0;

  const notify = () => { snap = null; for (const l of listeners) l(); };

  function snapshot(): Snapshot {
    if (snap) return snap;
    const photos = recs.map((r) => r.photo);
    snap = {
      projectName: 'This shoot',
      photos,
      counts: {
        total: photos.length,
        ready: photos.filter((p) => p.state === 'ready').length,
        reading: photos.filter((p) => p.state === 'reading').length,
        unreadable: photos.filter((p) => p.state === 'unreadable').length,
        kept: photos.filter((p) => p.decision === 'keep').length,
      },
    };
    return snap;
  }

  const update = (rec: Rec, patch: Partial<Photo>) => { rec.photo = { ...rec.photo, ...patch }; notify(); };
  const updateView = (rec: Rec, patch: Partial<EditView>) => { rec.view = { ...rec.view, ...patch }; notify(); };

  function regroup() {
    const results = choose(recs.map((r) => ({ id: r.photo.id, takenAt: r.photo.exif.takenAt ?? null, order: r.order, measures: r.photo.measures, iso: r.photo.exif.iso })));
    for (const rec of recs) {
      const result = results.get(rec.photo.id);
      if (result) rec.photo = { ...rec.photo, burst: result.burst, tier: result.tier, reasons: result.reasons };
    }
    notify();
  }
  let regroupTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleRegroup = () => { if (regroupTimer) clearTimeout(regroupTimer); regroupTimer = setTimeout(regroup, 250); };

  async function readExif(file: File): Promise<Exif> {
    try {
      const t = await exifr.parse(file, ['Make', 'Model', 'LensModel', 'ISO', 'ExposureTime', 'FNumber', 'FocalLength', 'DateTimeOriginal', 'Orientation']);
      if (!t) return {};
      return {
        make: t.Make, model: t.Model, lens: t.LensModel, iso: typeof t.ISO === 'number' ? t.ISO : undefined,
        exposureTime: t.ExposureTime, fNumber: t.FNumber, focalLength: t.FocalLength,
        takenAt: t.DateTimeOriginal instanceof Date ? t.DateTimeOriginal.getTime() : undefined, orientation: t.Orientation,
      };
    } catch { return {}; }
  }

  async function measureSource(rec: Rec): Promise<Source> {
    if (rec.photo.kind === 'raw') {
      const preview = await extractSmallRawPreview(rec.file) ?? await extractRawPreview(rec.file);
      if (!preview) throw new Error('This RAW file has no preview inside, so it cannot be measured yet.');
      return { blob: preview };
    }
    return { blob: rec.file };
  }

  async function developSource(rec: Rec): Promise<{ source: Source; from: 'sensor' | 'file'; transfer: Transferable[] }> {
    if (rec.photo.kind !== 'raw') return { source: { blob: rec.file }, from: 'file', transfer: [] };
    if (rawOk) {
      try {
        const buffer = await developRaw16InBrowser(rec.file);
        const view = new DataView(buffer);
        const width = view.getUint32(0, true), height = view.getUint32(4, true);
        const data = new Uint16Array(buffer, 8, width * height * 3);
        const pixels: Pixels16 = { width, height, data };
        return { source: { pixels }, from: 'sensor', transfer: [buffer] };
      } catch { /* fall back to the preview, said plainly below */ }
    }
    const preview = await extractRawPreview(rec.file);
    if (!preview) throw new Error('This RAW file could not be developed here.');
    return { source: { blob: preview }, from: 'file', transfer: [] };
  }

  async function pump(client: WorkerClient) {
    while (measuringQueue.length) {
      const rec = measuringQueue.shift()!;
      try {
        const source = await measureSource(rec);
        const reply = await client.ask<{ measures: Photo['measures']; thumb: Blob; auto: AutoResult }>({ type: 'measure', source, iso: rec.photo.exif.iso });
        rec.auto = reply.auto;
        update(rec, { state: 'ready', measures: reply.measures, thumbUrl: URL.createObjectURL(reply.thumb) });
        scheduleRegroup();
      } catch (error) {
        update(rec, { state: 'unreadable', problem: error instanceof Error && error.message.length < 140 ? error.message : 'This file could not be read.' });
      }
    }
  }

  function startMeasuring() {
    for (const client of measurers) {
      if (pumping >= measurers.length) break;
      pumping += 1;
      void pump(client).finally(() => { pumping -= 1; });
    }
  }

  async function addOne(file: File) {
    const kind = kindOf(file.name, file.type);
    const id = `p${order}`;
    const photo: Photo = {
      id, name: file.name, size: file.size, kind, exif: {}, state: kind === 'unsupported' ? 'unreadable' : 'reading',
      problem: kind === 'unsupported' ? 'InFlight cannot open this kind of file.' : null, thumbUrl: null, measures: null,
      burst: { id, size: 1, rank: 0 }, tier: null, reasons: [], decision: null, stars: 0, edited: false,
    };
    const rec: Rec = { photo, file, key: photoKey(file), order: order++, auto: null, history: [], position: 0, view: emptyView(), framing: {}, formats: null, title: '', renderSeq: 0, opened: false };
    recs.push(rec);
    byId.set(id, rec);
    notify();
    if (kind === 'unsupported') return;
    const [exif, saved] = await Promise.all([readExif(file), store.get(rec.key)]);
    rec.photo = { ...rec.photo, exif };
    if (saved) restore(rec, saved);
    notify();
    measuringQueue.push(rec);
    startMeasuring();
  }

  function restore(rec: Rec, saved: Saved) {
    rec.photo = { ...rec.photo, decision: saved.decision, stars: saved.stars, edited: saved.history.length > 0 };
    rec.history = saved.history;
    rec.position = Math.min(saved.position, saved.history.length);
    rec.framing = saved.framing ?? {};
    rec.formats = saved.formats ?? null;
    rec.title = saved.title ?? '';
  }

  function save(rec: Rec) {
    void store.put(rec.key, { decision: rec.photo.decision, stars: rec.photo.stars, history: rec.history, position: rec.position, framing: rec.framing, formats: rec.formats ?? undefined, title: rec.title || undefined });
  }

  const recipeOf = (rec: Rec): Recipe => (rec.position > 0 ? rec.history[rec.position - 1].recipe : ORIGINAL);
  const subjectOf = (rec: Rec): Box | null => {
    const s = rec.photo.measures?.subject;
    return s && s.known ? s.value : null;
  };

  function syncView(rec: Rec) {
    updateView(rec, {
      recipe: recipeOf(rec),
      history: { labels: rec.history.map((s) => s.label), position: rec.position },
    });
    update(rec, { edited: rec.position > 0 });
  }

  type Rendered = { after: Blob; before: Blob | null; look: { data: Uint8ClampedArray; width: number; height: number }; width: number; height: number };
  async function renderNow(rec: Rec, withBefore = false) {
    if (!rec.opened) return;
    const seq = ++rec.renderSeq;
    updateView(rec, { status: 'working' });
    try {
      // A quick half-size draft first (when the photo is already showing), then the full working copy.
      if (rec.view.afterUrl) {
        const draft = await developer.ask<Rendered>({ type: 'render', id: rec.photo.id, recipe: recipeOf(rec), subject: subjectOf(rec), withBefore: false, draft: true });
        if (seq !== rec.renderSeq) return;
        const old = rec.view.afterUrl;
        updateView(rec, { afterUrl: URL.createObjectURL(draft.after) });
        if (old) URL.revokeObjectURL(old);
      }
      const reply = await developer.ask<Rendered>(
        { type: 'render', id: rec.photo.id, recipe: recipeOf(rec), subject: subjectOf(rec), withBefore });
      if (seq !== rec.renderSeq) return;
      if (rec.view.afterUrl) URL.revokeObjectURL(rec.view.afterUrl);
      const patch: Partial<EditView> = { status: 'ready', afterUrl: URL.createObjectURL(reply.after), message: null };
      if (reply.before) { if (rec.view.beforeUrl) URL.revokeObjectURL(rec.view.beforeUrl); patch.beforeUrl = URL.createObjectURL(reply.before); }
      const subject = subjectOf(rec);
      let mask: Float32Array | null = null;
      if (subject && rec.photo.measures?.subject.known && rec.photo.measures.subject.confidence !== 'low') {
        const { width, height } = reply.look;
        mask = new Float32Array(width * height);
        const crop = recipeOf(rec).crop ?? { x: 0, y: 0, w: 1, h: 1 };
        for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
          const fx = crop.x + (x / width) * crop.w, fy = crop.y + (y / height) * crop.h;
          mask[y * width + x] = fx >= subject.x && fx <= subject.x + subject.w && fy >= subject.y && fy <= subject.y + subject.h ? 1 : 0;
        }
      }
      patch.look = { ...reply.look, subject: mask };
      updateView(rec, patch);
    } catch (error) {
      if (seq !== rec.renderSeq) return;
      if (error instanceof Error && error.message === 'not-open') { rec.opened = false; await openEdit(rec.photo.id); return; }
      updateView(rec, { status: 'failed', message: 'This photo could not be shown.' });
    }
  }

  async function openEdit(id: string) {
    const rec = byId.get(id);
    if (!rec || rec.photo.state !== 'ready') return;
    if (rec.opened) { if (!rec.view.afterUrl) await renderNow(rec, true); return; }
    updateView(rec, { status: 'working', message: rec.photo.kind === 'raw' ? 'Developing from the RAW sensor data.' : 'Opening the photo.' });
    try {
      const { source, from, transfer } = await developSource(rec);
      const opened = await developer.ask<{ width: number; height: number; full: { width: number; height: number } }>({ type: 'open', id, source }, transfer);
      rec.opened = true;
      if (rec.history.length === 0 && rec.auto) {
        rec.history = [{ label: 'Automatic edit', recipe: rec.auto.recipe }];
        rec.position = 1;
        save(rec);
      }
      updateView(rec, { source: from, pixels: { width: opened.width, height: opened.height }, full: opened.full, autoNotes: rec.auto?.notes ?? [], autoRecipe: rec.auto?.recipe ?? null });
      syncView(rec);
      await renderNow(rec, true);
    } catch (error) {
      updateView(rec, { status: 'failed', message: error instanceof Error ? error.message : 'This photo could not be opened.' });
    }
  }

  function change(id: string, label: string, recipe: Recipe) {
    const rec = byId.get(id);
    if (!rec) return;
    rec.history = [...rec.history.slice(0, rec.position), { label, recipe }];
    rec.position = rec.history.length;
    save(rec);
    syncView(rec);
    void renderNow(rec, Boolean(recipe.crop) !== Boolean(recipeOf(rec).crop));
  }

  function move(id: string, delta: number) {
    const rec = byId.get(id);
    if (!rec) return;
    const next = Math.min(rec.history.length, Math.max(0, rec.position + delta));
    if (next === rec.position) return;
    const cropChanged = JSON.stringify(recipeOf(rec).crop) !== JSON.stringify(next > 0 ? rec.history[next - 1].recipe.crop : null);
    rec.position = next;
    save(rec);
    syncView(rec);
    void renderNow(rec, cropChanged);
  }

  function download(blob: Blob, name: string) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  async function exportOne(rec: Rec, recipe: Recipe, format: 'jpeg' | 'tiff16', quality: number, longEdge: number | null, suffix: string, details: ExportDetails | null = null, ppi: number | null = null) {
    const { source, transfer } = await developSource(rec);
    const reply = await developer.ask<{ blob: Blob }>({ type: 'export', source, recipe, subject: subjectOf(rec), format, quality, longEdge, details, ppi }, transfer);
    const base = rec.photo.name.replace(/\.[^.]+$/, '');
    download(reply.blob, `${base}${suffix}.${format === 'tiff16' ? 'tif' : 'jpg'}`);
    await new Promise((r) => setTimeout(r, 350));
  }

  const engine = {
    snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener); },
    addFiles(files: readonly File[]) { for (const file of files) void addOne(file); },
    setDecision(id: string, decision: Photo['decision']) {
      const rec = byId.get(id); if (!rec) return;
      update(rec, { decision }); save(rec);
    },
    setStars(id: string, stars: number) {
      const rec = byId.get(id); if (!rec) return;
      update(rec, { stars: Math.max(0, Math.min(5, Math.round(stars))) }); save(rec);
    },
    keepAllBest() {
      let n = 0;
      for (const rec of recs) if (rec.photo.tier === 'best' && rec.photo.decision === null) { rec.photo = { ...rec.photo, decision: 'keep' }; save(rec); n += 1; }
      notify();
      return n;
    },
    openEdit,
    edit(id: string) { return byId.get(id)?.view ?? emptyView(); },
    change,
    auto(id: string) {
      const rec = byId.get(id);
      if (!rec?.auto) return;
      change(id, 'Automatic edit', { ...rec.auto.recipe, crop: recipeOf(rec).crop });
      updateView(rec, { autoNotes: rec.auto.notes, autoRecipe: rec.auto.recipe });
    },
    undo(id: string) { move(id, -1); },
    redo(id: string) { move(id, 1); },
    copyRecipe(from: string, to: readonly string[]) {
      const source = byId.get(from);
      if (!source) return;
      const recipe = recipeOf(source);
      for (const id of to) {
        const rec = byId.get(id);
        if (!rec || rec === source) continue;
        rec.history = [...rec.history.slice(0, rec.position), { label: `Copied from ${source.photo.name}`, recipe: { ...recipe, crop: null } }];
        rec.position = rec.history.length;
        save(rec);
        syncView(rec);
      }
    },
    async exportPhotos(request: ExportRequest, onProgress: (p: ExportProgress) => void, signal?: AbortSignal) {
      const progress: ExportProgress = { done: 0, total: request.ids.length, current: null, failed: [] };
      for (const id of request.ids) {
        if (signal?.aborted) break;
        const rec = byId.get(id);
        if (!rec) continue;
        onProgress({ ...progress, current: rec.photo.name });
        try { await exportOne(rec, recipeOf(rec), request.format, request.quality, request.longEdge, '-inflight'); }
        catch (error) { progress.failed.push({ id, message: error instanceof Error ? error.message : 'Export failed.' }); }
        progress.done += 1;
        onProgress({ ...progress });
      }
      return progress;
    },
    /** `formats` null: each photo's own formats (its choice on Export, else the defaults). */
    async exportFormats(ids: readonly string[], formats: readonly FormatId[] | null, quality: number, onProgress: (p: ExportProgress) => void, signal?: AbortSignal) {
      const listFor = (id: string) => formats ?? engine.formatsFor(id);
      const style = engine.details();
      const progress: ExportProgress = { done: 0, total: ids.reduce((n, id) => n + engine.filesFor(id, listFor(id)), 0), current: null, failed: [] };
      const job: Job = { id: `job-${Date.now()}`, label: `Export ${progress.total} file${progress.total === 1 ? '' : 's'}`, state: 'running', progress, startedAt: Date.now(), endedAt: null };
      jobList = [job, ...jobList];
      const outer = onProgress;
      onProgress = (p) => { job.progress = { ...p }; jobList = [...jobList]; outer(p); notify(); };
      const finish = (state: Job['state']) => { job.state = state; job.endedAt = Date.now(); job.progress = { ...progress, current: null }; jobList = [...jobList]; notify(); return progress; };
      for (const id of ids) {
        const rec = byId.get(id);
        if (!rec) continue;
        for (const formatId of listFor(id)) {
          if (signal?.aborted) return finish('stopped');
          const format = FORMATS.find((f) => f.id === formatId)!;
          onProgress({ ...progress, current: `${rec.photo.name} · ${format.label}` });
          try {
            const pixels = rec.view.full ?? rec.view.pixels ?? { width: 3, height: 2 };
            const subject = subjectOf(rec);
            const own = rec.framing[formatId];
            const focus = own?.x !== undefined && own.y !== undefined ? { x: own.x, y: own.y } : (subject ? { x: subject.x + subject.w / 2, y: subject.y + subject.h / 2 } : null);
            const crop = formatCrop(format, pixels.width, pixels.height, focus, own ?? {});
            const name = format.ratio === null ? '-inflight' : `-inflight-${format.id.replace(':', 'x')}`;
            const untouched = format.ratio === null && (own?.zoom ?? 1) === 1;
            const panels = splitPanels(crop, format.ratio === null ? 1 : own?.panels ?? 1);
            for (const [i, panel] of panels.entries()) {
              if (i > 0) { progress.done += 1; onProgress({ ...progress }); }
              // Details go on the last panel of a carousel only, so the swipe reads as one picture.
              const details = style.on && i === panels.length - 1 ? { style, title: rec.title, line: detailsText(rec.photo.exif, style.tokens) } : null;
              await exportOne(rec, { ...recipeOf(rec), crop: untouched ? recipeOf(rec).crop : panel }, 'jpeg', quality, null, panels.length > 1 ? `${name}-${i + 1}of${panels.length}` : name, details,
                printPpi(format, { width: panel.w * pixels.width, height: panel.h * pixels.height }));
            }
          } catch (error) { progress.failed.push({ id, message: error instanceof Error ? error.message : 'Export failed.' }); }
          progress.done += 1;
          onProgress({ ...progress });
        }
      }
      return finish('done');
    },
    jobs: () => jobList,
    /** A bulk job on the Jobs list that the screen drives (collages, finishing a shoot). */
    startJob(label: string, total: number) {
      const job: Job = { id: `job-${Date.now()}-${jobList.length}`, label, state: 'running', progress: { done: 0, total, current: null, failed: [] }, startedAt: Date.now(), endedAt: null };
      jobList = [job, ...jobList]; notify();
      const touch = () => { job.progress = { ...job.progress }; jobList = [...jobList]; notify(); };
      return {
        now(current: string) { job.progress.current = current; touch(); },
        done(failed?: { id: string; message: string }) { job.progress.done += 1; if (failed) job.progress.failed = [...job.progress.failed, failed]; touch(); },
        finish(state: Job['state'] = 'done') { job.state = state; job.endedAt = Date.now(); job.progress.current = null; touch(); },
      };
    },
    /** This photo developed with its edit, at most `longEdge` on the long side, as a JPEG (for collages). */
    async developed(id: string, longEdge: number | null): Promise<Blob> {
      const rec = byId.get(id);
      if (!rec) throw new Error('Photo not found.');
      const { source, transfer } = await developSource(rec);
      const reply = await developer.ask<{ blob: Blob }>({ type: 'export', source, recipe: recipeOf(rec), subject: subjectOf(rec), format: 'jpeg', quality: 0.95, longEdge }, transfer);
      return reply.blob;
    },
    saveFile(blob: Blob, name: string) { download(blob, name); },
    details(): DetailsStyle {
      try { const raw = localStorage.getItem(DETAILS_KEY); if (raw) return { ...DEFAULT_STYLE, ...JSON.parse(raw) as Partial<DetailsStyle> }; } catch { /* private window */ }
      return DEFAULT_STYLE;
    },
    setDetails(change: Partial<DetailsStyle>) {
      const next = { ...engine.details(), ...change };
      try { localStorage.setItem(DETAILS_KEY, JSON.stringify(next)); } catch { /* private window */ }
      notify();
    },
    titleOf(id: string) { return byId.get(id)?.title ?? ''; },
    setTitle(id: string, title: string) {
      const rec = byId.get(id);
      if (!rec) return;
      rec.title = title.slice(0, 80);
      save(rec);
      notify();
    },
    framing(id: string) { return byId.get(id)?.framing ?? {}; },
    /** How many files a photo exports: one per format, one per panel when a format is split. */
    filesFor(id: string, list?: readonly FormatId[]) {
      const framing = byId.get(id)?.framing ?? {};
      return (list ?? engine.formatsFor(id)).reduce((n, f) => n + (f === 'shot' ? 1 : Math.max(1, framing[f]?.panels ?? 1)), 0);
    },
    formatsFor(id: string) { return byId.get(id)?.formats ?? [...DEFAULT_FORMATS]; },
    setFormatsFor(id: string, list: FormatId[]) {
      const rec = byId.get(id);
      if (!rec) return;
      rec.formats = FORMATS.filter((f) => list.includes(f.id)).map((f) => f.id);
      save(rec);
      notify();
    },
    setFraming(id: string, format: FormatId, change: Partial<Framing> | null) {
      const rec = byId.get(id);
      if (!rec) return;
      const next = { ...rec.framing };
      if (change) next[format] = { ...next[format], ...change }; else delete next[format];
      rec.framing = next;
      save(rec);
      notify();
    },
    async reviewBlob(id: string) {
      const rec = byId.get(id);
      if (!rec?.view.afterUrl) return null;
      return (await fetch(rec.view.afterUrl)).blob();
    },
    /** Decisions and edits saved here by earlier sessions; adding the same files again restores them. */
    earlier: () => store.summary(),
    rememberHandles: (pairs: readonly { file: File; handle: FileSystemFileHandle }[]) => store.putHandles(pairs.map((p) => [photoKey(p.file), p.handle] as [string, FileSystemFileHandle])),
    async reopenEarlier() {
      const files: File[] = [];
      for (const handle of await store.handles()) {
        try {
          const h = handle as FileSystemFileHandle & { queryPermission?(o: object): Promise<string>; requestPermission?(o: object): Promise<string> };
          const state = (await h.queryPermission?.({ mode: 'read' })) ?? 'granted';
          if (state !== 'granted' && (await h.requestPermission?.({ mode: 'read' })) !== 'granted') continue;
          files.push(await handle.getFile());
        } catch { /* moved, renamed or not allowed: leave it out */ }
      }
      return files;
    },
    forgetEarlier: () => store.forgetAll(),
    clear() {
      for (const rec of recs) { if (rec.photo.thumbUrl) URL.revokeObjectURL(rec.photo.thumbUrl); void developer.ask({ type: 'forget', id: rec.photo.id }); }
      recs.length = 0; byId.clear(); measuringQueue = []; notify();
    },
    dispose() { for (const w of measurers) w.terminate(); developer.terminate(); },
  };
  return engine;
}

export type V4Engine = ReturnType<typeof createEngine>;
