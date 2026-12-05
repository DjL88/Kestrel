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
import { copiedEdit, setCopiedEdit } from './editClipboard';
import { readLightroomPreset } from '../../core/lightroomPreset';
import { namedStep } from './historyStore';
import { skyClipFromPreview, burstSharpness, type Rgba } from './checksInput';
import { photoChecks } from '../../core/photoChecks';
import { isNeutralEdit, type PhotoEdit } from '../../core/photoEdits';
import type { V3Engine, V3Proxy, V3Snapshot } from '../contract';
import { keptViewOf, nextZoomScale, panForNavigator, scaleForPercent, type KeptView } from './canvasView';
import { cropMiddle, eyeModelAsk, eyeZoomAim, zoomSubjectBox, zoomTargetOf, type ModelEyeAnswer, type ZoomTarget } from '../engine/eyeZoomChain';
import { modelEye } from './eyeModel';
import { CanvasToolbar, FullScreenButton, SteadyLabel, useFullScreen } from './CanvasToolbar';
import { ContextMenu, useContextMenu, type ContextMenuItem } from './ContextMenu';
import { nextGrid, photoTitle, type GridMode } from './canvasTools';
import { DockLayout } from './dock/DockLayout';
import { EditMenu } from './EditMenu';
import { EditVersionsContext } from './editVersions';
import { EditPicture, type CanvasGeometry } from './EditPicture';
import type { PhotoPen } from './editTabSlots';
import { picksInOrder } from './filters';
import { Icon } from './Icons';
import { isMacPlatform, rateCommands } from './input/commands';
import { keyContext } from './keyContext';
import { sampleBitmap, usePictureSample } from './live/sample';
import { toggleOverlay, type OverlayId } from './overlays';
import { photoKeyAction, type EditTab } from './photoKeys';
import { peekView, pokeView, useShareView } from './share/shareView';
import { PhotoPanel, type SheetHeight } from './PhotoPanel';
import { EditSummary } from './EditSummary';
import { flushEditLearning, noteEditSeen } from './editLearning';
import { PicksGrid, PicksList } from './PicksList';
import { FIT, useZoom, type Zoom } from './PictureFrame';
import { PlacePrimary, PlaceTools, PlaceTitle, useRegisterCommands, useSay, useShellLayout } from './shellContext';
import { placeLine } from './placeWords';
import { useMedia } from './useMedia';
import { PORTRAIT_TABLET_MAX_WIDTH } from './dock/dockRules';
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

