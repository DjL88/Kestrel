/**
 * The Share place (package P7): Formats | Carousel | Collage over the picks.
 *
 * Formats is V2's Formats canvas: every shape of the photo as a large preview on one pannable, zoomable canvas, framed
 * round the subject inside the base frame (Edit's Frame tab); drag to reframe, double-click resets, Fit all, + Add a
 * shape. Each shape has Clean | With overlay versions. The finishing panel (Overlay | Watermark | Border, Apply to)
 * sits in the dock wrapper (right, left, floating or collapsed; the sheet on a phone). Every change is one Undo step,
 * on the top bar's Undo and Redo (or Ctrl/Cmd+Z). Saving is full size, never enlarged; see shareSave.ts.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addShape, applyFinish, finishOf, photoShare, removeShape, scopeCount, setOverride, setSelected, setVersion,
  type ApplyScope, type ShareFinish,
} from '../../../core/shareDoc';
import { SHARE_PRESETS, parseRatio, type SharePresetId } from '../../../core/shareShapes';
import type { V3Engine, V3Photo, V3Snapshot } from '../../contract';
import { CommitSlider } from '../CommitSlider';
import { DockLayout } from '../dock/DockLayout';
import { exportableByDefault, picksInOrder } from '../filters';
import { Icon } from '../Icons';
import { PlacePrimary, PlaceTitle, useRegisterCommands, useSay, useShellLayout } from '../shellContext';
import { Sheet } from '../Sheet';
import { layoutPhoto, photoBase, photoFacts, WHOLE } from '../sharePlan';
import { T, known, percent, say } from '../text';
import { CarouselPanelControls, CarouselView, DEFAULT_CAROUSEL, carouselPanels, type CarouselSettings } from './CarouselView';
import { CollagePanelControls, CollageView, pageName, startCollage, type CollageState } from './CollageView';
import { FinishPanel, type FinishTab } from './FinishPanel';
import { FormatsCanvas, shapeName } from './FormatsCanvas';
import { colourOf, loadImage, type DrawSource } from './shareDraw';
import { countFiles, saveCarousel, saveCollage, saveShapes, type SaveProgress } from './shareSave';
import { useShareHistory, useSharePrefs } from './shareState';
import './share.css';

type Mode = 'formats' | 'carousel' | 'collage';

function usePreview(photo: V3Photo | null): HTMLImageElement | null {
  const url = photo ? photo.edit.afterUrl ?? photo.thumbUrl : null;
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    let live = true;
    if (!url) { setImage(null); return undefined; }
    void loadImage(url).then((img) => { if (live) setImage(img); }, () => { if (live) setImage(null); });
    return () => { live = false; };
  }, [url]);
  return image;
}

/** Every own logo used on a photo's shapes, loaded once. */
function useMarks(datas: readonly string[]): ReadonlyMap<string, HTMLImageElement> {
  const key = [...new Set(datas)].sort().join('\n');
  const [marks, setMarks] = useState<ReadonlyMap<string, HTMLImageElement>>(new Map());
  useEffect(() => {
    let live = true;
    const list = key ? key.split('\n') : [];
    void Promise.all(list.map((d) => loadImage(d).then((img) => [d, img] as const, () => null))).then((pairs) => {
      if (live) setMarks(new Map(pairs.filter((p): p is readonly [string, HTMLImageElement] => !!p)));
    });
    return () => { live = false; };
  }, [key]);
  return marks;
}

