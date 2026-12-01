/**
 * Pure helpers for the V3 benchmark's culling, slider-drag and memory measures (scripts/bench-v3-e2e.mjs and
 * tests/bench/v3E2eFlow.ts). No browser, no file system: numbers in, summaries and table cells out, unit-tested in
 * scripts/bench-v3-measures.test.mjs. Nothing here judges a number good or bad; it only reports.
 */

/** Nearest-rank percentile (p in 0..100) of finite numbers; null when there are none. */
export function percentile(values, p) {
  const xs = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!xs.length) return null;
  const rank = Math.min(xs.length, Math.max(1, Math.ceil((p / 100) * xs.length)));
  return xs[rank - 1];
}

const round1 = (v) => (v === null || v === undefined ? null : Math.round(v * 10) / 10);

/**
 * Culling: one `v3:cull-next` detail per key press that got its picture painted (`{ ms, view, source }`).
 * `presses` is how many keys were pressed, so a press whose picture never came shows as missing, not as fast.
 */
export function summariseCull(details, presses) {
  const ms = details.map((d) => d.ms);
  const count = (key) => details.reduce((acc, d) => ({ ...acc, [d[key]]: (acc[d[key]] ?? 0) + 1 }), {});
  return {
    presses, painted: details.length,
    medianMs: percentile(ms, 50), p90Ms: percentile(ms, 90), maxMs: ms.length ? Math.max(...ms) : null,
    views: count('view'), sources: count('source'),
  };
}

/** The engine marks that mean a heavy job ran, by kind. Other `v3:` marks are not jobs. */
export const JOB_MARKS = {
  'v3:develop': 'develop', 'v3:exact': 'exact',
  'v3:analyse': 'analyse', 'v3:model': 'analyse',
  'v3:detail-ready': 'detail', 'v3:detail-failed': 'detail', 'v3:tiles': 'detail',
};

/**
 * Jobs that ran during [from, to] (page clock, ms), counted by kind: `{ develop: 0, exact: 0, analyse: 0, detail: 0 }`.
 * Most of these marks land when the job ends and carry its duration as `detail.ms`: such a job counts when its span
 * [at - ms, at] overlaps the window, so one started while the slider was held and finished after letting go still
 * counts. A mark without a duration (v3:develop marks its start) counts when it falls inside the window.
 * Not seen: a render the engine dropped as superseded, which leaves no mark.
 */
export function jobsBetween(marks, from, to) {
  const out = { develop: 0, exact: 0, analyse: 0, detail: 0 };
  for (const m of marks) {
    const kind = JOB_MARKS[m.name];
    if (!kind) continue;
    const ms = m.detail && typeof m.detail === 'object' ? Number(m.detail.ms) : NaN;
    const start = Number.isFinite(ms) && ms > 0 ? m.at - ms : m.at;
    if (m.at >= from && start <= to) out[kind] += 1;
  }
  return out;
}

/**
 * A slider drag, from the page's probe (all times on the page clock, ms):
 *   events     `{ handling }` per `input` event: from the first handler to the last (the app's own work for that event)
 *   frames     browser frames (animation-frame callbacks) between `from` and `to`
 *   drafts     picture redraws while dragging (`v3:draft` marks between `from` and `to`)
 *   marks      every `v3:` mark `{ name, at }`
 *   from, to   pointer down and pointer up
 *   exactAt    the first `v3:exact` mark after pointer up (null when none came)
 */
export function summariseDrag({ events, frames, drafts, marks, from, to, exactAt }) {
  const handling = events.map((e) => e.handling);
  const seconds = Math.max(0.001, (to - from) / 1000);
  const jobs = jobsBetween(marks, from, to);
  return {
    dragMs: Math.round(to - from), inputEvents: events.length,
    handlingP50Ms: round1(percentile(handling, 50)), handlingP90Ms: round1(percentile(handling, 90)), handlingMaxMs: round1(handling.length ? Math.max(...handling) : null),
    browserFrames: frames, framesPerSecond: Math.round(frames / seconds), pictureDrafts: drafts,
    exactAfterReleaseMs: exactAt === null || exactAt === undefined ? null : Math.max(0, Math.round(exactAt - to)),
    jobsDuringDrag: jobs, anyJobDuringDrag: Object.values(jobs).some((n) => n > 0),
  };
}

/** One memory sample's table cell: what was measured and how, or a dash for what was not. */
export function memoryCell(sample) {
  if (!sample) return '—';
  const parts = [];
  if (sample.uaSpecificMb !== null && sample.uaSpecificMb !== undefined) parts.push(`page ${sample.uaSpecificMb} MB (measureUserAgentSpecificMemory)`);
  if (sample.browserRssMb !== null && sample.browserRssMb !== undefined) parts.push(`browser RSS ${sample.browserRssMb} MB over ${sample.processes} processes`);
  if (sample.jsHeapMb !== null && sample.jsHeapMb !== undefined) parts.push(`JS heap ${sample.jsHeapMb} MB`);
  return parts.length ? parts.join(', ') : '—';
}

/** Sums resident-memory figures in bytes to whole MB; null when there are none. */
export function sumMb(bytes) {
  const xs = bytes.filter((b) => Number.isFinite(b) && b > 0);
  return xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / 1e6) : null;
}
