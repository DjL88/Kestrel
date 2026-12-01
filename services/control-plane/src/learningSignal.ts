/**
 * Opt-in learning signal (backend item 4): how people corrected a suggestion, kept as calibration data for the
 * decision maker. Off by default, a separate consent from managed AI, revocable, and withdrawing deletes what was stored.
 * A signal is numbers and fixed words only: no photo, no file name, no free text, no account id (a pseudonym is stored so
 * deletion works), no timestamp finer than a day. In-memory sink here; Firestore sink beside it, not wired until approved.
 */
import { sha256Hex } from './crypto.ts';

/** The pseudonym learning records are kept under (opting out and account deletion both delete by it). */
export const learningSubjectFor = (accountId: string) => sha256Hex(`learning:${accountId}`);

export const LEARNING_SOURCES = ['gemini', 'byo', 'on-device'] as const;
export const LEARNING_CAPABILITIES = ['colour', 'exposure', 'subject', 'species', 'crop', 'auto-edit'] as const;
export const LEARNING_ACTIONS = ['accepted', 'edited', 'rejected'] as const;

export interface LearningRecord {
  subject: string; receivedDay: string;
  source: typeof LEARNING_SOURCES[number]; capability: typeof LEARNING_CAPABILITIES[number]; action: typeof LEARNING_ACTIONS[number];
  candidateRank?: number; proposal: Record<string, number>; final: Record<string, number>; appVersion: string;
  /** Capability 'auto-edit' only: the device's random id for this record, so a later version replaces it (latest wins). */
  ref?: string;
  /** Capability 'auto-edit' only: fixed words and buckets about the photo, never the photo (see AUTO_EDIT_* below). */
  context?: AutoEditContext;
}

// ---- Automatic edit learning (V3, owner 30 Nov 2026): Auto's proposal vs the final edit, with the camera.

/** The sliders an auto-edit record may carry (src/core/editLearning.ts LEARNED_SLIDERS). Any other key is refused. */
export const AUTO_EDIT_SLIDERS = ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'warmth', 'tint', 'vibrance'] as const;
/** Each slider's range (src/core/editLearning.ts SLIDER_RANGE). */
export const AUTO_EDIT_RANGE: Record<typeof AUTO_EDIT_SLIDERS[number], number> = {
  exposure: 5, contrast: 2, highlights: 2, shadows: 2, whites: 2, blacks: 2, warmth: 1, tint: 1, vibrance: 2,
};
export const AUTO_EDIT_SUBJECT_KINDS = [
  'bird', 'mammal', 'animal', 'dog', 'cat', 'horse', 'insect', 'butterfly', 'aircraft', 'helicopter', 'vehicle', 'boat', 'train',
  'person', 'flower', 'plant', 'landscape', 'seascape', 'sky', 'night-sky', 'building', 'scene',
] as const;
export const AUTO_EDIT_SCENES = ['landscape', 'seascape', 'sky', 'night-sky', 'building', 'scene'] as const;
/** What is behind the subject, from the app's own labels (src/core/editLearning.ts backdropOf); never a claim of flight. */
export const AUTO_EDIT_BACKDROPS = ['open-sky', 'other', 'unknown'] as const;
export const AUTO_EDIT_ISO = [100, 200, 400, 800, 1600, 3200, 6400, 12800, 25600, 51200, 102400] as const;
export const AUTO_EDIT_SHUTTER = ['faster-1/2000', '1/2000-1/500', '1/500-1/125', '1/125-1/30', '1/30-1/4', 'slower-1/4'] as const;
/** A camera or lens name: letters, digits, spaces and . + - / ( ) only (the app's own tidy), so free text never fits. */
export const NAME_PART = /^[A-Za-z0-9 .+\-/()]{1,40}$/;
export const LENS_NAME = /^[A-Za-z0-9 .+\-/()]{1,60}$/;

export interface AutoEditContext {
  camera: { make: string; model: string } | null;
  lens: string | null;
  iso: typeof AUTO_EDIT_ISO[number] | null;
  shutter: typeof AUTO_EDIT_SHUTTER[number] | null;
  subjectKind: typeof AUTO_EDIT_SUBJECT_KINDS[number] | null;
  scene: typeof AUTO_EDIT_SCENES[number] | null;
  backdrop: typeof AUTO_EDIT_BACKDROPS[number];
  strength: number;
  tuning: Record<string, number> | null;
}

/** "nikon|z 8": the field fine-tuning groups by (lower case so "NIKON" and "Nikon" are one camera). */
export const cameraKeyOf = (camera: AutoEditContext['camera']) => camera ? `${camera.make}|${camera.model}`.toLowerCase() : 'unknown';

/** How long an auto-edit record is kept before Firestore's TTL deletes it (runbook: 24 months). */
export const AUTO_EDIT_RETENTION_DAYS = 730;
export const AUTO_EDIT_BATCH_MAX = 50;

export interface LearningSink {
  getConsent(subject: string): Promise<boolean>;
  setConsent(subject: string, consent: boolean): Promise<void>;
  append(record: LearningRecord): Promise<void>;
  /** Returns how many records were removed. */
  deleteBySubject(subject: string): Promise<number>;
}

export class MemoryLearningSink implements LearningSink {
  private consent = new Map<string, boolean>();
  private records: LearningRecord[] = [];
  async getConsent(s: string) { return this.consent.get(s) === true; }
  async setConsent(s: string, c: boolean) { this.consent.set(s, c); }
  async append(r: LearningRecord) {
    // Auto-edit records replace an earlier version of the same device record (latest wins), as in Firestore.
    if (r.ref) this.records = this.records.filter((x) => !(x.subject === r.subject && x.ref === r.ref));
    this.records.push(structuredClone(r));
  }
  async deleteBySubject(s: string) { const n = this.records.length; this.records = this.records.filter((r) => r.subject !== s); return n - this.records.length; }
  count() { return this.records.length; }
  all() { return this.records.map((r) => structuredClone(r)); }
}
