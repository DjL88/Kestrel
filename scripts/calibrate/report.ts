/**
 * The calibration report: one calm HTML page, summary first (PASS / FAIL / NOT RUN against the targets), then the
 * culling contact sheet by scene and burst, then each developed photo. Pure: data in, HTML text out (report.test.ts).
 *
 * Accessibility: every verdict and tier is written in words with a symbol, never shown by colour alone; no motion; the
 * pictures have alt text; British English. Pictures are files next to the page (relative links), so the page works
 * offline and nothing is fetched.
 */
import type { SummaryRow, Tier, MaskBucket } from './stats';

export interface SheetPhoto {
  name: string; thumb: string | null; tier: Tier | null; score: number | null; rating: number | null; rejected: boolean;
  reasons: string[]; groupRank: number; groupSize: number; problem: string | null; developed: boolean; anchor: string; from?: string | null;
}
export interface SheetGroup { groupId: string; scene: number; members: SheetPhoto[] }

export interface DevelopedPhoto {
  name: string; anchor: string; kind: string; seconds: number; problem: string | null;
  raw: null | { problem: string } | {
    row: { detailRatio: number; gradientRatio: number; noiseRatio: number; dE: number; dL: number; toneMaxDiff: number };
    extra: { chromaRatio: number; contrastRatio: number; da: number; db: number; alignment: number; fullSizeJpeg: boolean; cameraSize: string };
    sheets: string[]; overview: string;
  };
  edit: null | {
    subject: { confidence: string; method: string; coverage: number } | null;
    maskImage: string | null;
    mask: { iou: number; boundaryF: number; truthShare: number } | null;
    auto: { verdict: string; steps: string[]; reason: string; blocked: string | null; clippedBefore: number; clippedAfter: number; crushedBefore: number; crushedAfter: number; lumaBefore: number; lumaAfter: number; denoise: { global: number; background: number; subject: number } };
    frame: string; crops: { label: string; file: string }[];
  };
}

export interface ReportData {
  title: string; createdAt: string; folderLabel: string; engine: string; commit: string; platform: string; node: string;
  counts: { found: number; measured: number; developed: number; ignored: number };
  settings: string[];
  summary: SummaryRow[];
  groups: SheetGroup[];
  developed: DevelopedPhoto[];
  maskBuckets: MaskBucket[] | null;
  notes: string[];
  /** Figures with no target, listed under the summary. */
  facts: string[];
}

export const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
/** A relative link to a picture next to the page, each path segment URL-encoded. */
export const href = (path: string) => path.split('/').map(encodeURIComponent).join('/');

const SYMBOL: Record<string, string> = { PASS: '✓', FAIL: '✗', 'NOT RUN': '–' };
const TIER_WORD: Record<Tier, string> = { best: 'Best', good: 'Good', review: 'Review' };
const f = (v: number, d = 3) => (Number.isFinite(v) ? v.toFixed(d) : '–');
const pc = (v: number) => `${(v * 100).toFixed(2)} %`;

function verdictBadge(v: string): string {
  const cls = v === 'PASS' ? 'pass' : v === 'FAIL' ? 'fail' : 'notrun';
  return `<span class="badge ${cls}">${SYMBOL[v] ?? ''} ${esc(v)}</span>`;
}

function stars(rating: number | null, rejected: boolean): string {
  if (rejected) return '<span class="rating">Rejected by you</span>';
  if (!rating) return '';
  return `<span class="rating" aria-label="${rating} star${rating === 1 ? '' : 's'}">${'★'.repeat(rating)}${'☆'.repeat(5 - rating)} <span class="sr">(${rating} of 5)</span></span>`;
}

function summaryTable(rows: readonly SummaryRow[]): string {
  const totals = { PASS: 0, FAIL: 0, 'NOT RUN': 0 } as Record<string, number>;
  for (const r of rows) totals[r.verdict] += 1;
  return `<p class="totals">${totals.PASS} passed, ${totals.FAIL} failed, ${totals['NOT RUN']} not run.</p>
<table class="summary"><thead><tr><th scope="col">Area</th><th scope="col">Check</th><th scope="col">Result</th><th scope="col">Detail</th></tr></thead><tbody>
${rows.map((r) => `<tr class="${r.verdict === 'FAIL' ? 'row-fail' : ''}"><td>${esc(r.area)}</td><td>${esc(r.check)}</td><td>${verdictBadge(r.verdict)}</td><td>${esc(r.detail)}</td></tr>`).join('\n')}
</tbody></table>`;
}

