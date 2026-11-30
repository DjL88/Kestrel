/**
 * The calibration kit's verdicts: pure functions from measured rows to PASS / FAIL / NOT RUN lines. No file access, so
 * the same numbers always give the same summary (stats.test.ts).
 *
 * The kit's own targets live in CAL_TARGET. The RAW targets are the RAW quality gate's (scripts/raw-gate/gate.ts), so
 * both tools judge the develop the same way. The mask and auto-edit targets are this kit's provisional ones, written down
 * here so a change to them is a reviewed change, never a quiet one.
 */
import { TARGET as RAW_TARGET } from '../raw-gate/gate';

export type Verdict = 'PASS' | 'FAIL' | 'NOT RUN';
export type Tier = 'best' | 'good' | 'review';

export const CAL_TARGET = {
  /** No 4 or 5 star photo is tiered Review (the owner's favourites must never be hidden among the doubtful ones). */
  favouritesInReview: 0,
  /** No photo the owner rejected is tiered Best. */
  rejectsInBest: 0,
  /** Mean subject-mask IoU, by subject size (share of the frame). Provisional. */
  maskIouLarge: 0.75,
  maskIouMedium: 0.6,
  maskIouSmall: 0.4,
  /** The auto edit may add at most this share of the frame as clipped highlights (0.001 = 0.1 % of the pixels). */
  autoAddedClipping: 0.001,
  /** ... and at most this share as crushed shadows. */
  autoAddedCrush: 0.002,
  raw: RAW_TARGET,
} as const;

export interface SummaryRow { area: string; check: string; verdict: Verdict; detail: string }

// ---------------------------------------------------------------- culling against the owner's own ratings

export interface CullRow { name: string; tier: Tier | null; rating: number | null; rejected: boolean; groupId: string; groupRank: number }

export interface RatingAgreement {
  rated: number;
  favourites: number;
  favouritesBestOrGood: number;
  favouritesInReview: string[];
  rejects: number;
  rejectsInBest: string[];
  /** Groups holding at least one favourite, and how many of those put a favourite first. */
  groupsWithFavourite: number;
  groupsLedByFavourite: number;
}

export const isFavourite = (r: CullRow) => !r.rejected && (r.rating ?? 0) >= 4;

export function ratingAgreement(rows: readonly CullRow[]): RatingAgreement {
  const measured = rows.filter((r) => r.tier !== null);
  const favourites = measured.filter(isFavourite);
  const rejects = measured.filter((r) => r.rejected);
  const groups = new Map<string, CullRow[]>();
  for (const r of measured) groups.set(r.groupId, [...(groups.get(r.groupId) ?? []), r]);
  let withFav = 0, ledByFav = 0;
  for (const members of groups.values()) {
    if (!members.some(isFavourite)) continue;
    withFav += 1;
    const top = members.reduce((a, b) => (b.groupRank < a.groupRank ? b : a));
    if (isFavourite(top)) ledByFav += 1;
  }
  return {
    rated: measured.filter((r) => r.rejected || (r.rating ?? 0) > 0).length,
    favourites: favourites.length,
    favouritesBestOrGood: favourites.filter((r) => r.tier === 'best' || r.tier === 'good').length,
    favouritesInReview: favourites.filter((r) => r.tier === 'review').map((r) => r.name),
    rejects: rejects.length,
    rejectsInBest: rejects.filter((r) => r.tier === 'best').map((r) => r.name),
    groupsWithFavourite: withFav,
    groupsLedByFavourite: ledByFav,
  };
}