export function EditScreen({ engine, snapshot, startId = null, onChoose, onExport, onCurrent, onRemovePhoto, focusMode = false, onFocusMode }: {
  /** The one shell-wide focus mode (X12): Shift+F here and ` anywhere toggle it; Esc leaves it. */
  focusMode?: boolean;
  onFocusMode?: (on: boolean) => void;
  engine: V3Engine;
  snapshot: V3Snapshot;
  /** The pick to open on (Choose's Enter, or the photo you were on in another place); null or a photo that is no longer a pick opens the first pick. */
  startId?: string | null;
  onChoose: () => void;
  onExport: () => void;
  onRemovePhoto?: (id: string) => void;
  /** The photo on screen, told to the shell so Choose and Share open on it too (owner: "switching windows should maintain the current photo"). */
  onCurrent?: (id: string) => void;
}) {
  const layout = useShellLayout();
  const phone = layout === 'phone';
  // The panel is the bottom sheet on a phone and on a tablet held upright (dockRules.ts `usesSheet`).
  const upright = useMedia(`(orientation: portrait) and (max-width: ${PORTRAIT_TABLET_MAX_WIDTH}px)`);
  const sheetMode = phone || (layout === 'tablet' && upright);
  const tell = useSay();
  const picks = useMemo(() => picksInOrder(snapshot.photos), [snapshot.photos]);
  const [currentId, setCurrentId] = useState<string | null>(startId);
  const index = Math.max(0, picks.findIndex((photo) => photo.id === currentId));
  const current = picks[index] ?? null;
  const id = current?.id ?? null;
  const currentIdRef = useRef(id);
  currentIdRef.current = id;

  const [zoom, setZoom] = useZoom(id);
  const geometry = useRef<CanvasGeometry | null>(null);
  // The zoom carries to the next photo (owner, 2 Dec 2026, as Lightroom Classic does): when the photo changes, the
  // view on screen is kept as a true percent and the picture point in the middle, and set on the new photo as soon as its
  // size is known (onGeometry), inside its own picture. Fit stays Fit. A view not yet set (photos changed quickly) is
  // passed on to the next photo.
  //
  // Position memory (owner, 5 Dec 2026): each photo's own view is kept for this window (like Share's position), so going to
  // Choose or Share and back, or to another photo and back, returns to the same percent and spot. A photo with no kept
  // view of its own still takes the carried one.
  const shownView = useRef<{ id: string | null; zoom: Zoom }>({ id, zoom });
  const ownView = (photo: string | null) => (photo ? peekView<KeptView>(`edit.zoom.${photo}`) ?? null : null);
  const restoring = useRef<string | null>(null);
  const carry = useRef<{ id: string; kept: KeptView } | null>(null);
  if (carry.current === null && shownView.current.id === id && id && ownView(id) && !geometry.current) {
    carry.current = { id, kept: ownView(id)! };
    restoring.current = id;
  }
  if (shownView.current.id !== id) {
    const kept = keptViewOf(shownView.current.zoom, geometry.current);
    const unset = carry.current && carry.current.id === shownView.current.id ? carry.current.kept : null;
    const own = ownView(id);
    carry.current = id && (own ?? kept ?? unset) ? { id, kept: (own ?? kept ?? unset)! } : null;
    restoring.current = own ? id : null;
  }
  shownView.current = { id, zoom };
  const [fitRatioNow, setFitRatioNow] = useState(1);
  // After / Before and the Compare line are kept per photo for this window too.
  const [looks, setLooks] = useShareView<Record<string, { before: boolean; compare: number | null }>>('edit.looks', {});
  const look = (id && looks[id]) || { before: false, compare: null };
  const before = look.before, compare = look.compare;
  const setBefore = (next: boolean | ((was: boolean) => boolean)) => {
    if (!id) return;
    setLooks((all) => {
      const was = all[id] ?? { before: false, compare: null };
      const value = typeof next === 'function' ? next(was.before) : next;
      return value === was.before ? all : { ...all, [id]: { ...was, before: value } };
    });
  };
  const setCompare = (next: number | null | ((was: number | null) => number | null)) => {
    if (!id) return;
    setLooks((all) => {
      const was = all[id] ?? { before: false, compare: null };
      const value = typeof next === 'function' ? next(was.compare) : next;
      return value === was.compare ? all : { ...all, [id]: { ...was, compare: value } };
    });
  };
  const [overlay, setOverlay] = useState<OverlayId | null>(null);
  const [shapes, setShapes] = useState(false);
  // The histogram starts open on a computer, whatever its height (owner, 1 Dec 2026: "just show it"); on a phone or a
  // tablet it starts folded so the photo keeps its room. H or its button hides or shows it, and the choice is remembered.
  const [histogramOpen, setHistogramOpen] = useState(() => remembered(HISTOGRAM_KEY, roomyScreen(layout)));
  const [filmstrip, setFilmstrip] = useState(() => remembered(FILMSTRIP_KEY, false));
  const [grid, setGrid] = useState(false);
  const [tab, setTab] = useShareView<EditTab>('edit.tab', 'auto');
  // A phone's sheet starts at peek, so the photo has most of the screen at rest.
  const [sheet, setSheet] = useState<SheetHeight>('peek');
  const [panHeld, setPanHeld] = useState(false);
  const [draft, setDraftState] = useState<Draft | null>(null);
  const [pen, setPen] = useState<PhotoPen | null>(null);
  const [proxy, setProxy] = useState<V3Proxy | null>(null);
  // V2's canvas craft (owner, 30 Nov): the grid cycle, Focus (panels hidden) and full screen of the photo.
  const [lines, setLines] = useState<GridMode>('off');
  const setFocusMode = (next: boolean | ((on: boolean) => boolean)) => onFocusMode?.(typeof next === 'function' ? next(focusMode) : next);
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
  useEffect(() => { setDraftState(null); setProxy(null); }, [id]);
  // This photo's view is written down as it changes (Fit forgets it); not while a kept view is still being set.
  useEffect(() => {
    if (!id) return;
    const kept = keptViewOf(zoom, geometry.current);
    if (kept) { if (restoring.current === id) restoring.current = null; pokeView(`edit.zoom.${id}`, kept); return; }
    if (restoring.current === id) return;
    pokeView(`edit.zoom.${id}`, undefined);
  }, [id, zoom]);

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

  // Zoom in true percentages of the original's pixels.
  const setScale = (scale: number) => {
    percentAim.current = null;
    setZoom((now: Zoom) => (scale <= 1.001 ? FIT : { scale, pan: { x: now.pan.x * (scale / now.scale), y: now.pan.y * (scale / now.scale) } }));
  };
  const ratio = () => geometry.current?.ratio ?? 1;
  // A zoom asked for in true percent (100%, Zoom to eye, Detail at 100%), the point it centred on, and the view it set.
  // The original's size can land after the photo is on screen (the shown picture's own size stands in until then, and a
  // small one is not enlarged, so 100% of it is fit): when it does, and the view is still the one set, the same percent
  // and point are set again, so "Zoom 100%" never turns into 76% under the person. Any other zoom or pan leaves it be.
  const percentAim = useRef<{ id: string; fraction: number; fx: number; fy: number; view: Zoom } | null>(null);
  const zoomFit = () => { percentAim.current = null; setZoom(FIT); };
  const zoomToPoint = (fraction: number, fx: number, fy: number, g: CanvasGeometry, photoId: string) => {
    const scale = scaleForPercent(fraction, g.ratio);
    const view = { scale, pan: panForNavigator(fx, fy, scale, g.frame, g.content, g.ratio) };
    percentAim.current = { id: photoId, fraction, fx, fy, view };
    setZoom(view);
  };
  const onGeometry = (g: CanvasGeometry) => {
    const was = geometry.current;
    geometry.current = g;
    setFitRatioNow(g.ratio);
    // The view carried from the last photo, set on this one now that its size is known (full detail is asked for there).
    const carried = carry.current;
    if (carried && carried.id === currentIdRef.current) {
      carry.current = null;
      if (zoom.scale <= 1.001) zoomToPoint(carried.kept.percent, carried.kept.fx, carried.kept.fy, g, carried.id);
      restoring.current = null;
      return;
    }
    if (!was || !id) return;
    const changed = was.ratio !== g.ratio || was.frame.width !== g.frame.width || was.frame.height !== g.frame.height
      || was.pixels.width !== g.pixels.width || was.pixels.height !== g.pixels.height;
    if (!changed) return;
    const aim = percentAim.current;
    if (aim?.id === id && zoom.scale === aim.view.scale && zoom.pan.x === aim.view.pan.x && zoom.pan.y === aim.view.pan.y) {
      zoomToPoint(aim.fraction, aim.fx, aim.fy, g, id);
      return;
    }
    // Focus, panel/window resize and DPR changes preserve the inspected pixel scale and centre, including after a pan.
    // Fit has no kept view: it remains fitted to the newly available canvas.
    const kept = keptViewOf(zoom, was);
    if (kept) zoomToPoint(kept.percent, kept.fx, kept.fy, g, id);
  };
  const zoomPercent = (fraction: number) => {
    const g = geometry.current;
    if (!g || !id || !(g.content.width > 0) || !(g.content.height > 0)) { setScale(scaleForPercent(fraction, ratio())); return; }
    // About the middle of the view now (as the steps zoom), and remembered as a percent.
    const s = zoom.scale > 0 ? zoom.scale : 1;
    zoomToPoint(fraction, 0.5 - zoom.pan.x / (g.content.width * s), 0.5 - zoom.pan.y / (g.content.height * s), g, id);
  };
  const zoomBy = (direction: 1 | -1) => setScale(nextZoomScale(zoom.scale, ratio(), direction));
  const zoomToggle = () => (zoom.scale > 1.001 ? zoomFit() : zoomPercent(1));
  const zoomSubject = () => {
    const g = geometry.current;
    const box = current?.edit.auto?.subject?.box ?? current?.exif.focusBox ?? null;
    if (!g || !id) return;
    const fx = box ? box.x + box.w / 2 : 0.5, fy = box ? box.y + box.h / 2 : 0.5;
    zoomToPoint(1, fx, fy, g, id);
  };
  // Zoom (E), owner 1 Dec 2026, order of 2 Dec: 100% on a confident eye from the animal eyes pack inside the subject's
  // own box or outline; else the camera's focus area; else a sure subject; else the middle of the crop or picture. The
  // button names what a press will do before it is pressed ("Zoom to eye" only once an eye is known), so the eyes pack
  // looks once per photo shortly after it opens here, at low priority; the press uses that answer and never asks again.
  // A bird never goes to the pack (it has no birds). The words say where it went and why. Never "the eye is sharp".
  const [eyeLook, setEyeLook] = useState<{ id: string; answer: ModelEyeAnswer } | null>(null);
  const lookPixels = current?.edit.pixels ?? null;
  const lookAspect = lookPixels && lookPixels.width > 0 && lookPixels.height > 0 ? lookPixels.width / lookPixels.height : 1.5;
  const lookAsk = useMemo(() => (current ? eyeModelAsk(current.edit.auto, current.found ?? null, current.exif.focusBox, lookAspect) : null),
    [current?.id, current?.edit.auto, current?.found, current?.exif.focusBox, lookAspect]); // eslint-disable-line react-hooks/exhaustive-deps
  const lookUrl = current ? current.edit.beforeUrl ?? current.edit.afterUrl : null;
  useEffect(() => {
    const photo = current;
    if (!photo || !lookAsk || !('region' in lookAsk) || !lookUrl) return;
    let live = true;
    const timer = window.setTimeout(() => {
      void modelEye(photo, lookUrl, lookAsk.region).then((answer) => { if (live) setEyeLook({ id: photo.id, answer }); });
    }, EYE_LOOK_DELAY_MS);
    return () => { live = false; window.clearTimeout(timer); };
  }, [current?.id, lookAsk, lookUrl]); // eslint-disable-line react-hooks/exhaustive-deps
  const eyeAnswer = current && eyeLook?.id === current.id ? eyeLook.answer : null;
  const sureSubjectBox = current ? zoomSubjectBox(current.edit.auto, current.found ?? null) : null;
  const zoomTarget: ZoomTarget = current && lookAsk ? zoomTargetOf(eyeZoomAim(lookAsk, eyeAnswer, current.exif.focusBox, null, sureSubjectBox)) : 'centre';
  const zoomWord = T[ZOOM_WORD[zoomTarget]];
  const zoomEyeNow = async () => {
    const photo = current;
    const g = geometry.current;
    if (!g || !photo || !lookAsk) return;
    const { width, height } = g.pixels;
    // Exactly what the label said: the same known answer, never a new look on the press.
    const aim = eyeZoomAim(lookAsk, eyeAnswer, photo.exif.focusBox, cropMiddle(photo.edit.framing, width, height), sureSubjectBox);
    zoomToPoint(1, aim.x, aim.y, g, photo.id);
    // No message (owner, 3 Dec 2026: "why tell the user?"): the button already names where it goes (Zoom to eye, focus
    // or subject), and the view moving there is the answer.
    // Where it went and why, for the timing proof (tests/v3-eye-model-real.spec.ts): the file name and the point only.
    try { performance.mark('v3:zoom-eye', { detail: { photo: photo.name, on: aim.on, why: aim.why, x: aim.x, y: aim.y } }); } catch { /* no performance API */ }
  };
  const zoomEye = () => { void zoomEyeNow(); };
  const toggleFilmstrip = () => setFilmstrip((on) => { remember(FILMSTRIP_KEY, !on); return !on; });
  const toggleHistogram = () => setHistogramOpen((on) => { remember(HISTOGRAM_KEY, !on); return !on; });
  const copyEdit = () => { if (id) { setCopiedEdit(id); tell('info', T.msgEditCopied); } };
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
    const from = copiedEdit();
    if (!from) { tell('info', say('msgNothingCopied', { keys: chordLabel('Mod+Shift+KeyC', isMacPlatform()) })); return; }
    if (from === id) return;
    if (engine.copyEditTo(from, [id]) > 0) tell('info', T.msgEditPasted);
  };

  // Lightroom develop preset (.xmp): only the sliders Kestrel has are applied, as one named Undo step; every setting
  // not applied is named in the message (src/core/lightroomPreset.ts). The file is only read, never written.
  const presetInput = useRef<HTMLInputElement>(null);
  const applyLrPreset = async (file: File) => {
    if (!id) return;
    const read = readLightroomPreset(await file.text());
    if ('error' in read) { tell('info', T.lrPresetUnreadable); return; }
    const name = read.name ?? file.name.replace(/\.(xmp|lrtemplate)$/i, '');
    const left = read.unmapped.join(', ');
    const done = read.mapped.join(', ');
    const count = Object.keys(read.values).length;
    if (!count) { tell('info', say('lrPresetNothing', { name, left })); return; }
    namedStep(engine, id, say('lrPresetStep', { name }), () => engine.updateRecipe(id, read.values));
    const said = left ? say('lrPresetApplied', { name, count, left }) : say('lrPresetAppliedAll', { name, count });
    tell('done', done ? `${said} ${say('lrPresetMappedList', { done })}` : said);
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
    // The desktop menu bar's Edit, Photo and View items (src/providers/v3MenuBridge.ts), as Edit's own keys and buttons do them.
    'edit.copyEdit': (phase) => { if (phase === 'press') copyEdit(); },
    'edit.pasteEdit': (phase) => { if (phase === 'press') pasteEdit(); },
    'edit.reset': (phase) => { if (phase === 'press' && id && (current?.edit.status === 'ready' || current?.edit.status === 'left-as-shot')) { setDraftState(null); engine.resetEdit(id); } },
    ...rateCommands((stars) => { if (id) engine.setRating(id, stars); }),
    'view.compare': (phase) => { if (phase === 'press' && !grid) setCompare((now) => (now === null ? 50 : null)); },
    'view.loupe': (phase) => { if (phase === 'press') setGrid(false); },
    'view.filmstrip': (phase) => { if (phase === 'press') toggleFilmstrip(); },
    'view.fullScreen': (phase) => { if (phase === 'press') toggleFullScreen(); },
    'nav.back': (phase) => {
      if (phase !== 'press') return;
      if (grid) setGrid(false);
      else if (compare !== null) setCompare(null);
      else if (document.fullscreenElement || performance.now() - fullChangedAt.current < 400) leaveFullScreen(); // Esc leaves full screen first
      else if (overlay || shapes) { setOverlay(null); setShapes(false); }
      else if (zoom.scale > 1.001) zoomFit();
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
        case 'zoomFit': zoomFit(); break;
        case 'zoomPercent': zoomPercent(action.fraction); break;
        case 'zoomIn': zoomBy(1); break;
        case 'zoomOut': zoomBy(-1); break;
        case 'zoomSubject': zoomSubject(); break;
        case 'compare': setCompare((now) => (now === null ? 50 : null)); break;
        case 'marksOff': setOverlay(null); setShapes(false); break;
        case 'histogram': toggleHistogram(); break;
        case 'filmstrip': toggleFilmstrip(); break;
        case 'tab': setTab(action.tab); if (sheetMode && sheet === 'peek') setSheet('half'); break;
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

  // Checks describe the edited image. When Before is shown, the histogram instead follows that preview.
  const after = usePictureSample(current?.edit.afterUrl ?? null);
  const beforeSample = usePictureSample(before ? current?.edit.beforeUrl ?? current?.edit.afterUrl ?? null : null);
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
      histogram={before ? beforeSample : after} histogramOpen={histogramOpen} onHistogram={toggleHistogram} setPen={setPen}
      sheet={sheetMode ? sheet : null} onSheet={setSheet} />
  );

  const edited = Boolean(current.edit.recipe) && !isNeutralEdit(current.edit.recipe!);
  const marksOn = Boolean(overlay || shapes);
  const versions = { photos: snapshot.photos, currentId: current.id, open: setCurrentId, makeCopy };
  const marks = (
    <>
      <label className="v3-view-select" title={T.showOnPhoto}>
        <span>{T.photoShows}</span>
        <select value={overlay ?? ''} onChange={(event) => setOverlay((event.currentTarget.value || null) as OverlayId | null)} data-testid="v3-overlay-select">
          <option value="">{overlay ? T.overlayNone : T.showOnPhoto}</option>
          {checks.filter((check) => check.evidence).map((check) => (
            <option key={check.id} value={check.id}>{T[check.id === 'focus' ? 'checkFocus' : check.id === 'light' ? 'checkLight' : 'checkColour']}</option>
          ))}
          {current.edit.auto?.subject && current.edit.auto.subject.confidence !== 'low' && <option value="subject">{T.overlaySubject}</option>}
          <option value="thirds">{T.overlayThirds}</option>
        </select>
      </label>
      <button type="button" className="v3-view-item" aria-pressed={shapes} onClick={() => setShapes((on) => !on)} title={T.shareShapesTip}
        data-testid="v3-shapes">
        <Icon name="formats" /><span>{T.shareShapes}</span>
      </button>
      {/* Always here (disabled when nothing is drawn), so its coming and going never moves another button. */}
      <button type="button" className="v3-view-item" aria-keyshortcuts="M" title={T.marksOffTip}
        disabled={!marksOn} onClick={() => { setOverlay(null); setShapes(false); }} data-testid="v3-marks-off">
        <Icon name="eyeOff" /><span>{T.marksOff}</span>
      </button>
    </>
  );

  const panelItems = (
    <>
      <button type="button" className="v3-view-item v3-filmstrip-toggle" aria-pressed={filmstrip} aria-keyshortcuts="F6"
        title={(filmstrip ? T.filmstripHide : T.filmstripShow) + ' (F6)'}
        onClick={toggleFilmstrip} data-testid="v3-filmstrip-toggle">
        <Icon name="selectPhotos" /><span>{filmstrip ? T.filmstripHide : T.filmstripShow}</span>
      </button>
    </>
  );

  // Right-click on the photo (owner's vision board, 1 Dec): the photo's actions at the pointer, each with its key.
  const [menuAt, openMenu, closeMenu] = useContextMenu();
  const macKeys = isMacPlatform();
  const photoMenu: ContextMenuItem[] = [
    { id: 'before', label: before ? T.after : T.before, icon: 'eye', keys: '\\', onPick: () => setBefore(!before) },
    { id: 'zoom100', label: T.ctxZoom100, icon: 'zoomIn', keys: '1', onPick: () => zoomPercent(1) },
    { id: 'zoomEye', label: zoomWord, icon: zoomTarget === 'eye' ? 'eye' : 'zoomIn', keys: 'E', onPick: zoomEye },
    { id: 'fullScreen', label: fullScreen ? T.fullScreenExit : T.fullScreen, icon: fullScreen ? 'collapse' : 'expand', keys: 'F', onPick: toggleFullScreen },
    { id: 'copyEdit', label: T.ctxCopyEdit, icon: 'copy', keys: chordLabel('Mod+Shift+KeyC', macKeys), lineBefore: true, onPick: copyEdit },
    { id: 'pasteEdit', label: T.ctxPasteEdit, icon: 'copy', keys: chordLabel('Mod+Shift+KeyV', macKeys), onPick: pasteEdit },
    { id: 'lrPreset', label: T.ctxApplyLrPreset, icon: 'copy', onPick: () => presetInput.current?.click() },
    { id: 'makeCopy', label: T.copyMake, icon: 'add', keys: chordLabel('Mod+Quote', macKeys), disabled: current.stage !== 'measured', onPick: makeCopy },
    { id: 'export', label: T.shareThisPhoto, icon: 'export', lineBefore: true, onPick: onExport },
  ];

  return (
    <EditVersionsContext.Provider value={versions}>
    <div className={`v3-edit-place${filmstrip && !(sheetMode && sheet !== 'peek') && !focusMode ? ' has-filmstrip' : ''}${focusMode ? ' is-focus' : ''}`}
      data-testid="v3-edit" data-sheet={sheetMode ? sheet : undefined} data-focus={focusMode ? 'true' : undefined}>
      <PlaceTitle>
        <div className="v3-edit-nav">
          <button type="button" className="v3-shell-icon-button" onClick={() => go(-1)} disabled={index === 0} aria-label={T.editPrevious} aria-keyshortcuts="ArrowLeft" data-testid="v3-edit-prev">
            <Icon name="left" />
          </button>
          <span className="v3-edit-position" data-testid="v3-edit-position">
            {say('editPosition', { index: index + 1, total: picks.length })}<span className="v3-wide-only"> · {photoTitle(current, (n) => say('copyLabel', { n }))}{placeLine(current) && <span data-testid="v3-edit-place"> · {placeLine(current)}</span>}</span>
          </span>
          <button type="button" className="v3-shell-icon-button" onClick={() => go(1)} disabled={index >= picks.length - 1} aria-label={T.editNext} aria-keyshortcuts="ArrowRight" data-testid="v3-edit-next">
            <Icon name="right" />
          </button>
          <button type="button" className="v3-shell-button" aria-expanded={grid} aria-keyshortcuts="G" onClick={() => setGrid((open) => !open)} data-testid="v3-picks-open">
            <Icon name="grid" size={16} /><span>{T.picksGrid}</span><kbd className="v3-wide-only">G</kbd>
          </button>
          <EditMenu onMakeCopy={makeCopy} canCopy={current.stage === 'measured'}
            onRemovePhoto={onRemovePhoto && engine.projectPhotoRemoval?.(current.id) ? () => onRemovePhoto(current.id) : undefined} />
        </div>
      </PlaceTitle>
      {!phone && !fullScreen && <PlaceTools><FullScreenButton on={fullScreen} onToggle={toggleFullScreen} /></PlaceTools>}
      <PlacePrimary>
        <button type="button" className="v3-primary" onClick={onExport} data-testid="v3-share-photo"><Icon name="export" /><span>{T.shareThisPhoto}</span></button>
      </PlacePrimary>

      <DockLayout panelId="edit" title={T.placeEdit} panel={panel} className="v3-edit-dock" sheet={sheetMode}>
        <div className="v3-edit-stage">
          {filmstrip && !(sheetMode && sheet !== 'peek') && !focusMode && <PicksList picks={picks} currentId={current.id} onChoose={setCurrentId} />}
          <div className={`v3-edit-centre${fullScreen ? ' is-full-screen' : ''}`} ref={centre} data-full-screen={fullScreen ? 'true' : 'false'}
            onContextMenu={(event) => { if ((event.target as HTMLElement).closest('.v3-canvas-wrap, .v3-frame')) openMenu(event); }}>
            <EditPicture engine={engine} photo={current} before={before} onBefore={setBefore}
              compare={compare} onCompare={(value) => setCompare(value < 0 ? null : value)}
              zoom={zoom} onZoom={setZoom} onSwipe={(direction) => go(direction === 'next' ? 1 : -1)}
              canSwipe={{ next: index < picks.length - 1, previous: index > 0 }}
              // Two fingers tapped together: full screen on and off (Focus, where the browser refuses full screen).
              onTwoFingerTap={() => (focusMode ? setFocusMode(false) : toggleFullScreen())}
              overlay={overlay} checks={checks} sky={sky} shapes={shapes} draft={draft && draft.id === current.id ? draft.recipe : null}
              panHeld={panHeld} pen={pen} onGeometry={onGeometry} detailProgress={detail} touchFirst={phone}
              onProxy={setProxy} grid={lines} edited={edited} savedFrame={tab === 'frame' ? null : current.edit.framing ?? null}
              tools={(about) => (
                <>
                  {phone && (
                    <button type="button" className="v3-button" aria-pressed={zoom.scale > 1.001} onClick={zoomToggle} data-testid="v3-zoom-toggle">
                      <SteadyLabel words={[T.zoomFit, T.zoom100]} shown={zoom.scale > 1.001 ? T.zoomFit : T.zoom100} />
                    </button>
                  )}
                  <CanvasToolbar percent={Math.round(zoom.scale * fitRatioNow * 100)} fitted={zoom.scale <= 1.001}
                    onFit={zoomFit} onPercent={zoomPercent} onStep={zoomBy}
                    grid={lines} onGrid={() => setLines(nextGrid)} focusMode={focusMode} onFocusMode={() => setFocusMode((on) => !on)}
                    fullScreen={fullScreen} onFullScreen={toggleFullScreen} marks={marks} panelItems={panelItems} phone={phone} onZoomEye={zoomEye} about={about} zoomWord={zoomWord} zoomTarget={zoomTarget} />
                </>
              )} />
          </div>
        </div>
      </DockLayout>

      <input ref={presetInput} type="file" accept=".xmp,.lrtemplate" hidden aria-hidden="true" tabIndex={-1} data-testid="v3-lr-preset-input"
        onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void applyLrPreset(file); }} />
      {menuAt && <ContextMenu at={menuAt} items={photoMenu} label={T.ctxPhotoMenu} onClose={closeMenu} testId="v3-photo-menu" />}
      {grid && (
        <PicksGrid picks={picks} currentId={current.id} onChoose={setCurrentId} onClose={() => setGrid(false)}>
          <EditSummary snapshot={snapshot} picks={picks} />
        </PicksGrid>
      )}
    </div>
    </EditVersionsContext.Provider>
  );
}

/** What the Zoom button says it will do for this photo (owner, 2 Dec 2026): eye, focus, subject or centre. */
const ZOOM_WORD = { eye: 'zoomEye', focus: 'zoomToFocus', subject: 'zoomToSubject', centre: 'zoomToCentre' } as const satisfies Record<ZoomTarget, string>;
/** How long after a photo opens in Edit the eyes pack looks (low priority: the picture and the sliders come first). */
const EYE_LOOK_DELAY_MS = 800;

/** The histogram is open at rest on a computer (any height); phones and tablets start folded. */
function roomyScreen(layout: string): boolean {
  return layout !== 'phone' && layout !== 'tablet';
}
