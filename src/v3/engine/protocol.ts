/** Messages between the V3 engine and its workers. Types only. */
import type { PhotoEdit } from '../../core/photoEdits';
import type { V3AutoResult, V3Box, V3Exif, V3ExportFormat, V3FormatId, V3FrameFit, V3Kind, V3Measures } from '../contract';
import type { V3Hold } from './formats';

// ------------------------------------------------------------------ measure worker

export interface MeasureJob {
  type: 'measure';
  job: number;
  /** The original file (read for EXIF and, for RAW, its embedded preview). */
  file: Blob;
  name: string;
  kind: V3Kind;
  /** A picture to measure instead of the file (a decoded HEIC). */
  picture?: Blob;
  /** A RAW developed from its sensor data (the decoder's rgb16 layout, handed over), for a RAW with no preview inside. */
  sensor?: ArrayBuffer;
}

export type MeasureReply =
  | { type: 'measured'; job: number; exif: V3Exif; measures: V3Measures; thumb: Blob; width: number; height: number }
  | { type: 'failed'; job: number; exif: V3Exif; problem: string };

// ------------------------------------------------------------------ edit worker

/** The picture to work on: a developed RAW (the decoder's rgb16 layout, handed over) or a picture file to decode. */
export type EditSource = { buffer: ArrayBuffer } | { picture: Blob };

export interface AnalyseJob {
  type: 'analyse';
  job: number;
  id: string;
  source: EditSource;
  iso?: number;
  focusBox: V3Box | null;
  /** A recipe to show instead of the automatic one (restored from an earlier session, or a reload after eviction). */
  recipe: PhotoEdit | null;
  strength: number;
}

export interface RenderJob { type: 'render'; job: number; id: string; recipe: PhotoEdit }

export interface ExportJob {
  type: 'export';
  job: number;
  source: EditSource;
  recipe: PhotoEdit;
  format: V3ExportFormat;
  quality: number;
  /** Every format to make from this one develop (formats.ts plans each on the edited picture). */
  formats: V3FormatId[];
  /** What the crops hold: the subject (medium/high confidence) and the camera's AF box. */
  hold: V3Hold;
}

/** One file from an export job. */
export interface ExportedOutput { format: V3FormatId; file: Blob; width: number; height: number; fit: V3FrameFit }

export interface ForgetJob { type: 'forget'; id?: string }

export type EditJob = AnalyseJob | RenderJob | ExportJob | ForgetJob;

export type EditReply =
  /** The worker has begun this job (its time limit starts now, not while it waits behind others). */
  | { type: 'started'; job: number }
  | { type: 'progress'; job: number; step: 'decoding' | 'subject' | 'auto' | 'rendering' | 'encoding'; progress: number }
  | {
    type: 'analysed'; job: number; id: string; auto: V3AutoResult; recipe: PhotoEdit;
    before: Blob; after: Blob; mask: Blob | null; pixels: { width: number; height: number };
  }
  | { type: 'rendered'; job: number; id: string; after: Blob }
  /** The worker no longer holds this photo's working copy (memory): develop it again. */
  | { type: 'missing'; job: number; id: string }
  | { type: 'exported'; job: number; files: ExportedOutput[] }
  | { type: 'error'; job: number; message: string };
