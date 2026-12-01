/**
 * Settings › "Learn my style from my library" (styleLearn.ts has the logic). Choose folders (and, optionally, Lightroom
 * settings read from a copy of a catalogue, or a scan from the desktop tool), see how many pairs were found, then
 * Start: it runs as a Jobs item with Stop. The summary offers Apply as my starting style or Discard; an applied style
 * is shown here with Remove. Nothing leaves the device; files are only read.
 */
import { useRef, useState, useSyncExternalStore } from 'react';
import type { V3Engine } from '../contract';
import { cameraName, summaryNotes, type FitKey } from '../../core/styleCalibration';
import { loadEditStyle, saveEditStyle } from '../../v2/engineClient/editStyleStore';
import {
  applyResult, catalogueByStem, pairLibrary, priorPhotos, readSamplesFile, removePriors, runCalibration, setStylePhase,
  stylePhase, subscribeStylePhase, type FoundPair, type LibraryFile, type RunLeftOut, type StyleResult,
} from './styleLearn';
import { autoFor, captureFactsFor, gridPicture, pairStep } from './styleLearnSteps';
import type { LrMapped } from '../../core/lrcatStyleMap';
import type { StylePairSamples } from '../../core/styleCalibration';
import { T, say, signedValue, type TextKey } from './text';

const SLIDER_WORD: Record<FitKey, TextKey> = {
  exposure: 'sliderExposure', contrast: 'sliderContrast', highlights: 'sliderHighlights', shadows: 'sliderShadows',
  whites: 'sliderWhites', blacks: 'sliderBlacks', warmth: 'sliderWarmth', tint: 'sliderTint', colour: 'adjSaturation', vibrance: 'sliderVibrance',
};
const REASON_WORD: Record<RunLeftOut, TextKey> = {
  'black-and-white': 'styleReasonBlackWhite', 'heavy-local-edits': 'styleReasonLocal', 'not-aligned': 'styleReasonAlign',
  'poor-fit': 'styleReasonPoorFit', 'camera-original': 'styleReasonCamera', unreadable: 'styleReasonUnreadable',
  'too-few-samples': 'styleReasonFew', malformed: 'styleReasonUnreadable',
};
const CONFIDENCE_WORD = { low: 'styleConfidenceLow', medium: 'styleConfidenceMedium', high: 'styleConfidenceHigh' } as const;

/** What Start will run: pairs found in chosen folders, or a desktop-tool scan. Kept outside React so Settings can close. */
let pending: { kind: 'folders'; pairs: FoundPair[] } | { kind: 'scan'; pairs: StylePairSamples[] } | null = null;
let catalogue: { byStem: Map<string, LrMapped>; photos: number } | null = null;
let stop: AbortController | null = null;

const filesOf = (list: FileList | null): LibraryFile[] =>
  Array.from(list ?? []).map((file) => ({ file, path: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name }));

export function StyleSummary({ result }: { result: StyleResult }) {
  const { calibration } = result;
  const leftOut = Object.entries(result.leftOut).filter(([, n]) => (n ?? 0) > 0) as [RunLeftOut, number][];
  return (
    <div data-testid="v3-style-summary">
      <p role="status">{say('styleSummary', { used: calibration.pairsUsed, offered: calibration.pairsOffered, cameras: calibration.cameras.length })}</p>
      {calibration.cameras.map((camera) => {
        const notes = summaryNotes(camera, 3);
        return (
          <div key={camera.camera} className="v3-style-camera">
            <h4 className="v3-small-heading">{say('styleCameraLine', { camera: camera.camera, count: camera.pairs, confidence: T[CONFIDENCE_WORD[camera.confidence]] })}</h4>
            {notes.length ? (
              <ul>{notes.map((note) => <li key={note.key}>{say('styleNote', { slider: T[SLIDER_WORD[note.key]], value: signedValue(note.amount) })}</li>)}</ul>
            ) : <p className="v3-muted">{T.styleNoNotes}</p>}
          </div>
        );
      })}
      {result.catalogue && (
        <p className="v3-muted">{result.catalogue.agreeing.length
          ? say('styleCatalogueUsed', { count: result.catalogue.matched, sliders: result.catalogue.agreeing.map((k) => T[SLIDER_WORD[k as FitKey]]).join(', ') })
          : say('styleCatalogueNone', { count: result.catalogue.matched })}</p>
      )}
      {leftOut.length > 0 && (
        <>
          <h4 className="v3-small-heading">{T.styleLeftOutHeading}</h4>
          <ul>{leftOut.map(([reason, n]) => <li key={reason}>{say(REASON_WORD[reason], { count: n })}</li>)}</ul>
        </>
      )}
      <p className="v3-muted">{T.styleApproximate}</p>
    </div>
  );
}

