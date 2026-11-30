/**
 * Fine-tune proposal for Auto (owner, 30 Nov 2026). Reads edit-learning records, either a device's "Save my edit history"
 * file or a Firestore export of `learning_signals` (capability 'auto-edit', one JSON document per line or a JSON array),
 * and writes a REVIEWABLE proposal of default adjustments per camera model and per subject kind, with sample counts,
 * how many people they came from and a confidence word. It never changes Auto: a person reads the proposal and decides
 * what, if anything, goes into src/core.
 *
 *   npx tsx tools/learning/proposeAutoDefaults.ts <export.json|.ndjson> [more files] [--out proposal.json]
 *
 * Each person counts once per group: a person's own median correction first, then the median across people, so one
 * busy photographer cannot set a default for everyone. Values are shrunk toward 0 with few people and clamped to the
 * same safe bounds as the on-device tuning (src/core/editLearning.ts BIAS_LIMITS).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import {
  BIAS_DEADBAND, BIAS_LIMITS, LEARNED_SLIDERS, cameraLabel, sanitiseEditRecord, type EditRecord, type LearnedSlider,
} from '../../src/core/editLearning';

export interface PersonRecord { person: string; record: EditRecord }

/** At least this many records and people before a group gets a proposal at all. */
export const MIN_RECORDS = 30;
export const MIN_PEOPLE = 3;
const SHRINK_PEOPLE = 3;

/** One Firestore `learning_signals` document (auto-edit) to an EditRecord; null for anything else. */
export function fromFirestoreDoc(doc: Record<string, unknown>): PersonRecord | null {
  if (doc.capability !== 'auto-edit' || !doc.context || typeof doc.context !== 'object') return null;
  const c = doc.context as Record<string, unknown>;
  const day = typeof doc.receivedDay === 'string' ? doc.receivedDay : '';
  const record = sanitiseEditRecord({
    v: 1, day, appVersion: doc.appVersion, camera: c.camera, lens: c.lens, iso: c.iso, shutter: c.shutter, subjectKind: c.subjectKind,
    scene: c.scene, backdrop: c.backdrop, strength: c.strength, action: doc.action, proposal: doc.proposal, final: doc.final, tuning: c.tuning ?? undefined,
  });
  return record ? { person: typeof doc.subject === 'string' ? doc.subject : 'unknown', record } : null;
}

/** Records from one file's text: a device export, a JSON array of Firestore documents, or one document per line. */
export function readRecords(text: string, fileName = 'input'): PersonRecord[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('{') && !trimmed.includes('\n{')) {
    const value = JSON.parse(trimmed) as Record<string, unknown>;
    if (value.kind === 'inflight-edit-history' && Array.isArray(value.records)) {
      return value.records.map(sanitiseEditRecord).filter((r): r is EditRecord => r !== null).map((record) => ({ person: `device:${fileName}`, record }));
    }
    const one = fromFirestoreDoc(value);
    return one ? [one] : [];
  }
  const docs: unknown[] = trimmed.startsWith('[') ? JSON.parse(trimmed) as unknown[] : trimmed.split('\n').filter(Boolean).map((line) => JSON.parse(line) as unknown);
  return docs.map((d) => (d && typeof d === 'object' ? fromFirestoreDoc(d as Record<string, unknown>) : null)).filter((r): r is PersonRecord => r !== null);
}

const median = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length ? (s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2) : 0;
};
const quantile = (values: number[], q: number) => {
  const s = [...values].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))] : 0;
};
const round = (v: number) => Math.round(v * 100) / 100;

export interface SliderProposal { value: number; medianOfPeople: number; spread: [number, number]; agreeing: number }
export interface GroupProposal {
  group: string; records: number; people: number; confidence: 'low' | 'medium' | 'high';
  adjustments: Partial<Record<LearnedSlider, SliderProposal>>;
}

