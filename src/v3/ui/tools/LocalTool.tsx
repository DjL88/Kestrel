/**
 * Edit's Masks tab (local areas, spec section 4): at most six areas of your own, each added as Subject, Background,
 * Tap an area (similar colour and brightness, approximate), Gradient, Oval, Brush (with erase) or Brights/darks.
 * Each area has show/hide, invert, feather, "Limit to brightness" (a gradient limited to the brights is a sky with no
 * model), its own 13 sliders (Light, Colour, Detail, as on Adjust; all eight of V2's among them), number fields for every handle, and Remove after a confirm line.
 * Adding, removing and every released change is one named Undo step (`engine.setMasks`). Auto's own masks belong to the
 * Auto tab and are not listed here. The mask view is on while this tab is open (O turns it off): the selected area, or
 * with none selected the subject found automatically, as a striped colour, an outline or grey (Settings).
 * Subject and Background use the automatic subject, the same one Auto's subject lift and background denoise use (the
 * subject outline pack's outline when it drew one). "Tap an area" stays on for several taps: each tap adds to the area;
 * Alt-click, a long press or "Take away" removes a part. The subject outline pack answers when it is usable here, else
 * the built-in similar-colour selection.
 */
import { gradeHueFamily } from '../../../core/colourGrade';
import { createPortal } from 'react-dom';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { COLOUR_POP_CHOICES, COLOUR_POP_WIDTH, framingKey, MAX_MASKS, TONAL_BANDS, validColourPop, type ColourPop, type Mask, type TonalBand } from '../../../core/maskTypes';
import { defaultOval, ovalFromDrag, visibleCentre } from '../../../core/ovalPlacement';
import { DEFAULT_FRAMING } from '../../../core/photoFraming';
import { prepareSimilarImage, selectSimilar, SIMILAR_EDGE } from '../../../core/similarArea';
import {
  addStrokes, backgroundLayer, brightnessLimitOf, brushLayer, featherLayer, gradientFields, gradientLayer, invertLayer,
  layerKind, limitToBrightness, nextMaskId, ovalFields, ovalLayer, rangeLayer, removeLayer, setLayerValue, showLayer, similarLayer,
  layerRange, strokesFromPoints, subjectLayer, updateLayer, V3_LAYER_GROUPS, V3_MAX_LAYERS, withGradientFields, withOvalFields, type MaskBuild,
  type MaskRefusal, type V3LayerKey, type V3LayerKind,
} from '../../../core/v3Masks';
import { addUserLayer, selectionToGrid, userLayers } from '../adjustLogic';
import { MaskMotionBlur } from './MaskMotionBlur';
import { CommitSlider } from '../CommitSlider';
import type { EditTabSlotProps } from '../editTabSlots';
import { namedStep } from '../historyStore';
import { keyContext } from '../keyContext';
import { ATMOSPHERE_KINDS, atmosphereAmount, atmosphereKind, atmosphereLayer, withAtmosphereAmount, type AtmosphereKind } from '../maskAtmosphere';
import { samplePicture } from '../live/sample';
import { useV3Settings, OVERLAY_STYLES, type OverlayStyle } from '../settings';
import { useSay } from '../shellContext';
import { T, known, say, signedValue, percent, type TextKey } from '../text';
import { CANVAS_CONTENT } from './CanvasLayer';
import { ColourPopPicker } from './ColourPopPicker';
import { NumberField } from './CropTool';
import { useMaskPen, type PenResult, type PlaceMode } from './BrushLayer';
import { MaskHandles } from './MaskHandles';
import type { Rgba } from '../checksInput';
import { packTapArea, readForTaps, tapAreaByPack, type AreaTap } from '../tapArea';
import { moveTapPoint, TAP_POINT_START } from '../canvasTools';
import { LONG_PRESS_MS } from '../Tile';

const KIND_WORDS: Record<V3LayerKind, TextKey> = {
  subject: 'maskKindSubject', background: 'maskKindBackground', similar: 'maskKindSimilar', tapped: 'maskKindTapped', gradient: 'maskKindGradient',
  oval: 'maskKindOval', brush: 'maskKindBrush', range: 'maskKindRange',
};
const BAND_WORDS: Record<TonalBand, TextKey> = {
  highlights: 'maskBandHighlights', shadows: 'maskBandShadows', whites: 'maskBandWhites', blacks: 'maskBandBlacks', range: 'maskBandRange',
};
const ATMOSPHERE_WORDS: Record<AtmosphereKind, { name: TextKey; tip: TextKey }> = {
  light: { name: 'maskSoftLight', tip: 'maskSoftLightTip' },
  side: { name: 'maskSideLight', tip: 'maskSideLightTip' },
  haze: { name: 'maskHaze', tip: 'maskHazeTip' },
};
const STYLE_WORDS: Record<OverlayStyle, TextKey> = { tint: 'maskStyleTint', outline: 'maskStyleOutline', grey: 'maskStyleGrey' };
const LAYER_SLIDERS: Record<V3LayerKey, TextKey> = {
  exposure: 'sliderExposure', contrast: 'sliderContrast', highlights: 'sliderHighlights', shadows: 'sliderShadows', whites: 'sliderWhites',
  blacks: 'sliderBlacks', warmth: 'sliderWarmth', colour: 'adjSaturation', texture: 'adjTexture', clarity: 'adjClarity', sharpen: 'adjSharpen',
  denoise: 'maskColourNoise', denoiseLuminance: 'maskGrainNoise',
};
const LAYER_GROUP_WORDS: Record<(typeof V3_LAYER_GROUPS)[number]['id'], TextKey> = { light: 'adjGroupLight', colour: 'adjGroupColour', detail: 'adjGroupDetail' };
const POP_WORDS: Record<ColourPop, TextKey> = {
  red: 'mixerRed', orange: 'mixerOrange', yellow: 'mixerYellow', green: 'mixerGreen', aqua: 'mixerAqua',
  blue: 'mixerBlue', purple: 'mixerPurple', magenta: 'mixerMagenta', monochrome: 'maskPopMono', sampled: 'maskPopSampled',
};
const WHOLE_PREFIX = 'v3-whole-';
const kindWord = (mask: Mask): TextKey => mask.kind === 'brush' && mask.id.startsWith(WHOLE_PREFIX)
  ? 'maskWholePhoto' : KIND_WORDS[layerKind(mask)];
