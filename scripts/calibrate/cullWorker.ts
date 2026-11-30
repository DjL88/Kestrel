/**
 * One culling worker of the calibration kit's pool, as the app's measure workers (src/v3/engine/measureWorker.ts): reads
 * a photo's EXIF and rating, takes its culling preview, measures and scores it, and writes its report thumbnail. One job
 * at a time; the kit runs as many as the app would (poolSize). Reads the photo only; writes only inside --out.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parentPort } from 'node:worker_threads';
import { measureForCull, scoreCull, type CullMeasures } from '../../src/core/cullSignals';
import { measureDetail } from '../../src/core/cullDetail';
import { cullPreview, encodeJpeg, readInfo, shrinkRgba, type PhotoFile, type PhotoInfo } from './photos';

export interface CullJob { index: number; photo: PhotoFile; slug: string; out: string; scratch: string; measureEdge: number; thumbEdge: number }
export interface CullDone {
  index: number; info: PhotoInfo | null; measures: (CullMeasures & { score: number; reasons: string[] }) | null;
  thumb: string | null; problem: string | null; from: string | null;
  /** A RAW with no preview inside: the main thread develops it from the sensor data (slow, rare), as the app does. */
  needsDevelop: boolean;
}

/** Measure one photo. Exported for the main thread's own use (one photo at a time) and for tests. */
export async function cullOne(job: CullJob): Promise<CullDone> {
  const done: CullDone = { index: job.index, info: null, measures: null, thumb: null, problem: null, from: null, needsDevelop: false };
  try {
    done.info = await readInfo(job.photo);
    const preview = await cullPreview(job.photo, job.measureEdge, job.scratch);
    done.from = preview.from;
    const px = preview.picture;
    if (!px) {
      done.problem = preview.problem;
      done.needsDevelop = job.photo.kind === 'raw';
      return done;
    }
    const m = measureForCull(px.data, px.width, px.height, done.info.focusBox);
    if (preview.detail) m.subjectDetail = measureDetail(preview.detail.data, preview.detail.width, preview.detail.height, m.focusWindow ?? null);
    const { score, reasons } = scoreCull(m, done.info.iso, { raw: job.photo.kind === 'raw' });
    done.measures = { ...m, score, reasons };
    mkdirSync(join(job.out, 'photos', job.slug), { recursive: true });
    writeFileSync(join(job.out, 'photos', job.slug, 'thumb.jpg'), encodeJpeg(shrinkRgba(px, job.thumbEdge), 82));
    done.thumb = `photos/${job.slug}/thumb.jpg`;
  } catch (error) {
    done.problem = (error as Error).message;
  }
  return done;
}

parentPort?.on('message', (job: CullJob) => {
  void cullOne(job).then((done) => parentPort!.postMessage(done));
});
