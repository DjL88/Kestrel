// Mac side, pure: how several people judged the same cards, how often a model agrees with held-out answers, and the label sets.
import { toUnified } from './cards.js';

const ABSTAIN = new Set(['skip']);
export const NAMELESS = 'unnamed';

// One unified row per standing answer. The silent re-shows are left out (they exist only to measure consistency).
export function rows(effective) {
  return effective.filter((r) => !r.reshowOf).map((r) => {
    const u = toUnified(r);
    const tag = u.tags.length ? `[${[...u.tags].sort().join(',')}]` : '';
    const sel = u.task === 'edit' && r.picked != null ? `pick:${r.picked}` : u.verdict;
    return { ...u, reviewer: (u.reviewer || '').trim() || NAMELESS, label: `${sel}${tag}`, card: r.cardKey || `${u.task}:${u.item_id}`,
      holdout: r.holdout === true, model_score: typeof r.model_score === 'number' ? r.model_score : null, uncertainty: typeof r.uncertainty === 'number' ? r.uncertainty : null, ts: r.ts };
  });
}

// A reviewer's answer per card: the latest standing one, so changing your mind counts once. Skips are not answers.
function perReviewer(rs) {
  const by = new Map();
  for (const r of rs) {
    if (ABSTAIN.has(r.verdict)) continue;
    const m = by.get(r.card) || by.set(r.card, new Map()).get(r.card);
    const prev = m.get(r.reviewer);
    if (!prev || prev.ts <= r.ts) m.set(r.reviewer, r);
  }
  return by;
}

export function cohenKappa(pairs) {
  const n = pairs.length;
  if (!n) return { n, agreement: null, kappa: null };
  let agree = 0; const a = {}; const b = {};
  for (const [x, y] of pairs) { if (x === y) agree++; a[x] = (a[x] || 0) + 1; b[y] = (b[y] || 0) + 1; }
  const po = agree / n;
  let pe = 0;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) pe += ((a[k] || 0) / n) * ((b[k] || 0) / n);
  // Both people always said the same single thing: kappa is undefined, not 1.
  return { n, agreement: po, kappa: pe === 1 ? null : (po - pe) / (1 - pe) };
}

export function reviewerReport(effective) {
  const rs = rows(effective);
  const reviewers = {};
  for (const r of rs) {
    const x = (reviewers[r.reviewer] ||= { answers: 0, skips: 0, minutes: 0, byTask: {} });
    x.answers++; if (ABSTAIN.has(r.verdict)) x.skips++;
    x.minutes += (r.ms || 0) / 60000; x.byTask[r.task] = (x.byTask[r.task] || 0) + 1;
  }
  for (const x of Object.values(reviewers)) x.minutes = Math.round(x.minutes * 10) / 10;
  const cards = perReviewer(rs);
  const names = Object.keys(reviewers).sort();
  const pairwise = []; const disagreements = [];
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
    const pairs = []; const own = [];
    for (const [card, m] of cards) {
      const x = m.get(names[i]); const y = m.get(names[j]);
      if (!x || !y) continue;
      pairs.push([x.label, y.label]);
      if (x.label !== y.label) disagreements.push({ card, task: x.task, item_id: x.item_id, [names[i]]: x.label, [names[j]]: y.label, reviewers: [names[i], names[j]] });
      own.push(card);
    }
    pairwise.push({ a: names[i], b: names[j], ...cohenKappa(pairs) });
  }
  return { reviewers, pairwise, disagreements };
}

// consensus: a card with at least two reviewers where one label has a clear majority (more than half of those who answered).
// owner: only the named reviewer. byReviewer: each person's own answers. The hold-out set is kept apart from all three,
// because training must never see it.
export function labelSets(effective, { owner = null } = {}) {
  const rs = rows(effective);
  const cards = perReviewer(rs);
  const out = { consensus: [], owner: [], byReviewer: {}, holdout: [], unresolved: [] };
  const line = (r, extra = {}) => ({ task: r.task, item_id: r.item_id, photo_hash: r.photo_hash, candidate: r.candidate, verdict: r.verdict, tags: r.tags, round: r.round, ...extra });
  for (const [card, m] of cards) {
    const list = [...m.values()];
    const sample = list[0];
    if (sample.holdout) { for (const r of list) out.holdout.push(line(r, { reviewer: r.reviewer })); continue; }
    for (const r of list) {
      (out.byReviewer[r.reviewer] ||= []).push(line(r));
      if (owner && r.reviewer === owner) out.owner.push(line(r));
    }
    if (list.length >= 2) {
      const tally = new Map();
      for (const r of list) tally.set(r.label, (tally.get(r.label) || 0) + 1);
      const [best, n] = [...tally.entries()].sort((a, b) => b[1] - a[1])[0];
      if (n > list.length / 2) out.consensus.push(line(list.find((r) => r.label === best), { reviewers: list.length, agreeing: n }));
      else out.unresolved.push(card);
    }
  }
  return out;
}

// Does the model's lean match the person on cards it was never trained on? score >= 0.5 means "keep"/"good".
const POSITIVE = new Set(['keep', 'good', 'all_fine']);
const NEGATIVE = new Set(['reject', 'bad', 'too_tight', 'too_loose', 'cuts_subject', 'wrong_thing', 'close', 'missed']);
export function heldOutAgreement(effective) {
  const out = {};
  for (const r of rows(effective)) {
    if (!r.holdout || r.model_score === null || ABSTAIN.has(r.verdict)) continue;
    const yes = POSITIVE.has(r.verdict); const no = NEGATIVE.has(r.verdict);
    if (!yes && !no) continue; // maybe and the like: neither side
    const t = ((out[r.task] ||= {})[r.round] ||= { n: 0, agree: 0, firstTs: r.ts, lastTs: r.ts });
    t.n++; if ((r.model_score >= 0.5) === yes) t.agree++;
    if (r.ts < t.firstTs) t.firstTs = r.ts; if (r.ts > t.lastTs) t.lastTs = r.ts;
  }
  return out;
}

const NAMES = { cull: 'cull', crop: 'crop', mask: 'mask', edit: 'edit', colour: 'colour' };
const NOUN = { cull: 'photos', crop: 'photos', mask: 'photos', edit: 'photos', colour: 'photos' };
// The plain line for the week, per task, from the latest round that has held-out answers. Says plainly when there are too few.
export function progressLines(effective, { minHeldOut = 20 } = {}) {
  const lines = [];
  for (const [task, byRound] of Object.entries(heldOutAgreement(effective))) {
    const rounds = Object.keys(byRound).map(Number).sort((a, b) => a - b);
    const last = byRound[rounds[rounds.length - 1]]; const prev = rounds.length > 1 ? byRound[rounds[rounds.length - 2]] : null;
    const pct = (t) => `${Math.round((t.agree / t.n) * 100)}%`;
    let s = `The ${NAMES[task]} model now agrees with you on ${pct(last)} of ${last.n} held-out ${NOUN[task]}`;
    if (prev) s += ` (the round before: ${pct(prev)} of ${prev.n})`;
    s += last.n < minHeldOut ? '. That is too few to rely on yet.' : '.';
    lines.push(s);
  }
  return lines;
}
