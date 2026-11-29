// Folding the append-only log into what stands: verdicts that were not undone, merged and de-duplicated by id.
export const SKIPPED = new Set(['skip']);

export function mergeRecords(...lists) {
  const byId = new Map();
  const undone = new Set();
  for (const list of lists) {
    for (const r of list) {
      if (!r || typeof r.id !== 'string') continue;
      if (r.type === 'undo' && typeof r.undoes === 'string') undone.add(r.undoes);
      else if (r.type === 'verdict' && !byId.has(r.id)) byId.set(r.id, r);
    }
  }
  const effective = [...byId.values()].filter((r) => !undone.has(r.id));
  effective.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.id < b.id ? -1 : 1));
  return effective;
}

// What the person decided, as one comparable string.
export const decision = (r) => (r.verdict === 'pick' ? `pick:${r.picked}` : r.verdict + (r.tags?.length ? `[${r.tags.join(',')}]` : ''));
const POSITIVE = new Set(['good', 'all_fine']);
const polarity = (r) => (POSITIVE.has(r.verdict) ? 'positive' : r.verdict === 'skip' ? 'skip' : 'negative');

// Silent re-shows: how often the same photo got the same answer.
export function consistency(effective) {
  const byId = new Map(effective.map((r) => [r.id, r]));
  let pairs = 0; let comparable = 0; let agree = 0; let judgeComparable = 0; let sameSide = 0;
  for (const again of effective) {
    if (!again.reshowOf) continue;
    pairs++;
    const first = byId.get(again.reshowOf);
    if (!first || SKIPPED.has(first.verdict) || SKIPPED.has(again.verdict)) continue;
    comparable++;
    if (decision(first) === decision(again)) agree++;
    if (first.mode === 'judge') { judgeComparable++; if (polarity(first) === polarity(again)) sameSide++; }
  }
  return {
    pairs, comparable, agree,
    rate: comparable ? agree / comparable : null,
    judgeSameSideRate: judgeComparable ? sameSide / judgeComparable : null,
  };
}

export function countsByVerdict(effective) {
  const out = {};
  for (const r of effective) {
    const m = (out[r.mode] ||= {});
    m[r.verdict] = (m[r.verdict] || 0) + 1;
  }
  return out;
}