function photoCard(p: SheetPhoto): string {
  const favouriteInReview = p.tier === 'review' && !p.rejected && (p.rating ?? 0) >= 4;
  const rejectInBest = p.tier === 'best' && p.rejected;
  const flag = favouriteInReview ? '<span class="flag">⚠ Favourite in Review</span>' : rejectInBest ? '<span class="flag">⚠ Reject tiered Best</span>' : '';
  const paired = !p.tier && (p.from ?? '').startsWith('paired with its RAW');
  const tier = p.tier ? `<span class="tier tier-${p.tier}">${TIER_WORD[p.tier]}</span>` : `<span class="tier">${paired ? 'Same shot as its RAW' : 'Not measured'}</span>`;
  const img = p.thumb ? `<img src="${href(p.thumb)}" alt="${esc(p.name)}" loading="lazy">` : `<div class="noimg">${esc(p.problem ?? 'No preview')}</div>`;
  const title = p.developed ? `<a href="#${esc(p.anchor)}">${esc(p.name)}</a>` : esc(p.name);
  return `<figure class="card${p.tier === 'best' ? ' is-best' : ''}${flag ? ' is-flagged' : ''}">${img}
<figcaption><div class="line">${tier}${p.score !== null ? ` <span class="score">${f(p.score, 0)}</span>` : ''}${p.groupSize > 1 ? ` <span class="rank">${p.groupRank + 1} of ${p.groupSize}</span>` : ''}</div>
<div class="line name">${title}</div><div class="line">${stars(p.rating, p.rejected)}</div>${flag ? `<div class="line">${flag}</div>` : ''}
${p.reasons.length || p.from ? `<details><summary>Why</summary><ul>${p.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}${p.from ? `<li class="muted">Measured on ${esc(p.from)}</li>` : ''}</ul></details>` : ''}</figcaption></figure>`;
}

function contactSheet(groups: readonly SheetGroup[]): string {
  if (!groups.length) return '<p>No photo was measured.</p>';
  const scenes = new Map<number, SheetGroup[]>();
  for (const g of groups) scenes.set(g.scene, [...(scenes.get(g.scene) ?? []), g]);
  return [...scenes].map(([scene, gs]) => `<section class="scene"><h3>Scene ${scene + 1} <span class="muted">(${gs.length} group${gs.length === 1 ? '' : 's'}, ${gs.reduce((n, g) => n + g.members.length, 0)} photos)</span></h3>
<div class="groups">${gs.map((g) => `<div class="group${g.members.length > 1 ? ' burst' : ''}">${g.members.length > 1 ? `<p class="grouplabel">Burst or near-duplicates: ${g.members.length} frames, best first</p>` : ''}<div class="cards">${g.members.map(photoCard).join('\n')}</div></div>`).join('\n')}</div></section>`).join('\n');
}

function rawSection(raw: DevelopedPhoto['raw']): string {
  if (!raw) return '<p class="muted">RAW against camera JPEG: not run (not a RAW file).</p>';
  if ('problem' in raw) return `<p>RAW against camera JPEG: <strong>not measured</strong>: ${esc(raw.problem)}.</p>`;
  const r = raw.row, e = raw.extra;
  const cell = (v: number, ok: boolean, d = 3) => `<td>${f(v, d)} <span class="mark">${ok ? '✓' : '✗'}</span></td>`;
  return `<h4>RAW develop against the camera's own JPEG</h4>
<table class="nums"><thead><tr><th scope="col">Detail</th><th scope="col">Edges</th><th scope="col">Noise</th><th scope="col">ΔE</th><th scope="col">ΔL</th><th scope="col">Tone gap</th><th scope="col">Chroma</th><th scope="col">Contrast</th></tr></thead>
<tbody><tr>${cell(r.detailRatio, r.detailRatio >= 1)}${cell(r.gradientRatio, r.gradientRatio >= 1)}${cell(r.noiseRatio, r.noiseRatio <= 1)}${cell(r.dE, r.dE <= 2, 2)}${cell(r.dL, Math.abs(r.dL) <= 1, 2)}${cell(r.toneMaxDiff, r.toneMaxDiff <= 2, 2)}<td>${f(e.chromaRatio)}</td><td>${f(e.contrastRatio)}</td></tr></tbody></table>
<p class="muted">Ratios are Kestrel divided by the camera (1.0 = the same). ✓ meets the target, ✗ misses it. Camera JPEG ${esc(e.cameraSize)}${e.fullSizeJpeg ? ' (full size)' : ' (<strong>smaller than the develop</strong>: the detail ratio is not a fair comparison)'}; alignment ${f(e.alignment)}. Δa ${f(e.da, 2)}, Δb ${f(e.db, 2)}.</p>
<figure><img src="${href(raw.overview)}" alt="Whole frame: camera JPEG on the left, Kestrel develop on the right"><figcaption>Whole frame: camera left, Kestrel right.</figcaption></figure>
<div class="crops">${raw.sheets.map((s, i) => `<figure><img src="${href(s)}" alt="Detail crop ${i + 1}: camera left, Kestrel right, at 200 %"><figcaption>Sharpest area ${i + 1}, 200 %: camera left, Kestrel right.</figcaption></figure>`).join('')}</div>`;
}