export function ShareScreen({ engine, snapshot }: { engine: V3Engine; snapshot: V3Snapshot }) {
  const layout = useShellLayout();
  const phone = layout === 'phone';
  const tell = useSay();
  const picks = useMemo(() => picksInOrder(snapshot.photos), [snapshot.photos]);
  const ready = useMemo(() => picks.filter(exportableByDefault), [picks]);
  const allIds = useMemo(() => picks.map((p) => p.id), [picks]);
  const [mode, setMode] = useState<Mode>('formats');
  const [currentId, setCurrentId] = useState<string | null>(null);
  const index = Math.max(0, picks.findIndex((p) => p.id === currentId));
  const current = picks[index] ?? null;
  const history = useShareHistory();
  const { doc, change } = history;
  const [prefs, setPrefs] = useSharePrefs();
  const [tab, setTab] = useState<FinishTab>('overlay');
  const [scope, setScope] = useState<ApplyScope>('selected');
  const [focus, setFocus] = useState<string | null>('frame');
  const [adding, setAdding] = useState(false);
  const [which, setWhich] = useState<'this' | 'all'>('all');
  const [carousel, setCarousel] = useState<CarouselSettings>(DEFAULT_CAROUSEL);
  const [collage, setCollage] = useState<CollageState | null>(null);
  const [progress, setProgress] = useState<SaveProgress | null>(null);
  const [running, setRunning] = useState(false);
  const stop = useRef<AbortController | null>(null);
  const saveNow = useRef<() => void>(() => {});
  // A save belongs to this screen: leaving Share stops it (the message says how many files were saved), so no save
  // runs on unseen and a second one can never start alongside it.
  useEffect(() => () => stop.current?.abort(), []);

  useEffect(() => { if (mode === 'collage' && !collage && picks.length) setCollage(startCollage(picks)); }, [mode, collage, picks]);

  const image = usePreview(current);
  const source: DrawSource | null = useMemo(() => (image ? { image, width: image.naturalWidth, height: image.naturalHeight, rect: WHOLE } : null), [image]);
  const base = useMemo(() => (current ? photoBase(current, image ? { width: image.naturalWidth, height: image.naturalHeight } : null) : null), [current, image]);
  const share = useMemo(() => (current ? photoShare(doc, current.id) : null), [doc, current]);
  const layouts = useMemo(() => (share && base ? layoutPhoto(share, base) : []), [share, base]);
  const facts = useMemo(() => (current ? photoFacts(current) : {}), [current]);
  const colour = useMemo(() => (image ? colourOf(image, image.naturalWidth, image.naturalHeight) : null), [image]);
  const marks = useMarks(share ? Object.values(share.finish).map((f) => f.watermark.imageData ?? '').filter(Boolean) : []);
  const focusId = share && focus && share.shapes.some((s) => s.id === focus) ? focus : 'frame';
  const finish: ShareFinish | null = share ? finishOf(share, focusId) : null;

  const go = useCallback((delta: number) => {
    if (!picks.length) return;
    setCurrentId(picks[Math.max(0, Math.min(picks.length - 1, index + delta))].id);
  }, [picks, index]);

  useRegisterCommands({
    'edit.undo': (phase) => { if (phase === 'press') history.undo(); },
    'edit.redo': (phase) => { if (phase === 'press') history.redo(); },
    'photo.next': (phase) => { if (phase === 'press') go(1); },
    'photo.prev': (phase) => { if (phase === 'press') go(-1); },
    'share.save': (phase) => { if (phase === 'press') saveNow.current(); },
  });

  if (!current || !share || !base || !finish) {
    return (
      <section className="v3-empty-screen">
        <Icon name="choose" size={32} />
        <p>{T.shareNoPicks}</p>
      </section>
    );
  }

  const saveIds = which === 'this' ? [current.id] : ready.length ? ready.map((p) => p.id) : [current.id];
  const fileCount = countFiles(doc, picks.filter((p) => saveIds.includes(p.id)), prefs.overlayCopy);
  const carouselList = carouselPanels(carousel, current, picks);

  const run = async (work: (signal: AbortSignal) => Promise<SaveProgress>) => {
    if (running) return;
    const controller = new AbortController();
    stop.current = controller;
    setRunning(true);
    setProgress(null);
    try {
      const done = await work(controller.signal);
      setProgress(done);
      tell(done.failed.length ? 'error' : 'done', [
        controller.signal.aborted ? say('saveStopped', { count: done.saved }) : say('saveDone', { count: done.saved }),
        done.inJob ? say('saveInJobs', { count: done.inJob }) : '',
      ].filter(Boolean).join(' '));
    } finally {
      setRunning(false);
      stop.current = null;
    }
  };

  const save = () => {
    if (mode === 'formats') {
      const photos = picks.filter((p) => saveIds.includes(p.id));
      void run((signal) => saveShapes(engine, photos, doc, { file: prefs.file, quality: prefs.quality, overlayCopy: prefs.overlayCopy }, setProgress, signal));
    } else if (mode === 'carousel') {
      void run((signal) => saveCarousel(engine, carouselList, prefs.quality, setProgress, signal));
    } else if (collage) {
      void run(() => saveCollage(engine, collage.doc, collage.page, new Map(picks.map((p) => [p.id, p])), setProgress));
    }
  };

  const primaryLabel = mode === 'formats'
    ? (fileCount === 1 ? T.saveOneFile : say('saveFiles', { count: fileCount }))
    : mode === 'carousel' ? say('carouselSave', { count: carouselList.length })
      : say('collageSave', { page: collage ? pageName(collage.page) : '' });
  const canSave = !running && (mode === 'formats' ? fileCount > 0 : mode === 'carousel' ? carouselList.length >= 2 : !!collage);
  saveNow.current = () => { if (canSave) save(); };

  const footer = (
    <section className="v3-share-save" aria-label={T.saveHeading}>
      <h3 className="v3-small-heading">{T.saveHeading}</h3>
      {mode === 'formats' && (
        <>
          <div className="v3-share-seg" role="radiogroup" aria-label={T.saveWhich}>
            <button type="button" role="radio" aria-checked={which === 'this'} onClick={() => setWhich('this')}>{T.saveThisPhoto}</button>
            <button type="button" role="radio" aria-checked={which === 'all'} onClick={() => setWhich('all')}>{say('saveAllReady', { count: Math.max(1, ready.length) })}</button>
          </div>
          <div className="v3-share-seg" role="radiogroup" aria-label={T.fileTypeHeading}>
            <button type="button" role="radio" aria-checked={prefs.file === 'jpeg'} onClick={() => setPrefs({ file: 'jpeg' })}>{T.fileJpeg}</button>
            <button type="button" role="radio" aria-checked={prefs.file === 'tiff16'} onClick={() => setPrefs({ file: 'tiff16' })}>{T.fileTiff}</button>
          </div>
          {prefs.file === 'tiff16' && <p className="v3-muted v3-small">{T.saveTiffNote}</p>}
          <label className="v3-check">
            <input type="checkbox" checked={prefs.overlayCopy} onChange={(event) => setPrefs({ overlayCopy: event.currentTarget.checked })} data-testid="v3-share-overlay-copy" />
            <span>{T.alsoOverlayCopy}</span>
          </label>
        </>
      )}
      <CommitSlider label={T.quality} min={50} max={100} step={1} value={prefs.quality} format={percent} onCommit={(quality) => setPrefs({ quality })} disabled={running} />
      {phone ? null : <button type="button" className="v3-primary v3-wide" disabled={!canSave} onClick={save} data-testid="v3-share-save-panel"><Icon name="export" /><span>{primaryLabel}</span></button>}
      {mode === 'formats' && fileCount === 0 && <p className="v3-muted v3-small">{T.saveNothing}</p>}
      {(running || progress) && (
        <div className="v3-share-progress" role="status" data-testid="v3-share-progress">
          {progress && <progress className="v3-progress" max={Math.max(1, progress.total)} value={progress.done} aria-label={say('saveProgress', { done: progress.done, total: progress.total })} />}
          <p>{running ? say('saveProgress', { done: progress?.done ?? 0, total: progress?.total ?? fileCount }) : progress ? say('saveDone', { count: progress.saved }) : ''}
            {progress?.inJob ? ` ${say('saveInJobs', { count: progress.inJob })}` : ''}</p>
          {running && <button type="button" className="v3-button v3-small" onClick={() => stop.current?.abort()}>{T.exportStop}</button>}
        </div>
      )}
      {progress && progress.failed.length > 0 && (
        <div className="v3-share-failed">
          <h4><Icon name="warning" size={14} /> {T.saveFailedHeading}</h4>
          <ul className="v3-plain-list">{progress.failed.map((f, i) => <li key={i}><strong>{f.name}</strong>: {known(f.reason) ?? T.msgShareCouldNotDraw}</li>)}</ul>
        </div>
      )}
    </section>
  );

  const finishPanel = (
    <FinishPanel
      tab={tab} onTab={setTab} finish={finish} facts={facts} scope={scope} onScope={setScope}
      counts={{ selected: scopeCount(doc, current.id, 'selected', allIds), shapes: share.shapes.length, photos: allIds.length }}
      onChange={(fn) => change((d) => applyFinish(d, current.id, focusId, scope, fn, allIds))}
      presets={prefs.presets} onPresets={(presets) => setPrefs({ presets })}
      footer={footer}
    />
  );

  const stepper = (
    <div className="v3-share-stepper">
      <button type="button" className="v3-icon-button" aria-label={T.sharePrevPhoto} title={T.sharePrevPhoto} disabled={index === 0} onClick={() => go(-1)}><Icon name="left" /></button>
      <span data-testid="v3-share-photo-of">{say('sharePhotoOf', { index: index + 1, total: picks.length })}</span>
      <button type="button" className="v3-icon-button" aria-label={T.shareNextPhoto} title={T.shareNextPhoto} disabled={index >= picks.length - 1} onClick={() => go(1)}><Icon name="right" /></button>
      <strong className="v3-share-photo-name">{current.name}</strong>
    </div>
  );

  const modes = (
    <div className="v3-share-modes" role="tablist" aria-label={T.shareModes}>
      {(['formats', 'carousel', 'collage'] as const).map((m) => (
        <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)} data-testid={`v3-share-mode-${m}`}>
          {m === 'formats' ? T.shareModeFormats : m === 'carousel' ? T.shareModeCarousel : T.shareModeCollage}
        </button>
      ))}
    </div>
  );

  let stage;
  let panel;
  let title: string;
  if (mode === 'formats') {
    title = T.finishTitle;
    panel = finishPanel;
    stage = (
      <FormatsCanvas
        share={share} base={base} layouts={layouts} source={source} facts={facts} colour={colour} marks={marks} focus={focusId} phone={phone}
        onFocus={setFocus}
        onOverride={(shapeId, override) => change((d) => setOverride(d, current.id, shapeId, override))}
        onTick={(shapeId, on) => change((d) => setSelected(d, current.id, shapeId, on))}
        onVersion={(shapeId, version) => { setFocus(shapeId); change((d) => setVersion(d, current.id, shapeId, version)); }}
        onRemove={(shapeId) => { change((d) => removeShape(d, current.id, shapeId)); if (focus === shapeId) setFocus('frame'); }}
        onAdd={() => setAdding(true)}
      />
    );
  } else if (mode === 'carousel') {
    title = T.shareModeCarousel;
    panel = <CarouselPanelControls settings={carousel} onSettings={setCarousel} picks={picks} footer={footer} />;
    stage = <CarouselView settings={carousel} onSettings={setCarousel} current={current} picks={picks} phone={phone} />;
  } else {
    title = T.shareModeCollage;
    panel = collage ? <CollagePanelControls state={collage} onState={setCollage} picks={picks} footer={footer} /> : null;
    stage = collage ? <CollageView state={collage} onState={setCollage} picks={picks} phone={phone} /> : null;
  }

  return (
    <div className="v3-share" data-mode={mode}>
      <PlaceTitle><span className="v3-share-title">{current.name} · {say('sharePhotoOf', { index: index + 1, total: picks.length })}</span></PlaceTitle>
      <PlacePrimary>
        <button type="button" className="v3-primary" disabled={!canSave} onClick={save} data-testid="v3-share-save">
          <Icon name="export" /><span>{primaryLabel}</span>
        </button>
      </PlacePrimary>
      <div className="v3-share-head">{modes}{mode !== 'collage' && stepper}</div>
      <DockLayout panelId={`share-${mode}`} title={title} panel={panel} className="v3-share-dock">
        <div className="v3-share-stage">{stage}</div>
      </DockLayout>
      <AddShapeSheet open={adding} onClose={() => setAdding(false)} onAdd={(preset, aspect, every) => {
        const name = preset === 'custom' ? say('presetCustom', { ratio: String(aspect) }) : shapeName({ id: preset, preset });
        if (preset !== 'custom' && share.shapes.some((s) => s.preset === preset) && !every) { tell('info', say('shareAlreadyThere', { name })); return; }
        change((d) => addShape(d, current.id, preset, aspect, every, allIds));
        setAdding(false);
        tell('done', say('shareAdded', { name }));
      }} />
    </div>
  );
}