type AddKind = 'whole' | 'subject' | 'background' | 'tap' | 'gradient' | 'oval' | 'brush' | 'range';
const ADD_KINDS: readonly { kind: AddKind; word: TextKey; tip: TextKey }[] = [
  { kind: 'subject', word: 'maskKindSubject', tip: 'tipMaskSubject' },
  { kind: 'background', word: 'maskKindBackground', tip: 'tipMaskSubject' },
  { kind: 'tap', word: 'maskAddTap', tip: 'tipMaskTap' },
  { kind: 'gradient', word: 'maskKindGradient', tip: 'tipMaskGradient' },
  { kind: 'oval', word: 'maskKindOval', tip: 'tipMaskOval' },
  { kind: 'brush', word: 'maskKindBrush', tip: 'tipMaskBrush' },
  { kind: 'range', word: 'maskAddRange', tip: 'tipMaskRange' },
  { kind: 'whole', word: 'maskWholePhoto', tip: 'maskWholePhoto' },
];

/** What drew a subject-kind area, in words (nothing claimed for an older area that did not record it). */
function drawnByWord(mask: Mask): TextKey | null {
  if (mask.kind !== 'subject' || !mask.drawnBy) return null;
  if (mask.drawnBy === 'outline-pack') return 'maskByPack';
  return mask.approximate ? 'maskBySimilar' : 'maskByBuiltIn';
}

const ADD_GROUPS: { heading: 'found' | 'draw' | 'other'; kinds: string[] }[] = [
  { heading: 'found', kinds: ['subject', 'background'] },
  { heading: 'draw', kinds: ['gradient', 'oval', 'brush'] },
  { heading: 'other', kinds: ['tap', 'range', 'whole'] },
];
const ADD_GROUP_WORDS = { found: 'maskGroupFound', draw: 'maskGroupDraw', other: 'maskGroupOther' } as const;

const refusalWord = (reason: MaskRefusal) => known(`maskRefused${reason[0].toUpperCase()}${reason.slice(1)}`) ?? T.maskRefusedInvalid;

/** The selected area, kept while moving between tabs (only for the photo it belongs to). */
let lastSelected: { photo: string; mask: string } | null = null;

const placementFor = (area: Mask | null | undefined): PlaceMode | null =>
  area?.kind === 'radial' ? 'oval' : area?.kind === 'linear' ? 'gradient' : area?.kind === 'brush' ? 'brush' : null;

