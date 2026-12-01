/**
 * Edit (Places spec section 3, owner decisions section 9). The photo is the V2-style canvas in the middle; the Edit panel
 * (histogram, then Auto | Adjust | Masks | Frame | More) sits in the dock on a computer (right, left, floating or
 * collapsed, Ctrl/Cmd+Shift+D) and is the one sheet above the tab bar on a phone.
 *
 * The way round: "‹ n of N ›" in the top bar with ← and →, ↑ and ↓ too, ▦ Picks (G) for a grid of the picks only (the
 * main way round the set), the filmstrip off by default (F6), and on a phone a swipe up or down on the photo at fit.
 * Every action is a command in the shell's one registry, so keys, macro pads, dials and controllers all reach it.
 *
 * Drafts: while a switch, Strength or slider moves the GPU draws the draft at once ("Preview"); the engine makes the
 * exact picture (one Undo step per release) and the view swaps to it ("Exact").
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { skyClipFromPreview, burstSharpness, type Rgba } from './checksInput';
import { photoChecks } from '../../core/photoChecks';
import { isNeutralEdit, type PhotoEdit } from '../../core/photoEdits';
import type { V3Engine, V3Proxy, V3Snapshot } from '../contract';
import { eyeZoomView, nextZoomScale, panForNavigator, scaleForPercent } from './canvasView';
import { detailPossible } from './editStatus';
import { eyeZoomTarget, type EyeZoomOn } from '../engine/eyePoint';
import { refinedSubject } from '../engine/formats';
import BrandIcon from '../../v2/ui/icons/BrandIcon';
import { CanvasToolbar, SteadyLabel, useFullScreen } from './CanvasToolbar';
import { nextGrid, photoTitle, type GridMode } from './canvasTools';
import { DockLayout } from './dock/DockLayout';
import { EditMenu } from './EditMenu';
import { EditVersionsContext } from './editVersions';
import { EditPicture, type CanvasGeometry } from './EditPicture';
import type { PhotoPen } from './editTabSlots';
import { picksInOrder } from './filters';
import { Icon } from './Icons';
import { isMacPlatform } from './input/commands';
import { keyContext } from './keyContext';
import { sampleBitmap, usePictureSample } from './live/sample';
import { toggleOverlay, type OverlayId } from './overlays';
import { photoKeyAction, type EditTab } from './photoKeys';
import { PhotoPanel, type SheetHeight } from './PhotoPanel';
import { EditSummary } from './EditSummary';
import { flushEditLearning, noteEditSeen } from './editLearning';
import { PicksGrid, PicksList } from './PicksList';
import { FIT, useZoom, type Zoom } from './PictureFrame';
import { PlacePrimary, PlaceTitle, useRegisterCommands, useSay, useShellLayout } from './shellContext';
import { T, say } from './text';
import { chordLabel } from '../../v2/ui/commands/keymap';
import './edit.css';

const FILMSTRIP_KEY = 'inflight.v3.edit.filmstrip';
const HISTOGRAM_KEY = 'inflight.v3.edit.histogram';

function remembered(key: string, fallback: boolean): boolean {
  try { const value = localStorage.getItem(key); return value === null ? fallback : value === '1'; } catch { return fallback; }
}
function remember(key: string, on: boolean) {
  try { localStorage.setItem(key, on ? '1' : '0'); } catch { /* this window only */ }
}

interface Draft { id: string; recipe: PhotoEdit; since: number }