function editSection(edit: DevelopedPhoto['edit']): string {
  if (!edit) return '';
  const a = edit.auto;
  const subject = edit.subject ? `Found (${esc(edit.subject.method)}, confidence ${esc(edit.subject.confidence)}, ${pc(edit.subject.coverage)} of the frame).` : 'No subject found.';
  const mask = edit.mask ? ` Against your mask: IoU ${f(edit.mask.iou)}, boundary F ${f(edit.mask.boundaryF)}, subject ${pc(edit.mask.truthShare)} of the frame.` : '';
  const verdictWords: Record<string, string> = { improved: 'Improved', 'looks-good': 'Looks good already (left as shot)', 'left-as-shot': 'Left as shot (no safe edit)' };
  return `<h4>Subject mask</h4><p>${subject}${mask}</p>
${edit.maskImage ? `<figure><img src="${href(edit.maskImage)}" alt="Subject mask: the subject at full brightness, the background dimmed"><figcaption>What the mask covers: subject at full brightness, background dimmed.</figcaption></figure>` : '<p class="muted">No mask shown: the finder found nothing or had low confidence (the app shows none either).</p>'}
<h4>Auto edit</h4>
<p><strong>${esc(verdictWords[a.verdict] ?? a.verdict)}.</strong>${a.reason ? ` ${esc(a.reason)}.` : ''}${a.blocked ? ` <strong>Could not render at 16 bits:</strong> ${esc(a.blocked)}` : ''}</p>
<ul>${a.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>
<p class="muted">Mean brightness ${f(a.lumaBefore)} → ${f(a.lumaAfter)}; clipped highlights ${pc(a.clippedBefore)} → ${pc(a.clippedAfter)}; crushed shadows ${pc(a.crushedBefore)} → ${pc(a.crushedAfter)}; denoise global ${f(a.denoise.global, 2)}, background ${f(a.denoise.background, 2)}, subject ${f(a.denoise.subject, 2)}.</p>
<figure><img src="${href(edit.frame)}" alt="Whole frame: before on the left, after on the right"><figcaption>Whole frame: before left, after right.</figcaption></figure>
<div class="crops">${edit.crops.map((c) => `<figure><img src="${href(c.file)}" alt="${esc(c.label)} at 100 %: before left, after right"><figcaption>${esc(c.label)}, 100 %: before left, after right.</figcaption></figure>`).join('')}</div>`;
}

function developedSection(p: DevelopedPhoto): string {
  return `<section class="photo" id="${esc(p.anchor)}"><h3>${esc(p.name)} <span class="muted">(${esc(p.kind)}, ${p.seconds.toFixed(0)} s)</span></h3>
${p.problem ? `<p><strong>Not analysed:</strong> ${esc(p.problem)}</p>` : `${rawSection(p.raw)}${editSection(p.edit)}`}
<p><a href="#top">Back to the summary</a></p></section>`;
}

function maskTable(buckets: readonly MaskBucket[] | null): string {
  if (!buckets) return '';
  return `<h3>Subject masks by size</h3><table class="nums"><thead><tr><th scope="col">Subject size</th><th scope="col">Photos</th><th scope="col">Mean IoU</th><th scope="col">Target</th><th scope="col">Mean boundary F</th></tr></thead><tbody>
${buckets.map((b) => `<tr><td>${esc(b.label)}</td><td>${b.n}</td><td>${b.n ? f(b.meanIou) : '–'}</td><td>${f(b.target, 2)}</td><td>${b.n ? f(b.meanBoundaryF) : '–'}</td></tr>`).join('')}
</tbody></table>`;
}