export function LocalTool({ engine, id, photo, recipe, onDraft, onCommit, setPen, actionsHost }: EditTabSlotProps) {
  const tell = useSay();
  const settings = useV3Settings();
  const coverageId = useId();
  const masks = useMemo(() => recipe?.masks ?? [], [recipe]);
  const layers = userLayers(masks);
  const [selectedState, setSelectedState] = useState<{ photo: string; mask: string } | null>(lastSelected);
  const selectedId = selectedState?.photo === id ? selectedState.mask : null;
  const selected = layers.find((m) => m.id === selectedId) ?? null;
  const [pickOwner, setPickOwner] = useState<string | null>(null);
  const sampleButton = useRef<HTMLButtonElement>(null);
  const effectsHeading = useRef<HTMLHeadingElement>(null);
  const sampleKey = selected ? `${id}|${selected.id}` : null;
  const sampling = pickOwner !== null && pickOwner === sampleKey;
  const closeSampler = () => { setPickOwner(null); sampleButton.current?.focus(); };
  const [adding, setAdding] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const closeAdd = (focus = true) => { setAdding(false); if (focus) addButton.current?.focus({ preventScroll: true }); };
  const [mode, setMode] = useState<PlaceMode | null>(null);
  const [erase, setErase] = useState(false);
  const [brushSize, setBrushSize] = useState(6);
  const [show, setShow] = useState(true);
  const [tapRemove, setTapRemove] = useState(false);
  const [byPack, setByPack] = useState(false);
  /** The photo is being read by the outline pack for taps (the encoder, once per photo). */
  const [reading, setReading] = useState(false);
  /** The keyboard tap point (arrow keys move it, Enter adds, Shift+Enter takes away), shown while Tap an area is on. */
  const [tapPoint, setTapPoint] = useState<{ x: number; y: number }>(TAP_POINT_START);
  /** The area being built by taps (its id and the taps so far), so a further tap adds to it. */
  const tapping = useRef<{ maskId: string; taps: AreaTap[] } | null>(null);
  // Invalidate any pending outline result before an explicit switch of tools.
  const tapTicket = useRef(0);
  const stopTap = (next: PlaceMode | null) => {
    tapTicket.current++;
    tapping.current = null;
    setMode(next);
  };
  const select = (next: string | null, keepTapping = false) => {
    if (mode === 'tap' && !keepTapping) stopTap(placementFor(layers.find((area) => area.id === next)));
    lastSelected = next ? { photo: id, mask: next } : null;
    setSelectedState(lastSelected);
  };
  const altDown = useRef(false);
  const [style, setStyle] = useState<OverlayStyle>(settings.overlay.style);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [picture, setPicture] = useState<Rgba | null>(null);
  // A mask's recipe is usable before the exact pixels finish rendering. Keep the
  // controls responsive while the engine works; the picture may still be a preview.
  const ready = Boolean(recipe);
  const processing = ready && photo.edit.status !== 'ready' && photo.edit.status !== 'left-as-shot';
  const fk = framingKey(photo.edit.framing ?? DEFAULT_FRAMING);
  const pixels = photo.edit.pixels;
  const aspect = pixels ? pixels.height / pixels.width : picture ? picture.height / picture.width : 2 / 3;
  const subject = photo.edit.auto?.subject ?? null;
  const subjectFor = useMemo(() => subject
    ? { grid: subject.grid, confidence: subject.confidence, method: subject.method }
    : null, [subject]);

  useEffect(() => { setConfirmRemove(false); setPickOwner(null); }, [selectedId, id]);
  useEffect(() => { setAdding(false); }, [id]);
  // Whether taps go to the subject outline pack (asked once per photo; never downloads).
  useEffect(() => {
    let live = true;
    void tapAreaByPack().then((yes) => { if (live) setByPack(yes); });
    return () => { live = false; };
  }, [id]);
  // Alt held while tapping takes that part away.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { altDown.current = event.altKey; };
    const onBlur = () => { altDown.current = false; };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    window.addEventListener('blur', onBlur);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onKey); window.removeEventListener('blur', onBlur); };
  }, []);
  useEffect(() => { if (mode !== 'tap') tapping.current = null; }, [mode]);
  // The picture on screen, small, for brightness ranges and for Tap an area.
  const url = photo.edit.afterUrl ?? photo.thumbUrl;
  // Use the before picture while resampling so a previous Colour Pop can never erase the next colour to pick.
  // The picker displays this exact source, so the target and sampled pixel always agree.
  const sampleUrl = photo.edit.beforeUrl ?? url;
  // The outline pack reads the unedited review preview: it does not change with each edit, so the one reading (the
  // encoder, the slow step) serves every tap on this photo; the geometry is the same as the picture on screen.
  const samUrl = photo.edit.beforeUrl ?? url;
  const tapKey = `${id}|${samUrl}`;
  // Turning Tap an area on reads the photo with the outline pack once, so each tap only runs the decoder.
  useEffect(() => {
    if (mode !== 'tap' || !byPack || !samUrl) return undefined;
    let live = true;
    setReading(true);
    void readForTaps(samUrl, tapKey).finally(() => { if (live) setReading(false); });
    return () => { live = false; setReading(false); };
  }, [mode, byPack, tapKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let live = true;
    if (url) void samplePicture(url, SIMILAR_EDGE).then((rgba) => { if (live) setPicture(rgba); });
    return () => { live = false; };
  }, [url]);
  useEffect(() => () => { tapTicket.current++; }, [id, fk]);
  // Placing follows the selected area: an oval or gradient is redrawn by a drag, a brush paints.
  useEffect(() => {
    if (mode === 'tap') return;
    setMode(placementFor(selected));
  }, [selected?.id, selected?.kind]); // eslint-disable-line react-hooks/exhaustive-deps
  // O shows or hides the mask (not in a text field, no modifiers).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
      if (event.code !== 'KeyO' || keyContext(event.target).inField || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      setShow((on) => !on);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const commit = (next: Mask[], label: string, draft = true) => {
    if (!recipe) return;
    onDraft(draft ? { ...recipe, masks: next } : null);
    namedStep(engine, id, label, () => engine.setMasks(id, next));
    onCommit();
  };
  const nameOf = (mask: Mask) => say('maskName', { n: layers.findIndex((m) => m.id === mask.id) + 1, kind: T[kindWord(mask)] });
  const numberOf = (maskId: string) => layers.findIndex((m) => m.id === maskId) + 1;
  const change = (next: Mask[], what: string, draft = true) => { if (selected) commit(next, say('histMaskChanged', { n: numberOf(selected.id), what }), draft); };

  const buildFor = (kind: AddKind, maskId: string): MaskBuild | null => {
    switch (kind) {
      case 'subject': return subjectLayer(maskId, subjectFor, fk);
      case 'background': return backgroundLayer(maskId, subjectFor, fk);
      case 'gradient': return gradientLayer(maskId);
      case 'oval': {
        // Keep the V2 eye-sized default in the part of the photo the photographer can see.
        // Read after zoom/pan, at the point of creation; apply only to hand-placed ovals.
        const content = document.querySelector(`${CANVAS_CONTENT}[role="img"]`);
        const frame = content?.closest('[data-testid="v3-edit-canvas"]');
        const photoRect = content?.getBoundingClientRect();
        const viewRect = frame?.getBoundingClientRect();
        const centre = photoRect && viewRect ? visibleCentre(viewRect, photoRect) : null;
        const photoAspect = photoRect?.width ? photoRect.height / photoRect.width : aspect;
        return ovalLayer(maskId, defaultOval(photoAspect, centre));
      }
      case 'brush': return brushLayer(maskId);
      case 'whole': {
        const brush = brushLayer(maskId);
        return brush.ok ? { ok: true, mask: { ...brush.mask, invert: true } } : brush;
      }
      case 'range': return rangeLayer(maskId, 'highlights');
      default: return null;
    }
  };
  const add = (kind: AddKind) => {
    if (kind === 'tap') {
      if (mode === 'tap') stopTap(placementFor(selected)); else setMode('tap');
      closeAdd();
      return;
    }
    const maskId = nextMaskId(masks, kind === 'whole' ? WHOLE_PREFIX : undefined);
    const build = buildFor(kind, maskId);
    if (!build) return;
    const result = addUserLayer(masks, build);
    if (!result.ok) { tell('info', refusalWord(result.reason)); return; }
    const added = result.masks[result.masks.length - 1];
    commit(result.masks, say('histMaskAdded', { n: layers.length + 1, kind: T[kindWord(added)] }));
    select(maskId);
    closeAdd();
  };
  const refusedOf = (kind: AddKind): MaskRefusal | null => {
    if (layers.length >= V3_MAX_LAYERS) return 'full';
    if (kind !== 'subject' && kind !== 'background') return null;
    const build = subjectLayer('probe', subjectFor, fk);
    return build.ok ? null : build.reason;
  };

  const addAtmosphere = (kind: AtmosphereKind) => {
    const built = atmosphereLayer(masks, kind);
    if (!built.ok) { tell('info', refusalWord(built.reason)); return; }
    const result = addUserLayer(masks, built);
    if (!result.ok) { tell('info', refusalWord(result.reason)); return; }
    setShow(false);
    setMode(kind === "light" ? "oval" : "gradient");
    commit(result.masks, say('histMaskAdded', { n: layers.length + 1, kind: T[ATMOSPHERE_WORDS[kind].name] }));
    select(built.mask.id);
    closeAdd();
  };
  const selectedAtmosphere = selected ? atmosphereKind(selected) : undefined;

  /** One tap: a new area, or a part added to (or taken from) the area being built. One Undo step each. */
  const onTap = async (point: { x: number; y: number }, remove: boolean) => {
    const was = tapping.current;
    const building = was && masks.some((m) => m.id === was.maskId) ? was : null;
    if (!building && remove) { tell('info', T.maskTapFirstAdds); return; }
    const taps: AreaTap[] = [...(building?.taps ?? []), { x: point.x, y: point.y, add: !remove }];
    const maskId = building?.maskId ?? nextMaskId(masks);
    const ticket = ++tapTicket.current;
    let selection = samUrl ? await packTapArea(samUrl, tapKey, taps) : null;
    if (ticket !== tapTicket.current) return;
    const drawnBy = selection ? 'outline-pack' as const : 'built-in' as const;
    if (!selection) {
      if (!picture) return;
      if (byPack) tell('info', T.maskTapFellBack);
      selection = selectSimilar(prepareSimilarImage(picture.width, picture.height, picture.data), taps);
    }
    const built = similarLayer(maskId, selectionToGrid(selection), fk, drawnBy);
    if (!built.ok) { tell('info', refusalWord(built.reason)); return; }
    if (building) {
      const next = updateLayer(masks, maskId, (m) => ({
        ...built.mask, id: m.id, edit: m.edit, invert: m.invert, hidden: m.hidden, feather: m.feather,
        colourPop: m.colourPop, colourPopSample: m.colourPopSample, colourPopWidth: m.colourPopWidth,
      } as Mask));
      tapping.current = { maskId, taps };
      commit(next, say('histMaskChanged', { n: numberOf(maskId), what: remove ? T.maskTapRemove : T.maskTapAdd }));
      return;
    }
    const added = addUserLayer(masks, built);
    if (!added.ok) { tell('info', refusalWord(added.reason)); return; }
    const newId = added.masks[added.masks.length - 1].id;
    tapping.current = { maskId: newId, taps };
    commit(added.masks, say('histMaskAdded', { n: layers.length + 1, kind: T[KIND_WORDS[layerKind(added.masks[added.masks.length - 1])]] }));
    select(newId, true);
  };

  const onPen = { key: JSON.stringify([id, selected?.id ?? null, fk]), complete: completeMaskStroke };
  function completeMaskStroke(result: PenResult) {
    const [first] = result.points;
    const last = result.points[result.points.length - 1];
    if (result.mode === 'tap') {
      const longPress = result.heldMs >= LONG_PRESS_MS && Math.hypot(last.x - first.x, last.y - first.y) < 0.01;
      void onTap(last, tapRemove !== (altDown.current || longPress));
      return;
    }
    if (!selected) return;
    if (result.mode === 'gradient' && Math.hypot(last.x - first.x, last.y - first.y) > 0.01) {
      change(updateLayer(masks, selected.id, (m) => (m.kind === 'linear' ? { ...m, x1: first.x, y1: first.y, x2: last.x, y2: last.y } : m)), T.maskKindGradient);
    } else if (result.mode === 'oval') {
      const drawn = ovalFromDrag(first, last, aspect);
      change(updateLayer(masks, selected.id, (m) => (m.kind === 'radial'
        ? { ...m, ...(drawn ?? { cx: first.x, cy: first.y }) } : m)), T.maskKindOval);
    } else if (result.mode === 'brush') {
      const strokes = strokesFromPoints(result.points, brushSize / 200, result.erase, Boolean(selected.invert), result.isPen);
      if (strokes.length) change(addStrokes(masks, selected.id, strokes), T.histMaskPainted);
    }
  }
  // Tap an area from the keyboard: arrows move the tap point, Enter adds there, Shift+Enter takes away. Taken before
  // Edit's own arrow keys (photo to photo) only while Tap an area is on and the focus is not in a field.
  const stopTapRef = useRef(() => stopTap(placementFor(selected)));
  stopTapRef.current = () => stopTap(placementFor(selected));
  const tapPointRef = useRef(tapPoint);
  const onTapRef = useRef(onTap);
  onTapRef.current = onTap;
  useEffect(() => {
    if (mode !== 'tap' || sampling) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || keyContext(event.target).inField || document.querySelector('dialog[open]')) return;
      if (event.key === 'Enter') {
        if (keyContext(event.target).onButton) return;
        event.preventDefault(); event.stopImmediatePropagation();
        void onTapRef.current(tapPointRef.current, tapRemove !== event.shiftKey);
        return;
      }
      if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); stopTapRef.current(); return; }
      const next = moveTapPoint(tapPointRef.current, event.key, event.shiftKey);
      if (!next) return;
      event.preventDefault(); event.stopImmediatePropagation();
      tapPointRef.current = next;
      setTapPoint(next);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [mode, tapRemove, sampling]);
  const stroke = useMaskPen(setPen, ready && !sampling ? mode : null, brushSize, erase, onPen);
  // With no area selected, the mask view shows the subject found automatically (what Subject would add).
  // Two different photos (or a better outline on the same photo) can have identical grid dimensions.
  const preview = useMemo(() => {
    const built = subjectLayer('subject-preview', subjectFor, fk);
    return built.ok ? built.mask : null;
  }, [id, subjectFor, fk]);
  const shown = selected ?? (mode === null ? preview : null);

  if (!ready) return <p className="v3-muted v3-studio-note">{T.studioNotReady}</p>;

  const limit = selected ? brightnessLimitOf(masks, selected.id) : null;
  const oval = selected ? ovalFields(selected) : null;
  const gradient = selected ? gradientFields(selected) : null;
  const hint = mode === 'tap' ? (reading ? T.maskTapReading : byPack ? T.maskTapHintPack : T.maskTapHintMore) : mode === 'gradient' ? T.maskDragGradient : mode === 'oval' ? T.maskDragOval : mode === 'brush' ? T.maskBrushHint : null;

  const ovalDraft = mode === 'oval' && stroke && stroke.points.length > 1
    ? ovalFromDrag(stroke.points[0], stroke.points[stroke.points.length - 1], aspect) : null;

  const overlayOptions = (
    <>
      <div className="v3-row v3-studio-row">
        <label className="v3-switch-row">
          <input type="checkbox" checked={show} onChange={(event) => setShow(event.currentTarget.checked)} aria-keyshortcuts="O" data-testid="v3-mask-show-overlay" />
          <span>{T.maskOverlay} <kbd>O</kbd></span>
        </label>
        <label className="v3-select">
          <span>{T.maskOverlayStyle}</span>
          <select value={style} onChange={(event) => setStyle(event.currentTarget.value as OverlayStyle)} data-testid="v3-mask-style">
            {OVERLAY_STYLES.map((s) => <option key={s} value={s}>{T[STYLE_WORDS[s]]}</option>)}
          </select>
        </label>
      </div>
      {show && selected && <p className="v3-legend" data-testid="v3-mask-legend">{say('maskLegend', { name: nameOf(selected), style: T[STYLE_WORDS[style]] })}</p>}
      {show && !selected && shown && (
        <p className="v3-legend" data-testid="v3-mask-legend">
          {say('maskLegend', { name: subject?.method === 'subject-outline' ? T.subjectOutlined : T.maskSubjectFound, style: T[STYLE_WORDS[style]] })}
        </p>
      )}
    </>
  );

  const actions = selected && (
    <div className="v3-panel-actions" role="group" aria-label={nameOf(selected)} data-testid="v3-mask-actions">
      {confirmRemove ? (
        <>
          <span data-testid="v3-mask-confirm">{say('maskRemoveConfirm', { name: nameOf(selected) })}</span>
          <button type="button" className="v3-button" data-testid="v3-mask-remove-yes"
            onClick={() => { const n = numberOf(selected.id); select(null); commit(removeLayer(masks, selected.id), say('histMaskRemoved', { n })); }}>
            {T.maskRemove}
          </button>
          <button type="button" className="v3-button v3-quiet" onClick={() => setConfirmRemove(false)}>{T.cancel}</button>
        </>
      ) : (
        <>
          <button type="button" className="v3-button v3-quiet" onClick={() => setConfirmRemove(true)} data-testid="v3-mask-remove">{T.maskRemove}</button>
          <button type="button" className="v3-primary" onClick={() => select(null)} data-testid="v3-mask-done">{T.frameDone}</button>
        </>
      )}
    </div>
  );

  return (
    <div className="v3-masks" data-testid="v3-masks" data-processing={processing ? "yes" : "no"}>
      {processing && <p className="v3-hint" role="status" data-testid="v3-mask-processing">{photo.edit.status === "queued" ? T.statusQueued : say("summaryWorking", { done: 0, total: 1 })}</p>}
      <MaskHandles masks={selected || !shown ? masks : [shown]} selected={shown} show={show && !sampling} style={style} colour={settings.overlay.colour} picture={picture} aspect={aspect}
        stroke={stroke && mode !== 'oval' ? { ...stroke, radius: brushSize / 200 } : null} ovalDraft={ovalDraft}
        taps={mode === 'tap' ? (tapping.current?.taps ?? []) : []} tapPoint={mode === 'tap' ? tapPoint : null}
        tapPointLabel={say('maskTapPoint', { x: Math.round(tapPoint.x * 100), y: Math.round(tapPoint.y * 100) })} />

      {photo.edit.betterSubject && (
        <p className="v3-hint v3-row v3-studio-row" role="status" data-testid="v3-better-subject">
          <span>{T.maskBetterSubject}</span>{' '}
          <button type="button" className="v3-button v3-small" data-testid="v3-better-subject-use"
            onClick={() => namedStep(engine, id, T.subjectOutlined, () => engine.useBetterSubject(id))}>{T.maskBetterSubjectUse}</button>
        </p>
      )}

      <section aria-labelledby="v3-mask-list-title">
        <h3 id="v3-mask-list-title" className="v3-small-heading">{T.maskAreas}</h3>
        {layers.length === 0 ? <p className="v3-muted" data-testid="v3-mask-none">{T.maskNone}</p> : (
          <ul className="v3-mask-list" data-testid="v3-mask-list">
            {layers.map((mask) => (
              <li key={mask.id}>
                <button type="button" className="v3-mask-row" aria-pressed={mask.id === selectedId} onClick={() => { select(mask.id === selectedId && mode !== 'tap' ? null : mask.id); closeAdd(false); }}
                  data-testid="v3-mask-row" data-kind={layerKind(mask)} data-invert={mask.invert ? 'yes' : 'no'}>
                  <span className="v3-mask-name">{nameOf(mask)}</span>
                  {atmosphereKind(mask) && <span className="v3-muted"> · {T[ATMOSPHERE_WORDS[atmosphereKind(mask)!].name]}</span>}
                  {mask.hidden && <span className="v3-muted"> · {T.maskShow}: {T.switchOff}</span>}
                  {mask.invert && <span className="v3-muted"> · {T.maskAffectsOutside}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="v3-mask-add" onKeyDown={(event) => {
        if (event.key !== 'Escape' || !adding) return;
        event.preventDefault();
        event.stopPropagation();
        closeAdd();
      }}>
        <button ref={addButton} type="button" className="v3-mask-row v3-mask-add-button" aria-expanded={adding}
          aria-controls="v3-mask-add-options" data-testid="v3-mask-add-menu" onClick={() => setAdding((open) => !open)}>
          <span className="v3-mask-name">{T.maskAdd}</span><span aria-hidden="true">{adding ? '−' : '+'}</span>
        </button>
        <div id="v3-mask-add-options" className="v3-mask-add-options" hidden={!adding}>
          {/* V2's flow, kept as one behaviour (owner, 4 Dec 2026): found for you, then drawn by you, then the rest. */}
          {ADD_GROUPS.map(({ heading, kinds }) => (
            <div key={heading} className="v3-mask-add-group" role="group" aria-labelledby={`v3-mask-add-${heading}`}>
              <h4 id={`v3-mask-add-${heading}`} className="v3-small-heading">{T[ADD_GROUP_WORDS[heading]]}</h4>
              <div className="v3-studio-pills">
                {ADD_KINDS.filter((entry) => kinds.includes(entry.kind)).map(({ kind, word, tip }) => {
                  const refused = refusedOf(kind);
                  return (
                    <button key={kind} type="button" className="v3-chip" disabled={Boolean(refused)} aria-pressed={kind === 'tap' ? mode === 'tap' : undefined}
                      title={refused ? refusalWord(refused) : kind === 'subject' && subject?.method === 'subject-outline' ? T.subjectOutlined : kind === 'tap' && byPack ? T.tipMaskTapPack : T[tip]}
                      onClick={() => add(kind)} data-testid={`v3-mask-add-${kind}`}>
                      {T[word]}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          {refusedOf('subject') && refusedOf('subject') !== 'full' && <p className="v3-hint" data-testid="v3-mask-subject-refused">{refusalWord(refusedOf('subject')!)}</p>}
          <section aria-labelledby="v3-mask-atmosphere-title">
            <h3 id="v3-mask-atmosphere-title" className="v3-small-heading">{T.maskAtmosphere}</h3>
            <div className="v3-studio-pills" role="group" aria-labelledby="v3-mask-atmosphere-title">
              {ATMOSPHERE_KINDS.map((kind) => (
                <button key={kind} type="button" className="v3-chip" disabled={Boolean(refusedOf('oval'))}
                  title={refusedOf('oval') ? refusalWord(refusedOf('oval')!) : T[ATMOSPHERE_WORDS[kind].tip]}
                  onClick={() => addAtmosphere(kind)} data-testid={`v3-mask-atmosphere-${kind}`}>{T[ATMOSPHERE_WORDS[kind].name]}</button>
              ))}
            </div>
          </section>
        </div>
      </div>

      {hint && <p className="v3-hint v3-studio-place" role="status" aria-busy={reading || undefined} data-testid="v3-mask-hint">{hint}</p>}
      {mode === 'tap' && <p className="v3-hint" data-testid="v3-tap-keys"><kbd>←</kbd><kbd>→</kbd><kbd>↑</kbd><kbd>↓</kbd> {T.maskTapKeys}</p>}
      {mode === 'tap' && (
        <div className="v3-studio-pills" role="group" aria-label={T.maskAddTap}>
          <button type="button" className="v3-chip" aria-pressed={!tapRemove} onClick={() => setTapRemove(false)} data-testid="v3-tap-add">{T.maskTapAdd}</button>
          <button type="button" className="v3-chip" aria-pressed={tapRemove} onClick={() => setTapRemove(true)} title={T.tipMaskTapRemove} data-testid="v3-tap-remove">{T.maskTapRemove}</button>
          <button type="button" className="v3-chip" onClick={stopTapRef.current} data-testid="v3-tap-done">{T.maskTapDone}</button>
        </div>
      )}

      {!selected && overlayOptions}

      {selected && (
        <section className="v3-mask-detail" aria-label={nameOf(selected)} data-testid="v3-mask-detail">
          <div className="v3-row v3-studio-row">
            <h3 className="v3-small-heading v3-mask-name">{nameOf(selected)}</h3>
            <button type="button" className="v3-button v3-small" aria-controls="v3-selected-mask-effects"
              data-testid="v3-mask-effects-jump" onClick={() => effectsHeading.current?.focus()}>{T.toolEffects}</button>
          </div>
          {drawnByWord(selected) && (
            <p className="v3-hint" data-testid="v3-mask-drawn-by" data-drawn-by={selected.kind === 'subject' ? selected.drawnBy : undefined}>{T[drawnByWord(selected)!]}</p>
          )}
          <div className="v3-row v3-studio-row">
            <label className="v3-switch-row">
              <input type="checkbox" checked={!selected.hidden} data-testid="v3-mask-visible"
                onChange={(event) => change(showLayer(masks, selected.id, event.currentTarget.checked), T.maskShow)} />
              <span>{T.maskShow}</span>
            </label>
            <label className="v3-switch-row" title={T.tipMaskInvert}>
              <input type="checkbox" checked={Boolean(selected.invert)} aria-describedby={coverageId} data-testid="v3-mask-invert"
                onChange={() => change(invertLayer(masks, selected.id), T.maskInvert)} />
              <span>{T.maskInvert}</span>
            </label>
            <span id={coverageId} className="v3-muted v3-small" aria-live="polite" data-testid="v3-mask-coverage">
              {selected.invert ? T.maskAffectsOutside : T.maskAffectsInside}
            </span>
          </div>

          {selected.kind === 'brush' && (
            <>
              <div className="v3-studio-pills" role="group" aria-label={T.maskKindBrush}>
                <button type="button" className="v3-chip" aria-pressed={!erase} onClick={() => setErase(false)} data-testid="v3-brush-paint">{T.maskBrushPaint}</button>
                <button type="button" className="v3-chip" aria-pressed={erase} onClick={() => setErase(true)} data-testid="v3-brush-erase">{T.maskBrushErase}</button>
              </div>
              <CommitSlider label={T.maskBrushSize} min={1} max={30} step={1} value={brushSize} format={(v) => percent(v)}
                onDraft={setBrushSize} onCommit={setBrushSize} testId="v3-brush-size" />
            </>
          )}

          {/* V2's eight area sliders and V3's own (13), in Adjust's three groups so the list reads the same way (owner, 1 Dec 2026). */}
          {V3_LAYER_GROUPS.map((group) => (
            <div key={group.id} className="v3-mask-slider-group" role="group" aria-label={T[LAYER_GROUP_WORDS[group.id]]} data-testid={`v3-mask-group-${group.id}`}>
              <h4 className="v3-small-heading">{T[LAYER_GROUP_WORDS[group.id]]}</h4>
              {group.keys.filter(key => selectedAtmosphere !== 'haze' || key !== 'contrast').map((key) => {
                const [min, max] = layerRange(key);
                return (
                  <CommitSlider key={key} label={T[LAYER_SLIDERS[key]]} min={min} max={max} step={0.05}
                    value={selected.edit[key] ?? 0} format={signedValue} typeable testId={`v3-mask-${key}`}
                    onStart={() => engine.setInteracting(true)}
                    onDraft={(v) => { if (recipe) onDraft({ ...recipe, masks: setLayerValue(masks, selected.id, key, v) }); }}
                    onEnd={() => { engine.setInteracting(false); onDraft(null); }}
                    onCommit={(v) => { engine.setInteracting(false); change(setLayerValue(masks, selected.id, key, v), `${T[LAYER_SLIDERS[key]]} ${signedValue(v)}`); }} />
                );
              })}
            </div>
          ))}

          <section id="v3-selected-mask-effects" className="v3-mask-detail" aria-labelledby="v3-selected-mask-effects-title"
            data-testid="v3-mask-effects">
            <h4 ref={effectsHeading} id="v3-selected-mask-effects-title" className="v3-small-heading" tabIndex={-1}>{T.toolEffects}</h4>
            <MaskMotionBlur key={selected.id} value={selected.motionBlur} onChange={(motionBlur, what) => {
              if (motionBlur) setShow(false);
              change(updateLayer(masks, selected.id, (layer) => ({ ...layer, motionBlur })), what, false);
            }} />

            <label className="v3-select">
              <span>{T.maskPop}</span>
              <select value={selected.colourPop ?? ''} data-testid="v3-mask-colour-pop"
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  if (value === 'sampled') return;
                  const colourPop = validColourPop(value) ? value : undefined;
                  if (colourPop) setShow(false);
                  change(updateLayer(masks, selected.id, (mask) => ({
                    ...mask, colourPop, colourPopSample: undefined,
                    colourPopWidth: !colourPop || colourPop === 'monochrome' ? undefined : mask.colourPopWidth,
                  })),
                    `${T.maskPop}: ${colourPop ? T[POP_WORDS[colourPop]] : T.maskPopOff}`, false);
                }}>
                <option value="">{T.maskPopOff}</option>
                {selected.colourPop === 'sampled' && <option value="sampled">{say('maskPopSampled', {
                  colour: T[POP_WORDS[gradeHueFamily(selected.colourPopSample ?? 0)]],
                })}</option>}
                {COLOUR_POP_CHOICES.map((choice) => <option key={choice} value={choice}>{T[POP_WORDS[choice]]}</option>)}
              </select>
              <span className="v3-muted v3-tool-hint">{T.maskPopHint}</span>
            </label>
            <div className="v3-tool-row">
              <button type="button" ref={sampleButton} className="v3-button v3-small" disabled={!sampleUrl}
                aria-expanded={sampling} data-testid="v3-pop-pick"
                onClick={() => sampling ? closeSampler() : setPickOwner(sampleKey)}>{T.maskPopPick}</button>
            </div>
            {sampling && sampleUrl && <ColourPopPicker url={sampleUrl} onCancel={closeSampler} onPick={(hue) => {
              setShow(false);
              closeSampler();
              change(updateLayer(masks, selected.id, (mask) => ({ ...mask, colourPop: 'sampled', colourPopSample: hue })),
                say('maskPopSampled', { colour: T[POP_WORDS[gradeHueFamily(hue)]] }), false);
            }} />}
            {selected.colourPop && selected.colourPop !== 'monochrome' && (
              <CommitSlider label={T.maskPopWidth} min={COLOUR_POP_WIDTH.min} max={COLOUR_POP_WIDTH.max} step={1}
                value={selected.colourPopWidth ?? COLOUR_POP_WIDTH.normal} autoValue={COLOUR_POP_WIDTH.normal} format={(v) => `${v}°`}
                testId="v3-pop-width" onCommit={(width) => {
                  setShow(false);
                  change(updateLayer(masks, selected.id, (mask) => ({ ...mask, colourPopWidth: width })), T.maskPopWidth, false);
                }} />
            )}
          </section>

          {overlayOptions}

          <CommitSlider label={T.maskFeather} min={0} max={100} step={1} value={Math.round(selected.feather * 100)} format={(v) => percent(v)}
            hint={T.tipMaskFeather} testId="v3-mask-feather"
            onStart={() => engine.setInteracting(true)}
            onDraft={(v) => { if (recipe) onDraft({ ...recipe, masks: featherLayer(masks, selected.id, v / 100) }); }}
            onEnd={() => { engine.setInteracting(false); onDraft(null); }}
            onCommit={(v) => { engine.setInteracting(false); change(featherLayer(masks, selected.id, v / 100), `${T.maskFeather} ${percent(v)}`); }} />

          {selectedAtmosphere && (
            <CommitSlider label={T[ATMOSPHERE_WORDS[selectedAtmosphere].name]} min={0} max={100} step={1}
              value={atmosphereAmount(selected, selectedAtmosphere)} format={percent} typeable
              hint={T[ATMOSPHERE_WORDS[selectedAtmosphere].tip]} testId="v3-mask-atmosphere-amount"
              onStart={() => engine.setInteracting(true)}
              onDraft={(value) => { if (recipe) onDraft({ ...recipe, masks: updateLayer(masks, selected.id, (mask) => withAtmosphereAmount(mask, selectedAtmosphere, value)) }); }}
              onEnd={() => { engine.setInteracting(false); onDraft(null); }}
              onCommit={(value) => {
                engine.setInteracting(false);
                change(updateLayer(masks, selected.id, (mask) => withAtmosphereAmount(mask, selectedAtmosphere, value)),
                  `${T[ATMOSPHERE_WORDS[selectedAtmosphere].name]} ${percent(value)}`);
              }} />
          )}

          {layerKind(selected) !== 'range' && (
            <label className="v3-select" title={T.tipMaskLimit}>
              <span>{T.maskLimit}</span>
              <select value={limit?.band ?? ''} data-testid="v3-mask-limit"
                onChange={(event) => {
                  const band = (event.currentTarget.value || null) as TonalBand | null;
                  if (masks.length >= MAX_MASKS && band && !limit) { tell('info', T.maskRefusedFull); return; }
                  change(limitToBrightness(masks, selected.id, band), band ? `${T.maskLimit}: ${T[BAND_WORDS[band]]}` : T.maskLimitNone);
                }}>
                <option value="">{T.maskLimitNone}</option>
                {TONAL_BANDS.map((band) => <option key={band} value={band}>{T[BAND_WORDS[band]]}</option>)}
              </select>
            </label>
          )}
          {selected.kind === 'tonal' && (
            <label className="v3-select">
              <span>{T.maskKindRange}</span>
              <select value={selected.band} data-testid="v3-mask-band"
                onChange={(event) => {
                  const band = event.currentTarget.value as TonalBand;
                  const fresh = rangeLayer(selected.id, band);
                  if (fresh.ok) change(updateLayer(masks, selected.id, (m) => (fresh.mask.kind === 'tonal' ? { ...m, ...fresh.mask, edit: m.edit, invert: m.invert, hidden: m.hidden } as Mask : m)), T[BAND_WORDS[band]]);
                }}>
                {TONAL_BANDS.map((band) => <option key={band} value={band}>{T[BAND_WORDS[band]]}</option>)}
              </select>
            </label>
          )}

          {oval && (
            <fieldset className="v3-number-fields" data-testid="v3-oval-fields">
              <legend className="v3-small-heading">{T.maskKindOval}</legend>
              {([['centreX', 'maskCentreX'], ['centreY', 'maskCentreY'], ['width', 'maskWidth'], ['height', 'maskHeight'], ['angle', 'maskAngle']] as const).map(([key, word]) => (
                <NumberField key={key} label={T[word]} value={oval[key]} testId={`v3-oval-${key}`}
                  onValue={(value) => change(updateLayer(masks, selected.id, (m) => withOvalFields(m, { [key]: value })), T[word])} />
              ))}
            </fieldset>
          )}
          {gradient && (
            <fieldset className="v3-number-fields" data-testid="v3-gradient-fields">
              <legend className="v3-small-heading">{T.maskKindGradient}</legend>
              {([['startX', 'maskStartX'], ['startY', 'maskStartY'], ['endX', 'maskEndX'], ['endY', 'maskEndY']] as const).map(([key, word]) => (
                <NumberField key={key} label={T[word]} value={gradient[key]} testId={`v3-gradient-${key}`}
                  onValue={(value) => change(updateLayer(masks, selected.id, (m) => withGradientFields(m, { [key]: value })), T[word])} />
              ))}
            </fieldset>
          )}

          {actionsHost && actions ? createPortal(actions, actionsHost) : actions}
        </section>
      )}
    </div>
  );
}