export function proposeFor(group: string, items: readonly PersonRecord[]): GroupProposal | null {
  const used = items.filter((i) => i.record.action !== 'rejected');
  const byPerson = new Map<string, EditRecord[]>();
  for (const { person, record } of used) byPerson.set(person, [...(byPerson.get(person) ?? []), record]);
  const people = byPerson.size;
  if (used.length < MIN_RECORDS || people < MIN_PEOPLE) return null;
  const adjustments: GroupProposal['adjustments'] = {};
  let agreeTotal = 0;
  let counted = 0;
  for (const field of LEARNED_SLIDERS) {
    const deltas = used.map(({ record }) => (record.final[field] ?? 0) - (record.proposal[field] ?? 0));
    const perPerson = [...byPerson.values()].map((list) => median(list.map((r) => (r.final[field] ?? 0) - (r.proposal[field] ?? 0))));
    const centre = median(perPerson);
    if (Math.abs(centre) < BIAS_DEADBAND[field]) continue;
    const agreeing = perPerson.filter((d) => Math.sign(d) === Math.sign(centre)).length / people;
    if (agreeing < 0.6) continue;
    const value = round(Math.max(-BIAS_LIMITS[field], Math.min(BIAS_LIMITS[field], centre * (people / (people + SHRINK_PEOPLE)))));
    adjustments[field] = { value, medianOfPeople: round(centre), spread: [round(quantile(deltas, 0.25)), round(quantile(deltas, 0.75))], agreeing: round(agreeing) };
    agreeTotal += agreeing;
    counted += 1;
  }
  const agree = counted ? agreeTotal / counted : 0;
  const confidence = people >= 30 && used.length >= 300 && agree >= 0.75 ? 'high' : people >= 10 && used.length >= 100 ? 'medium' : 'low';
  return { group, records: used.length, people, confidence, adjustments };
}

export function propose(items: readonly PersonRecord[], todayMs = Date.now()) {
  const group = (key: (r: EditRecord) => string | null) => {
    const groups = new Map<string, PersonRecord[]>();
    for (const item of items) { const k = key(item.record); if (k) groups.set(k, [...(groups.get(k) ?? []), item]); }
    return [...groups.entries()].map(([k, list]) => proposeFor(k, list) ?? { group: k, records: list.length, people: new Set(list.map((i) => i.person)).size, confidence: 'not enough' as const, adjustments: {} as GroupProposal['adjustments'] })
      .sort((a, b) => b.records - a.records);
  };
  return {
    kind: 'inflight-auto-default-proposal', version: 1, day: new Date(todayMs).toISOString().slice(0, 10),
    status: 'PROPOSAL ONLY. Never applied automatically: a person reviews it and decides what changes in src/core.',
    rules: { minRecords: MIN_RECORDS, minPeople: MIN_PEOPLE, eachPersonCountsOnce: true, rejectedIgnored: true, limits: BIAS_LIMITS },
    input: { records: items.length, people: new Set(items.map((i) => i.person)).size },
    perCamera: group((r) => cameraLabel(r.camera)),
    perSubjectKind: group((r) => r.subjectKind),
  };
}

function main(argv: string[]) {
  const outAt = argv.indexOf('--out');
  const out = outAt >= 0 ? argv[outAt + 1] : null;
  const files = argv.filter((_, i) => outAt < 0 || (i !== outAt && i !== outAt + 1));
  if (!files.length) { console.error('Usage: npx tsx tools/learning/proposeAutoDefaults.ts <export.json|.ndjson>... [--out proposal.json]'); process.exit(2); }
  const items = files.flatMap((file) => readRecords(readFileSync(file, 'utf8'), file));
  const text = `${JSON.stringify(propose(items), null, 2)}\n`;
  if (out) writeFileSync(out, text); else process.stdout.write(text);
}

if (process.argv[1] && /proposeAutoDefaults\.ts$/.test(process.argv[1])) main(process.argv.slice(2));