const STYLE = `
:root{color-scheme:light dark;--bg:#fbfaf7;--fg:#1d1d1b;--muted:#5f5e58;--line:#d9d6cc;--card:#ffffff;--pass:#1f6b3a;--fail:#9b2c1f;--notrun:#5f5e58}
@media (prefers-color-scheme:dark){:root{--bg:#1a1a18;--fg:#ecebe6;--muted:#a9a79e;--line:#3a3934;--card:#24241f;--pass:#7fcf98;--fail:#f19a8b;--notrun:#a9a79e}}
*{box-sizing:border-box}html{scroll-behavior:auto}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1180px;margin:0 auto;padding:24px 20px 64px}h1{font-size:1.7rem;margin:.2em 0}h2{font-size:1.3rem;margin-top:2.2em;border-bottom:1px solid var(--line);padding-bottom:.2em}
h3{font-size:1.1rem;margin-top:1.6em}h4{font-size:1rem;margin:1.2em 0 .4em}.muted{color:var(--muted)}
table{border-collapse:collapse;width:100%;margin:.6em 0}th,td{text-align:left;vertical-align:top;padding:6px 8px;border-bottom:1px solid var(--line)}
table.nums td,table.nums th{white-space:nowrap}.badge{display:inline-block;padding:1px 8px;border:1px solid currentColor;border-radius:4px;font-weight:600;white-space:nowrap}
.badge.pass{color:var(--pass)}.badge.fail{color:var(--fail);border-width:2px}.badge.notrun{color:var(--notrun);border-style:dashed}
.row-fail td{font-weight:500}.totals{font-size:1.05rem}
.cards{display:flex;flex-wrap:wrap;gap:10px}.card{margin:0;width:176px;background:var(--card);border:1px solid var(--line);border-radius:6px;padding:6px}
.card.is-best{border-width:3px}.card.is-flagged{outline:2px dashed var(--fail);outline-offset:2px}.card img{width:100%;height:auto;display:block;border-radius:3px}
.noimg{height:110px;display:flex;align-items:center;justify-content:center;text-align:center;font-size:.8rem;color:var(--muted);border:1px dashed var(--line)}
figcaption{font-size:.85rem}.line{margin-top:2px}.name{word-break:break-all}.tier{font-weight:700}.flag{font-weight:600}
.groups{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-start}.group{margin:0}.group.burst{flex-basis:100%;border:1px solid var(--line);border-radius:8px;padding:8px}.grouplabel{margin:.2em 0;font-size:.85rem;color:var(--muted)}
details summary{cursor:pointer}details ul{margin:.2em 0;padding-left:1.1em}
.photo{border-top:1px solid var(--line);margin-top:2em}.photo figure{margin:.6em 0}.photo img{max-width:100%;height:auto;border:1px solid var(--line)}
.crops{display:flex;flex-wrap:wrap;gap:12px}.crops figure{margin:0}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
a{color:inherit}a:focus-visible,summary:focus-visible{outline:3px solid currentColor;outline-offset:2px}
ul.notes li{margin:.2em 0}`;

export function renderReport(d: ReportData): string {
  return `<!doctype html>
<html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; style-src 'unsafe-inline'">
<title>${esc(d.title)}</title><style>${STYLE}</style></head>
<body><main id="top">
<h1>${esc(d.title)}</h1>
<p class="muted">${esc(d.folderLabel)} · ${esc(d.createdAt)} · ${d.counts.found} photos found, ${d.counts.measured} measured, ${d.counts.developed} developed${d.counts.ignored ? `, ${d.counts.ignored} other files ignored` : ''}.</p>
<p>Made on this computer with nothing sent anywhere. Your photos were only read; this page and its pictures are in the output folder alone. Keep it to yourself unless you choose to share it.</p>

<h2>Summary</h2>
${summaryTable(d.summary)}
${d.facts.length ? `<ul class="notes">${d.facts.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}
${maskTable(d.maskBuckets)}

<h2>Culling: scenes and bursts</h2>
<p class="muted">Each card: InFlight's tier (Best, Good or Review), its score out of 100, the frame's place in its burst, and your own rating where the file or an XMP sidecar has one. A thick border marks Best; a dashed outline and ⚠ mark a disagreement with your rating. Developed photos link to their details.</p>
${contactSheet(d.groups)}

<h2>Developed photos</h2>
${d.developed.length ? d.developed.map(developedSection).join('\n') : '<p>None.</p>'}

<h2>How this was made</h2>
<ul class="notes">
<li>InFlight checkout ${esc(d.commit)}; RAW develop: ${esc(d.engine)}; ${esc(d.platform)}, Node ${esc(d.node)}.</li>
${d.settings.map((s) => `<li>${esc(s)}</li>`).join('\n')}
${d.notes.map((s) => `<li>${esc(s)}</li>`).join('\n')}
</ul>
</main></body></html>
`;
}