const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)} %` : '–');
const list = (names: readonly string[], max = 6) => names.slice(0, max).join(', ') + (names.length > max ? ` and ${names.length - max} more` : '');

export function cullVerdicts(a: RatingAgreement): SummaryRow[] {
  const rows: SummaryRow[] = [];
  rows.push(a.favourites
    ? {
      area: 'Culling', check: 'No favourite (4–5★) tiered Review',
      verdict: a.favouritesInReview.length <= CAL_TARGET.favouritesInReview ? 'PASS' : 'FAIL',
      detail: `${a.favouritesBestOrGood} of ${a.favourites} favourites tiered Best or Good (${pct(a.favouritesBestOrGood, a.favourites)})` +
        (a.favouritesInReview.length ? `; in Review: ${list(a.favouritesInReview)}` : ''),
    }
    : { area: 'Culling', check: 'No favourite (4–5★) tiered Review', verdict: 'NOT RUN', detail: 'No photo has a 4 or 5 star rating in its file or an XMP sidecar.' });
  rows.push(a.rejects
    ? {
      area: 'Culling', check: 'No reject tiered Best',
      verdict: a.rejectsInBest.length <= CAL_TARGET.rejectsInBest ? 'PASS' : 'FAIL',
      detail: `${a.rejectsInBest.length} of ${a.rejects} rejects tiered Best (${pct(a.rejectsInBest.length, a.rejects)})` +
        (a.rejectsInBest.length ? `: ${list(a.rejectsInBest)}` : ''),
    }
    : { area: 'Culling', check: 'No reject tiered Best', verdict: 'NOT RUN', detail: 'No photo is marked rejected (rating −1) in its file or an XMP sidecar.' });
  return rows;
}

/** Figures with no target, shown under the summary. */
export function cullFacts(a: RatingAgreement): string[] {
  const out: string[] = [];
  if (a.rated) out.push(`${a.rated} photos carry your rating or reject mark (from the file or an XMP sidecar).`);
  if (a.groupsWithFavourite) out.push(`${a.groupsLedByFavourite} of ${a.groupsWithFavourite} bursts or groups holding a favourite put a favourite first (${pct(a.groupsLedByFavourite, a.groupsWithFavourite)}).`);
  return out;
}

// ---------------------------------------------------------------- RAW develop against the camera's JPEG

export interface RawRow { name: string; detailRatio: number; gradientRatio: number; noiseRatio: number; dE: number; dL: number; toneMaxDiff: number }

/** Geometric mean (for ratios). */
export function geoMean(values: readonly number[]): number {
  const ok = values.filter((v) => v > 0 && Number.isFinite(v));
  return ok.length ? Math.exp(ok.reduce((s, v) => s + Math.log(v), 0) / ok.length) : NaN;
}
export const mean = (values: readonly number[]) => (values.length ? values.reduce((s, v) => s + v, 0) / values.length : NaN);

export function rawVerdicts(rows: readonly RawRow[]): SummaryRow[] {
  const T = CAL_TARGET.raw;
  if (!rows.length) return [{ area: 'RAW vs camera JPEG', check: 'Detail, tone and colour', verdict: 'NOT RUN', detail: 'No RAW file with an embedded camera JPEG was developed.' }];
  const f = (v: number, d = 3) => (Number.isFinite(v) ? v.toFixed(d) : '–');
  const check = (check: string, values: number[], ok: (v: number) => boolean, summary: string, digits = 3): SummaryRow => {
    const failing = rows.map((r, i) => ({ name: r.name, v: values[i] })).filter((x) => !ok(x.v));
    return {
      area: 'RAW vs camera JPEG', check, verdict: failing.length ? 'FAIL' : 'PASS',
      detail: `${summary}; ${rows.length - failing.length} of ${rows.length} files meet it` +
        (failing.length ? `; misses: ${list(failing.map((x) => `${x.name} ${f(x.v, digits)}`), 3)}` : ''),
    };
  };
  return [
    check(`Detail ratio ≥ ${T.detailRatio.toFixed(1)}`, rows.map((r) => r.detailRatio), (v) => v >= T.detailRatio, `geometric mean ${f(geoMean(rows.map((r) => r.detailRatio)))}`),
    check(`Edge ratio ≥ ${T.gradientRatio.toFixed(1)}`, rows.map((r) => r.gradientRatio), (v) => v >= T.gradientRatio, `geometric mean ${f(geoMean(rows.map((r) => r.gradientRatio)))}`),
    check(`Noise ratio ≤ ${T.noiseRatio.toFixed(1)}`, rows.map((r) => r.noiseRatio), (v) => v <= T.noiseRatio, `geometric mean ${f(geoMean(rows.map((r) => r.noiseRatio)))}`),
    check(`Colour difference ΔE ≤ ${T.dE.toFixed(1)}`, rows.map((r) => r.dE), (v) => v <= T.dE, `mean ${f(mean(rows.map((r) => r.dE)), 2)}`, 2),
    check(`Lightness offset |ΔL| ≤ ${T.dL.toFixed(1)}`, rows.map((r) => r.dL), (v) => Math.abs(v) <= T.dL, `mean ${f(mean(rows.map((r) => r.dL)), 2)}`, 2),
    check(`Tone curve gap ≤ ${T.toneMaxDiff.toFixed(1)}`, rows.map((r) => r.toneMaxDiff), (v) => v <= T.toneMaxDiff, `mean ${f(mean(rows.map((r) => r.toneMaxDiff)), 2)}`, 2),
  ];
}

// ---------------------------------------------------------------- subject mask against the owner's own masks

export interface MaskRow { name: string; iou: number; boundaryF: number; truthShare: number; confidence: string }

export const MASK_BUCKETS = [
  { key: 'small', label: 'Small subject (< 0.5 % of the frame)', test: (s: number) => s < 0.005, target: CAL_TARGET.maskIouSmall },
  { key: 'medium', label: 'Medium subject (0.5 % to 2 %)', test: (s: number) => s >= 0.005 && s < 0.02, target: CAL_TARGET.maskIouMedium },
  { key: 'large', label: 'Large subject (≥ 2 %)', test: (s: number) => s >= 0.02, target: CAL_TARGET.maskIouLarge },
] as const;

export interface MaskBucket { key: string; label: string; n: number; meanIou: number; meanBoundaryF: number; target: number }

export function maskBuckets(rows: readonly MaskRow[]): MaskBucket[] {
  return MASK_BUCKETS.map((b) => {
    const sel = rows.filter((r) => b.test(r.truthShare));
    return { key: b.key, label: b.label, n: sel.length, meanIou: mean(sel.map((r) => r.iou)), meanBoundaryF: mean(sel.map((r) => r.boundaryF)), target: b.target };
  });
}

export function maskVerdicts(rows: readonly MaskRow[], masksGiven: boolean): SummaryRow[] {
  if (!masksGiven) return [{ area: 'Subject mask', check: 'IoU against your masks', verdict: 'NOT RUN', detail: 'No --masks folder given. The overlays are shown below for you to judge by eye.' }];
  if (!rows.length) return [{ area: 'Subject mask', check: 'IoU against your masks', verdict: 'NOT RUN', detail: 'No mask in the --masks folder matched a developed photo by name.' }];
  return maskBuckets(rows).filter((b) => b.n).map((b) => ({
    area: 'Subject mask', check: `${b.label}: mean IoU ≥ ${b.target.toFixed(2)}`,
    verdict: b.meanIou >= b.target ? 'PASS' : 'FAIL',
    detail: `mean IoU ${b.meanIou.toFixed(3)}, boundary F ${b.meanBoundaryF.toFixed(3)}, ${b.n} photo${b.n === 1 ? '' : 's'}`,
  }));
}

// ---------------------------------------------------------------- auto edit

export interface AutoRow { name: string; verdict: string; clippedBefore: number; clippedAfter: number; crushedBefore: number; crushedAfter: number; blocked: string | null }

export function autoVerdicts(rows: readonly AutoRow[]): SummaryRow[] {
  if (!rows.length) return [{ area: 'Auto edit', check: 'Before and after', verdict: 'NOT RUN', detail: 'No photo was developed.' }];
  const rendered = rows.filter((r) => !r.blocked);
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.verdict, (counts.get(r.verdict) ?? 0) + 1);
  const said = [...counts].map(([k, n]) => `${n} ${k}`).join(', ');
  const clipped = rendered.filter((r) => r.clippedAfter - r.clippedBefore > CAL_TARGET.autoAddedClipping).map((r) => r.name);
  const crushed = rendered.filter((r) => r.crushedAfter - r.crushedBefore > CAL_TARGET.autoAddedCrush).map((r) => r.name);
  const blocked = rows.filter((r) => r.blocked).map((r) => r.name);
  const out: SummaryRow[] = [
    { area: 'Auto edit', check: `Adds no clipped highlights (≤ ${(CAL_TARGET.autoAddedClipping * 100).toFixed(1)} % of the frame)`, verdict: clipped.length ? 'FAIL' : 'PASS',
      detail: `${rendered.length - clipped.length} of ${rendered.length} edits within the limit` + (clipped.length ? `; over: ${list(clipped)}` : '') + `. Verdicts: ${said}.` },
    { area: 'Auto edit', check: `Crushes no shadows (≤ ${(CAL_TARGET.autoAddedCrush * 100).toFixed(1)} % of the frame)`, verdict: crushed.length ? 'FAIL' : 'PASS',
      detail: `${rendered.length - crushed.length} of ${rendered.length} edits within the limit` + (crushed.length ? `; over: ${list(crushed)}` : '') },
  ];
  if (blocked.length) out.push({ area: 'Auto edit', check: 'Every edit renders at 16 bits', verdict: 'FAIL', detail: `Not renderable: ${list(blocked)}` });
  return out;
}

// ---------------------------------------------------------------- reading

export function readVerdict(total: number, failed: readonly { name: string; problem: string }[], skipped: readonly { name: string; problem: string }[]): SummaryRow {
  return {
    area: 'Reading', check: 'Every photo read', verdict: total === 0 ? 'NOT RUN' : failed.length ? 'FAIL' : 'PASS',
    detail: `${total - failed.length - skipped.length} of ${total} photos measured` +
      (failed.length ? `; could not read: ${list(failed.map((f) => `${f.name} (${f.problem})`), 4)}` : '') +
      (skipped.length ? `; skipped: ${list(skipped.map((f) => `${f.name} (${f.problem})`), 4)}` : ''),
  };
}

// ---------------------------------------------------------------- ratings from XMP text

/** The xmp:Rating in an XMP packet or sidecar, as text (attribute or element form), or null. */
export function xmpRatingText(xmp: string): string | null {
  const m = /xmp:Rating\s*=\s*["'](-?\d+(?:\.\d+)?)["']/.exec(xmp) ?? /<xmp:Rating>\s*(-?\d+(?:\.\d+)?)\s*<\/xmp:Rating>/.exec(xmp);
  return m ? m[1] : null;
}

/** Which photos to develop: the top frame of each group first (in shooting order), then rated photos, then the rest. */
export function chooseToDevelop<T extends { name: string; groupRank: number; order: number; rated: boolean }>(rows: readonly T[], limit: number): T[] {
  const sorted = [...rows].sort((a, b) => a.order - b.order);
  const tops = sorted.filter((r) => r.groupRank === 0);
  const rated = sorted.filter((r) => r.groupRank !== 0 && r.rated);
  const rest = sorted.filter((r) => r.groupRank !== 0 && !r.rated);
  // Interleave the group tops with the rated photos so a short limit still holds both.
  const out: T[] = [];
  const seen = new Set<string>();
  const add = (r: T | undefined) => { if (r && !seen.has(r.name) && out.length < limit) { seen.add(r.name); out.push(r); } };
  for (let i = 0; out.length < limit && (i < tops.length || i < rated.length); i += 1) { add(tops[i]); add(rated[i]); }
  for (const r of rest) add(r);
  return out.sort((a, b) => a.order - b.order);
}