/** "+ Add a shape": presets by group, a custom ratio, for this photo or all photos. */
function AddShapeSheet({ open, onClose, onAdd }: { open: boolean; onClose: () => void; onAdd: (preset: SharePresetId, aspect: number | undefined, every: boolean) => void }) {
  const [every, setEvery] = useState(false);
  const [ratio, setRatio] = useState('');
  const [bad, setBad] = useState(false);
  const group = (g: 'social' | 'print') => SHARE_PRESETS.filter((p) => p.group === g);
  return (
    <Sheet open={open} title={T.shareAddShape} onClose={onClose} testId="v3-share-add-sheet">
      <div className="v3-share-seg" role="radiogroup" aria-label={T.shareAddFor}>
        <button type="button" role="radio" aria-checked={!every} onClick={() => setEvery(false)}>{T.shareForThisPhoto}</button>
        <button type="button" role="radio" aria-checked={every} onClick={() => setEvery(true)}>{T.shareAllPhotos}</button>
      </div>
      {(['social', 'print'] as const).map((g) => (
        <section key={g}>
          <h3 className="v3-small-heading">{g === 'social' ? T.shareGroupSocial : T.shareGroupPrint}</h3>
          <div className="v3-share-presets">
            {group(g).map((p) => (
              <button key={p.id} type="button" className="v3-button" onClick={() => onAdd(p.id, undefined, every)}>
                <span className="v3-share-preset-shape" aria-hidden="true" style={{ aspectRatio: String(p.aspect ?? 1.5) }} />
                <span>{shapeName({ id: p.id, preset: p.id })}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
      <h3 className="v3-small-heading">{T.shareCustom}</h3>
      <form className="v3-row" onSubmit={(event) => {
        event.preventDefault();
        const value = parseRatio(ratio);
        if (value === null) { setBad(true); return; }
        setBad(false);
        setRatio('');
        onAdd('custom', value, every);
      }}>
        <input className="v3-share-input" value={ratio} onChange={(event) => setRatio(event.currentTarget.value)} aria-label={T.shareCustomRatio} placeholder={T.shareCustomRatio} aria-invalid={bad} />
        <button type="submit" className="v3-button">{T.shareCustomAdd}</button>
      </form>
      {bad && <p role="alert">{T.shareCustomBad}</p>}
    </Sheet>
  );
}