export function EditScreen({ engine, snapshot, startId = null, onChoose, onExport, onCurrent }: {
  engine: V3Engine;
  snapshot: V3Snapshot;
  /** The pick to open on (Choose's Enter, or the photo you were on in another place); null or a photo that is no longer a pick opens the first pick. */
  startId?: string | null;
  onChoose: () => void;
  onExport: () => void;
  /** The photo on screen, told to the shell so Choose and Share open on it too (owner: "switching windows should maintain the current photo"). */
  onCurrent?: (id: string) => void;
}) {
  const layout = useShellLayout();
  const phone = layout === 'phone';
  const tell = useSay();
  const picks = useMemo(() => picksInOrder(snapshot.photos), [snapshot.photos]);
  const [currentId, setCurrentId] = useState<string | null>(startId);
  const index = Math.max(0, picks.findIndex((photo) => photo.id === currentId));
  const current = picks[index] ?? null;
  const id = current?.id ?? null;

  const [zoom, setZoom] = useZoom(id);
  const geometry = useRef<CanvasGeometry | null>(null);
  const [fitRatioNow, setFitRatioNow] = useState(1);
  const [before, setBefore] = useState(false);
  const [compare, setCompare] = useState<number | null>(null);
  const [overlay, setOverlay] = useState<OverlayId | null>(null);
  const [shapes, setShapes] = useState(false);
  // The histogram starts open only on a big computer screen; on smaller screens it starts folded so the photo gets the
  // room (H or its button opens it, and the choice is remembered).
  const [histogramOpen, setHistogramOpen] = useState(() => remembered(HISTOGRAM_KEY, roomyScreen(layout)));
  const [filmstrip, setFilmstrip] = useState(() => remembered(FILMSTRIP_KEY, false));
  const [grid, setGrid] = useState(false);
  const [tab, setTab] = useState<EditTab>('auto');
  // A phone's sheet starts at peek, so the photo has most of the screen at rest.
  const [sheet, setSheet] = useState<SheetHeight>('peek');
  const [panHeld, setPanHeld] = useState(false);
  const [draft, setDraftState] = useState<Draft | null>(null);
  const [pen, setPen] = useState<PhotoPen | null>(null);
  const [proxy, setProxy] = useState<V3Proxy | null>(null);
  const copied = useRef<string | null>(null);
  // V2's canvas craft (owner, 30 Nov): the grid cycle, Focus (panels hidden) and full screen of the photo.
  const [lines, setLines] = useState<GridMode>('off');
  const [focusMode, setFocusMode] = useState(false);
  const centre = useRef<HTMLDivElement>(null);
  const refused = useCallback(() => { setFocusMode(true); tell('info', T.fullScreenNotHere); }, [tell]);
  const [fullScreen, toggleFullScreen, leaveFullScreen] = useFullScreen(centre, refused);
  // When full screen last changed: an Esc that just left full screen does nothing else.
  const fullChangedAt = useRef(-Infinity);
  const wasFull = useRef(fullScreen);
  useEffect(() => { if (wasFull.current !== fullScreen) { wasFull.current = fullScreen; fullChangedAt.current = performance.now(); } }, [fullScreen]);

  // Told only once it is a photo you are really on (a start photo that is not a pick opens the first pick, and the photo
  // you chose elsewhere stays the one remembered until you move).
  useEffect(() => { if (id && id === currentId) onCurrent?.(id); }, [id, currentId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Edit learning: this photo was looked at in Edit, so its Auto vs final is recorded; leaving Edit writes it at once.
  useEffect(() => { noteEditSeen(id ?? null); }, [id]);
  useEffect(() => () => flushEditLearning(true), []);

  // The photo on screen goes to the engine's fast lane; its neighbours are prepared next.
  useEffect(() => {
    if (!id) return;
    const neighbours = [picks[index - 1]?.id, picks[index + 1]?.id].filter((n): n is string => Boolean(n));
    engine.setFocus(id, neighbours);
  }, [engine, id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => engine.setFocus(null), [engine]);
  useEffect(() => { setBefore(false); setDraftState(null); setProxy(null); }, [id]);

  // The draft ends when the exact picture of the change has landed.
  const exactSeq = current?.edit.exactSeq ?? 0;
  useEffect(() => {
    if (draft && (draft.id !== id || exactSeq > draft.since)) setDraftState(null);
  }, [exactSeq, id]); // eslint-disable-line react-hooks/exhaustive-deps
  const onDraft = useCallback((recipe: PhotoEdit | null) => {
    if (!id) return;
    setDraftState(recipe ? { id, recipe, since: exactSeq } : null);
  }, [id, exactSeq]);
  // After a release: when the engine has nothing new to render (the change made no difference), the draft ends at
  // once; otherwise it ends when the exact picture lands (above).
  const latestEdit = useRef(current?.edit);
  latestEdit.current = current?.edit;
  const onCommit = useCallback(() => {
    window.setTimeout(() => {
      const now = latestEdit.current;
      setDraftState((draft) => (draft && now && now.renderState === 'exact' && (now.exactSeq ?? 0) <= draft.since ? null : draft));
    }, 60);
  }, []);

  const go = (delta: number) => {
    if (picks.length === 0) return;
    const next = picks[Math.max(0, Math.min(picks.length - 1, index + delta))];
    if (next.id !== id) setCurrentId(next.id);
  };

  // A zoom asked for by name (Zoom to eye, Fit, 100%) eases to its view in one short transition (PictureFrame
  // .is-easing), never under reduced or Calm motion; a gesture (pinch, wheel, drag, double-click, the navigator) cancels it
  // and moves at once. Detail tiles wait until it settles.
  // Held for the photo it was asked on, so another photo always opens fitted at once.
  const [easingId, setEasingId] = useState<string | null>(null);
  const easing = easingId !== null && easingId === id;
  const easeTimer = useRef<number | null>(null);
  const stopEasing = useCallback(() => {
    if (easeTimer.current !== null) { window.clearTimeout(easeTimer.current); easeTimer.current = null; }
    setEasingId(null);
  }, []);
  useEffect(() => stopEasing, [stopEasing]);
  const easeTo = (next: Zoom | ((now: Zoom) => Zoom)) => {
    if (calmMotion() || !id) { stopEasing(); setZoom(next); return; }
    if (easeTimer.current !== null) window.clearTimeout(easeTimer.current);
    setEasingId(id);
    setZoom(next);
    easeTimer.current = window.setTimeout(() => { easeTimer.current = null; setEasingId(null); }, EASE_MS);
  };
  const onGesture = useCallback((next: Zoom) => { stopEasing(); setZoom(next); }, [stopEasing, setZoom]);
  const fit = () => easeTo(FIT);

  // Zoom in true percentages of the original's pixels.
  const scaled = (scale: number) => (now: Zoom): Zoom => (scale <= 1.001 ? FIT : { scale, pan: { x: now.pan.x * (scale / now.scale), y: now.pan.y * (scale / now.scale) } });
  const ratio = () => geometry.current?.ratio ?? 1;
  const zoomPercent = (fraction: number) => easeTo(scaled(scaleForPercent(fraction, ratio())));
  const zoomBy = (direction: 1 | -1) => { stopEasing(); setZoom(scaled(nextZoomScale(zoom.scale, ratio(), direction))); };
  const zoomToggle = () => (zoom.scale > 1.001 ? fit() : zoomPercent(1));
  const zoomSubject = () => {
    const g = geometry.current;
    const box = current?.edit.auto?.subject?.box ?? current?.exif.focusBox ?? null;
    if (!g) return;
    const scale = scaleForPercent(1, g.ratio);
    const fx = box ? box.x + box.w / 2 : 0.5, fy = box ? box.y + box.h / 2 : 0.5;
    setZoom({ scale, pan: panForNavigator(fx, fy, scale, g.frame, g.content, g.ratio) });
  };
  // Zoom to eye (E): the likely eye the edit worker found inside the subject (model-free), else the subject, else the
  // centre (owner, 30 Nov 2026), at 100% and never more (eyeZoomView: a small photo stays at fit; with no detail tiles
  // possible it stops at the working copy's own pixels and says so). It says in words where it went and the zoom it
  // shows (a possible eye as "check it"; a search not yet run is never "none found"). It never says the eye is sharp.
  const zoomEye = () => {
    const g = geometry.current;
    if (!g || !current) return;
    const target = eyeZoomTarget(current.edit, refinedSubject(current)?.box ?? null);
    const tilesPossible = detailPossible(current, snapshot.detailProgress);
    const view = eyeZoomView(target, g, { dpr: g.dpr, tilesPossible });
    easeTo(view.scale <= 1.001 ? FIT : { scale: view.scale, pan: view.pan });
    const words = say(EYE_WORDS[target.on], { percent: view.percent });
    tell('info', view.capped ? `${words} ${say('msgEyeCapped', { percent: view.percent })}` : words);
  };
  const toggleFilmstrip = () => setFilmstrip((on) => { remember(FILMSTRIP_KEY, !on); return !on; });
  const toggleHistogram = () => setHistogramOpen((on) => { remember(HISTOGRAM_KEY, !on); return !on; });
  const copyEdit = () => { if (id) { copied.current = id; tell('info', T.msgEditCopied); } };
  const makeCopy = () => {
    if (!id) return;
    const made = engine.makeCopy(id);
    if (!made) { tell('info', T.copyNotYet); return; }
    const number = engine.snapshot().photos.find((photo) => photo.id === made)?.copyNumber ?? 2;
    setCurrentId(made);
    tell('info', say('copyMade', { n: number }));
  };
  const pasteEdit = () => {
    if (!id) return;
    if (!copied.current) { tell('info', say('msgNothingCopied', { keys: chordLabel('Mod+Shift+KeyC', isMacPlatform()) })); return; }
    if (copied.current === id) return;
    if (engine.copyEditTo(copied.current, [id]) > 0) tell('info', T.msgEditPasted);
  };

  useRegisterCommands({
    'photo.next': (phase) => { if (phase === 'press' && !grid) go(1); },
    'photo.prev': (phase) => { if (phase === 'press' && !grid) go(-1); },
    'view.before': (phase) => setBefore(phase === 'press' && Boolean(current?.edit.afterUrl)),
    'view.zoom': (phase) => { if (phase === 'press') zoomToggle(); },
    'view.zoomIn': (phase) => { if (phase === 'press') zoomBy(1); },
    'view.zoomOut': (phase) => { if (phase === 'press') zoomBy(-1); },
    'view.zoomEye': (phase) => { if (phase === 'press') zoomEye(); },
    'view.picks': (phase) => { if (phase === 'press') setGrid((open) => !open); },
    'edit.undo': (phase) => { if (phase === 'press' && id) { setDraftState(null); engine.undo(id); } },
    'edit.redo': (phase) => { if (phase === 'press' && id) { setDraftState(null); engine.redo(id); } },
    'nav.back': (phase) => {
      if (phase !== 'press') return;
      if (grid) setGrid(false);
      else if (compare !== null) setCompare(null);
      else if (document.fullscreenElement || performance.now() - fullChangedAt.current < 400) leaveFullScreen(); // Esc leaves full screen first
      else if (overlay || shapes) { setOverlay(null); setShapes(false); }
      else if (zoom.scale > 1.001) fit();
      else setGrid(true); // at rest, Back opens the picks grid, never Choose (section 9)
    },
  }, Boolean(current));

  // Edit's own keys (photoKeys.ts): the ones that are not shell commands.
  useEffect(() => {
    const mac = isMacPlatform();
    const handle = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !current || grid) return;
      if (document.querySelector('dialog[open]')) return;
      const action = photoKeyAction(event, keyContext(event.target), mac, event.target);
      if (!action) return;
      event.preventDefault();
      switch (action.type) {
        case 'previous': go(-1); break;
        case 'next': go(1); break;
        case 'zoomFit': fit(); break;
        case 'zoomPercent': zoomPercent(action.fraction); break;
        case 'zoomIn': zoomBy(1); break;
        case 'zoomOut': zoomBy(-1); break;
        case 'zoomSubject': zoomSubject(); break;
        case 'compare': setCompare((now) => (now === null ? 50 : null)); break;
        case 'marksOff': setOverlay(null); setShapes(false); break;
        case 'histogram': toggleHistogram(); break;
        case 'filmstrip': toggleFilmstrip(); break;
        case 'tab': setTab(action.tab); if (phone && sheet === 'peek') setSheet('half'); break;
        case 'copyEdit': copyEdit(); break;
        case 'pasteEdit': pasteEdit(); break;
        case 'panHold': setPanHeld(action.on); break;
        case 'grid': setLines(nextGrid); break;
        case 'fullScreen': toggleFullScreen(); break;
        case 'focusMode': setFocusMode((on) => !on); break;
        case 'makeCopy': makeCopy(); break;
      }
    };
    const blur = () => { setPanHeld(false); setBefore(false); };
    window.addEventListener('keydown', handle);
    window.addEventListener('keyup', handle);
    window.addEventListener('blur', blur);
    return () => { window.removeEventListener('keydown', handle); window.removeEventListener('keyup', handle); window.removeEventListener('blur', blur); };
  });

  // What the checks and the histogram read: the picture on screen, and the working stage at the same size.
  const after = usePictureSample(current?.edit.afterUrl ?? null);
  const stage = useMemo<Rgba | null>(() => (after && proxy && proxy.id === id ? sampleBitmap(proxy.bitmap, after.width, after.height) : null), [after, proxy, id]);
  const sky = useMemo(() => skyClipFromPreview(after, stage), [after, stage]);
  const checks = useMemo(() => {
    if (!current) return [];
    const auto = current.edit.auto;
    return photoChecks({
      measures: current.measures,
      subject: auto?.subject ? { box: auto.subject.box, confidence: auto.subject.confidence } : null,
      proxy: after ? { data: new Uint8ClampedArray(after.data.buffer, after.data.byteOffset, after.data.length), width: after.width, height: after.height } : null,
      burst: burstSharpness(snapshot.photos, current),
      sky,
    });
  }, [current, after, sky, snapshot.photos]);

  if (!current) {
    return (
      <section className="v3-empty-screen">
        <Icon name="choose" size={32} />
        <p>{T.noPicks}</p>
        <button type="button" className="v3-primary" onClick={onChoose}>{T.stepChoose}</button>
      </section>
    );
  }

  const detail = snapshot.detailProgress && snapshot.detailProgress.id === current.id ? snapshot.detailProgress : null;
  const panel = (
    <PhotoPanel engine={engine} photo={current} tab={tab} onTab={setTab} onDraft={onDraft} onCommit={onCommit}
      checks={checks} overlay={overlay} onOverlay={(next) => setOverlay((now) => toggleOverlay(now, next))} sky={sky}
      histogram={after} histogramOpen={histogramOpen} onHistogram={toggleHistogram} setPen={setPen}
      sheet={phone ? sheet : null} onSheet={setSheet} />
  );

  const edited = Boolean(current.edit.recipe) && !isNeutralEdit(current.edit.recipe!);
  const marksOn = Boolean(overlay || shapes);
  const versions = { photos: snapshot.photos, currentId: current.id, open: setCurrentId, makeCopy };
  const marks = phone ? null : (
    <>
      <label className="v3-select" title={T.showOnPhoto}>
        <span className="v3-sr-only">{T.showOnPhoto}</span>
        <select value={overlay ?? ''} onChange={(event) => setOverlay((event.currentTarget.value || null) as OverlayId | null)} data-testid="v3-overlay-select">
          <option value="">{overlay ? T.overlayNone : T.showOnPhoto}</option>
          {checks.filter((check) => check.evidence).map((check) => (
            <option key={check.id} value={check.id}>{T[check.id === 'focus' ? 'checkFocus' : check.id === 'light' ? 'checkLight' : 'checkColour']}</option>
          ))}
          {current.edit.auto?.subject && current.edit.auto.subject.confidence !== 'low' && <option value="subject">{T.overlaySubject}</option>}
          <option value="thirds">{T.overlayThirds}</option>
        </select>
      </label>
      <button type="button" className="v3-canvas-tool is-icon" aria-pressed={shapes} onClick={() => setShapes((on) => !on)} title={T.shareShapesTip}
        aria-label={T.shareShapes} data-testid="v3-shapes">
        <BrandIcon name="ratio-4x5" size={15} />
      </button>
      {/* Always here (disabled when nothing is drawn), so its coming and going never moves another button. */}
      <button type="button" className="v3-canvas-tool is-icon" aria-keyshortcuts="M" title={T.marksOffTip} aria-label={T.marksOff}
        disabled={!marksOn} onClick={() => { setOverlay(null); setShapes(false); }} data-testid="v3-marks-off">
        <BrandIcon name="eye-off" size={15} />
      </button>
      <button type="button" className="v3-canvas-tool is-icon v3-filmstrip-toggle" aria-pressed={filmstrip} aria-keyshortcuts="F6"
        aria-label={filmstrip ? T.filmstripHide : T.filmstripShow} title={(filmstrip ? T.filmstripHide : T.filmstripShow) + ' (F6)'}
        onClick={toggleFilmstrip} data-testid="v3-filmstrip-toggle">
        <BrandIcon name="select-photos" size={15} />
      </button>
    </>
  );

  return (
    <EditVersionsContext.Provider value={versions}>
    <div className={`v3-edit-place${filmstrip && !(phone && sheet !== 'peek') && !focusMode ? ' has-filmstrip' : ''}${focusMode ? ' is-focus' : ''}`}
      data-testid="v3-edit" data-sheet={phone ? sheet : undefined} data-focus={focusMode ? 'true' : undefined}>
      <PlaceTitle>
        <div className="v3-edit-nav">
          <button type="button" className="v3-shell-icon-button" onClick={() => go(-1)} disabled={index === 0} aria-label={T.editPrevious} aria-keyshortcuts="ArrowLeft" data-testid="v3-edit-prev">
            <Icon name="left" />
          </button>
          <span className="v3-edit-position" data-testid="v3-edit-position">
            {say('editPosition', { index: index + 1, total: picks.length })}<span className="v3-wide-only"> · {photoTitle(current, (n) => say('copyLabel', { n }))}</span>
          </span>
          <button type="button" className="v3-shell-icon-button" onClick={() => go(1)} disabled={index >= picks.length - 1} aria-label={T.editNext} aria-keyshortcuts="ArrowRight" data-testid="v3-edit-next">
            <Icon name="right" />
          </button>
          <button type="button" className="v3-shell-button" aria-expanded={grid} aria-keyshortcuts="G" onClick={() => setGrid((open) => !open)} data-testid="v3-picks-open">
            <span aria-hidden="true">▦</span><span>{T.picksGrid}</span><kbd className="v3-wide-only">G</kbd>
          </button>
          <EditMenu onMakeCopy={makeCopy} canCopy={current.stage === 'measured'} />
        </div>
      </PlaceTitle>
      <PlacePrimary>
        <button type="button" className="v3-primary" onClick={onExport} data-testid="v3-share-photo"><Icon name="export" /><span>{T.shareThisPhoto}</span></button>
      </PlacePrimary>

      <DockLayout panelId="edit" title={T.placeEdit} panel={panel} className="v3-edit-dock">
        <div className="v3-edit-stage">
          {filmstrip && !(phone && sheet !== 'peek') && !focusMode && <PicksList picks={picks} currentId={current.id} onChoose={setCurrentId} />}
          <div className={`v3-edit-centre${fullScreen ? ' is-full-screen' : ''}`} ref={centre} data-full-screen={fullScreen ? 'true' : 'false'}>
            <EditPicture engine={engine} photo={current} before={before} onBefore={setBefore}
              compare={compare} onCompare={(value) => setCompare(value < 0 ? null : value)}
              zoom={zoom} onZoom={onGesture} onSwipe={(direction) => go(direction === 'next' ? 1 : -1)}
              overlay={overlay} checks={checks} sky={sky} shapes={shapes} draft={draft && draft.id === current.id ? draft.recipe : null}
              panHeld={panHeld} pen={pen} onGeometry={(g) => { geometry.current = g; setFitRatioNow(g.ratio); }} detailProgress={detail} touchFirst={phone}
              onProxy={setProxy} grid={lines} edited={edited} easing={easing}
              tools={(
                <>
                  {phone && (
                    <button type="button" className="v3-button" aria-pressed={zoom.scale > 1.001} onClick={zoomToggle} data-testid="v3-zoom-toggle">
                      <SteadyLabel words={[T.zoomFit, T.zoom100]} shown={zoom.scale > 1.001 ? T.zoomFit : T.zoom100} />
                    </button>
                  )}
                  <CanvasToolbar percent={Math.round(zoom.scale * fitRatioNow * 100)} fitted={zoom.scale <= 1.001}
                    onFit={fit} onPercent={zoomPercent} onStep={zoomBy}
                    grid={lines} onGrid={() => setLines(nextGrid)} focusMode={focusMode} onFocusMode={() => setFocusMode((on) => !on)}
                    fullScreen={fullScreen} onFullScreen={toggleFullScreen} marks={marks} phone={phone} onZoomEye={zoomEye} />
                  {/* Zoom to eye (E): 100% on a likely eye, model-free; it says what it centred on, never that it is sharp. A narrow row
                      on a computer or tablet has no room for it (edit.css): there it is in the zoom menu. */}
                  <button type="button" className="v3-canvas-tool" aria-label={T.zoomEye} aria-keyshortcuts="E" title={`${T.zoomEye} (E)`} onClick={zoomEye} data-testid="v3-zoom-eye">
                    <Icon name="eye" size={15} /><SteadyLabel words={[T.zoomEye]} shown={T.zoomEye} />
                  </button>
                </>
              )} />
          </div>
        </div>
      </DockLayout>

      {grid && (
        <PicksGrid picks={picks} currentId={current.id} onChoose={setCurrentId} onClose={() => setGrid(false)}>
          <EditSummary snapshot={snapshot} picks={picks} />
        </PicksGrid>
      )}
    </div>
    </EditVersionsContext.Provider>
  );
}

/** What Zoom to eye says it centred on (eyePoint.ts `eyeZoomTarget`): eye, then subject, then centre. */
const EYE_WORDS = {
  eye: 'msgEyeLikely', possibleEye: 'msgEyePossible', subject: 'msgEyeNoneSubject', subjectNotLooked: 'msgEyeUnlookedSubject',
  centre: 'msgEyeNoneCentre', centreStillLooking: 'msgEyeStillCentre', centreNotLooked: 'msgEyeUnlookedCentre',
} as const satisfies Record<EyeZoomOn, string>;

/** How long a zoom asked for by name eases (v3.css .is-easing is 200 ms), plus a frame, before detail tiles are asked for. */
const EASE_MS = 220;

/** Reduced motion (the system's) or Calm motion (Settings): App.tsx sets data-calm-motion for either. */
function calmMotion(): boolean {
  if (typeof document === 'undefined') return true;
  if (document.querySelector('[data-calm-motion="true"]')) return true;
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** A computer screen with room for the histogram open at rest (at least 900 px tall); phones and tablets start folded. */
function roomyScreen(layout: string): boolean {
  if (layout === 'phone' || layout === 'tablet') return false;
  return typeof window === 'undefined' || window.innerHeight >= 900;
}
