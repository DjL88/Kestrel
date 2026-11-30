/**
 * The calm summary at the top of Edit best: "40 of your 1,000 photos are ready to check", then ticked lines saying
 * how they were picked and edited, and the promise that originals are never changed.
 *
 * Below it, judging on a phone: "Send to Swipe to judge" downloads one pack file of before/after cards for InFlight
 * Swipe, and "Load Swipe results" reads Swipe's export back into a small table of verdicts per step kind.
 */
import { useRef, useState } from 'react';
import type { V3Photo, V3Snapshot } from '../contract';
import { saveOneFile } from '../../providers/v3Save';
import {
  makeJudgePack, readVerdicts, shares, STEP_KINDS, tallyVerdicts, type StepKind, type VerdictCounts, type VerdictTally,
} from '../engine/judgePack';
import { isEditing, isSettled } from './filters';
import { Icon } from './Icons';
import { language } from '../../i18n/messages';
import { T, say, type TextKey } from './text';

const percent = new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 });

const KIND_WORDS: Record<StepKind, TextKey> = {
  lift: 'judgeKindLift', contrast: 'judgeKindContrast', cast: 'judgeKindCast', subject: 'judgeKindSubject', denoise: 'judgeKindDenoise', other: 'judgeKindOther',
};

export function EditSummary({ snapshot, picks }: { snapshot: V3Snapshot; picks: readonly V3Photo[] }) {
  const settled = picks.filter((photo) => isSettled(photo.edit.status));
  const edited = settled.filter((photo) => photo.edit.status === 'ready').length;
  const left = settled.length - edited;
  // Working only while something is queued or being edited; a failed pick, or one added by hand and not yet edited,
  // is not "in progress" and is counted on its own line instead.
  const working = picks.some((photo) => isEditing(photo.edit.status));
  const failed = picks.filter((photo) => photo.edit.status === 'failed').length;
  const summary = snapshot.lastPick;
  return (
    <section className="v3-summary" aria-labelledby="v3-summary-title">
      <h2 id="v3-summary-title">{say('summaryReady', { ready: settled.length, total: snapshot.counts.total })}</h2>
      <ul className="v3-ticks">
        {summary && (
          <li><Icon name="tick" /><span>
            {say('summaryPicked', { bursts: summary.bursts, scenes: summary.scenes })}
            {summary.personFirst > 0 && <> {say('summaryPersonFirst', { count: summary.personFirst })}</>}
          </span></li>
        )}
        {settled.length > 0 && <li><Icon name="tick" /><span>{left > 0 ? say('summaryEdited', { edited, left }) : say('summaryEditedAll', { edited })}</span></li>}
        {working && <li><Icon name="waiting" /><span>{say('summaryWorking', { done: settled.length, total: picks.length })}</span></li>}
        {failed > 0 && <li><Icon name="warning" /><span>{say('summaryFailed', { count: failed })}</span></li>}
        <li><Icon name="tick" /><span>{T.privacy}</span></li>
      </ul>
      <JudgeOnPhone picks={picks} />
    </section>
  );
}

function JudgeOnPhone({ picks }: { picks: readonly V3Photo[] }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [results, setResults] = useState<{ tally: VerdictTally; count: number; otherCards: number } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const send = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const pack = await makeJudgePack(picks);
      const bits: string[] = [];
      if (pack.cards > 0) {
        // Only said to be saved when it was: the desktop Save dialog can be cancelled.
        if ((await saveOneFile(pack.blob, pack.fileName)).saved) bits.push(say('judgeSent', { cards: pack.cards, file: pack.fileName }));
      } else bits.push(T.judgeNone);
      if (pack.changedByHand + pack.notEdited > 0) bits.push(say('judgeLeftOut', { hand: pack.changedByHand, unfinished: pack.notEdited }));
      if (pack.failed > 0) bits.push(say('judgeCouldNotPack', { count: pack.failed }));
      setMessage(bits.join(' '));
    } catch {
      setMessage(say('judgeCouldNotPack', { count: picks.length }));
    } finally {
      setBusy(false);
    }
  };

  const load = async (file: File | undefined) => {
    if (!file) return;
    const read = readVerdicts(await file.text());
    if (!read.ok) {
      setResults(null);
      setMessage(read.problem === 'notSwipeExport' ? T.judgeNotSwipe
        : say(read.problem === 'badLine' ? 'judgeBadLine' : 'judgeBadRecord', { line: read.line ?? 0 }));
      return;
    }
    if (!read.verdicts.length) { setResults(null); setMessage(T.judgeNoAnswers); return; }
    setResults({ tally: tallyVerdicts(read.verdicts), count: read.verdicts.length, otherCards: read.otherCards });
    setMessage(null);
  };

  return (
    <div className="v3-judge" role="group" aria-labelledby="v3-judge-title">
      <h3 id="v3-judge-title">{T.judgeTitle}</h3>
      <div className="v3-judge-actions">
        <button type="button" className="v3-button" onClick={send} disabled={busy}><Icon name="export" /><span>{T.judgeSend}</span></button>
        <button type="button" className="v3-button" onClick={() => fileInput.current?.click()} disabled={busy}><span>{T.judgeLoad}</span></button>
        <input ref={fileInput} type="file" accept=".jsonl,.json,.txt,text/plain,application/json" hidden
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void load(f); }} />
      </div>
      <p className="v3-judge-status" role="status" aria-live="polite">{message}</p>
      {results && <JudgeResults {...results} />}
    </div>
  );
}

function Row({ label, counts }: { label: string; counts: VerdictCounts }) {
  const s = shares(counts);
  const pct = (v: number | undefined) => (v === undefined ? '–' : percent.format(v / 100));
  return (
    <tr>
      <th scope="row">{label}</th>
      <td>{s ? s.answered : 0}</td>
      <td>{pct(s?.good)}</td>
      <td>{pct(s?.bad)}</td>
      <td>{pct(s?.too_strong)}</td>
      <td>{pct(s?.too_weak)}</td>
      <td>{counts.skip}</td>
    </tr>
  );
}

function JudgeResults({ tally, count, otherCards }: { tally: VerdictTally; count: number; otherCards: number }) {
  const kinds = STEP_KINDS.filter((k) => Object.values(tally.byKind[k]).some((n) => n > 0));
  return (
    <div className="v3-judge-results">
      <table>
        <caption>{say('judgeResults', { count })}</caption>
        <thead>
          <tr>
            <th scope="col">{T.judgeColumnStep}</th><th scope="col">{T.judgeColumnEdits}</th><th scope="col">{T.judgeColumnGood}</th>
            <th scope="col">{T.judgeColumnBad}</th><th scope="col">{T.judgeColumnTooStrong}</th><th scope="col">{T.judgeColumnTooWeak}</th>
            <th scope="col">{T.judgeColumnSkipped}</th>
          </tr>
        </thead>
        <tbody>
          <Row label={T.judgeKindAll} counts={tally.all} />
          {kinds.map((k) => <Row key={k} label={T[KIND_WORDS[k]]} counts={tally.byKind[k]} />)}
        </tbody>
      </table>
      <p className="v3-judge-note">{T.judgeShareNote}{otherCards > 0 && <> {say('judgeOtherCards', { count: otherCards })}</>}</p>
    </div>
  );
}
