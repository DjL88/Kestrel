/**
 * Pre-warm: getting the likely picks ready before the person presses Edit (owner, 1 Dec 2026: "if there is processing
 * space, maybe we can pre-warm the photos so there's less processing when opening them"). Pure, tested in
 * prewarmPlan.test.ts. The V3 engine asks it how many photos it may get ready and in what order; the pipeline then
 * half-develops and analyses them in the background at the lowest priority, and Edit takes those develops instead of
 * developing again (#2113).
 *
 * The rules:
 * - off when the person switched it off in Settings, and once the person has chosen picks (then they are edited instead);
 * - on a phone or tablet only while charging, or above half battery; an unknown battery there means no;
 * - never more photos than half the pipeline's memory budget can hold as half-size develops (each is kept until Edit),
 *   and never more than MAX_PREWARM;
 * - the order is the one "Edit N picks" would choose, best first: Best of bursts, then Good, each by measured score.
 */
import type { PickItem } from './shootPicks';

/** Memory one 45 MP half-size develop holds while it waits for Edit (16-bit RGB at half the width and height), in MB. */
export const HELD_HALF_DEVELOP_MB = 80;
export const MAX_PREWARM = 12;
/** On a phone or tablet: below this battery level (0..1), and not charging, nothing is pre-warmed. */
export const PREWARM_MIN_BATTERY = 0.5;

export interface PrewarmInput {
  enabled: boolean;
  /** Photos the person has already picked. */
  picked: number;
  /** The pipeline's memory budget (pipelineScheduler.ts planPool). */
  memoryBudgetMB: number;
  /** A phone or tablet (touch first, no hover). */
  phone: boolean;
  /** The battery as the platform reports it; null when it does not. */
  battery: { charging: boolean; level: number } | null;
}

export type PrewarmBlock = 'off' | 'picked' | 'battery' | 'memory';

export function prewarmLimit(input: PrewarmInput): { limit: number; blocked: PrewarmBlock | null } {
  if (!input.enabled) return { limit: 0, blocked: 'off' };
  if (input.picked > 0) return { limit: 0, blocked: 'picked' };
  if (input.phone && (!input.battery || (!input.battery.charging && !(input.battery.level >= PREWARM_MIN_BATTERY)))) return { limit: 0, blocked: 'battery' };
  const byMemory = Math.floor((Math.max(0, input.memoryBudgetMB) * 0.5) / HELD_HALF_DEVELOP_MB);
  if (byMemory < 1) return { limit: 0, blocked: 'memory' };
  return { limit: Math.min(MAX_PREWARM, byMemory), blocked: null };
}

export interface PrewarmCandidate { id: string; tier: 'best' | 'good' | 'review' | null; score: number }

/**
 * The photos to get ready, in order: of those "Edit N picks" would choose (`chosen`), Best first, then Good, each by
 * measured score; never a photo held for review; at most `limit`.
 */
export function prewarmOrder(chosen: readonly string[], candidates: readonly PrewarmCandidate[], limit: number): string[] {
  if (limit <= 0) return [];
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const rank = (tier: PrewarmCandidate['tier']) => (tier === 'best' ? 0 : tier === 'good' ? 1 : 2);
  return chosen
    .map((id) => byId.get(id))
    .filter((c): c is PrewarmCandidate => !!c && c.tier !== 'review')
    .sort((a, b) => rank(a.tier) - rank(b.tier) || b.score - a.score)
    .slice(0, limit)
    .map((c) => c.id);
}

export type { PickItem };
