// Export to a JSONL file (and a small summary), and reading an export back.
import { APP_VERSION, FORMAT } from './version.js';
import { mergeRecords, consistency, countsByVerdict } from './records.js';

const pad = (n) => String(n).padStart(2, '0');
export function exportStamp(d) {
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
}

export function summarise(raw) {
  const eff = mergeRecords(raw);
  const ms = eff.reduce((s, r) => s + (r.ms || 0), 0);
  return {
    format: FORMAT,
    verdicts: eff.length,
    sessions: new Set(eff.map((r) => r.sessionId)).size,
    minutesOfJudging: Math.round(ms / 6000) / 10,
    byMode: countsByVerdict(eff),
    consistency: consistency(eff),
  };
}

export function buildExport(raw, { now = new Date(), appVersion = APP_VERSION } = {}) {
  const header = { type: 'header', format: FORMAT, appVersion, exportedAt: now.toISOString(), records: raw.length };
  const jsonl = [header, ...raw].map((r) => JSON.stringify(r)).join('\n') + '\n';
  const stamp = exportStamp(now);
  return {
    jsonl,
    summary: JSON.stringify(summarise(raw), null, 2) + '\n',
    jsonlName: `inflight-swipe-${stamp}.jsonl`,
    summaryName: `inflight-swipe-${stamp}-summary.json`,
  };
}

// Reads an export. Lines that are not valid are counted, not fatal. Returns { header, records, bad }.
export function parseExport(text) {
  const records = []; let header = null; let bad = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let obj;
    try { obj = JSON.parse(line); } catch { bad++; continue; }
    if (obj && obj.type === 'header') { if (obj.format === FORMAT) header = obj; else bad++; }
    else if (obj && (obj.type === 'verdict' || obj.type === 'undo') && typeof obj.id === 'string') records.push(obj);
    else bad++;
  }
  return { header, records, bad };
}
