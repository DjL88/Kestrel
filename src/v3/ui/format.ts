/**
 * Pure text helpers for the V3 screens (no DOM, no language state), so they can be unit-tested.
 * `text.ts` binds them to the session's language and the `v3` words.
 */

export type FillValues = Readonly<Record<string, string | number>>;

/**
 * Fills `{name}` placeholders. Numbers go through `formatNumber` (thousands separators for the session's language).
 * A placeholder with no value is left out rather than shown as `{name}`, so a person never sees a code name.
 */
export function fill(template: string, values: FillValues = {}, formatNumber: (n: number) => string = String): string {
  return template.replace(/\{([a-z]+)\}/gi, (_match, name: string) => {
    const value = values[name];
    if (value === undefined) return '';
    return typeof value === 'number' ? formatNumber(value) : value;
  });
}

/**
 * Progress for a screen-reader status line: rounded down to steps of about a tenth, so a polite live region is not
 * flooded with "Measuring 341 of 5,000", "342 of 5,000"… Small totals count every photo. The last step is exact.
 */
export function coarseProgress(done: number, total: number): number {
  if (!(total > 0)) return 0;
  const clamped = Math.max(0, Math.min(total, Math.floor(done)));
  if (clamped >= total || total <= 20) return clamped;
  const step = Math.max(1, Math.round(total / 10));
  return Math.floor(clamped / step) * step;
}

/** A slider or step value with its sign, at most two decimals: +1.2, −0.35, 0. Uses a true minus sign. */
export function signed(value: number, formatNumber: (n: number) => string = String): string {
  if (!Number.isFinite(value)) return '';
  const rounded = Math.round(value * 100) / 100;
  if (rounded === 0) return formatNumber(0);
  const body = formatNumber(Math.abs(rounded));
  return rounded > 0 ? `+${body}` : `−${body}`;
}

/** A shutter speed in plain photographer's form: 1/2000, 1/4, 0.5, 2. */
export function shutterText(seconds: number | undefined): string | null {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return null;
  if (seconds >= 0.3) return String(Math.round(seconds * 10) / 10);
  return `1/${Math.round(1 / seconds)}`;
}

/** Clamp an integer count to a range, for the pick-count slider (20..50, never more than there are photos). */
export function clampCount(value: number, min: number, max: number): number {
  const hi = Math.max(0, Math.floor(max));
  const lo = Math.min(hi, Math.max(0, Math.floor(min)));
  if (!Number.isFinite(value)) return lo;
  return Math.max(lo, Math.min(hi, Math.round(value)));
}
