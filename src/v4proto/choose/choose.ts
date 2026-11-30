/**
 * Choose: bursts (photos taken close together that look alike) and a suggested tier with plain reasons.
 * The app never rejects: "Have a look" means a person should decide. A person's keep or stars always win.
 */
import { hashDistance } from '../measure/measure';
import type { Measures, Tier } from '../engine/types';

export interface ChooseInput { id: string; takenAt: number | null; order: number; measures: Measures | null; iso?: number }
export interface ChooseResult { burst: { id: string; size: number; rank: number }; tier: Tier | null; reasons: string[] }

const BURST_GAP_MS = 2000;
const BURST_HASH = 14;

/** A 0..100 score for ranking within a burst and across the shoot. */
export function score(m: Measures): number {
  const sharp = m.subjectSharpness.known ? 0.5 * m.subjectSharpness.value + 0.5 * (m.sharpness.known ? m.sharpness.value : 0) : (m.sharpness.known ? m.sharpness.value : 0);
  const exposure = 1 - Math.min(1, Math.abs(m.lightness - 0.55) / 0.45);
  const clipping = Math.min(1, m.clippedHighlights * 20 + Math.max(0, m.clippedShadows - 0.1) * 5);
  return Math.round(100 * (0.7 * sharp + 0.3 * exposure) * (1 - 0.4 * clipping));
}

export function reasonsFor(m: Measures, rank: number, size: number): string[] {
  const out: string[] = [];
  if (m.subjectSharpness.known) {
    if (m.subjectSharpness.value > 0.8) out.push('Sharp where the subject is.');
    else if (m.subjectSharpness.value < 0.5) out.push('The subject is softer than other parts of the picture.');
  } else if (m.sharpness.known) {
    out.push(m.sharpness.value > 0.6 ? 'Sharp detail in the picture.' : 'No part of the picture is crisply sharp.');
  }
  if (m.clippedHighlights > 0.02) out.push('Some bright areas are pure white.');
  else if (m.lightness < 0.25) out.push('Very dark overall.');
  else if (m.lightness > 0.85) out.push('Very bright overall.');
  else out.push('Exposure is fine.');
  if (size > 1) out.push(rank === 0 ? `Sharpest of its burst of ${size}.` : `Number ${rank + 1} of a burst of ${size}.`);
  return out;
}

/**
 * The first line of the reasons: why this tier and not the next one up, in words a person can check. Scores are the
 * same 0 to 100 used to rank (sharpness 70%, exposure 30%, less for clipped areas); "Best" is the top quarter of this
 * shoot, at least 45, and first pick of its burst.
 */
export function verdictFor(tier: Tier, m: Measures, sc: number, bestFrom: number, rank: number, size: number, soft: boolean): string {
  if (tier === 'look') {
    return soft
      ? 'Have a look: the subject may not be sharp. You decide; nothing is skipped for you.'
      : `Have a look: ${Math.round(m.clippedHighlights * 100)}% of the picture is pure white. You decide; nothing is skipped for you.`;
  }
  if (tier === 'best') return `Best: the first pick of ${size > 1 ? `its burst of ${size}` : 'its moment'}, and in the top quarter of this shoot (scores ${sc}; Best starts at ${bestFrom}).`;
  if (rank > 0) return `Good, not Best: number ${rank + 1} of a burst of ${size}. The first pick of the burst scores higher.`;
  return `Good, not Best: scores ${sc}, and Best starts at ${bestFrom} for this shoot. ${weakest(m)}`;
}

/** The measurement holding a photo back most, as one sentence. */
function weakest(m: Measures): string {
  const sharp = m.subjectSharpness.known ? m.subjectSharpness.value : m.sharpness.known ? m.sharpness.value : null;
  const exposure = 1 - Math.min(1, Math.abs(m.lightness - 0.55) / 0.45);
  if (m.clippedHighlights > 0.02) return 'Some bright areas are pure white.';
  if (sharp !== null && sharp < exposure) return `Sharpness is what holds it back (${Math.round(sharp * 100)} of 100).`;
  return m.lightness < 0.55 ? 'It is darker than ideal; the edit can lift it.' : 'It is brighter than ideal; the edit can bring it down.';
}

export function choose(items: readonly ChooseInput[]): Map<string, ChooseResult> {
  const sorted = [...items].sort((a, b) => (a.takenAt ?? a.order) - (b.takenAt ?? b.order) || a.order - b.order);
  const groups: ChooseInput[][] = [];
  for (const item of sorted) {
    const last = groups[groups.length - 1];
    const prev = last?.[last.length - 1];
    const closeInTime = prev && item.takenAt !== null && prev.takenAt !== null && Math.abs(item.takenAt - prev.takenAt) <= BURST_GAP_MS;
    const alike = prev?.measures && item.measures && hashDistance(prev.measures.dhash, item.measures.dhash) <= BURST_HASH;
    if (last && closeInTime && alike) last.push(item); else groups.push([item]);
  }
  const results = new Map<string, ChooseResult>();
  const scores: number[] = [];
  for (const item of items) if (item.measures) scores.push(score(item.measures));
  scores.sort((a, b) => b - a);
  const bestLine = scores[Math.floor(scores.length * 0.25)] ?? 0;
  for (const group of groups) {
    const ranked = [...group].sort((a, b) => (b.measures ? score(b.measures) : -1) - (a.measures ? score(a.measures) : -1));
    ranked.forEach((item, rank) => {
      const m = item.measures;
      const burst = { id: ranked[0].id, size: group.length, rank };
      if (!m) { results.set(item.id, { burst, tier: null, reasons: [] }); return; }
      const sc = score(m);
      const soft = m.subjectSharpness.known ? m.subjectSharpness.value < 0.45 : m.sharpness.known && m.sharpness.value < 0.25;
      const tier: Tier = soft || m.clippedHighlights > 0.08 ? 'look' : rank === 0 && sc >= bestLine && sc >= 45 ? 'best' : 'good';
      const verdict = verdictFor(tier, m, sc, Math.max(45, bestLine), rank, group.length, soft);
      results.set(item.id, { burst, tier, reasons: [verdict, ...reasonsFor(m, rank, group.length)] });
    });
  }
  return results;
}