export function StyleLearnSection({ engine }: { engine?: V3Engine | null }) {
  const phase = useSyncExternalStore(subscribeStylePhase, stylePhase, stylePhase);
  const folders = useRef<HTMLInputElement>(null);
  const lrFile = useRef<HTMLInputElement>(null);
  const scanFile = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState<string | null>(null);
  const [applied, setApplied] = useState(() => priorPhotos(loadEditStyle()));
  // `webkitdirectory` is not in React's types; every current browser supports it (FilePickers.tsx does the same).
  const folderProps = { webkitdirectory: '', directory: '' } as Record<string, string>;

  const chooseFolders = async (list: FileList | null) => {
    const files = filesOf(list);
    let found = pairLibrary(files);
    // RAWs no name could pair: try capture time across folders (reads only the EXIF of the files involved).
    if (found.unpaired.length) {
      const paired = new Set(found.pairs.flatMap((p) => [p.raw.path, p.final.path]));
      const rest = files.filter((f) => !paired.has(f.path) && /\.(jpe?g)$/i.test(f.path));
      const facts = await captureFactsFor([...found.unpaired, ...rest]);
      found = pairLibrary(files, facts);
    }
    pending = { kind: 'folders', pairs: found.pairs };
    // Cameras, from the paired RAWs' own EXIF (read only, the first megabyte of each).
    const models = await captureFactsFor(found.pairs.map((p) => p.raw));
    const cameras = new Set([...models.values()].map((f) => f.model?.trim().toLowerCase()).filter(Boolean)).size;
    setNote(null);
    setStylePhase({ kind: 'found', pairs: found.pairs.length, cameras: Math.max(found.pairs.length ? 1 : 0, cameras), unpaired: found.unpaired.length, source: 'folders' });
  };

  const chooseScan = async (list: FileList | null) => {
    const file = list?.[0];
    if (!file) return;
    const read = readSamplesFile(await file.text());
    if (!read) { setNote(T.styleScanUnreadable); return; }
    pending = { kind: 'scan', pairs: read.pairs };
    setNote(null);
    setStylePhase({ kind: 'found', pairs: read.pairs.length, cameras: new Set(read.pairs.map((p) => cameraName(p.camera.make, p.camera.model))).size, unpaired: 0, source: 'scan' });
  };

  const chooseCatalogue = async (list: FileList | null) => {
    const file = list?.[0];
    if (!file) return;
    catalogue = catalogueByStem(await file.text());
    setNote(say('styleCatalogueLoaded', { count: catalogue.photos }));
  };

  const start = () => {
    const work = pending;
    if (!work || !work.pairs.length) return;
    stop = new AbortController();
    const signal = stop.signal;
    const stemOf = (i: number) => (work.kind === 'folders' ? (work.pairs[i].raw.path.split(/[\\/]/).pop() ?? '').replace(/\.[^.]+$/, '').toLowerCase() : '');
    const step = (i: number) => (work.kind === 'folders'
      ? pairStep(work.pairs[i])
      : Promise.resolve({ samples: work.pairs[i], auto: autoFor(gridPicture(work.pairs[i]), work.pairs[i].iso) }));
    const finish = (result: StyleResult) => setStylePhase({ kind: 'done', result });
    if (engine) {
      let result: StyleResult | null = null;
      const jobId = engine.startTask({
        kind: 'learn-style', name: T.styleJobName, total: work.pairs.length,
        run: async (report, jobSignal) => {
          jobSignal.addEventListener('abort', () => stop?.abort());
          result = await runCalibration(work.pairs.length, step, report, signal, catalogue?.byStem ?? null, stemOf);
          finish(result);
          return { failed: [] };
        },
      });
      setStylePhase({ kind: 'running', jobId });
    } else {
      setStylePhase({ kind: 'running', jobId: null });
      void runCalibration(work.pairs.length, step, () => undefined, signal, catalogue?.byStem ?? null, stemOf).then(finish);
    }
  };

  const apply = (result: StyleResult) => {
    const next = applyResult(loadEditStyle(), result);
    saveEditStyle(next);
    const photos = priorPhotos(next);
    setApplied(photos);
    pending = null;
    // Auto suggested nothing on any of these photos: there is no "how much of Auto's change you keep" to learn yet.
    if (!photos) { setNote(T.styleNothingToApply); setStylePhase({ kind: 'idle' }); return; }
    setStylePhase({ kind: 'applied', photos });
  };

  const discard = () => { pending = null; setStylePhase({ kind: 'idle' }); };

  const removeStarting = () => {
    saveEditStyle(removePriors(loadEditStyle()));
    setApplied(0);
    setNote(T.styleRemoved);
    setStylePhase({ kind: 'idle' });
  };

  const running = phase.kind === 'running';
  return (
    <section className="v3-settings-section" aria-labelledby="v3-set-style" data-testid="v3-style-learn">
      <h3 id="v3-set-style">{T.styleHeading}</h3>
      <p className="v3-muted">{T.styleIntro}</p>
      <input ref={folders} type="file" multiple hidden {...folderProps} data-testid="v3-style-folders"
        onChange={(event) => { void chooseFolders(event.currentTarget.files); event.currentTarget.value = ''; }} />
      <input ref={lrFile} type="file" accept=".jsonl,.json,.txt" hidden data-testid="v3-style-catalogue"
        onChange={(event) => { void chooseCatalogue(event.currentTarget.files); event.currentTarget.value = ''; }} />
      <input ref={scanFile} type="file" accept=".json" hidden data-testid="v3-style-scan"
        onChange={(event) => { void chooseScan(event.currentTarget.files); event.currentTarget.value = ''; }} />
      {!running && phase.kind !== 'done' && (
        <div className="v3-button-row">
          <button type="button" className="v3-shell-button" onClick={() => folders.current?.click()}>{T.styleChooseFolders}</button>
          <button type="button" className="v3-shell-button" onClick={() => lrFile.current?.click()} title={T.styleCatalogueHint}>{T.styleChooseCatalogue}</button>
          <button type="button" className="v3-shell-button" onClick={() => scanFile.current?.click()} title={T.styleScanHint}>{T.styleChooseScan}</button>
        </div>
      )}
      {note && <p className="v3-muted" role="status">{note}</p>}
      {phase.kind === 'found' && (phase.pairs > 0 ? (
        <>
          <p role="status" data-testid="v3-style-found">{say('styleFound', { pairs: phase.pairs, cameras: phase.cameras, unpaired: phase.unpaired })}</p>
          <div className="v3-button-row">
            <button type="button" className="v3-shell-button" onClick={start} data-testid="v3-style-start">{T.styleStart}</button>
            <button type="button" className="v3-shell-button" onClick={discard}>{T.cancel}</button>
          </div>
        </>
      ) : <p role="status" data-testid="v3-style-found">{T.styleNoPairs}</p>)}
      {running && <p role="status">{T.styleRunning}</p>}
      {phase.kind === 'done' && (
        <>
          <StyleSummary result={phase.result} />
          <div className="v3-button-row">
            <button type="button" className="v3-shell-button" onClick={() => apply(phase.result)} disabled={!phase.result.fits.length} data-testid="v3-style-apply">{T.styleApply}</button>
            <button type="button" className="v3-shell-button" onClick={discard} data-testid="v3-style-discard">{T.styleDiscard}</button>
          </div>
        </>
      )}
      {applied > 0 && phase.kind !== 'done' && (
        <>
          <p role="status" data-testid="v3-style-applied">{say('styleApplied', { count: applied })}</p>
          <button type="button" className="v3-shell-button" onClick={removeStarting} data-testid="v3-style-remove">{T.styleRemove}</button>
        </>
      )}
    </section>
  );
}
