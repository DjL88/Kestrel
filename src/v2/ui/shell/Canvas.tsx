import { isTap, stepFrom, swipeIntent } from '../utils/swipe';
import EdgeProgress from './EdgeProgress';
import { cropHandleZoom, type CropHandleSide } from '../utils/cropHandleZoom';
import { touchIsLikelyPalm, type PenContact } from '../utils/stylusInput';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CANVAS_TIPS_EVENT, TIP_MS, readTips, tipDue, tipShown, tipsAgain, writeTips, type CanvasTipKind } from '../utils/canvasTips';
import { CANVAS_ZOOM_EVENT, focusZoomCeiling, isCanvasZoomAction, isMouseWheelNotch, keyboardZoomTarget, maxCanvasZoom, mouseWheelZoom, nextCanvasZoom, rebaseZoomForFit, zoomAnchorScroll, type CanvasZoomAction } from '../utils/canvasTrackpadZoom';
import { maxCanvasPixels } from '../../../core/exportLimits';
import { ORIGINAL_FORMAT_ID } from '../../engineClient/formatOps';
import { paneImageStyle, paneInsetClip, type PictureFit } from '../../engineClient/frameGeometry';
import { STACK_GAP_PX, alignForAnchor, anchorFlexStyle, freeTransform, stacked } from '../utils/overlayLayout';
import type {
  CropTransform,
  EditGroup,
  AssistMode,
  FeatureKey,
  FontOption,
  LookPreset,
  MaskGeometryField,
  TapPoint,
  WorkspaceStore,
  OverlaySettings,
  Photo,
  PhotoSurfaceProps,
  SizePreset,
  VideoZoomConfig,
  WatermarkPreset,
} from '../contract';
import { STRINGS } from '../strings';
import SplitMenu from './SplitMenu';
import BrandIcon from '../icons/BrandIcon';
import PictureSourceBadge from './PictureSourceBadge';
import CompareSplit from './CompareSplit';
import MaskOutlineLayer from './MaskOutlineLayer';
import CropSuggestionLayer from './CropSuggestionLayer';
import { addCropDismissal, readCropDismissals } from './cropDismissals';
import { proposeCrop } from '../../../core/proposeCrop';
import { shownProvenance, type ShownPicture } from '../../../core/pictureSource';
import { createDoubleTapDetector, DOUBLE_TAP_GAP_MS } from '../../../core/touchGestures';
import { readGesture } from '../../../core/gestureSettings';
import { cropPatchForRect, isUntouchedCrop } from '../../engineClient/cropOps';
import AdviceLayer, { AdviceReadout, AdviceToggle } from './AdviceLayer';
import { getAdvice, subscribeAdvice } from '../../engineClient/adviceStore';
import { adviceGate, readAdviceChoice, writeAdviceChoice, type AdviceChoice } from '../../../core/adviceSetting';
import { adviceFocus } from '../utils/adviceFocus';
import HealLayer, { type HealCanvasState } from './HealLayer';
import BrushLayer, { type BrushCanvasState } from './BrushLayer';
import PlaceLayer, { type PlaceCanvasState } from './PlaceLayer';
import { notifyCanvasView, registerCanvasView } from '../utils/canvasView';
import { visibleCentre } from '../../../core/ovalPlacement';
import TapSelectLayer from './TapSelectLayer';
import { MAX_SPLIT_FRAMES, type SplitFrameCount } from '../../engineClient/formatSplitOps';
import { isMobileShell } from '../../../providers/desktopShell';
import { captureElement, screenshotName } from '../utils/captureElement';
import { noticeDurationMs } from '../utils/noticeTiming';
import { cameraFocusPoint, chooseActualFocus, focusOnScreen, focusZoom, lookForZoomFocus, pictureIn, sharedZoomFocus, warmZoomTargets, type PictureBox, type SubjectSource, type ZoomFocus } from '../../engineClient/eyeZoom';
import { shouldDevelopOnZoom } from '../utils/zoomFullDevelop';
import {

  buildPreviewFilterCss,
  cropPanLimits,
  clamp,
  detectOverlayOverflow,
  effectiveUpscaleOutputSize,
  formatOverlayRowText,
  maxRowSizePx,
  getActiveGroup,
  snapOverlayPosition,
  type SnapGeometry,
  type SnapGuide,
} from '../utils/studioMath';

/** Matches the short-landscape rule in v2.css that hides the size caption above the frame. */
import { SHORT_LANDSCAPE_QUERY } from '../utils/layoutQueries';

interface CanvasProps {
  /** Floats over the bottom-left of the stage (the Auto banner): never in the layout, so the canvas keeps its size and nothing in the toolbar above is covered. */
  floating?: React.ReactNode;
  /** Engine-supplied renderer; falls back to a plain image. */
  PhotoSurface?: React.ComponentType<PhotoSurfaceProps>;
  maskGuideId?: string;
  /** The selected mask's hatched coverage overlay; its outline stays visible either way. */
  maskOverlayVisible?: boolean;
  /** The overlay as a line round the mask (default) or the hatched area. */
  maskOverlayStyle?: 'outline' | 'fill';
  onSetMaskOverlayStyle?: (style: 'outline' | 'fill') => void;
  /** The overlay key as the person reads it ("O"), or undefined when unbound. */
  maskOverlayKey?: string;
  onToggleMaskOverlay?: () => void;
  /** Colour-vision support: red and green areas that look alike, outlined and numbered on the photo. */
  colourAreas?: Array<{ label: string; area: { x: number; y: number; width: number; height: number } }>;
  /** On-image advice (a preview, off by default): shown by default in Solo, off elsewhere; the person's choice is kept on this device. */
  assistMode?: AssistMode;
  /** Colour-vision support: the Colour Sense badge also says what moved, in words. */
  cvdGuidance?: boolean;
  onSetMaskGeometry?: (photoId: string, maskId: string, field: MaskGeometryField, value: number) => void;
  /** Tap-to-select session; when it is on this photo, clicks on the picture select instead of moving the format. */
  tapSession?: NonNullable<WorkspaceStore['tapSelect']>['session'];
  onTapSelect?: (photoId: string, tap: TapPoint) => void;
  /** White-balance eyedropper: while set, a click on the picture reports that spot (0 to 1 across the shown, framed
   * picture) instead of moving anything. Esc cancels. */
  neutralPick?: { onPick: (at: { x: number; y: number }) => void; onCancel: () => void };
  /** Spot healing circles and placing, while the Masks panel shows them. Escape stops placing. */
  heal?: HealCanvasState & { onStopPlacing: () => void };
  /** The mask brush, while Brush or Eraser is on and a brush, subject or background mask is open (Masks panel). */
  brush?: BrushCanvasState;
  /** Placing a new oval or eye mask by clicking or dragging on the photo (Masks panel). Esc cancels. */
  place?: PlaceCanvasState;
  photo: Photo | null;
  activeSizeId: string;
  selectedSizeIds: string[];
  canvasLayoutMode: 'single' | 'all-formats';
  hoveredLook: LookPreset | null;
  fonts: FontOption[];
  watermarkPresets: WatermarkPreset[];
  features: Record<FeatureKey, boolean>;
  compareMode: boolean;
  canvasZoom: number;
  isFullScreen: boolean;
  hideHints: boolean;
  onSelectSize: (sizeId: string, modifiers?: { ctrl?: boolean; shift?: boolean; available?: readonly string[] }) => void;
  onClearSizeSelection: () => void;
  /** Phone swipe left or right on the photo: go to the next (1) or previous (-1) photo. */
  onStepPhoto?: (delta: 1 | -1) => void;
  /** Settings > Keyboard > Touch and pen: a one-finger flick changes the photo. Off, a flick does nothing. */
  swipeBetweenPhotos?: boolean;
  /** The small action bar by the format: open the Formats tool, duplicate or delete this format. */
  onOpenFormats?: () => void;
  onDuplicateSize?: (sizeId: string) => void;
  onRemoveSize?: (sizeId: string) => void;
  onSelectAllSizes: (photoId: string, availableIds?: readonly string[]) => void;
  onSetLayoutMode: (mode: 'single' | 'all-formats') => void;
  onMoveArtboard: (photoId: string, sizeId: string, boardX: number, boardY: number) => void;
  onResetArtboards: (photoId: string) => void;
  onUpdateCrop: (photoId: string, sizeId: string, patch: Partial<CropTransform>) => void;
  onFlipSizes: (photoId: string, axis: 'horizontal' | 'vertical') => void;
  onRotateSizes: (photoId: string) => void;
  onToggleSplitFrames: (photoId: string) => void;
  /** Set the active format's number of continuous frames (1 rejoins, up to 5). */
  onSetSplitFrameCount?: (photoId: string, sizeId: string, count: SplitFrameCount) => void;
  /** Kept for the engine contract; a plain drag no longer shifts the shared photograph (Crop mode positions it). */
  onSetSplitPanOffset?: (photoId: string, offset: number) => void;
  onUpdateVideoZoom: (photoId: string, patch: Partial<VideoZoomConfig>) => void;
  onUpdateOverlay: (photoId: string, patch: Partial<OverlaySettings>) => void;
  onReconnectOriginal: (photoId: string) => void;
  onDevelopFullSize?: (photoId: string) => void;
  onToggleCompare: () => void;
  onSetZoom: (zoom: number) => void;
  /** The photos shown either side of this one, so their eye, subject and focus point are found before they are opened. */
  neighbourPhotos?: readonly { id: string; previewUrl: string }[];
  /** Canvas only is on: the header, rail, panels and filmstrip are hidden, so the canvas offers the way back. */
  canvasOnly?: boolean;
  onToggleCanvasOnly?: () => void;
  /** Touch: one clean tap on the photo turns Canvas only on or off (preview `tapForPhoto`). A tool that reads taps keeps them. */
  tapTogglesCanvasOnly?: boolean;
  /** Canvas only, for culling with the bars hidden: where this photo is in the project ("3 of 20") and its flag. */
  canvasOnlyPosition?: string;
  onToggleFlag?: () => void;
  /** Called when someone zooms a cloud preview past 100%: its pixels run out there, so the original may be wanted. */
  onZoomPastPreview?: (photoId: string) => void;
  onToggleFullScreen: () => void;
}

/**
 * Tells the workspace once when a cloud preview is zoomed past 100%. A component of its own, so its effect is never a hook
 * after Canvas's early return for "no photo" (which broke the studio when the first photo arrived).
 */
function ZoomPastPreviewWatch({ photoId, active, onZoomPastPreview }: { photoId: string; active: boolean; onZoomPastPreview?: (photoId: string) => void }) {
  useEffect(() => { if (active) onZoomPastPreview?.(photoId); }, [active, photoId, onZoomPastPreview]);
  return null;
}

/**
 * Starts a RAW's full-size develop when it is zoomed past Fit, so a close look is never the 2,200 px screen develop
 * magnified. Once per photo (shouldDevelopOnZoom); a component of its own for the same reason as ZoomPastPreviewWatch.
 */
function ZoomFullDevelopWatch({ photo, canvasZoom, onDevelopFullSize }: { photo: { id: string; fullDevelop?: 'offered' | 'running' }; canvasZoom: number; onDevelopFullSize?: (photoId: string) => void }) {
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (onDevelopFullSize && shouldDevelopOnZoom(photo, canvasZoom, asked.current)) onDevelopFullSize(photo.id);
  }, [photo, canvasZoom, onDevelopFullSize]);
  return null;
}

/**
 * 100% was asked for, then the photo's true size arrived (a preview's size first, the sensor's after): the same canvas zoom
 * would read as 20%. While the zoom is still the 100% that was asked for, it follows the new Fit so it stays 100%.
 * A component of its own, like the watches above, so its effect is never a hook after an early return.
 */
function ActualHoldWatch({ photoId, fitScale, canvasZoom, intent, onSetZoom }: { photoId: string; fitScale: number | null; canvasZoom: number; intent: React.MutableRefObject<{ photoId: string } | null>; onSetZoom: (zoom: number) => void }) {
  const last = useRef<{ photoId: string; fit: number | null } | null>(null);
  useEffect(() => {
    const previous = last.current;
    last.current = { photoId, fit: fitScale };
    if (intent.current?.photoId !== photoId || !fitScale) return;
    if (!previous || previous.photoId !== photoId || !previous.fit || Math.abs(previous.fit - fitScale) / fitScale < 0.01) return;
    if (Math.abs(previous.fit * canvasZoom - 1) > 0.02) { intent.current = null; return; }
    onSetZoom(rebaseZoomForFit(canvasZoom, previous.fit, fitScale));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitScale, photoId]);
  return null;
}


/** Tells the store once when a cloud preview is zoomed past 100%, so it can offer the original. */
/** A small button in the status line under the canvas. */
const STATUS_BUTTON = 'inline-flex min-h-6 shrink-0 items-center rounded border border-[var(--border-default)] px-1.5 text-[10px] leading-4 text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--brand-accent)]';
/** How long a finished zoom-to-eye note stays: long enough to read, short enough not to linger. */
const EYE_NOTE_MS = 6000;
/** The box a zoom anchors on: the picture itself, else its frame. The frame's border snaps to whole pixels as it
 * zooms, so a share of the frame is not quite the same share of the picture, and a long pinch drifted by a few pixels. */
const anchorRect = (frame: Element): DOMRect => (pictureIn(frame) ?? frame).getBoundingClientRect();

/** The canvas frame's border (Tailwind `border`), inside its width under border-box sizing. */
const FRAME_BORDER = 1;

export default function Canvas({
  floating,
  PhotoSurface,
  colourAreas,
  assistMode = 'copilot',
  cvdGuidance = false,
  maskGuideId,
  maskOverlayVisible: overlayChosen = true,
  maskOverlayStyle = 'outline',
  onSetMaskOverlayStyle,
  maskOverlayKey,
  onToggleMaskOverlay,
  onSetMaskGeometry,
  tapSession,
  onTapSelect,
  neutralPick,
  heal,
  brush,
  place,
  photo,
  activeSizeId,
  selectedSizeIds,
  canvasLayoutMode,
  hoveredLook,
  fonts,
  watermarkPresets,
  features,
  compareMode: compareRequested,
  canvasZoom,
  isFullScreen,
  hideHints,
  onSelectSize,
  onClearSizeSelection,
  onStepPhoto,
  swipeBetweenPhotos = true,
  onOpenFormats,
  onDuplicateSize,
  onRemoveSize,
  onSelectAllSizes,
  onSetLayoutMode,
  onMoveArtboard,
  onResetArtboards,
  onUpdateCrop,
  onFlipSizes,
  onRotateSizes,
  onToggleSplitFrames,
  onSetSplitFrameCount,
  onUpdateVideoZoom,
  onUpdateOverlay,
  onReconnectOriginal,
  onDevelopFullSize,
  onToggleCompare,
  onSetZoom,
  onZoomPastPreview,
  onToggleFullScreen,
  neighbourPhotos,
  canvasOnly = false,
  tapTogglesCanvasOnly = false,
  canvasOnlyPosition,
  onToggleFlag,
  onToggleCanvasOnly,
}: CanvasProps) {
  const [activeGuides, setActiveGuides] = useState<SnapGuide[]>([]);
  const stageRef = useRef<HTMLDivElement | null>(null);
  // The stage and the canvas column only exist once a photo is open. Canvas often mounts first with no photo (a new or
  // empty project), so the listeners and size observer below must follow the elements themselves, not the first render:
  // with a one-off effect they were never attached, a trackpad pinch zoomed the whole page (menus and all), and Fit used
  // a made-up 660×470 stage, so the photo ran off the side of phones and portrait tablets.
  const [stageEl, setStageEl] = useState<HTMLDivElement | null>(null);
  const [columnEl, setColumnEl] = useState<HTMLElement | null>(null);
  const attachStage = (el: HTMLDivElement | null) => { stageRef.current = el; setStageEl(el); };
  /** Set when the 100% control was used on this photo (see ActualHoldWatch). */
  const actualIntent = useRef<{ photoId: string } | null>(null);
  const zoomRef = useRef(canvasZoom);
  /** How far in this photo may zoom (set each render once its Fit scale is known): far enough for 100% at any size. */
  const maxZoomRef = useRef(8);
  // A zoom asked for by a pinch step reaches canvasZoom a render later. Until it does (or briefly goes missing), the next
  // step builds on it, not on the zoom still shown, so fast pinch steps are neither lost nor applied twice.
  const pendingZoom = useRef<{ zoom: number; at: number } | null>(null);
  if (pendingZoom.current && (Math.abs(pendingZoom.current.zoom - canvasZoom) < 0.0006 || performance.now() - pendingZoom.current.at > 1000)) pendingZoom.current = null;
  zoomRef.current = pendingZoom.current ? pendingZoom.current.zoom : canvasZoom;
  /** The zoom the layout on screen was drawn at; a pinch step measures from it even while a newer zoom is pending. */
  const shownZoomRef = useRef(canvasZoom);
  shownZoomRef.current = canvasZoom;
  const photoRef = useRef(photo);
  photoRef.current = photo;
  const neighboursRef = useRef(neighbourPhotos);
  neighboursRef.current = neighbourPhotos;
  const setZoomRef = useRef(onSetZoom);
  setZoomRef.current = onSetZoom;
  const zoomAnchor = useRef<{ x: number; y: number; left: number; top: number; zoom: number } | null>(null);
  /**
   * After a zoom is laid out, scroll so this point of the picture (a share across the frame, fx and fy) sits at this
   * place in the view (x and y from the stage's top left). Measured from the real layout on both sides, so the stage's
   * padding and the centring of a picture smaller than the view no longer throw the zoom somewhere else.
   */
  const keepAt = useRef<{ fx: number; fy: number; x: number; y: number; zoom?: number; at?: number } | null>(null);
  const heldPoint = useRef<{ clientX: number; clientY: number; fx: number; fy: number; at: number } | null>(null);
  const [eyeTarget, setEyeTarget] = useState(0);
  // Where the camera says it focused (src/core/cameraFocus.ts), drawn on the picture when the person asks.
  const [showCameraFocus, setShowCameraFocus] = useState(false);
  // On-image advice: this device's own choice (null until the person chooses), and the engine's latest measurement for this photo.
  const [adviceChoice, setAdviceChoice] = useState<AdviceChoice | null>(() => readAdviceChoice());
  const advice = React.useSyncExternalStore(subscribeAdvice, () => getAdvice(photo?.id), () => null);
  /** Hold the picture point under this screen position in place through the next zoom. False when there is no frame. */
  const holdPointAt = (clientX: number, clientY: number, toZoom?: number): boolean => {
    const stage = stageRef.current;
    const frame = stage?.querySelector('[data-testid="canvas-frame"]');
    if (!stage || !frame) return false;
    const frameRect = anchorRect(frame);
    if (!(frameRect.width > 0 && frameRect.height > 0)) return false;
    const stageRect = stage.getBoundingClientRect();
    // Through one continuous pinch at the same place, hold the picture point chosen at its start. Measuring again at
    // each step would pick up the whole-pixel rounding of the last scroll, and over a long pinch that adds up to a drift.
    const now = performance.now();
    const held = heldPoint.current;
    const same = held && now - held.at < 1000 && Math.abs(held.clientX - clientX) < 1 && Math.abs(held.clientY - clientY) < 1;
    const fx = same ? held.fx : (clientX - frameRect.left) / frameRect.width;
    const fy = same ? held.fy : (clientY - frameRect.top) / frameRect.height;
    heldPoint.current = { clientX, clientY, fx, fy, at: now };
    keepAt.current = { fx, fy, x: clientX - stageRect.left, y: clientY - stageRect.top, zoom: toZoom, at: now };
    setEyeTarget((count) => count + 1);
    return true;
  };
  /**
   * Zooming out, by any means (Dave, 27 Nov): the picture moves steadily back to where it sits at Fit, in step with the
   * zoom, and is exactly centred when Fit is reached. Its offset from the Fit position shrinks in proportion to how far
   * the zoom still is above Fit. Where the picture sits at Fit is worked out the same way as the Fit margins below: inside
   * the stage's scrollbars (clientWidth/Height), which it always keeps, so nothing there changes as Fit nears.
   * False when there is nothing to hold (no frame, or not zoomed in past Fit).
   */
  const holdTowardsFit = (toZoom: number): boolean => {
    const stage = stageRef.current;
    const frame = stage?.querySelector('[data-testid="canvas-frame"]');
    const board = stage?.querySelector<HTMLElement>(':scope > [data-stage-margin]');
    const from = shownZoomRef.current;
    if (!stage || !frame || !board || !(from > 1.0005) || toZoom >= from) return false;
    const pic = anchorRect(frame);
    if (!(pic.width > 0 && pic.height > 0)) return false;
    const box = board.getBoundingClientRect();
    const stageRect = stage.getBoundingClientRect();
    const fit = {
      x: (stage.clientWidth - box.width / from) / 2 + (pic.left - box.left + pic.width / 2) / from,
      y: (stage.clientHeight - box.height / from) / 2 + (pic.top - box.top + pic.height / 2) / from,
    };
    const now = { x: pic.left + pic.width / 2 - stageRect.left, y: pic.top + pic.height / 2 - stageRect.top };
    const share = toZoom <= 1.0005 ? 0 : (toZoom - 1) / (from - 1);
    heldPoint.current = null;
    keepAt.current = { fx: 0.5, fy: 0.5, x: fit.x + (now.x - fit.x) * share, y: fit.y + (now.y - fit.y) * share, zoom: toZoom, at: performance.now() };
    setEyeTarget((count) => count + 1);
    return true;
  };

  // Chromium (including Windows precision touchpads) delivers pinch as Ctrl+wheel.
  // Listen non-passively on the whole canvas column (the photo, the margin round it and the bar above it), so a pinch
  // anywhere over the canvas zooms the photo and never the page. Side panels and the filmstrip keep browser behaviour.
  // Normal two-finger scrolling remains the browser's native stage scroll.
  useEffect(() => {
    const stage = stageEl;
    const column = columnEl;
    if (!stage || !column) return;
    const onWheel = (event: WheelEvent) => {
      // A trackpad pinch arrives as Ctrl+wheel; a mouse wheel's notches zoom too, as in most photo editors. A trackpad's
      // two-finger scroll (no modifier, smooth small steps) still scrolls the zoomed picture.
      const mouseNotch = !event.ctrlKey && !event.metaKey && isMouseWheelNotch(event);
      if (!event.ctrlKey && !event.metaKey && !mouseNotch) return;
      // A text or number field keeps its own Ctrl+wheel. Over a toolbar button the pinch still zooms the photo.
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
      // A plain wheel over the toolbar, the zoom bar or a menu is not a zoom.
      if (mouseNotch && !(event.target instanceof Node && stage.contains(event.target))) return;
      event.preventDefault();
      const rect = stage.getBoundingClientRect();
      const next = mouseNotch ? mouseWheelZoom(zoomRef.current, event.deltaY, maxZoomRef.current) : nextCanvasZoom(zoomRef.current, event.deltaY, event.deltaMode, maxZoomRef.current);
      if (next === zoomRef.current) return;
      const atX = clamp(event.clientX, rect.left, rect.left + rect.width);
      const atY = clamp(event.clientY, rect.top, rect.top + rect.height);
      pendingZoom.current = { zoom: next, at: performance.now() };
      if (next < zoomRef.current ? holdTowardsFit(next) || holdPointAt(atX, atY, next) : holdPointAt(atX, atY, next)) { zoomRef.current = next; setZoomRef.current(next); return; }
      zoomAnchor.current = {
        // A pinch over the bar above the stage anchors on the nearest point of the stage.
        x: clamp(event.clientX - rect.left, 0, rect.width), y: clamp(event.clientY - rect.top, 0, rect.height),
        left: stage.scrollLeft, top: stage.scrollTop, zoom: zoomRef.current,
      };
      zoomRef.current = next;
      setZoomRef.current(next);
    };
    // Safari on macOS exposes a separate magnification gesture rather than Ctrl+wheel.
    // Keep the handler scoped to the photo stage, not the whole document.
    let safariStartZoom = zoomRef.current;
    const onGestureStart = (event: Event) => {
      event.preventDefault();
      safariStartZoom = zoomRef.current;
    };
    const onGestureChange = (event: Event) => {
      event.preventDefault();
      const gesture = event as Event & { scale?: number; clientX?: number; clientY?: number };
      if (!Number.isFinite(gesture.scale) || !gesture.scale || gesture.scale <= 0) return;
      const rect = stage.getBoundingClientRect();
      const next = Math.max(0.25, Math.min(maxZoomRef.current, safariStartZoom * gesture.scale));
      const x = clamp((gesture.clientX ?? rect.left + rect.width / 2) - rect.left, 0, rect.width);
      const y = clamp((gesture.clientY ?? rect.top + rect.height / 2) - rect.top, 0, rect.height);
      pendingZoom.current = { zoom: next, at: performance.now() };
      const held = next < zoomRef.current ? holdTowardsFit(next) || holdPointAt(rect.left + x, rect.top + y, next) : holdPointAt(rect.left + x, rect.top + y, next);
      if (!held) zoomAnchor.current = { x, y, left: stage.scrollLeft, top: stage.scrollTop, zoom: zoomRef.current };
      zoomRef.current = next;
      setZoomRef.current(next);
    };
    const onGestureEnd = (event: Event) => { event.preventDefault(); };
    column.addEventListener('wheel', onWheel, { passive: false });
    column.addEventListener('gesturestart', onGestureStart, { passive: false });
    column.addEventListener('gesturechange', onGestureChange, { passive: false });
    column.addEventListener('gestureend', onGestureEnd, { passive: false });
    return () => {
      column.removeEventListener('wheel', onWheel);
      column.removeEventListener('gesturestart', onGestureStart);
      column.removeEventListener('gesturechange', onGestureChange);
      column.removeEventListener('gestureend', onGestureEnd);
    };
  }, [stageEl, columnEl]);

  // Zoom keys (Settings > Keyboard: zoom in, zoom out, fit, 100%). The App's key handler sends the request; the zoom maths
  // live further down, after this component's early return, so they are reached through a ref set on each render.
  const zoomKeyRef = useRef<((action: CanvasZoomAction) => void) | null>(null);
  useEffect(() => {
    const onZoomKey = (event: Event) => {
      const action = (event as CustomEvent<{ action?: unknown }>).detail?.action;
      if (isCanvasZoomAction(action)) zoomKeyRef.current?.(action);
    };
    window.addEventListener(CANVAS_ZOOM_EVENT, onZoomKey);
    return () => window.removeEventListener(CANVAS_ZOOM_EVENT, onZoomKey);
  }, []);

  // Zoomed in past Fit, the stage keeps the margins the picture had at Fit (owner, 27 Nov: "zoom jumps around"). The
  // picture used to be centred and unscrollable until it outgrew the stage, so a pinch away from the middle drifted
  // outwards and never came back. With these margins the point under the fingers has room to stay put from Fit, and a
  // pan stops where an edge sat at Fit. Set before paint and before the anchoring below, so nothing moves on screen.
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    stage.style.padding = '';
    if (canvasZoom <= 1.0005) return;
    const board = stage.querySelector<HTMLElement>(':scope > [data-stage-margin], :scope > [data-testid="split-composition"], :scope > [data-testid="all-formats-board"]');
    if (!board) return;
    const box = board.getBoundingClientRect();
    // The margins are the picture's, not the board's: the board also holds the size line above the frame and the
    // buttons beside it, and margins taken from the board let a zoom-out near a corner scroll the picture past where it
    // sat at Fit, so it jumped sideways (owner, 27 Nov). Each side gets the picture's Fit margin less what of the board
    // is on that side of the frame, so scrolled to an edge the picture sits exactly where it did at Fit.
    const frame = board.querySelector<HTMLElement>('[data-testid="canvas-frame"]');
    const pic = frame ? anchorRect(frame) : box;
    const base = getComputedStyle(stage);
    const baseX = parseFloat(base.paddingLeft) || 0;
    const baseY = parseFloat(base.paddingTop) || 0;
    const z = canvasZoom;
    const side = { left: pic.left - box.left, right: box.right - (pic.left + pic.width), top: pic.top - box.top, bottom: box.bottom - (pic.top + pic.height) };
    // clientWidth/Height, as Fit is measured: the area inside the stage's scrollbars, which it always keeps.
    const fitX = (stage.clientWidth - box.width / z) / 2;
    const fitY = (stage.clientHeight - box.height / z) / 2;
    const pad = (fit: number, near: number, min: number) => Math.max(min, fit + near / z - near);
    stage.dataset.basePad = `${baseX},${baseY}`;
    stage.style.padding = `${pad(fitY, side.top, baseY)}px ${pad(fitX, side.right, baseX)}px ${pad(fitY, side.bottom, baseY)}px ${pad(fitX, side.left, baseX)}px`;
  }, [canvasZoom, stageEl]);
  useLayoutEffect(() => {
    const stage = stageRef.current;
    const anchor = zoomAnchor.current;
    if (!stage || !anchor || anchor.zoom === canvasZoom) return;
    stage.scrollLeft = zoomAnchorScroll(anchor.left, anchor.x, anchor.zoom, canvasZoom);
    stage.scrollTop = zoomAnchorScroll(anchor.top, anchor.y, anchor.zoom, canvasZoom);
    zoomAnchor.current = null;
  }, [canvasZoom]);
  useLayoutEffect(() => {
    const stage = stageRef.current;
    const point = keepAt.current;
    const frame = stage?.querySelector('[data-testid="canvas-frame"]');
    if (!stage || !point || !frame) return;
    // A render can come before the asked-for zoom does (the step's own state is local, the zoom comes through the
    // store). Keep the point until that zoom is on screen, or the anchoring is spent on the old zoom and lost.
    const arrived = point.zoom === undefined || Math.abs(point.zoom - canvasZoom) < 0.0006 || performance.now() - (point.at ?? 0) > 1000;
    if (arrived) keepAt.current = null;
    // Measured after layout, so centring, padding and the frame's own zoom are all accounted for.
    const frameRect = anchorRect(frame);
    const stageRect = stage.getBoundingClientRect();
    stage.scrollLeft += frameRect.left + point.fx * frameRect.width - (stageRect.left + point.x);
    stage.scrollTop += frameRect.top + point.fy * frameRect.height - (stageRect.top + point.y);
  }, [canvasZoom, eyeTarget]);

  const viewportRef = useRef<HTMLDivElement>(null);
  /** The iOS and Android shells have their own screenshot and full-screen: those two buttons stay on desktop and web. */
  const nativeShell = isMobileShell();

  /** The screenshot's message. A failure stays until dismissed; a confirmation stays long enough to read (noticeTiming). */
  const [shotNote, setShotNote] = useState<{ text: string; problem: boolean } | null>(null);
  useEffect(() => {
    if (!shotNote || shotNote.problem) return;
    const timer = window.setTimeout(() => setShotNote(null), noticeDurationMs(shotNote.text));
    return () => window.clearTimeout(timer);
  }, [shotNote]);
  /** The menu on the zoom percentage: Fit, 100% and Zoom to eye. */
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const zoomMenuRef = useRef<HTMLDivElement>(null);
  const zoomPercentRef = useRef<HTMLButtonElement>(null);
  /** What Zoom to eye did, in words. It stays until dismissed or the photo changes, never vanishing on a timer. */
  const [eyeNote, setEyeNote] = useState<{ text: string; busy: boolean } | null>(null);
  // A finished note goes after about six seconds (Dave, 27 Nov: it stayed up for good), but not while the pointer or the
  // keyboard is on it, so it can always be read or dismissed (WCAG 2.2.1).
  const [eyeNoteHeld, setEyeNoteHeld] = useState(false);
  useEffect(() => {
    if (!eyeNote || eyeNote.busy || eyeNoteHeld) return;
    const timer = window.setTimeout(() => setEyeNote(null), EYE_NOTE_MS);
    return () => window.clearTimeout(timer);
  }, [eyeNote, eyeNoteHeld]);
  useEffect(() => { setEyeNote(null); setZoomMenuOpen(false); }, [photo?.id]);
  // Zoom to eye and 100% look ahead: as soon as a photo is shown (and for the photos either side of it), find the eye,
  // else the subject, else the centre, from the preview, so the zoom menu can name where it will go and both zooms are
  // instant. Only the view moves; nothing is judged sharp. A result from a detector box alone (the 'Zoom to the detected
  // subject' preview) is for Zoom to eye only: sharedZoomFocus keeps it from 100%, zoom-in and the focus ring.
  // Keyed by the preview as well as the photo: straight after import `previewUrl` is the small thumbnail until the full
  // preview is made (frameToPhoto), and an answer found on the thumbnail (often "centre") must not outlive it.
  const [zoomFocus, setZoomFocus] = useState<{ photoId: string; previewUrl: string; focus: ZoomFocus; subject: PictureBox | null; subjectSource: SubjectSource | null } | null>(null);
  const focusSearch = useRef<{ photoId: string; previewUrl: string; promise: Promise<ZoomFocus | null> } | null>(null);
  const findZoomFocus = (photoId: string): Promise<ZoomFocus | null> => {
    const previewUrl = photoRef.current?.id === photoId ? photoRef.current.previewUrl : '';
    if (focusSearch.current?.photoId === photoId && focusSearch.current.previewUrl === previewUrl) return focusSearch.current.promise;
    if (!previewUrl) return Promise.resolve(null);
    const current = (search: typeof focusSearch.current) => search?.photoId === photoId && search.previewUrl === previewUrl;
    const promise = lookForZoomFocus(photoId, previewUrl).then((lookup) => {
      if (lookup.kind !== 'ready') { if (current(focusSearch.current)) focusSearch.current = null; return null; }
      setZoomFocus((was) => (current(focusSearch.current) ? { photoId, previewUrl, focus: lookup.focus, subject: lookup.subject, subjectSource: lookup.subjectSource } : was));
      return lookup.focus;
    });
    focusSearch.current = { photoId, previewUrl, promise };
    return promise;
  };
  const focusKind = zoomFocus && zoomFocus.photoId === photo?.id ? zoomFocus.focus.kind : null;
  // What the Masks panel reads from the canvas: the middle of what is on screen, the subject box, and the eye the existing
  // finder (Zoom to eye) has. Registered once; it reads the latest values through refs.
  const subjectNow = zoomFocus && zoomFocus.photoId === photo?.id ? zoomFocus.subject : null;
  const viewRef = useRef({ subject: subjectNow, photoId: photo?.id ?? null });
  viewRef.current = { subject: subjectNow, photoId: photo?.id ?? null };
  useEffect(() => { notifyCanvasView(); }, [subjectNow, photo?.id]);
  useEffect(() => {
    registerCanvasView({
      visibleCentre: () => {
        const stage = stageRef.current;
        const frame = stage?.querySelector('[data-testid="canvas-frame"]');
        if (!stage || !frame) return null;
        const picture = anchorRect(frame);
        const view = stage.getBoundingClientRect();
        return visibleCentre({ x: view.left, y: view.top, width: view.width, height: view.height }, { x: picture.left, y: picture.top, width: picture.width, height: picture.height });
      },
      subject: () => viewRef.current.subject,
      findEye: async () => {
        const shown = photoRef.current;
        if (!shown?.previewUrl) return null;
        const { zoomTargetsFor } = await import('../../../providers/zoomTargets');
        const targets = await zoomTargetsFor(shown.id, shown.previewUrl);
        const eye = photoRef.current?.id === shown.id ? targets?.eye : null;
        return eye ? { x: eye.x, y: eye.y, radius: eye.radius, sure: eye.confidence === 'likely' } : null;
      },
    });
    return () => registerCanvasView(null);
  }, []);
  useEffect(() => {
    const photoId = photo?.id;
    if (!photoId) return;
    const previewUrl = photo?.previewUrl ?? '';
    if (focusSearch.current?.photoId === photoId && focusSearch.current.previewUrl === previewUrl && zoomFocus?.photoId === photoId && zoomFocus.previewUrl === previewUrl) return;
    focusSearch.current = null;
    // A short wait, so flicking through photos never queues a search for each one. Found results are kept, so coming
    // back to a photo is instant.
    const timer = window.setTimeout(() => {
      void findZoomFocus(photoId).then(() => { if (photoRef.current?.id === photoId) warmZoomTargets(neighboursRef.current ?? []); });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [photo?.id, photo?.previewUrl]);
  useEffect(() => {
    if (!zoomMenuOpen) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!zoomMenuRef.current?.contains(target) && !zoomPercentRef.current?.contains(target)) setZoomMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setZoomMenuOpen(false);
      zoomPercentRef.current?.focus();
    };
    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onKey, true);
    return () => { window.removeEventListener('pointerdown', onPointer); window.removeEventListener('keydown', onKey, true); };
  }, [zoomMenuOpen]);
  /** Saves what is on the canvas right now, as seen: the edit, crop, overlays, grid and compare split. */
  const grabScreenshot = async () => {
    const stage = stageRef.current;
    if (!stage || !photo) return;
    setShotNote({ text: 'Taking the screenshot…', problem: false });
    try {
      const blob = await captureElement(stage);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = screenshotName(photo.title || photo.filename, new Date());
      document.body.appendChild(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
      setShotNote({ text: 'Screenshot saved to your downloads.', problem: false });
    } catch (error) {
      setShotNote({ text: error instanceof Error && error.message ? error.message : 'The screenshot could not be taken.', problem: true });
    }
  };
  const [stageSize, setStageSize] = useState({ width: 660, height: 470 });
  const touchPoints = useRef(new Map<number, { x: number; y: number }>());
  const touchGesture = useRef<{ distance: number; zoom: number; panX: number; panY: number; centreX: number; centreY: number; lastCentreX: number; lastCentreY: number } | null>(null);
  const touchPan = useRef<{ x: number; y: number } | null>(null);
  // A double-tap on the photo is decided from pointer events, not `dblclick`, which iOS and the Android WebView do not
  // reliably fire for a touch. `lastTouchDoubleTap` stops a `dblclick` that does follow from also acting (it opens Crop).
  const doubleTap = useRef(createDoubleTapDetector());
  const lastTouchDoubleTap = useRef(Number.NEGATIVE_INFINITY);
  /** A mouse or pen dragging the empty stage to move round a zoomed-in photo. */
  const marginPan = useRef<{ id: number; x: number; y: number; left: number; top: number } | null>(null);
  const [marginPanning, setMarginPanning] = useState(false);
  useEffect(() => {
    const stage = stageEl;
    if (!stage || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      // Zoom is a multiple of Fit, so when a scrollbar came and went as the picture crossed the stage's size, Fit shrank,
      // the picture shrank, the scrollbar went, Fit grew, and the picture shook (Dave, 27 Nov: "oscillates a bit at 22%").
      // The stage now always keeps its scrollbars, so the area inside them never changes. The Fit margins added while
      // zoomed in are not less room either: measure inside the stage's own padding.
      const el = entry.target as HTMLElement;
      const [baseX, baseY] = (el.dataset.basePad ?? '').split(',').map(Number);
      const style = getComputedStyle(el);
      const padX = el.style.padding && Number.isFinite(baseX) ? baseX : parseFloat(style.paddingLeft) || 0;
      const padY = el.style.padding && Number.isFinite(baseY) ? baseY : parseFloat(style.paddingTop) || 0;
      // The area inside its scrollbars (clientWidth): the stage always keeps them (overflow: scroll below), so this is the
      // same at Fit and zoomed in, and Fit is sized for exactly the area the picture is shown in.
      const width = Math.max(0, el.clientWidth - 2 * padX);
      const height = Math.max(0, el.clientHeight - 2 * padY);
      setStageSize((was) => (Math.abs(was.width - width) < 0.5 && Math.abs(was.height - height) < 0.5 ? was : { width, height }));
    });
    observer.observe(stage);
    return () => observer.disconnect();
  }, [stageEl]);
  const [holdingOriginal, setHoldingOriginal] = useState(false);
  const swipeRef = useRef<{ x: number; y: number; t: number; pinched: boolean } | null>(null);
  // Tap for photo: the toggle waits out the double-tap window, so the second tap of a double tap (which zooms, or what
  // Settings > Gestures says) cancels it and the bars do not blink. The newest callback is read when the wait ends.
  const tapToggleTimer = useRef<number | null>(null);
  const toggleCanvasOnlyRef = useRef(onToggleCanvasOnly);
  toggleCanvasOnlyRef.current = onToggleCanvasOnly;
  useEffect(() => () => { if (tapToggleTimer.current !== null) window.clearTimeout(tapToggleTimer.current); }, []);
  const holdRef = useRef<{ timer: number | null; x: number; y: number; active: boolean }>({ timer: null, x: 0, y: 0, active: false });
  const [draggingType, setDraggingType] = useState<'none' | 'pan' | 'crop' | 'text' | 'watermark' | 'board'>('none');
  // Crop suggestions the person dismissed, by photo and format. Kept with the other state: it must run on every render.
  // Remembered on this device so a hidden suggestion stays hidden when the photo is reopened.
  const [dismissedCropFor, setDismissedCropForState] = useState<string[]>(() => { try { return readCropDismissals(window.localStorage); } catch { return []; } });
  const hideCropIdea = (key: string) => setDismissedCropForState((keys) => { try { return addCropDismissal(window.localStorage, keys, key); } catch { return [...keys, key]; } });

  // Palm rejection for Apple Pencil and other pens. While the pen is on the glass, or for a moment after it lifts, a touch
  // is the hand holding it, so it never swipes to another photo, pinches or moves a crop. A palm that landed before the
  // pen is forgotten the moment the pen touches down.
  const penContact = useRef<PenContact>({ down: false, upAt: Number.NEGATIVE_INFINITY });
  useEffect(() => {
    const onPenDown = (event: PointerEvent) => {
      if (event.pointerType !== 'pen') return;
      penContact.current = { down: true, upAt: penContact.current.upAt };
      if (touchPoints.current.size === 0) return;
      touchPoints.current.clear();
      touchGesture.current = null;
      touchPan.current = null;
      swipeRef.current = null;
      if (holdRef.current.timer !== null) window.clearTimeout(holdRef.current.timer);
      holdRef.current = { timer: null, x: 0, y: 0, active: false };
      setHoldingOriginal(false);
      dragRef.current = null;
      setDraggingType('none');
    };
    const onPenUp = (event: PointerEvent) => {
      if (event.pointerType === 'pen') penContact.current = { down: false, upAt: event.timeStamp };
    };
    window.addEventListener('pointerdown', onPenDown, true);
    window.addEventListener('pointerup', onPenUp, true);
    window.addEventListener('pointercancel', onPenUp, true);
    return () => {
      window.removeEventListener('pointerdown', onPenDown, true);
      window.removeEventListener('pointerup', onPenUp, true);
      window.removeEventListener('pointercancel', onPenUp, true);
    };
  }, []);

  const dragRef = useRef<{
    kind: 'pan' | 'crop-top' | 'crop-right' | 'crop-bottom' | 'crop-left' | 'scale-top' | 'scale-right' | 'scale-bottom' | 'scale-left' | 'scale-tl' | 'scale-tr' | 'scale-bl' | 'scale-br' | 'move-frame' | 'text' | 'watermark' | 'resize-text' | 'resize-watermark' | 'board';
    sizeId: string;
    startX: number;
    startY: number;
    origA: number;
    origB: number;
    /** The format's crop when the drag started (zoom and pan). */
    crop?: CropTransform;
    /** A pan dragged on one pane of a split format: how many panes the picture runs across. */
    panes?: number;
    /** Overlay drags: the dragged box and its neighbour as % of the frame, the box centre on screen, and the starting values. */
    snap?: SnapGeometry;
    centre?: { x: number; y: number };
    startDistance?: number;
    origSizes?: number[];
    origScale?: number;
    rect?: DOMRect;
    boardStarts?: Array<{ sizeId: string; x: number; y: number }>;
    moved?: boolean;
  } | null>(null);
  // Double-click a format to reveal the whole picture as a ghost and position it under the crop window.
  const [revealSizeId, setRevealSizeId] = useState<string | null>(null);
  // Canvas tips (Dave, 27 Nov): no permanent hint, only a short correct tip the first few times the editor opens or
  // Crop starts, in the status line under the canvas. View › Show canvas tips brings them back.
  const [tip, setTip] = useState<CanvasTipKind | null>(null);
  const [tipHeld, setTipHeld] = useState(false);
  const [tipLeaving, setTipLeaving] = useState(false);
  const tipStore = () => { try { return window.localStorage; } catch { return null; } };
  const offerTip = (kind: CanvasTipKind) => {
    if (hideHints) return;
    const store = tipStore();
    const state = readTips(store);
    if (!tipDue(state, kind)) return;
    writeTips(store, tipShown(state, kind));
    setTipLeaving(false);
    setTip(kind);
  };
  const viewTipOffered = useRef(false);
  useEffect(() => {
    if (!photo || viewTipOffered.current) return;
    viewTipOffered.current = true;
    offerTip('view');
  // Once per visit to the editor, when the first photo shows.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photo?.id]);
  useEffect(() => {
    if (revealSizeId) offerTip('crop');
    else setTip((shown) => (shown === 'crop' ? null : shown));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealSizeId]);
  useEffect(() => {
    if (!tip || tipHeld) return;
    // Fades out (instantly with reduced motion: the stylesheet turns transitions off), then goes.
    const fade = window.setTimeout(() => setTipLeaving(true), TIP_MS);
    const gone = window.setTimeout(() => { setTip(null); setTipLeaving(false); }, TIP_MS + 300);
    return () => { window.clearTimeout(fade); window.clearTimeout(gone); setTipLeaving(false); };
  }, [tip, tipHeld]);
  useEffect(() => {
    const again = () => {
      const kind: CanvasTipKind = revealSizeId ? 'crop' : 'view';
      writeTips(tipStore(), tipShown(tipsAgain(), kind));
      setTipLeaving(false);
      setTip(kind);
    };
    window.addEventListener(CANVAS_TIPS_EVENT, again);
    return () => window.removeEventListener(CANVAS_TIPS_EVENT, again);
  }, [revealSizeId]);
  // One frame of a split composition, selected so it can be removed (button or Delete key).
  const [selectedPane, setSelectedPane] = useState<{ sizeId: string; index: number } | null>(null);
  const paneDown = useRef<{ x: number; y: number } | null>(null);
  // A composition grid over the frame (thirds or quarters) to help place things. Never exported.
  const [gridMode, setGridMode] = useState<'off' | '3x3' | '4x4'>('off');
  // A plain drag moves the format on the canvas, like a design tool. Session only: it is where it sits, not part of the edit.
  const [frameOffsets, setFrameOffsets] = useState<Record<string, { x: number; y: number }>>({});
  // The real engine currently exposes neutral default board coordinates on each render.
  // Keep this project's board arrangement stable within the editing session instead of snapping
  // tiles back after every catalogue refresh. Persistence to the project file is a separate change.
  const [boardPlacements, setBoardPlacements] = useState<Record<string, { x: number; y: number }>>({});
  const ignoreBoardClick = useRef(false);
  useEffect(() => {
    if (!revealSizeId) return;
    const leave = (event: KeyboardEvent) => { if (event.key === 'Escape' || event.key === 'Enter') setRevealSizeId(null); };
    window.addEventListener('keydown', leave);
    return () => window.removeEventListener('keydown', leave);
  }, [revealSizeId]);

  // The eyedropper's Esc (a hook, so it sits before the early return below).
  useEffect(() => {
    if (!neutralPick) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); neutralPick.onCancel(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [neutralPick]);
  // Escape stops placing healing spots.
  const stopHealPlacing = heal?.placing ? heal.onStopPlacing : undefined;
  useEffect(() => {
    if (!stopHealPlacing) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); stopHealPlacing(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [stopHealPlacing]);
  // The shape of the picture on screen, reported by the photo surface (used below by every format view).
  const shownPhotoId = photo?.id;
  const [shownShape, setShownShape] = useState<{ photoId: string; aspect: number } | null>(null);
  // The photo on screen is still loading or being developed: a thin line along its bottom edge says so.
  const [pictureBusy, setPictureBusy] = useState(false);
  // Zoomed in: the part on screen is being drawn at full detail. Said beside the picture, never over it.
  const [detailLoading, setDetailLoading] = useState(false);
  // Which picture is on screen (the zoomed-in part's own source, a screen-size drawing), so the label says what is shown.
  const [shownPicture, setShownPicture] = useState<{ photoId: string; shown: ShownPicture } | null>(null);
  const reportShownPicture = useCallback((shown: ShownPicture) => {
    if (!shownPhotoId) return;
    setShownPicture((current) => (current?.photoId === shownPhotoId && current.shown.detail === shown.detail && current.shown.screenCopy === shown.screenCopy
      ? current : { photoId: shownPhotoId, shown }));
  }, [shownPhotoId]);
  const reportPictureSize = useCallback((size: { width: number; height: number }) => {
    if (!shownPhotoId || !(size.width > 0 && size.height > 0)) return;
    const aspect = size.width / size.height;
    setShownShape((current) => (current?.photoId === shownPhotoId && Math.abs(current.aspect - aspect) < 1e-3 ? current : { photoId: shownPhotoId, aspect }));
  }, [shownPhotoId]);
  // While a slider moves, the mask overlay steps aside for a moment so the edit itself can be seen, then comes back
  // (owner test, 25 Nov). Nothing animates, so reduced motion needs no special case; the label says it in words.
  const OVERLAY_PAUSE_MS = 2500;
  const [overlayPaused, setOverlayPaused] = useState(false);
  // The photo's settings, and each existing mask's own values. Adding or removing a mask is not a slider move.
  const editSignature = photo ? JSON.stringify({ recipe: getActiveGroup(photo).recipe,
    masks: Object.fromEntries(photo.masks.map((layer) => [layer.id, JSON.stringify([layer.edit, layer.feather, layer.geometry, layer.parts])])) }) : '';
  const lastSignature = useRef<{ photoId: string | null; signature: string }>({ photoId: null, signature: '' });
  const pauseTimer = useRef<number | undefined>(undefined);
  useEffect(() => {
    const photoId = photo?.id ?? null;
    const previous = lastSignature.current;
    lastSignature.current = { photoId, signature: editSignature };
    // Only an edit to the same photo pauses; opening another photo or a mask does not.
    if (previous.photoId !== photoId || previous.signature === editSignature || !previous.signature || !maskGuideId || !overlayChosen) return;
    const before = JSON.parse(previous.signature) as { recipe: unknown; masks: Record<string, string> };
    const now = JSON.parse(editSignature) as { recipe: unknown; masks: Record<string, string> };
    const moved = JSON.stringify(before.recipe) !== JSON.stringify(now.recipe) ||
      Object.keys(now.masks).some((id) => id in before.masks && before.masks[id] !== now.masks[id]);
    if (!moved) return;
    // Each move restarts the moment; the timer lives outside the effect so nothing else can leave the overlay hidden.
    setOverlayPaused(true);
    window.clearTimeout(pauseTimer.current);
    pauseTimer.current = window.setTimeout(() => setOverlayPaused(false), OVERLAY_PAUSE_MS);
  }, [editSignature, photo?.id, maskGuideId, overlayChosen]);
  useEffect(() => () => window.clearTimeout(pauseTimer.current), []);
  const maskOverlayVisible = overlayChosen && !overlayPaused;

  if (!photo) {
    return (
      <main className="flex flex-1 items-center justify-center bg-[var(--bg-canvas)] text-sm text-[var(--text-muted)]">
        {STRINGS.canvas.selectPhoto}
      </main>
    );
  }

  const group: EditGroup = getActiveGroup(photo);
  // An individual format may have one, two, or three continuous export frames.
  // Keep the canvas' pane count derived from the SAME saved metadata as exportOps.
  const splitCountFor = (sizeId: string): SplitFrameCount => {
    const split = photo.formatSplits?.[sizeId];
    return !features.splitFrames || !split?.enabled ? 1 : split.count ?? 2;
  };
  /** Add one frame (up to five), or remove one; the composition stays one continuous picture. */
  const changeSplitCount = (sizeId: string, count: number) => {
    if (count < 1 || count > MAX_SPLIT_FRAMES) return;
    if (onSetSplitFrameCount) onSetSplitFrameCount(photo.id, sizeId, count as SplitFrameCount);
    else if ((count > 1) !== splitFor(sizeId)) onToggleSplitFrames(photo.id);
  };
  const splitFor = (sizeId: string) => splitCountFor(sizeId) > 1;
  const splitOffsetFor = (sizeId: string) => photo.formatSplits?.[sizeId]?.offset ?? 0;
  const compareMode = compareRequested && !splitFor(activeSizeId);
  const enabledSizes = photo.sizes.filter((s) => s.enabled);
  const activeSize: SizePreset =
    photo.sizes.find((s) => s.id === activeSizeId) ?? enabledSizes[0] ?? photo.sizes[0];
  // The shape of the picture actually on screen (framed and upright), reported by the surface as soon as even its small
  // interim picture loads. Every format view uses it: the picture element is then the whole photo, so moving it shows
  // more photo, never black; and an Original whose file records no size opens at its real shape, not a 1:1 square that
  // corrects itself once the size is measured (owner report, 25 Nov 2026).
  const pictureAspect = shownShape?.photoId === photo.id ? shownShape.aspect
    : photo.pixelSize && photo.pixelSize.width > 0 && photo.pixelSize.height > 0 ? photo.pixelSize.width / photo.pixelSize.height : undefined;
  /** An Original whose size is not known yet takes the picture's shape. */
  const unknownOriginal = (size: SizePreset) => size.id === ORIGINAL_FORMAT_ID && size.ratioLabel === 'Unknown';
  const frameAspectOf = (size: SizePreset) => unknownOriginal(size) && pictureAspect ? pictureAspect : size.width / Math.max(1, size.height);
  /** The whole-picture geometry, when the picture's shape is known. A border set to 'auto' shows the whole picture inside the frame instead. */
  const fitFor = (size: SizePreset): PictureFit | undefined =>
    pictureAspect && (size.crop.borderPlacement ?? 'all') !== 'auto' ? { pictureAspect, frameAspect: frameAspectOf(size) } : undefined;
  // Until the shape is known, an unknown Original is not drawn as a square.
  const shapePending = unknownOriginal(activeSize) && !pictureAspect;
  // Auto's crop suggestion for the active format: only over an untouched single-frame crop, only until dismissed, and
  // never applied by itself. It is worked out here because the frame's shape decides the rectangle.
  const cropKey = `${photo.id}:${activeSize.id}`;
  const frameShape = frameAspectOf(activeSize);
  const cropProposal = pictureAspect && photo.cropSuggestion && !dismissedCropFor.includes(cropKey) && splitCountFor(activeSize.id) === 1
    && isUntouchedCrop(activeSize.crop) && (activeSize.crop.borderPlacement ?? 'all') !== 'auto'
    ? proposeCrop({ box: photo.cropSuggestion.box, imageWidth: pictureAspect * 1000, imageHeight: 1000, aspect: frameShape }) : null;
  const cropPatch = cropProposal && pictureAspect ? cropPatchForRect(cropProposal, pictureAspect, frameShape) : null;
  const shownCropRect = cropProposal && cropPatch ? cropProposal : null;
  const filterCss = buildPreviewFilterCss(group.recipe, hoveredLook);
  const overflowIssues = detectOverlayOverflow(group.overlay, photo, photo.sizes);
  const watermarkPreset =
    watermarkPresets.find((w) => w.id === group.overlay.watermarkPresetId) ?? watermarkPresets[0];
  // 'auto' uses what the engine measured behind the watermark on this photo; until then, light on dark.
  const effectiveContrast =
    group.overlay.watermarkContrast === 'auto' ? photo.watermarkAuto ?? 'light-on-dark' : group.overlay.watermarkContrast;
  const watermarkImage =
    watermarkPreset?.kind === 'image'
      ? effectiveContrast === 'light-on-dark'
        ? watermarkPreset.forDarkUrl ?? watermarkPreset.forLightUrl
        : watermarkPreset.forLightUrl ?? watermarkPreset.forDarkUrl
      : undefined;

  const getFontFamily = (fontId: string) =>
    fonts.find((f) => f.id === fontId)?.family ?? 'var(--font-sans)';

  // One placement for every view and for export (frameGeometry.ts, G02).
  const buildImageStyle = (size: SizePreset): React.CSSProperties => paneImageStyle(size.crop, 0, 1, 0, fitFor(size));

  const MAX_CROP_ZOOM = 8;
  /** How far the picture can be moved under the crop window (in % of the frame) before its edge shows. */
  // A split format's panes show one picture across them all, and its pan is a share of that whole composition (as
  // export moves it). The limits must come from the composition's shape, not one pane's: with one pane's, a picture
  // across two square panes could slide sideways past its edge but not up and down at all.
  const panLimits = (size: SizePreset, zoom: number) =>
    cropPanLimits(pictureAspect ? { width: pictureAspect, height: 1 } : photo.pixelSize, { width: frameAspectOf(size) * splitCountFor(size.id), height: 1 }, zoom);

  const handleFramePointerDown = (
    e: React.PointerEvent<HTMLElement>,
    kind: NonNullable<typeof dragRef.current>['kind'],
    size: SizePreset,
    frameEl?: HTMLElement | null
  ) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);

    const rect = frameEl?.getBoundingClientRect();
    let origA = 0;
    let origB = 0;
    let panes = 1;
    if (kind === 'pan') {
      origA = size.crop.panX;
      origB = size.crop.panY;
      setDraggingType('pan');
      // Dragged on one pane of a split format: the pan is a share of all the panes together.
      panes = frameEl?.closest('[data-testid="split-composition"]') ? splitCountFor(size.id) : 1;
    } else if (kind === 'text') {
      const box = e.currentTarget.getBoundingClientRect();
      origA = rect?.width ? (box.left + box.width / 2 - rect.left) / rect.width * 100 : group.overlay.textX;
      origB = rect?.height ? (box.top + box.height / 2 - rect.top) / rect.height * 100 : group.overlay.textY;
      setDraggingType('text');
    } else if (kind === 'watermark') {
      const box = e.currentTarget.getBoundingClientRect();
      origA = rect?.width ? (box.left + box.width / 2 - rect.left) / rect.width * 100 : group.overlay.watermarkX;
      origB = rect?.height ? (box.top + box.height / 2 - rect.top) / rect.height * 100 : group.overlay.watermarkY;
      setDraggingType('watermark');
    } else if (kind === 'board') {
      origA = size.boardX;
      origB = size.boardY;
      setDraggingType('board');
    } else if (kind.startsWith('scale-')) {
      setDraggingType('crop');
    } else if (kind === 'move-frame') {
      origA = frameOffsets[size.id]?.x ?? 0;
      origB = frameOffsets[size.id]?.y ?? 0;
      setDraggingType('board');
    } else if (kind === 'crop-top') {
      origA = size.crop.insetTop;
      setDraggingType('crop');
    } else if (kind === 'crop-right') {
      origA = size.crop.insetRight;
      setDraggingType('crop');
    } else if (kind === 'crop-bottom') {
      origA = size.crop.insetBottom;
      setDraggingType('crop');
    } else if (kind === 'crop-left') {
      origA = size.crop.insetLeft;
      setDraggingType('crop');
    }

    // Overlay drags and resizes: measure the box now (it does not move while the pointer is down).
    let snap: SnapGeometry | undefined;
    let centre: { x: number; y: number } | undefined;
    let startDistance: number | undefined;
    let origSizes: number[] | undefined;
    let origScale: number | undefined;
    if ((kind === 'text' || kind === 'watermark' || kind === 'resize-text' || kind === 'resize-watermark') && rect) {
      const own = ((e.currentTarget as HTMLElement).closest('[data-overlay]') as HTMLElement | null)?.getBoundingClientRect();
      const ownKind = kind === 'text' || kind === 'resize-text' ? 'text' : 'watermark';
      const peerEl = frameEl?.querySelector(`[data-overlay="${ownKind === 'text' ? 'watermark' : 'text'}"]`) as HTMLElement | null;
      const peerRect = peerEl?.getBoundingClientRect();
      const pct = (value: number, origin: number, span: number) => ((value - origin) / span) * 100;
      if (own) {
        const rowSize = group.overlay.rows[0]?.sizePx ?? 14;
        // A quarter of one text row's height is the space left between overlays, in % of the frame's height and width.
        const rowHeightPercent = (rowSize / 660) * 100 * (rect.width / rect.height) * 1.375;
        snap = {
          box: { w: (own.width / rect.width) * 100, h: (own.height / rect.height) * 100 },
          peer: peerRect ? { left: pct(peerRect.left, rect.left, rect.width), right: pct(peerRect.right, rect.left, rect.width), top: pct(peerRect.top, rect.top, rect.height), bottom: pct(peerRect.bottom, rect.top, rect.height) } : null,
          gap: { x: (rowHeightPercent * 0.25) * (rect.height / rect.width), y: rowHeightPercent * 0.25 },
        };
        centre = { x: own.left + own.width / 2, y: own.top + own.height / 2 };
        startDistance = Math.max(8, Math.hypot(e.clientX - centre.x, e.clientY - centre.y));
      }
      origSizes = group.overlay.rows.map((row) => row.sizePx);
      origScale = group.overlay.watermarkScale;
      setDraggingType(ownKind);
    }

    dragRef.current = {
      kind,
      snap,
      centre,
      startDistance,
      origSizes,
      origScale,
      sizeId: size.id,
      startX: e.clientX,
      startY: e.clientY,
      origA,
      origB,
      panes,
      crop: size.crop,
      rect,
    };
  };

  const handleArtboardPointerDown = (e: React.PointerEvent<HTMLElement>, size: SizePreset) => {
    if (e.button !== 0 || e.shiftKey || e.ctrlKey || e.metaKey) return;
    // On a board, dragging an already-selected tile moves the whole selection together.
    const targets = selectedSizeIds.includes(size.id) ? selectedSizeIds : [size.id];
    if (!selectedSizeIds.includes(size.id)) onSelectSize(size.id);
    handleFramePointerDown(e, 'board', size);
    if (dragRef.current) {
      dragRef.current.boardStarts = targets.flatMap((sizeId) => {
        const current = photo.sizes.find((item) => item.id === sizeId);
        if (!current) return [];
        const pos = boardPlacements[`${photo.id}:${sizeId}`] ?? { x: current.boardX, y: current.boardY };
        return [{ sizeId, ...pos }];
      });
    }
  };

  const handleArtboardClick = (e: React.MouseEvent<HTMLElement>, sizeId: string) => {
    e.stopPropagation();
    if (ignoreBoardClick.current) { ignoreBoardClick.current = false; return; }
    onSelectSize(sizeId, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, available: enabledSizes.map((size) => size.id) });
  };

  const handleGlobalPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag) return;

    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    const width = drag.rect?.width || 460;
    const height = drag.rect?.height || 320;

    if (drag.kind === 'pan') {
      // Move the picture under the crop window: 100% of the frame is 100 units, and it can go as far as the picture reaches.
      const limits = panLimits(photo.sizes.find((size) => size.id === drag.sizeId) ?? activeSize, drag.crop?.zoom ?? 1);
      onUpdateCrop(photo.id, drag.sizeId, {
        // Rounded first, then held to the limit: rounding after the clamp could move the picture past its own edge.
        panX: clamp(Math.round(drag.origA + (dx / (width * (drag.panes ?? 1))) * 100), -limits.x, limits.x),
        panY: clamp(Math.round(drag.origB + (dy / height) * 100), -limits.y, limits.y),
      });
    } else if (drag.kind === 'move-frame') {
      setFrameOffsets((current) => ({ ...current, [drag.sizeId]: { x: drag.origA + dx / canvasZoom, y: drag.origB + dy / canvasZoom } }));
    } else if (drag.kind.startsWith('scale-') && drag.crop) {
      // Aspect-locked crop: pulling the image bounds out zooms in, and pushing inward zooms out.
      // The opposite edge/corner remains the anchor, and zoom never drops below fit.
      const side = drag.kind.slice('scale-'.length) as CropHandleSide;
      // Handles sit on the IMAGE bounds: pulling outward must enlarge the
      // image; the former inward-positive maths inverted every corner/edge.
      const zoom = cropHandleZoom(side, dx, dy, width, height, drag.crop.zoom, MAX_CROP_ZOOM);
      const anchors: Record<string, [number, number]> = { top: [0, 0.5], bottom: [0, -0.5], left: [0.5, 0], right: [-0.5, 0], tl: [0.5, 0.5], tr: [-0.5, 0.5], bl: [0.5, -0.5], br: [-0.5, -0.5] };
      const [ax, ay] = anchors[side] ?? [0, 0];
      const limits = panLimits(photo.sizes.find((size) => size.id === drag.sizeId) ?? activeSize, zoom);
      onUpdateCrop(photo.id, drag.sizeId, {
        zoom: Number(zoom.toFixed(2)),
        panX: Math.round(clamp(drag.crop.panX + (drag.crop.zoom - zoom) * ax * 100, -limits.x, limits.x)),
        panY: Math.round(clamp(drag.crop.panY + (drag.crop.zoom - zoom) * ay * 100, -limits.y, limits.y)),
      });
    } else if (drag.kind === 'board') {
      if (!drag.moved && Math.hypot(dx, dy) < 3) return;
      drag.moved = true;
      const updates = (drag.boardStarts ?? []).map(({ sizeId, x, y }) => ({
        sizeId, x: x + dx / canvasZoom, y: y + dy / canvasZoom,
      }));
      setBoardPlacements((prior) => {
        const next = { ...prior };
        for (const item of updates) next[`${photo.id}:${item.sizeId}`] = { x: item.x, y: item.y };
        return next;
      });
      for (const item of updates) onMoveArtboard(photo.id, item.sizeId, item.x, item.y);
    } else if (drag.kind === 'crop-top') {
      onUpdateCrop(photo.id, drag.sizeId, {
        insetTop: Math.round(clamp(drag.origA + (dy / height) * 100, 0, 30)),
      });
    } else if (drag.kind === 'crop-bottom') {
      onUpdateCrop(photo.id, drag.sizeId, {
        insetBottom: Math.round(clamp(drag.origA - (dy / height) * 100, 0, 30)),
      });
    } else if (drag.kind === 'crop-left') {
      onUpdateCrop(photo.id, drag.sizeId, {
        insetLeft: Math.round(clamp(drag.origA + (dx / width) * 100, 0, 30)),
      });
    } else if (drag.kind === 'crop-right') {
      onUpdateCrop(photo.id, drag.sizeId, {
        insetRight: Math.round(clamp(drag.origA - (dx / width) * 100, 0, 30)),
      });
    } else if (drag.kind === 'text') {
      const rawX = drag.origA + (dx / width) * 100;
      const rawY = drag.origB + (dy / height) * 100;
      const snapped = snapOverlayPosition(
        rawX,
        rawY,
        {
          x: group.overlay.watermarkX,
          y: group.overlay.watermarkY,
          visible: group.overlay.watermarkEnabled,
        },
        group.overlay.snapEnabled,
        undefined,
        drag.snap
      );
      setActiveGuides(snapped.guides);
      // Dragging an anchored box frees it: from now on it stays where it is dropped (still inside the margins).
      onUpdateOverlay(photo.id, { textX: snapped.x, textY: snapped.y, textPlacement: 'free' });
    } else if (drag.kind === 'watermark') {
      const rawX = drag.origA + (dx / width) * 100;
      const rawY = drag.origB + (dy / height) * 100;
      const snapped = snapOverlayPosition(
        rawX,
        rawY,
        {
          x: group.overlay.textX,
          y: group.overlay.textY,
          visible: group.overlay.textEnabled,
        },
        group.overlay.snapEnabled,
        undefined,
        drag.snap
      );
      setActiveGuides(snapped.guides);
      onUpdateOverlay(photo.id, { watermarkX: snapped.x, watermarkY: snapped.y, watermarkPlacement: 'free' });
    } else if ((drag.kind === 'resize-text' || drag.kind === 'resize-watermark') && drag.centre && drag.startDistance) {
      // Corner handles scale the overlay in proportion: how far the pointer is from the box centre, against where it began.
      const ratio = Math.hypot(e.clientX - drag.centre.x, e.clientY - drag.centre.y) / drag.startDistance;
      if (drag.kind === 'resize-text' && drag.origSizes) {
        // The text never grows past the frame: each row stops at the size its words still fit.
        onUpdateOverlay(photo.id, { rows: group.overlay.rows.map((row, index) => ({ ...row, sizePx: Math.round(clamp((drag.origSizes![index] ?? row.sizePx) * ratio, 8, maxRowSizePx(row, photo, group.overlay))) })) });
      } else if (drag.kind === 'resize-watermark' && drag.origScale) {
        onUpdateOverlay(photo.id, { watermarkScale: Math.round(clamp(drag.origScale * ratio, 40, 160)) });
      }
    }
  };

  /** Press and hold one finger on the photo (still, about half a second) to see the original; let go to see the edit again. */
  const endHold = () => {
    if (holdRef.current.timer !== null) window.clearTimeout(holdRef.current.timer);
    holdRef.current = { timer: null, x: 0, y: 0, active: false };
    setHoldingOriginal(false);
  };

  /** The single photo frame. A pinch can start with a finger in the margin round it, so crop maths always measure the
   * frame itself rather than whichever element received the touch. */
  const frameElement = (fallback: HTMLElement) =>
    (stageRef.current?.querySelector('[data-testid="canvas-frame"]') as HTMLElement | null) ?? fallback;

  /** `fromMargin`: the finger landed in the empty stage round the photo, not on it. It still pinches, pans and swipes the
   * view, but it never starts positioning the picture in Crop mode. */
  const handleTouchDown = (e: React.PointerEvent<HTMLElement>, fromMargin = false) => {
    if (e.pointerType !== 'touch' || activeSize.kind !== 'photo' || compareMode) return false;
    e.stopPropagation();
    if (touchIsLikelyPalm(penContact.current, e.timeStamp)) return true; // the hand holding the pen: swallow it
    e.currentTarget.setPointerCapture(e.pointerId);
    touchPoints.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touchPoints.current.size === 2) {
      const [a, b] = [...touchPoints.current.values()];
      const centreX = (a.x + b.x) / 2, centreY = (a.y + b.y) / 2;
      const editingCrop = revealSizeId === activeSize.id;
      touchGesture.current = {
        distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
        zoom: editingCrop ? activeSize.crop.zoom : zoomRef.current,
        panX: activeSize.crop.panX, panY: activeSize.crop.panY,
        centreX, centreY, lastCentreX: centreX, lastCentreY: centreY,
      };
      dragRef.current = null;
      touchPan.current = null;
      endHold();
      if (swipeRef.current) swipeRef.current.pinched = true;
    } else if (touchPoints.current.size === 1) {
      // A touch outside explicit Crop mode is navigation ONLY: never write into the export recipe.
      if (revealSizeId === activeSize.id && !fromMargin) handleFramePointerDown(e, 'pan', activeSize, frameElement(e.currentTarget));
      touchPan.current = { x: e.clientX, y: e.clientY };
      // Timed by the touch events themselves (when the finger moved), not by when a busy page handled them, so a quick
      // flick made while the next photo is still being drawn is not mistaken for a slow drag.
      swipeRef.current = { x: e.clientX, y: e.clientY, t: e.timeStamp, pinched: false };
      endHold();
      holdRef.current.x = e.clientX; holdRef.current.y = e.clientY;
      if (readGesture('canvas.longPress') === 'off') return true;
      holdRef.current.timer = window.setTimeout(() => {
        holdRef.current.timer = null;
        if (touchPoints.current.size !== 1) return;
        holdRef.current.active = true;
        dragRef.current = null; setDraggingType('none'); // the hold is not a pan
        setHoldingOriginal(true);
        try { navigator.vibrate?.(10); } catch { /* haptics are optional */ }
      }, 450);
    }
    return true;
  };
  const handleTouchMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!touchPoints.current.has(e.pointerId)) return false;
    if (holdRef.current.active) return true; // holding to look at the original: do not move the picture
    if (holdRef.current.timer !== null && Math.hypot(e.clientX - holdRef.current.x, e.clientY - holdRef.current.y) > 8) {
      window.clearTimeout(holdRef.current.timer); holdRef.current.timer = null;
    }
    touchPoints.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touchPoints.current.size === 2 && touchGesture.current) {
      const [a, b] = [...touchPoints.current.values()];
      const start = touchGesture.current;
      const centreX = (a.x + b.x) / 2;
      const centreY = (a.y + b.y) / 2;
      if (revealSizeId === activeSize.id) {
        // Only explicit Crop mode is permitted to change the saved image transformation.
        const zoom = clamp(start.zoom * Math.hypot(a.x - b.x, a.y - b.y) / start.distance, 1, MAX_CROP_ZOOM);
        const rect = frameElement(e.currentTarget).getBoundingClientRect();
        const focalX = (start.centreX - rect.left) / Math.max(1, rect.width) - 0.5;
        const focalY = (start.centreY - rect.top) / Math.max(1, rect.height) - 0.5;
        const limits = panLimits(activeSize, zoom);
        onUpdateCrop(photo.id, activeSize.id, {
          zoom: Number(zoom.toFixed(3)),
          panX: clamp(start.panX + (centreX - start.centreX) / Math.max(1, rect.width) * 100 + (start.zoom - zoom) * focalX * 100, -limits.x, limits.x),
          panY: clamp(start.panY + (centreY - start.centreY) / Math.max(1, rect.height) * 100 + (start.zoom - zoom) * focalY * 100, -limits.y, limits.y),
        });
      } else {
        // Pinch-to-view with a stable focal point. Move the scrollable *viewport* rather
        // than the photo, so the fitted crop/export stay byte-for-byte unchanged.
        const stage = stageRef.current;
        if (stage) {
          const next = clamp(start.zoom * Math.hypot(a.x - b.x, a.y - b.y) / start.distance, 0.25, maxZoomRef.current);
          stage.scrollLeft -= centreX - start.lastCentreX;
          stage.scrollTop -= centreY - start.lastCentreY;
          start.lastCentreX = centreX;
          start.lastCentreY = centreY;
          if (Math.abs(next - zoomRef.current) > 0.002) {
            // The same anchoring as a touchpad pinch: the picture point between the fingers stays between them,
            // measured from the real layout (the stage's padding and Fit margins included).
            pendingZoom.current = { zoom: next, at: performance.now() };
            const held = next < zoomRef.current ? holdTowardsFit(next) || holdPointAt(centreX, centreY, next) : holdPointAt(centreX, centreY, next);
            if (!held) {
              const rect = stage.getBoundingClientRect();
              zoomAnchor.current = {
                x: centreX - rect.left, y: centreY - rect.top,
                left: stage.scrollLeft, top: stage.scrollTop, zoom: zoomRef.current,
              };
            }
            zoomRef.current = next;
            setZoomRef.current(next);
          }
        }
      }
    } else if (touchPoints.current.size === 1) {
      if (revealSizeId === activeSize.id) {
        handleGlobalPointerMove(e);
      } else {
        const previous = touchPan.current;
        const stage = stageRef.current;
        if (previous && stage && zoomRef.current > 1.01) {
          stage.scrollLeft -= e.clientX - previous.x;
          stage.scrollTop -= e.clientY - previous.y;
        }
        touchPan.current = { x: e.clientX, y: e.clientY };
      }
    }
    return true;
  };
  const handleTouchEnd = (e: React.PointerEvent<HTMLElement>) => {
    if (!touchPoints.current.delete(e.pointerId)) return false;
    const heldOriginal = holdRef.current.active;
    endHold();
    // A clean one-finger flick on an unzoomed photo steps through photos (left/right) or formats (up/down). A pinch, a hold,
    // crop positioning or a zoomed picture (where a drag moves the picture) never counts.
    const swipe = swipeRef.current;
    if (touchPoints.current.size === 0) {
      swipeRef.current = null;
      if (swipe && !swipe.pinched && !heldOriginal && (e.currentTarget as HTMLElement).dataset.testid === 'canvas-frame') {
        if (doubleTap.current.lift({ x: swipe.x, y: swipe.y, t: swipe.t }, { x: e.clientX, y: e.clientY, t: e.timeStamp })) {
          lastTouchDoubleTap.current = e.timeStamp;
          onTouchDoubleTap(e.clientX, e.clientY);
        }
      } else doubleTap.current.reset();
      if (swipe && !swipe.pinched && !heldOriginal && revealSizeId !== activeSize.id && zoomRef.current <= 1.01) {
        const intent = swipeIntent(e.clientX - swipe.x, e.clientY - swipe.y, e.timeStamp - swipe.t);
        // One clean tap gives the photo the whole screen, or brings the bars back. Tools that use a tap on the picture
        // (tap to select, heal, the neutral picker) keep it; so does anything the tap landed on that is a control.
        const onControl = e.target instanceof Element && e.target.closest('button, a, input, select, textarea, [role="button"], [role="slider"]');
        if (tapTogglesCanvasOnly && !onControl && !neutralPick && !heal?.placing && !brush && tapSession?.photoId !== photo.id
          && isTap(e.clientX - swipe.x, e.clientY - swipe.y, e.timeStamp - swipe.t)) {
          if (tapToggleTimer.current !== null) {
            window.clearTimeout(tapToggleTimer.current); tapToggleTimer.current = null; // second tap: a double tap, not ours
          } else {
            tapToggleTimer.current = window.setTimeout(() => { tapToggleTimer.current = null; toggleCanvasOnlyRef.current?.(); }, DOUBLE_TAP_GAP_MS + 20);
          }
        }
        if (intent === 'next-photo') { if (swipeBetweenPhotos) onStepPhoto?.(1); }
        else if (intent === 'previous-photo') { if (swipeBetweenPhotos) onStepPhoto?.(-1); }
        else if (intent === 'next-format' || intent === 'previous-format') {
          const next = stepFrom(photo.sizes.filter((size) => size.kind === 'photo' && size.enabled), activeSize.id, intent === 'next-format' ? 1 : -1);
          if (next) onSelectSize(next.id);
        }
      }
    }
    touchGesture.current = null;
    handleGlobalPointerUp();
    if (touchPoints.current.size === 1) {
      const [, point] = [...touchPoints.current.entries()][0];
      touchPan.current = { x: point.x, y: point.y };
      if (revealSizeId === activeSize.id) {
        dragRef.current = {
          kind: 'pan', sizeId: activeSize.id, startX: point.x, startY: point.y,
          origA: activeSize.crop.panX, origB: activeSize.crop.panY, crop: activeSize.crop,
          rect: frameElement(e.currentTarget).getBoundingClientRect(),
        };
      }
    } else {
      touchPan.current = null;
    }
    return true;
  };
  /** A cancelled touch (the browser interrupted it - an edge gesture, an alert, losing focus) is not a finger lift:
   * treating it like `handleTouchEnd` would start a fresh one-finger pan from whichever touch happens to remain
   * tracked, continuing a gesture the person never intended to continue. Clear everything instead. */
  const handleTouchCancel = (e: React.PointerEvent<HTMLElement>) => {
    if (!touchPoints.current.has(e.pointerId)) return false;
    endHold();
    doubleTap.current.reset();
    swipeRef.current = null;
    touchPoints.current.clear();
    touchGesture.current = null;
    touchPan.current = null;
    dragRef.current = null;
    setDraggingType('none');
    setActiveGuides([]);
    return true;
  };

  const handleGlobalPointerUp = () => {
    if (!dragRef.current) return;
    if (dragRef.current.kind === 'board' && dragRef.current.moved) {
      ignoreBoardClick.current = true;
      // The click generated by this same pointer-up may still fire. Do not suppress
      // a later, intentional click after the drag has finished.
      window.setTimeout(() => { ignoreBoardClick.current = false; }, 0);
    }
    dragRef.current = null;
    setDraggingType('none');
    setActiveGuides([]);
  };

  // The empty stage round the photo. On touch it takes the same pinch, pan and swipe as the photo, so a pinch that starts
  // in the margin zooms the photo instead of the page. With a mouse or pen, dragging it moves round a zoomed-in photo,
  // as one finger does on a tablet. Controls, overlays, the photo frame and the All formats cards keep their own gestures.
  const stageGestures = canvasLayoutMode === 'single' && activeSize.kind === 'photo' && !compareMode && !splitFor(activeSize.id);
  const isStageMargin = (e: React.PointerEvent<HTMLElement>) => {
    const target = e.target as Element | null;
    if (!target || target === e.currentTarget) return true;
    if (!target.closest('[data-stage-margin]')) return false;
    return !target.closest('button, a, input, select, textarea, [role="slider"], [data-overlay], [data-testid="canvas-frame"]');
  };
  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!stageGestures || !isStageMargin(e)) return;
    if (e.pointerType === 'touch') { handleTouchDown(e, true); return; }
    const stage = e.currentTarget;
    if (e.button !== 0 || (stage.scrollWidth <= stage.clientWidth + 1 && stage.scrollHeight <= stage.clientHeight + 1)) return;
    e.preventDefault();
    stage.setPointerCapture(e.pointerId);
    marginPan.current = { id: e.pointerId, x: e.clientX, y: e.clientY, left: stage.scrollLeft, top: stage.scrollTop };
    setMarginPanning(true);
  };
  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') {
      if (touchPoints.current.has(e.pointerId)) { e.stopPropagation(); handleTouchMove(e); }
      return;
    }
    const pan = marginPan.current;
    if (!pan || pan.id !== e.pointerId) return;
    e.stopPropagation();
    e.currentTarget.scrollLeft = pan.left - (e.clientX - pan.x);
    e.currentTarget.scrollTop = pan.top - (e.clientY - pan.y);
  };
  const handleStagePointerEnd = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    if (e.pointerType === 'touch') {
      if (touchPoints.current.has(e.pointerId)) { e.stopPropagation(); if (cancelled) handleTouchCancel(e); else handleTouchEnd(e); }
      return;
    }
    if (marginPan.current?.id !== e.pointerId) return;
    e.stopPropagation();
    marginPan.current = null;
    setMarginPanning(false);
  };

  const handleVideoPinDrop = (e: React.MouseEvent<HTMLDivElement>) => {
    if (activeSize.kind !== 'video' || !features.zoomVideo) return;
    // While cropping, a click or the end of a drag positions the picture; it never moves the zoom target.
    if (revealSizeId === activeSize.id) return;
    if (draggingType !== 'none') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.round(clamp(((e.clientX - rect.left) / rect.width) * 100, 8, 92));
    const y = Math.round(clamp(((e.clientY - rect.top) / rect.height) * 100, 8, 92));
    onUpdateVideoZoom(photo.id, { enabled: true, focalX: x, focalY: y });
  };

  // Overlay sizes are a share of the frame's width, so they look the same in every format and at every zoom, in the
  // working area, on the All formats board, and in the export. The number the person sets (the size slider) is the size in
  // pixels on a frame 660 wide (the single view of a landscape photo), turned into container-query width units.
  const REFERENCE_FRAME_WIDTH = 660;
  const cqw = (px: number) => `${(px / REFERENCE_FRAME_WIDTH) * 100}cqw`;

  const renderOverlaysInsideFrame = (size: SizePreset, interactive: boolean) => {
    const overlay = group.overlay;
    return (
      <div className="pointer-events-none absolute inset-0 z-20" style={{ containerType: 'size' }} data-testid="overlay-layer">
        {/* Magnetic snap guide lines while dragging text or watermark */}
        {interactive &&
          activeGuides.map((guide, idx) =>
            guide.axis === 'x' ? (
              <div
                key={`gx-${idx}`}
                className="pointer-events-none absolute inset-y-0 z-30 border-l border-dashed border-[var(--brand-accent)]"
                style={{ left: `${guide.percent}%` }}
              >
                <span className="absolute top-2 left-1.5 rounded bg-[var(--brand-accent)] px-1.5 py-0.5 text-[0.5625rem] font-semibold text-[var(--text-on-accent)] whitespace-nowrap">
                  {guide.label}
                </span>
              </div>
            ) : (
              <div
                key={`gy-${idx}`}
                className="pointer-events-none absolute inset-x-0 z-30 border-t border-dashed border-[var(--brand-accent)]"
                style={{ top: `${guide.percent}%` }}
              >
                <span className="absolute right-2 -top-5 rounded bg-[var(--brand-accent)] px-1.5 py-0.5 text-[0.5625rem] font-semibold text-[var(--text-on-accent)] whitespace-nowrap">
                  {guide.label}
                </span>
              </div>
            )
          )}

        {(() => {
          // Text and watermark are laid out by the rule in overlayLayout.ts, the same one the export uses. An anchored box
          // sits at the edge margin of its place; two boxes at the same place stack (watermark above the text).
          const showText = overlay.textEnabled && features.overlayText && overlay.rows.some((row) => !!formatOverlayRowText(row, photo, overlay));
          const showMark = overlay.watermarkEnabled && features.watermarkCustom && !!watermarkPreset;
          const cover = overlay.textLayoutMode === 'cover-full';
          const layer = (target: EventTarget) => (target as HTMLElement).closest('[data-testid="overlay-layer"]') as HTMLElement | null;
          const resizeHandles = (which: 'resize-text' | 'resize-watermark', label: string) => interactive && (
            <>
              {(['top-0 left-0 -translate-x-1/2 -translate-y-1/2 cursor-nwse-resize', 'top-0 right-0 translate-x-1/2 -translate-y-1/2 cursor-nesw-resize', 'bottom-0 left-0 -translate-x-1/2 translate-y-1/2 cursor-nesw-resize', 'bottom-0 right-0 translate-x-1/2 translate-y-1/2 cursor-nwse-resize'] as const).map((place) => (
                <button
                  key={place}
                  type="button"
                  aria-label={label}
                  onPointerDown={(e) => handleFramePointerDown(e, which, size, layer(e.currentTarget))}
                  className={`pointer-events-auto absolute z-30 h-2.5 w-2.5 rounded-sm border border-white bg-[var(--brand-accent)] opacity-0 shadow hover:opacity-100 group-hover/overlay:opacity-100 focus-visible:opacity-100 ${place}`}
                />
              ))}
            </>
          );
          const textColour = overlay.textColour === 'light' ? '#F8F6F2' : '#14171F';
          const textNode = (extra: React.CSSProperties) => (
            <div
              onPointerDown={interactive && !cover ? (e) => handleFramePointerDown(e, 'text', size, layer(e.currentTarget)) : undefined}
              data-overlay="text"
              data-artwork
              title={interactive && !cover ? STRINGS.overlayKit.dragText : undefined}
              className={`group/overlay relative z-20 shrink-0 select-none rounded-[var(--radius-sm)] ${interactive && !cover ? 'pointer-events-auto cursor-move ring-1 ring-transparent hover:ring-[var(--brand-accent)]' : 'pointer-events-none'}`}
              style={{
                padding: `${cqw(8)} ${cqw(12)}`,
                textAlign: overlay.textAlign,
                backgroundColor: overlay.textScrim ? (overlay.textColour === 'light' ? 'rgba(10, 12, 16, 0.62)' : 'rgba(246, 244, 238, 0.72)') : 'transparent',
                color: textColour,
                ...extra,
              }}
            >
              {resizeHandles('resize-text', STRINGS.canvas.resizeText)}
              {overlay.rows.map((row) => {
                // A row with nothing to say takes no room, here or in the export.
                const words = formatOverlayRowText(row, photo, overlay);
                return words ? (
                  <p key={row.id} className="leading-snug whitespace-nowrap" style={{ fontFamily: getFontFamily(row.fontId), fontSize: cqw(row.sizePx), fontWeight: row.weight, letterSpacing: cqw(row.letterSpacing) }}>
                    {words}
                  </p>
                ) : null;
              })}
            </div>
          );
          const s = overlay.watermarkScale / 100;
          const markAlign = overlay.watermarkPlacement === 'anchor' ? alignForAnchor(overlay.watermarkPosition) : 'center';
          const markNode = (extra: React.CSSProperties) => watermarkPreset && (
            <div
              onPointerDown={interactive ? (e) => handleFramePointerDown(e, 'watermark', size, layer(e.currentTarget)) : undefined}
              data-overlay="watermark"
              data-artwork
              title={interactive ? STRINGS.overlayKit.dragWatermark : undefined}
              className={`group/overlay relative z-20 shrink-0 select-none rounded ${interactive ? 'pointer-events-auto cursor-move ring-1 ring-transparent hover:ring-[var(--brand-accent)]' : 'pointer-events-none'}`}
              style={{
                padding: `${cqw(4 * s)} ${cqw(10 * s)}`,
                textAlign: markAlign,
                opacity: overlay.watermarkOpacity / 100,
                color: effectiveContrast === 'light-on-dark' ? '#F8F6F2' : '#14171F',
                backgroundColor: watermarkImage ? 'transparent' : effectiveContrast === 'light-on-dark' ? 'rgba(9, 11, 15, 0.36)' : 'rgba(248, 246, 242, 0.54)',
                ...extra,
              }}
            >
              {resizeHandles('resize-watermark', STRINGS.canvas.resizeWatermark)}
              {watermarkImage ? (
                <img src={watermarkImage} alt={watermarkPreset.label} draggable={false} className="block w-auto object-contain" style={{ height: cqw(36 * s), maxWidth: cqw(180 * s) }} />
              ) : (
                <p className="font-bold whitespace-nowrap" style={{ fontSize: cqw(11 * s), lineHeight: 1.5, letterSpacing: '0.14em' }}>{watermarkPreset.text}</p>
              )}
              {!watermarkImage && watermarkPreset.subtext && (
                <p className="opacity-80 whitespace-nowrap" style={{ fontSize: cqw(9 * s), lineHeight: 1.5, letterSpacing: '0.18em' }}>{watermarkPreset.subtext}</p>
              )}
            </div>
          );
          const margin = cqw((overlay.edgeMargin / 100) * REFERENCE_FRAME_WIDTH);
          const anchored = (anchor: OverlaySettings['textPosition'], children: React.ReactNode, key: string) => (
            <div key={key} className="pointer-events-none absolute inset-0 flex flex-col" style={{ ...anchorFlexStyle(anchor, margin), gap: cqw(STACK_GAP_PX) }}>{children}</div>
          );
          const free = (x: number, y: number) => ({ position: 'absolute' as const, left: `${x}%`, top: `${y}%`, transform: freeTransform(x, y, overlay.edgeMargin) });
          const parts: React.ReactNode[] = [];
          if (showText && cover) {
            parts.push(
              <div key="cover" data-overlay="text" data-artwork className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center text-center" style={{ padding: cqw(24), backgroundColor: overlay.textScrim ? (overlay.textColour === 'light' ? 'rgba(10, 12, 16, 0.48)' : 'rgba(246, 244, 238, 0.56)') : 'transparent', color: textColour }}>
                {overlay.rows.map((row) => { const words = formatOverlayRowText(row, photo, overlay); return words ? <p key={row.id} className="leading-snug whitespace-nowrap" style={{ fontFamily: getFontFamily(row.fontId), fontSize: cqw(row.sizePx), fontWeight: row.weight, letterSpacing: cqw(row.letterSpacing) }}>{words}</p> : null; })}
              </div>
            );
          }
          if (showText && !cover && showMark && stacked(overlay, true)) {
            parts.push(anchored(overlay.textPosition, <>{markNode({})}{textNode({})}</>, 'stack'));
            return parts;
          }
          if (showText && !cover) parts.push(overlay.textPlacement === 'anchor' ? anchored(overlay.textPosition, textNode({}), 'text') : <React.Fragment key="text">{textNode(free(overlay.textX, overlay.textY))}</React.Fragment>);
          if (showMark) parts.push(overlay.watermarkPlacement === 'anchor' ? anchored(overlay.watermarkPosition, markNode({}), 'mark') : <React.Fragment key="mark">{markNode(free(overlay.watermarkX, overlay.watermarkY))}</React.Fragment>);
          return parts;
        })()}
      </div>
    );
  };

  /** The photo as pixels: the engine's renderer when there is one, otherwise a plain image with the CSS approximation. */
  // The selected mask (its layer is open in the Masks panel). Oval and gradient masks also get an outline with handles.
  const selectedMask = maskGuideId ? photo.masks.find((layer) => layer.id === maskGuideId && layer.visible) : undefined;
  const selectedShape = selectedMask?.geometry ? { ...selectedMask, geometry: selectedMask.geometry } : undefined;
  const tapping = tapSession?.photoId === photo.id && onTapSelect ? tapSession : undefined;
  const healing = heal && (heal.placing || heal.spots.length || heal.candidates?.length) ? heal : undefined;
  const painting = brush && selectedMask && !tapping && !healing?.placing ? brush : undefined;
  const renderMaskOutline = (selectedShape && onSetMaskGeometry) || tapping || healing || painting || place
    ? (picture: { width: number; height: number }) => (
      <>
        {place && !tapping && <PlaceLayer picture={picture} {...place} />}
        {healing && !tapping && <HealLayer picture={picture} {...healing} />}
        {painting && selectedMask && <BrushLayer key={selectedMask.id} picture={picture} {...painting} />}
        {selectedShape && onSetMaskGeometry && !tapping && !healing?.placing && !place && (
          <MaskOutlineLayer picture={picture} name={selectedShape.name} geometry={selectedShape.geometry} feather={selectedShape.feather}
            onChange={(field, value) => onSetMaskGeometry(photo.id, selectedShape.id, field, value)} />
        )}
        {tapping && <TapSelectLayer picture={picture} session={tapping} onTap={(tap) => onTapSelect!(photo.id, tap)} />}
      </>
    ) : undefined;
  // The eyedropper is drawn in the displayed picture's own pixels (like the mask outline), so crop, rotation, flips and
  // zoom are already undone by the browser when it maps the click back. It takes the place of the outline while active.
  const renderPickLayer = neutralPick
    ? (picture: { width: number; height: number }) => (
      <rect data-testid="wb-pick-layer" x={0} y={0} width={picture.width} height={picture.height} fill="transparent"
        style={{ pointerEvents: 'all', cursor: 'crosshair' }}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          const svg = (event.currentTarget as SVGRectElement).ownerSVGElement;
          const ctm = svg?.getScreenCTM();
          if (!svg || !ctm) return;
          const point = svg.createSVGPoint();
          point.x = event.clientX; point.y = event.clientY;
          const local = point.matrixTransform(ctm.inverse());
          const x = local.x / picture.width, y = local.y / picture.height;
          if (x >= 0 && x <= 1 && y >= 0 && y <= 1) neutralPick.onPick({ x, y });
        }} />
    ) : undefined;
  // The camera's AF box is in the shown picture's fractions, so like the mask outline it follows crop, rotation and zoom.
  const cameraFocusArea = showCameraFocus ? photo.cameraFocus?.area : undefined;
  const shownColourAreas = colourAreas?.length ? colourAreas : undefined;
  // On-image advice: read-only, never while comparing or holding the original. The marks are drawn in the shown picture's
  // own pixels (the same SVG and transform as the mask outline), so they follow crop, turn, zoom and format. The clip
  // percentage is for the whole framed picture, not only the part a cropped format shows. The eye and subject rings are
  // found on the whole preview, so they are left out while a crop, turn, straighten or size is set (adviceFocus.ts).
  const { shown: adviceOn, drawn: adviceShowing } = adviceGate({
    flag: features.onImageAdvice === true, choice: adviceChoice, mode: assistMode, hasAdvice: !!advice,
    comparing: compareMode || holdingOriginal, singleLayout: canvasLayoutMode === 'single',
  });
  const adviceFound = zoomFocus && zoomFocus.photoId === photo.id ? sharedZoomFocus(zoomFocus)?.focus ?? null : null;
  const renderCanvasMarks = (picture: { width: number; height: number }) => {
    const marks = (renderPickLayer ?? renderMaskOutline)?.(picture);
    const adviceMarks = adviceShowing && advice && activeSize.kind === 'photo'
      ? <AdviceLayer picture={picture} advice={advice}
        focus={(() => { const focus = adviceFocus(photo.cameraFocus?.area, picture, adviceFound, advice.framingWhole !== false); return focus?.kind === 'camera' && cameraFocusArea ? null : focus; })()} />
      : null;
    if (!cameraFocusArea && !shownColourAreas && !shownCropRect && !adviceMarks) return marks;
    return <>{adviceMarks}{marks}{shownCropRect && !renderPickLayer && <CropSuggestionLayer picture={picture} rect={shownCropRect} />}{cameraFocusArea && <CameraFocusBox picture={picture} area={cameraFocusArea} />}
      {shownColourAreas && <ColourAreaMarks picture={picture} areas={shownColourAreas} />}</>;
  };
  const hasCanvasMarks = !!(renderPickLayer ?? renderMaskOutline) || !!cameraFocusArea || !!shownColourAreas || !!shownCropRect || (adviceShowing && activeSize.kind === 'photo');
  const renderSurface = (variant: 'edited' | 'original', alt: string, style: React.CSSProperties, filter: string) =>
    PhotoSurface ? (
      <PhotoSurface photoId={photo.id} variant={variant}
        maskGuideId={variant === 'edited' && alt && !compareMode && maskOverlayVisible ? maskGuideId : undefined} maskGuideStyle={maskOverlayStyle} guideZoom={canvasZoom}
        maskOutline={variant === 'edited' && alt && !compareMode && hasCanvasMarks ? renderCanvasMarks : undefined}
        lookPreview={variant === 'edited' ? hoveredLook?.recipeDelta : undefined} alt={alt} className="h-full w-full" style={style}
        onPictureSize={reportPictureSize} onBusyChange={alt ? setPictureBusy : undefined} onDetailLoading={alt ? setDetailLoading : undefined}
        onShownPicture={alt && variant === 'edited' ? reportShownPicture : undefined} />
    ) : (
      <img src={photo.previewUrl} alt={alt} referrerPolicy="no-referrer" draggable={false}
        className="h-full w-full object-cover" style={{ ...style, filter }} />
    );

  /** Names the selected mask and toggles its overlay, in the status line under the canvas (Dave, 27 Nov: "nothing should
   * cover the image"). The mask's own drawing stays on the picture; only these controls moved off it. */
  const renderMaskLabel = () => selectedMask && PhotoSurface ? (
              <div data-testid="mask-canvas-label" className="flex min-w-0 items-center gap-1.5 font-medium text-[var(--text-primary)]">
                <span role="status" className="truncate">{overlayPaused ? STRINGS.maskCanvas.overlayPaused(selectedMask.name)
                  : !overlayChosen ? STRINGS.maskCanvas.overlayHidden(selectedMask.name)
                  : maskOverlayStyle === 'outline' ? STRINGS.maskCanvas.overlayOutline(selectedMask.name) : STRINGS.maskCanvas.overlayShown(selectedMask.name)}</span>
                {onSetMaskOverlayStyle && overlayChosen && (
                  <button type="button" data-testid="mask-overlay-style"
                    onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onSetMaskOverlayStyle(maskOverlayStyle === 'outline' ? 'fill' : 'outline'); }}
                    className={STATUS_BUTTON}>
                    {maskOverlayStyle === 'outline' ? STRINGS.maskCanvas.styleFill : STRINGS.maskCanvas.styleOutline}
                  </button>
                )}
                {onToggleMaskOverlay && (
                  <button type="button" aria-pressed={overlayChosen} aria-label={STRINGS.maskCanvas.toggleOverlay} title={STRINGS.maskCanvas.toggleOverlay}
                    onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onToggleMaskOverlay(); }}
                    className={`${STATUS_BUTTON} font-mono`}>
                    {maskOverlayKey ?? '◐'}
                  </button>
                )}
              </div>
      ) : null;

  /** One wide picture behind split frames. Through the engine's surface, like the single view, so a RAW keeps showing
   * once its developed picture replaces the embedded preview: a plain <img> of `photo.previewUrl` kept the old blob
   * address after it was released, and every frame showed a broken image (owner report, 24 Nov 2026).
   * `editing` marks the split composition being edited: its panes also show the selected mask's coverage and a hovered
   * look, as the single view does (x-mask-split). The mask outline's handles stay in the single view, so they are never
   * repeated in every pane. */
  const renderStrip = (alt: string, className: string, style: React.CSSProperties, editing = false) =>
    PhotoSurface ? (
      <PhotoSurface photoId={photo.id} variant="edited" alt={alt} className={className} style={style}
        maskGuideId={editing && maskOverlayVisible ? maskGuideId : undefined} maskGuideStyle={maskOverlayStyle}
        lookPreview={editing ? hoveredLook?.recipeDelta : undefined} onPictureSize={reportPictureSize} />
    ) : (
      <img src={photo.previewUrl} alt={alt} referrerPolicy="no-referrer" draggable={false}
        className={className} style={{ ...style, filter: compareMode ? 'none' : filterCss }} />
    );

  /** Border claims space WITHIN the output size, without hiding photo pixels.
   * CSS percentage padding resolves against the frame width on all four sides,
   * matching the export layout's per-width border geometry. */
  /** `pane` is this frame's place in a split format; the edge insets clip in the frame's own coordinates, as export does. */
  const inBorderFrame = (size: SizePreset, content: React.ReactNode, pane: { index: number; count: number } = { index: 0, count: 1 }) => {
    const rawPercent = Math.max(0, Math.min(10, size.crop.borderWidth ?? 0));
    const percent = Math.min(rawPercent, (size.height / Math.max(1, size.width)) * 49);
    const placement = size.crop.borderPlacement ?? 'all';
    const horizontal = placement === 'all' || placement === 'horizontal';
    const vertical = placement === 'all' || placement === 'vertical';
    const padding = placement === 'auto' ? 0 : `${horizontal ? percent : 0}% ${vertical ? percent : 0}%`;
    return (
      <div
        data-testid="image-inside-border"
        className="absolute inset-0 box-border"
        style={{ backgroundColor: percent > 0 || placement === 'auto' ? size.crop.borderColour ?? '#ffffff' : undefined, padding }}
      >
        <div data-testid="image-inset-clip" className={`relative h-full w-full overflow-hidden ${placement === 'auto' ? '[&_img]:object-contain' : ''}`}
          style={{ clipPath: paneInsetClip(size.crop, pane.index, pane.count) }}>{content}</div>
      </div>
    );
  };

  /** The artboard on screen, in pixels, at Fit. */
  const artboardFrame = (size: SizePreset) => {
    const aspect = frameAspectOf(size);
    // The artboard's largest size at Fit follows the screen (owner, 26 Nov): at least the long-standing 660×470 (420 wide
    // for an upright frame), growing to 85% of the stage on larger screens so a big monitor shows a big photo.
    const maxW = Math.max(aspect >= 1 ? 660 : 420, Math.round(stageSize.width * 0.85));
    const maxH = Math.max(470, Math.round(stageSize.height * 0.85));
    const availableWidth = Math.max(80, stageSize.width - 32);
    // 105px keeps room for the size caption above the frame and the hint line below it. A short landscape phone hides
    // both (v2.css), and there that reserve took over half of a ~240px stage, so Fit showed the photo about 80px tall.
    const captionHidden = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      && window.matchMedia(SHORT_LANDSCAPE_QUERY).matches;
    const availableHeight = Math.max(80, stageSize.height - (captionHidden ? 24 : 105));
    const spaceW = Math.min(maxW, Math.round(maxH * aspect), availableWidth, availableHeight * aspect);
    // Fit never enlarges (decision 11.2): it fills the space only up to the photo's own pixels, so a small photo shows
    // at 100% with space round it instead of being blown up. The picture covers the frame, so neither side of the frame
    // may be larger than the picture's own.
    const own = photo.pixelSize && photo.pixelSize.width > 0 && photo.pixelSize.height > 0
      ? Math.floor(Math.min(photo.pixelSize.width, photo.pixelSize.height * aspect)) : Infinity;
    const frameW = Math.max(1, Math.min(spaceW, own));
    return { frameW, frameH: Math.min(Math.round(frameW / aspect), own === Infinity ? Infinity : Math.floor(photo.pixelSize!.height)) };
  };
  // Screen pixels the frame uses for one picture pixel at Fit (the picture covers the frame). Null when the size is unknown.
  const fitScale = (() => {
    if (!photo.pixelSize) return null;
    const { frameW, frameH } = artboardFrame(activeSize);
    // Inside the frame's 1 px border: the picture fills the inside, and at 100% that border would otherwise be counted as
    // picture and leave the photo about 20 px short of its true size.
    return Math.max((frameW - 2 * FRAME_BORDER) / photo.pixelSize.width, (frameH - 2 * FRAME_BORDER) / photo.pixelSize.height);
  })();
  const maxZoom = maxCanvasZoom(fitScale);
  maxZoomRef.current = maxZoom;
  // Match the export's source cap and device-bounded upscale admission.
  const pixelLimit = maxCanvasPixels(typeof navigator === 'undefined' ? { userAgent: '' } : navigator);
  // Original follows the Output scale (2× doubles it), as its export does; a fixed-size format keeps its size and the
  // scale only lets the picture fill it.
  const chosenScale = activeSize.kind === 'photo' ? group.recipe.upscaleFactor : 1;
  const requestedSize = activeSize.id === ORIGINAL_FORMAT_ID && (chosenScale === 2 || chosenScale === 4)
    ? { ...activeSize, width: activeSize.width * chosenScale, height: activeSize.height * chosenScale } : activeSize;
  const output = effectiveUpscaleOutputSize(requestedSize, photo.pixelSize, chosenScale, pixelLimit);
  const actualPercent = fitScale ? Math.round(fitScale * canvasZoom * 100) : Math.round(canvasZoom * 100);
  const pastPreview = Boolean(photo.cloudPreview) && actualPercent > 100;
  const toggleActualSize = () => {
    if (!fitScale) { onSetZoom(1); return; }
    onSetZoom(Math.abs(actualPercent - 100) <= 1 ? 1 : 1 / fitScale);
  };
  /**
   * A zoom with no pointer to hold (the + and − buttons, the keys, the menu). In (Dave, 27 Nov): the eye stays where it
   * is if one was found, else the middle of the subject, else the middle of the picture; if that point is out of view,
   * the middle of the view. Out: steadily back to the Fit position (holdTowardsFit).
   */
  const zoomAroundCentre = (next: number) => {
    const stage = stageRef.current;
    if (stage) {
      const rect = stage.getBoundingClientRect();
      const middle = { x: rect.left + stage.clientWidth / 2, y: rect.top + stage.clientHeight / 2 };
      let held = false;
      if (next < canvasZoom) held = holdTowardsFit(next);
      else if (next > canvasZoom) {
        const frame = stage.querySelector('[data-testid="canvas-frame"]');
        const known = photo && zoomFocus && zoomFocus.photoId === photo.id ? sharedZoomFocus(zoomFocus)?.focus ?? null : null;
        const focus: ZoomFocus = known && known.kind !== 'camera' ? known : { kind: 'centre' };
        const at = frame && activeSize.kind === 'photo' && !compareMode ? focusOnScreen(frame, focus) : null;
        const inView = at && at.clientX >= rect.left && at.clientX <= rect.left + stage.clientWidth && at.clientY >= rect.top && at.clientY <= rect.top + stage.clientHeight;
        held = inView ? holdPointAt(at.clientX, at.clientY, next) : false;
      }
      if (!held && !holdPointAt(middle.x, middle.y, next)) {
        zoomAnchor.current = { x: stage.clientWidth / 2, y: stage.clientHeight / 2, left: stage.scrollLeft, top: stage.scrollTop, zoom: canvasZoom };
      }
    }
    onSetZoom(next);
  };
  /**
   * 100%: one picture pixel per screen pixel, centred on where the camera says it focused, else a clear eye, else the
   * subject, else the middle of the picture. Pressed again at 100%, it goes back to Fit.
   */
  const zoomToActual = (cameraPointOnly = false) => {
    const next = cameraPointOnly ? (fitScale ? 1 / fitScale : null) : keyboardZoomTarget('actual', canvasZoom, fitScale);
    if (next === null) return;
    actualIntent.current = next === 1 || !photo || !fitScale ? null : { photoId: photo.id };
    if (next === 1 || !photo) { zoomAroundCentre(next); return; }
    const stage = stageRef.current;
    const frame = stage?.querySelector('[data-testid="canvas-frame"]');
    const picture = frame ? pictureIn(frame) : null;
    const shown = picture ? (picture instanceof HTMLImageElement ? { width: picture.naturalWidth, height: picture.naturalHeight } : { width: picture.width, height: picture.height }) : null;
    const known = zoomFocus && zoomFocus.photoId === photo.id ? sharedZoomFocus(zoomFocus) : null;
    const cameraPoint = activeSize.kind === 'photo' && !compareMode ? cameraFocusPoint(photo.cameraFocus?.area, shown) : null;
    // Zoom to focus point: the camera's own AF point and nothing else (Dave, 27 Nov).
    if (cameraPointOnly && !cameraPoint) return;
    const focus = cameraPointOnly ? chooseActualFocus(cameraPoint, null, null) : chooseActualFocus(cameraPoint, known?.focus ?? null, known?.subject ?? null);
    const at = frame ? focusOnScreen(frame, focus) : null;
    if (!stage || !at) { zoomAroundCentre(next); return; }
    const frameRect = anchorRect(frame!);
    keepAt.current = {
      fx: (at.clientX - frameRect.left) / frameRect.width, fy: (at.clientY - frameRect.top) / frameRect.height,
      x: stage.clientWidth / 2, y: stage.clientHeight / 2, zoom: next, at: performance.now(),
    };
    setEyeTarget((count) => count + 1);
    if (Math.abs(next - canvasZoom) > 0.0005) onSetZoom(next);
  };
  /**
   * A double-tap (touch). By convention (Apple Photos, Google Photos, Lightroom mobile) it zooms in on the spot tapped to
   * 100%, and again goes back to Fit; in Crop it puts the picture back in the crop window (Lightroom resets the crop the
   * same way). Each is a choice in Settings > Gestures (gestureSettings). Never the only way: Fit, 100%
   * and Crop all have visible buttons and keys.
   */
  const onTouchDoubleTap = (clientX: number, clientY: number) => {
    const cropping = revealSizeId === activeSize.id;
    if (cropping) {
      const inCrop = readGesture('crop.doubleTap');
      if (inCrop === 'resetCrop') onUpdateCrop(photo.id, activeSize.id, { zoom: 1, panX: 0, panY: 0 });
      else if (inCrop === 'exitCrop') setRevealSizeId(null);
      return;
    }
    const action = readGesture('canvas.doubleTap');
    if (action === 'off') return;
    if (action === 'openCrop') { setRevealSizeId(activeSize.id); return; }
    const stage = stageRef.current;
    const frame = stage?.querySelector('[data-testid="canvas-frame"]');
    if (canvasZoom > 1.05 || !stage || !frame || !fitScale) { zoomAroundCentre(canvasZoom > 1.05 ? 1 : Math.min(maxZoom, 2)); return; }
    const next = Math.min(maxZoom, 1 / fitScale);
    if (!(next > canvasZoom)) return;
    const frameRect = anchorRect(frame);
    const stageRect = stage.getBoundingClientRect();
    // Keep the spot under the finger where it is while the picture grows round it.
    keepAt.current = {
      fx: clamp((clientX - frameRect.left) / frameRect.width, 0, 1), fy: clamp((clientY - frameRect.top) / frameRect.height, 0, 1),
      x: clientX - stageRect.left, y: clientY - stageRect.top, zoom: next, at: performance.now(),
    };
    onSetZoom(next);
  };
  zoomKeyRef.current = (action) => {
    if (action === 'actual') { zoomToActual(); return; }
    const next = keyboardZoomTarget(action, canvasZoom, fitScale, maxZoom);
    if (next !== null && Math.abs(next - canvasZoom) > 0.0005) zoomAroundCentre(next);
  };
  const zoomToEye = async () => {
    const stage = stageRef.current;
    const frame = stage?.querySelector('[data-testid="canvas-frame"]');
    if (!stage || !frame || !photo) return;
    const photoId = photo.id;
    const known = zoomFocus && zoomFocus.photoId === photoId ? zoomFocus.focus : null;
    if (!known) setEyeNote({ text: STRINGS.canvas.eyeLooking, busy: true });
    const focus = known ?? await findZoomFocus(photoId);
    if (!focus) { setEyeNote({ text: STRINGS.canvas.eyeUnavailable, busy: false }); return; }
    const liveFrame = stageRef.current?.querySelector('[data-testid="canvas-frame"]');
    const at = liveFrame ? focusOnScreen(liveFrame, focus) : null;
    const frameRect = liveFrame ? anchorRect(liveFrame) : undefined;
    if (!at || !frameRect || !(frameRect.width > 0 && frameRect.height > 0)) {
      setEyeNote({ text: focus.kind === 'eye' ? STRINGS.canvas.eyeUnavailable : STRINGS.canvas.eyeNone, busy: false });
      return;
    }
    const point = { fx: clamp((at.clientX - frameRect.left) / frameRect.width, 0, 1), fy: clamp((at.clientY - frameRect.top) / frameRect.height, 0, 1), x: stage.clientWidth / 2, y: stage.clientHeight / 2 };
    // 100% (one picture pixel per screen pixel) is the honest view for checking detail; at least 2× when the size is unknown.
    const target = focusZoom(focus, {
      current: canvasZoom,
      // Capped by the screen (one photo pixel per device pixel: about 50% on a 2× display), never past 100% of the photo.
      actual: focusZoomCeiling(fitScale, typeof window === 'undefined' ? 1 : window.devicePixelRatio),
      pictureOnScreen: at.picture,
      view: { width: stage.clientWidth, height: stage.clientHeight },
    });
    setEyeNote({ text: focus.kind === 'eye' ? (focus.sure ? STRINGS.canvas.eyeFound : STRINGS.canvas.eyeMaybe) : focus.kind === 'subject' ? STRINGS.canvas.subjectFound : STRINGS.canvas.centreFound, busy: false });
    keepAt.current = { ...point, zoom: target, at: performance.now() };
    setEyeTarget((count) => count + 1);
    if (Math.abs(target - canvasZoom) >= 0.001) onSetZoom(target);
  };

  const renderSingleArtboard = () => {
    const aspect = frameAspectOf(activeSize);
    const { frameW, frameH } = artboardFrame(activeSize);
    const revealing = revealSizeId === activeSize.id;
    // The whole picture, at its real shape and the crop's zoom, for the ghost shown round the crop window while positioning.
    const imageAspect = pictureAspect ?? 3 / 2;
    const ghost = imageAspect > frameW / frameH
      ? { height: frameH * activeSize.crop.zoom, width: frameH * activeSize.crop.zoom * imageAspect }
      : { width: frameW * activeSize.crop.zoom, height: (frameW * activeSize.crop.zoom) / imageAspect };
    const offset = frameOffsets[activeSize.id];

    // Keep the entire split composition visible while editing its shared crop.
    // Previously entering crop mode dropped back to one frame and hid the other.
    if (splitFor(activeSize.id)) {
      // Each pane retains the selected format's full aspect ratio. Fit all two or
      // three panes plus their gaps into the stage without hiding the last one.
      const sectionCount = splitCountFor(activeSize.id);
      const splitWidthBudget = stageSize.width > 0
        ? Math.max(1, ((stageSize.width - 32) / Math.max(0.01, canvasZoom) - 16 * (sectionCount - 1) - (sectionCount < MAX_SPLIT_FRAMES ? 56 : 0)) / sectionCount)
        : frameW;
      const splitFrameW = Math.min(frameW, splitWidthBudget);
      const splitFrameH = splitFrameW / aspect;
      const paneSelected = (paneIdx: number) => selectedPane?.sizeId === activeSize.id && selectedPane.index === paneIdx;
      const removePane = () => { setSelectedPane(null); changeSplitCount(activeSize.id, sectionCount - 1); };
      const scaleHandle = (id: 'tl' | 'tr' | 'bl' | 'br', place: string) => (
        <button
          key={id}
          type="button"
          aria-label={STRINGS.canvas.splitResizeHandle}
          title={STRINGS.canvas.splitResizeHandle}
          data-testid={`split-scale-${id}`}
          onPointerDown={(e) => handleFramePointerDown(e, `scale-${id}`, activeSize, e.currentTarget.closest('[data-testid="split-composition"]') as HTMLElement)}
          className={`absolute z-30 h-4 w-4 rounded-sm border-2 border-white bg-[var(--bg-scrim)] shadow hover:bg-[var(--brand-accent)] ${place}`}
        />
      );
      return (
        <div
          data-testid="split-composition"
          className="relative m-auto flex items-center gap-4"
          // Outside Crop mode a drag moves the whole split layout on the canvas, as it does a single frame. The shared
          // photograph is positioned only in Crop mode (double-click), so a plain drag never shifts the picture.
          style={{ zoom: canvasZoom, transform: offset ? `translate(${offset.x}px, ${offset.y}px)` : undefined }}
          onClick={(e) => { if (e.target === e.currentTarget) setSelectedPane(null); }}
        >
          {revealing && (<>
            {scaleHandle('tl', '-left-2 top-6 cursor-nwse-resize')}
            {scaleHandle('tr', '-right-2 top-6 cursor-nesw-resize')}
            {scaleHandle('bl', '-left-2 -bottom-2 cursor-nesw-resize')}
            {scaleHandle('br', '-right-2 -bottom-2 cursor-nwse-resize')}
          </>)}
          {Array.from({ length: sectionCount }, (_, paneIdx) => paneIdx).map((paneIdx) => (
            <div key={paneIdx} className="flex flex-col items-center gap-2">
              <span className="flex h-6 items-center gap-1.5 text-[0.6875rem] font-medium text-[var(--text-muted)]">
                {sectionCount === 2 ? (paneIdx === 0 ? STRINGS.canvas.frameLeft : STRINGS.canvas.frameRight) : `Frame ${paneIdx + 1} of ${sectionCount}`} · {activeSize.ratioLabel}
                {paneSelected(paneIdx) && (
                  <button
                    type="button"
                    data-testid="split-frame-remove"
                    onClick={removePane}
                    aria-label={STRINGS.canvas.splitFrameDelete(paneIdx + 1, sectionCount)}
                    title={STRINGS.canvas.splitFrameDelete(paneIdx + 1, sectionCount)}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--semantic-danger)] hover:text-[var(--text-primary)]"
                  >
                    <BrandIcon name="trash" size={12} />
                  </button>
                )}
              </span>
              <div
                role="button"
                tabIndex={0}
                aria-pressed={paneSelected(paneIdx)}
                aria-label={STRINGS.canvas.splitFrameSelect(paneIdx + 1, sectionCount)}
                data-testid={`split-frame-${paneIdx}`}
                onPointerDown={(e) => { paneDown.current = { x: e.clientX, y: e.clientY }; handleFramePointerDown(e, revealing ? 'pan' : 'move-frame', activeSize, e.currentTarget); }}
                onClick={(e) => {
                  const down = paneDown.current;
                  if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return;
                  setSelectedPane(paneSelected(paneIdx) ? null : { sizeId: activeSize.id, index: paneIdx });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedPane({ sizeId: activeSize.id, index: paneIdx }); }
                  else if ((e.key === 'Delete' || e.key === 'Backspace') && paneSelected(paneIdx)) { e.preventDefault(); e.stopPropagation(); removePane(); }
                }}
                onDoubleClick={() => setRevealSizeId((current) => current === activeSize.id ? null : activeSize.id)}
                title={STRINGS.canvas.splitCropTitle}
                className={`relative cursor-grab overflow-hidden rounded-[var(--radius-md)] border bg-[var(--bg-surface)] shadow-[var(--shadow-canvas)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-accent)] active:cursor-grabbing ${revealing ? "border-[var(--semantic-warning)] ring-2 ring-[var(--semantic-warning)]" : paneSelected(paneIdx) ? 'border-[var(--brand-accent)] ring-2 ring-[var(--brand-accent)]' : "border-[var(--border-default)]"}`}
                style={{ width: splitFrameW, height: splitFrameH, touchAction: 'none' }}
              >
                {inBorderFrame(activeSize, renderStrip(
                  `${photo.title} — Frame ${paneIdx + 1}`,
                  'h-full max-w-none object-cover select-none',
                  paneImageStyle(activeSize.crop, paneIdx, sectionCount, splitOffsetFor(activeSize.id), fitFor(activeSize)),
                  true,
                ), { index: paneIdx, count: sectionCount })}
                {paneIdx === sectionCount - 1 && renderOverlaysInsideFrame(activeSize, true)}
              </div>
            </div>
          ))}
          {sectionCount < MAX_SPLIT_FRAMES && (
            <button
              type="button"
              data-testid="split-frame-add"
              onClick={() => changeSplitCount(activeSize.id, sectionCount + 1)}
              title={STRINGS.canvas.splitFrameAddMore(sectionCount + 1)}
              aria-label={STRINGS.canvas.splitFrameAddMore(sectionCount + 1)}
              className="mt-8 flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-secondary)] shadow-md transition-colors hover:border-[var(--brand-accent)] hover:text-[var(--brand-accent)]"
            >
              <BrandIcon name="frame-add" size={18} />
            </button>
          )}
        </div>
      );
    }

    return (
      <div
        data-stage-margin
        className="relative m-auto flex flex-col items-center gap-2"
        style={{ zoom: canvasZoom, transform: offset ? `translate(${offset.x}px, ${offset.y}px)` : undefined }}
      >
        <div className="v2-canvas-meta flex items-center gap-2 text-[0.6875rem] text-[var(--text-muted)]">
          <span className="font-medium text-[var(--text-secondary)]">{activeSize.label}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">
            {output.width}×{output.height} ({activeSize.ratioLabel})
          </span>
          {output.factor > 1 && (
            <span data-testid="output-upscale-factor" title={STRINGS.canvas.outputScaled(output.factor)} className="rounded border border-[var(--brand-accent-border)] bg-[var(--brand-accent-soft)] px-1.5 py-0.5 font-mono tabular-nums text-[var(--brand-accent)]">{output.factor}×</span>
          )}
          {output.factor === 1 && (chosenScale === 2 || chosenScale === 4) && (
            <span data-testid="output-scale-unused" title={STRINGS.canvas.outputScaleUnusedLong(chosenScale)} className="rounded border border-[var(--border-subtle)] px-1.5 py-0.5 text-[0.625rem] text-[var(--text-muted)]">
              {STRINGS.canvas.outputScaleUnused(chosenScale)}
            </span>
          )}
          {output.capped && (
            <span
              role="status"
              data-testid="size-cap-warning"
              title={STRINGS.canvas.sizeCappedLong(output.requestedWidth, output.requestedHeight, output.width, output.height)}
              className="inline-flex items-center gap-1 rounded border border-[var(--semantic-warning)] bg-[var(--semantic-warning-soft)] px-1.5 py-0.5 text-[0.625rem] font-semibold text-[var(--text-primary)]"
            >
              <BrandIcon name="alert" size={11} />
              {STRINGS.canvas.sizeCapped(output.requestedWidth, output.requestedHeight)}
            </span>
          )}
          {/* Beside the picture, on the line above it (never over it); one line of the same height, so the picture never moves. */}
          {detailLoading && (
            <span role="status" data-testid="detail-loading" className="whitespace-nowrap text-[var(--text-secondary)]">· {STRINGS.canvas.loadingDetail}</span>
          )}
          {activeSize.crop.flipH && <span>· Flipped H</span>}
          {activeSize.crop.flipV && <span>· Flipped V</span>}
          {activeSize.crop.rotateDeg !== 0 && <span>· {activeSize.crop.rotateDeg}°</span>}
        </div>

        <div data-stage-margin className="relative flex items-center gap-3">
          {/* Primary photo frame */}
          <div
            data-testid="canvas-frame"
            onClick={handleVideoPinDrop}
            onPointerDown={(e) => {
              if (handleTouchDown(e)) return;
              // A video format outside Crop keeps its click for the zoom target. In Crop it is positioned like any other
              // format (Dave, 27 Nov: in Crop on Video 9:16 the picture could not be moved at all).
              if (activeSize.kind === 'video' && !revealing) return;
              // In reveal mode a drag positions the picture under the crop window; otherwise it moves the format on the canvas.
              handleFramePointerDown(e, revealing ? 'pan' : 'move-frame', activeSize, e.currentTarget);
            }}
            /* Only claim a touch move/up/cancel that this frame's own pinch/pan/swipe gesture is tracking
               (started by handleTouchDown above). A one-finger drag that began on a child overlay (text,
               watermark, a resize handle) captures the pointer on that child element, not here, so its
               move/up events still bubble up through this frame; stopping them unconditionally for every
               touch pointer swallowed the drag before handleGlobalPointerMove/Up ever saw it, leaving the
               overlay visually stuck at its starting position. */
            onPointerMove={(e) => { if (e.pointerType === 'touch' && touchPoints.current.has(e.pointerId)) { e.stopPropagation(); handleTouchMove(e); } }}
            onPointerUp={(e) => { if (e.pointerType === 'touch' && touchPoints.current.has(e.pointerId)) { e.stopPropagation(); handleTouchEnd(e); } }}
            onPointerCancel={(e) => { if (e.pointerType === 'touch' && touchPoints.current.has(e.pointerId)) { e.stopPropagation(); handleTouchCancel(e); } }}
            onDoubleClick={(e) => { if (e.timeStamp - lastTouchDoubleTap.current < 800) return; if (activeSize.kind === 'photo' && !compareMode) setRevealSizeId(revealing ? null : activeSize.id); }}
            data-shape-pending={shapePending ? 'true' : undefined}
            className={`relative ${shapePending ? 'opacity-0' : ''} ${revealing ? 'overflow-visible ring-2 ring-[var(--brand-accent)]' : 'overflow-hidden'} rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--bg-surface)] shadow-[var(--shadow-canvas)] select-none ${
              revealing ? 'cursor-move' : activeSize.kind === 'video' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
            }`}
            // Touch scrolling/zooming is only suppressed while this frame can actually run a photo pinch/pan
            // gesture - elsewhere (video, compare) the surrounding page must keep scrolling normally.
            style={{ width: frameW, height: frameH, touchAction: (activeSize.kind === 'photo' || revealing) && !compareMode ? 'none' : 'auto' }}
          >
            {revealing && (
              <div
                data-testid="crop-ghost"
                className="pointer-events-none absolute left-1/2 top-1/2 z-20 border border-dashed border-white/80 shadow-[0_0_0_1px_rgba(0,0,0,.7)]"
                style={{ width: ghost.width, height: ghost.height, transform: `translate(calc(-50% + ${(activeSize.crop.panX / 100) * frameW}px), calc(-50% + ${(activeSize.crop.panY / 100) * frameH}px)) scale(${activeSize.crop.flipH ? -1 : 1}, ${activeSize.crop.flipV ? -1 : 1})` }}
              >
                <div className="h-full w-full opacity-35">{renderSurface('edited', '', {}, filterCss)}</div>
                {/* Handles follow the visible IMAGE bounds, not the stationary export frame. */}
                <div className="contents pointer-events-auto" aria-label={STRINGS.canvas.cropResizeLabel}>
                {([['tl', 'top left', 'left-1 top-1 cursor-nwse-resize'], ['tr', 'top right', 'right-1 top-1 cursor-nesw-resize'], ['bl', 'bottom left', 'bottom-1 left-1 cursor-nesw-resize'], ['br', 'bottom right', 'bottom-1 right-1 cursor-nwse-resize']] as const).map(([id, name, place]) => (
                  <button
                    key={id}
                    type="button"
                    aria-label={`Drag ${name} crop corner`}
                    onPointerDown={(e) => handleFramePointerDown(e, `scale-${id}`, activeSize, e.currentTarget.closest('[data-testid="crop-ghost"]') as HTMLElement)}
                    className={`pointer-events-auto absolute z-20 h-3.5 w-3.5 rounded-sm border-2 border-white bg-[var(--bg-scrim)] shadow hover:bg-[var(--brand-accent)] ${place}`}
                  />
                ))}
                <button
                  type="button"
                  aria-label={STRINGS.canvas.dragTopEdge}
                  onPointerDown={(e) => handleFramePointerDown(e, 'scale-top', activeSize, e.currentTarget.closest('[data-testid="crop-ghost"]') as HTMLElement)}
                  className="pointer-events-auto absolute left-1/2 top-1 z-20 h-1.5 w-12 -translate-x-1/2 cursor-ns-resize rounded-full bg-white/75 shadow hover:bg-[var(--brand-accent)]"
                />
                <button
                  type="button"
                  aria-label={STRINGS.canvas.dragBottomEdge}
                  onPointerDown={(e) => handleFramePointerDown(e, 'scale-bottom', activeSize, e.currentTarget.closest('[data-testid="crop-ghost"]') as HTMLElement)}
                  className="pointer-events-auto absolute bottom-1 left-1/2 z-20 h-1.5 w-12 -translate-x-1/2 cursor-ns-resize rounded-full bg-white/75 shadow hover:bg-[var(--brand-accent)]"
                />
                <button
                  type="button"
                  aria-label={STRINGS.canvas.dragLeftEdge}
                  onPointerDown={(e) => handleFramePointerDown(e, 'scale-left', activeSize, e.currentTarget.closest('[data-testid="crop-ghost"]') as HTMLElement)}
                  className="pointer-events-auto absolute left-1 top-1/2 z-20 h-12 w-1.5 -translate-y-1/2 cursor-ew-resize rounded-full bg-white/75 shadow hover:bg-[var(--brand-accent)]"
                />
                <button
                  type="button"
                  aria-label={STRINGS.canvas.dragRightEdge}
                  onPointerDown={(e) => handleFramePointerDown(e, 'scale-right', activeSize, e.currentTarget.closest('[data-testid="crop-ghost"]') as HTMLElement)}
                  className="pointer-events-auto absolute right-1 top-1/2 z-20 h-12 w-1.5 -translate-y-1/2 cursor-ew-resize rounded-full bg-white/75 shadow hover:bg-[var(--brand-accent)]"
                />
                </div>
              </div>
            )}
            <div className={revealing ? 'absolute inset-0 overflow-hidden' : 'contents'}>
            {/* Before / After split comparison or single view */}
            {inBorderFrame(activeSize, compareMode ? (
              <CompareSplit
                zoom={canvasZoom}
                before={renderSurface('original', `${photo.title} original`, buildImageStyle(activeSize), 'none')}
                after={renderSurface('edited', `${photo.title} edited`, buildImageStyle(activeSize), filterCss)}
              />
            ) : (
              renderSurface(holdingOriginal ? 'original' : 'edited', holdingOriginal ? `${photo.title} original` : photo.title, buildImageStyle(activeSize), holdingOriginal ? 'none' : filterCss)
            ))}
            <EdgeProgress active={pictureBusy || photo.fullDevelop === 'running' || photo.state === 'importing'} value={null}
              label={photo.fullDevelop === 'running' ? STRINGS.fullDevelop.running : STRINGS.activityBar.photoLoading} edge="bottom" testId="canvas-progress" />

            </div>

            {/* Video Zoom MP4 focal pin: the video format's own editing mark. Not drawn while cropping (it sat in the middle
                of the frame, over the picture being positioned), and back when Crop closes. */}
            {activeSize.kind === 'video' && features.zoomVideo && !revealing && (
              <div
                data-testid="video-zoom-target"
                className="pointer-events-none absolute z-30 -translate-x-1/2 -translate-y-1/2"
                style={{ left: `${photo.videoZoom.focalX}%`, top: `${photo.videoZoom.focalY}%` }}
              >
                <div className="flex h-11 w-11 items-center justify-center rounded-full border-2 border-[var(--brand-accent)] bg-[var(--brand-accent-soft)] text-[var(--brand-accent)] shadow-lg">
                  <BrandIcon name="focal-point" size={20} />
                </div>
                <span className="mt-1 block rounded bg-[var(--bg-scrim)] px-1.5 py-0.5 text-center text-[0.625rem] font-medium text-white whitespace-nowrap">
                  {photo.videoZoom.direction === 'in' ? STRINGS.canvas.zoomIn : STRINGS.canvas.zoomOut} · {photo.videoZoom.durationSec}s
                </span>
              </div>
            )}

            {gridMode !== 'off' && (
              /* Readable on any photo (Dave, 27 Nov: lost on a busy mid-grey burrow): a solid light line over a darker halo, so
                 one of the two always stands out. The canvas zooms with CSS zoom, which would thicken the lines as it zooms
                 in, so the widths are divided by it: one screen pixel at every zoom, kept crisp. */
              <svg aria-hidden="true" data-testid="composition-grid" className="pointer-events-none absolute inset-0 z-10 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" shapeRendering="crispEdges">
                {(['halo', 'line'] as const).map((layer) => (
                  <g key={layer} data-grid-layer={layer} fill="none" vectorEffect="non-scaling-stroke"
                    stroke={layer === 'halo' ? 'black' : 'white'} strokeOpacity={layer === 'halo' ? 0.5 : 0.9}
                    strokeWidth={(layer === 'halo' ? 3 : 1) / Math.max(0.01, canvasZoom)}>
                    {(gridMode === '3x3' ? [100 / 3, 200 / 3] : [25, 50, 75]).flatMap((at) => [
                      <line key={`v${at}`} x1={at} y1="0" x2={at} y2="100" vectorEffect="non-scaling-stroke" />,
                      <line key={`h${at}`} x1="0" y1={at} x2="100" y2={at} vectorEffect="non-scaling-stroke" />,
                    ])}
                  </g>
                ))}
              </svg>
            )}

            {/* Text & Watermark Overlays with suggested snapping */}
            {!compareMode && renderOverlaysInsideFrame(activeSize, true)}
          </div>

          {/* Split: one labelled menu (Split this frame, Duplicate this frame, Resize this frame) beside the frame */}
          {/* The same 40 px footprint the old round button had, so the frame is centred exactly as before; the labelled button overflows it. */}
          {features.splitFrames && (
            <div className="relative hidden h-10 w-10 shrink-0 sm:block">
              <div className="absolute left-0 top-1/2 -translate-y-1/2">
              <SplitMenu
                onSplit={splitCountFor(activeSize.id) < MAX_SPLIT_FRAMES ? () => changeSplitCount(activeSize.id, Math.max(2, splitCountFor(activeSize.id) + 1)) : undefined}
                onDuplicate={onDuplicateSize ? () => onDuplicateSize(activeSize.id) : undefined}
                onResize={onOpenFormats}
              />
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderAllFormatsBoard = () => {
    const boardSizes = enabledSizes.length > 0 ? enabledSizes : [activeSize];
    return (
      <div
        data-testid="all-formats-board"
        onClick={(e) => { if (e.target === e.currentTarget) onClearSizeSelection(); }}
        className="m-auto flex flex-wrap items-center justify-center gap-6 p-6"
        style={{ zoom: canvasZoom }}
      >
        {boardSizes.map((size) => {
          const isSelected = selectedSizeIds.includes(size.id);
          const isPrimary = activeSizeId === size.id;
          const aspect = frameAspectOf(size);
          const targetH = aspect < 0.7 ? 270 : 210;
          const panes = Array.from({ length: splitCountFor(size.id) }, (_, paneIdx) => paneIdx);
          // On 320/390px screens a three-frame composition must not hide its
          // last pane outside the stage. Scale its preview cards together,
          // preserving the selected format's aspect rather than stretching it.
          const idealW = Math.round(clamp(targetH * aspect, 145, 340));
          const availableW = stageSize.width > 0
            ? Math.max(64, Math.floor((stageSize.width - 48 - (panes.length - 1) * 4) / panes.length))
            : idealW;
          const cardW = panes.length > 1 ? Math.min(idealW, availableW) : idealW;
          const cardH = panes.length > 1 ? Math.round(cardW / aspect) : targetH;
          return (
            <div key={size.id} className="flex items-start gap-1" data-testid={`format-pair-${size.id}`} style={{ transform: `translate(${boardPlacements[`${photo.id}:${size.id}`]?.x ?? size.boardX}px, ${boardPlacements[`${photo.id}:${size.id}`]?.y ?? size.boardY}px)` }}>
            {panes.map((paneIdx) => (
            <div
              key={`${size.id}-${paneIdx}`}
              data-testid={`artboard-${size.id}-${paneIdx}`}
              // As wide as its picture, borders included (Dave, 27 Nov): left to size itself, the card took the width of its
              // full header label, so a tall 9:16 or 4:5 picture sat in a wider card with a black band down its right.
              // The label truncates instead (full text on hover).
              style={{ width: cardW + 2 }}
              className={`flex flex-col rounded-[var(--radius-md)] border bg-[var(--bg-surface)] shadow-[var(--shadow-panel)] transition-colors ${
                isSelected
                  ? 'border-[var(--brand-accent)] ring-1 ring-[var(--brand-accent)]'
                  : 'border-[var(--border-default)] hover:border-[var(--border-strong)]'
              }`}
            >
              {/* Movable artboard header */}
              <div
                onPointerDown={(e) => handleArtboardPointerDown(e, size)}
                onClick={(e) => handleArtboardClick(e, size.id)}
                style={{ touchAction: 'none' }}
                className="flex cursor-grab items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-2.5 py-1.5 active:cursor-grabbing"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <BrandIcon name="grip" size={12} className="text-[var(--text-muted)]" />
                  <span title={size.label} className="truncate text-[0.6875rem] font-semibold text-[var(--text-primary)]">
                    {size.label}{panes.length > 1 ? ` · ${paneIdx + 1}/${panes.length}` : ''}
                  </span>
                </div>
                <span className="shrink-0 font-mono text-[0.625rem] text-[var(--text-muted)] tabular-nums">
                  {size.ratioLabel}
                </span>
              </div>

              {/* Artboard image viewport */}
              <button
                type="button"
                aria-label={`Select ${size.label}${panes.length > 1 ? ` frame ${paneIdx + 1} of ${panes.length}` : ''} format${isSelected ? ' (selected)' : ''}`}
                aria-pressed={isSelected}
                onPointerDown={(e) => { if (e.pointerType !== 'touch') handleArtboardPointerDown(e, size); }}
                onClick={(e) => handleArtboardClick(e, size.id)}
                onDoubleClick={() => {
                  onSelectSize(size.id);
                  onSetLayoutMode('single');
                  setRevealSizeId(size.id);
                }}
                className="relative overflow-hidden bg-[var(--bg-canvas)] text-left"
                style={{ width: cardW, height: cardH }}
              >
                {inBorderFrame(size, renderStrip(
                  `${photo.title} — ${size.label}`,
                  panes.length > 1 ? 'h-full max-w-none object-cover' : 'h-full w-full object-cover',
                  paneImageStyle(size.crop, paneIdx, panes.length, splitOffsetFor(size.id), fitFor(size)),
                ), { index: paneIdx, count: panes.length })}
                {paneIdx === panes.length - 1 && renderOverlaysInsideFrame(size, false)}
                {size.kind === 'video' && (
                  <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded bg-[var(--bg-scrim)] px-1.5 py-0.5 text-[0.625rem] font-medium text-white">
                    <BrandIcon name="video-zoom" size={11} />
                    MP4
                  </span>
                )}
              </button>

              {/* Footer indicators */}
              <div className="flex items-center justify-between px-2.5 py-1 text-[0.625rem] text-[var(--text-muted)]">
                <span>
                  {size.crop.flipH ? 'Flipped H' : size.crop.flipV ? 'Flipped V' : 'Normal'}
                  {size.crop.rotateDeg ? ` · ${size.crop.rotateDeg}°` : ''}
                </span>
                <span className={isPrimary ? 'font-semibold text-[var(--brand-accent)]' : ''}>
                  {isSelected ? 'Selected' : 'Click to select'}
                </span>
              </div>
            </div>
            ))}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <main
      ref={setColumnEl}
      onPointerMove={handleGlobalPointerMove}
      onPointerUp={handleGlobalPointerUp}
      onPointerCancel={handleGlobalPointerUp}
      className="relative flex flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]"
    >
      <ZoomPastPreviewWatch photoId={photo.id} active={pastPreview} onZoomPastPreview={onZoomPastPreview} />
      <ActualHoldWatch photoId={photo.id} fitScale={fitScale} canvasZoom={canvasZoom} intent={actualIntent} onSetZoom={onSetZoom} />
      <ZoomFullDevelopWatch photo={photo} canvasZoom={canvasZoom} onDevelopFullSize={onDevelopFullSize} />
      {/* Top Canvas Bar: View mode (Single vs All Formats Side-by-Side) + Per-selection Flip/Rotate/Compare */}
      <div className="v2-canvas-bar flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/75 px-3 py-1.5 backdrop-blur-sm">
        <div className="flex items-center gap-1.5">
          {/* Single vs All-Formats Side-by-Side Board */}
          <div className="inline-flex rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5">
            <button
              type="button"
              onClick={() => onSetLayoutMode('single')}
              className={`inline-flex h-7 items-center gap-1.5 rounded px-2 text-[0.6875rem] font-medium transition-colors whitespace-nowrap ${
                canvasLayoutMode === 'single'
                  ? 'bg-[var(--bg-surface-active)] text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <BrandIcon name="image" size={13} />
              <span className="v2-phone-label">{STRINGS.canvas.singleView}</span>
            </button>
            <button
              type="button"
              onClick={() => onSetLayoutMode('all-formats')}
              title={STRINGS.canvas.boardArrangeTitle}
              className={`inline-flex h-7 items-center gap-1.5 rounded px-2 text-[0.6875rem] font-medium transition-colors whitespace-nowrap ${
                canvasLayoutMode === 'all-formats'
                  ? 'bg-[var(--bg-surface-active)] text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <BrandIcon name="all-sizes" size={13} />
              <span className="v2-phone-label">All formats ({enabledSizes.length})</span>
            </button>
          </div>
          {/* Which picture is shown, for the single view and the All formats board alike (camera preview or RAW develop). */}
          <PictureSourceBadge picture={shownProvenance(photo.picture?.preview, canvasLayoutMode === 'single' && shownPicture?.photoId === photo.id ? shownPicture.shown : undefined)} className="h-7 text-[0.6875rem]" />
          {photo.fullDevelop && onDevelopFullSize && (
            <button
              type="button"
              disabled={photo.fullDevelop === 'running'}
              aria-busy={photo.fullDevelop === 'running'}
              onClick={() => onDevelopFullSize(photo.id)}
              title={STRINGS.fullDevelop.help}
              className="inline-flex h-7 items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-default)] px-2 text-[0.6875rem] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] disabled:cursor-default disabled:opacity-70 whitespace-nowrap"
            >
              <BrandIcon name={photo.fullDevelop === 'running' ? 'clock' : 'expand'} size={13} />
              <span>{photo.fullDevelop === 'running' ? STRINGS.fullDevelop.running : STRINGS.fullDevelop.button}</span>
            </button>
          )}

          {canvasLayoutMode === 'all-formats' && (
            <>
              <button
                type="button"
                onClick={() => onSelectAllSizes(photo.id, enabledSizes.map((size) => size.id))}
                className="h-7 rounded-[var(--radius-sm)] px-2 text-[0.6875rem] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] whitespace-nowrap"
              >
                {STRINGS.canvas.selectAllFormats}
              </button>
              <button
                type="button"
                onClick={() => {
                  setBoardPlacements((prior) => Object.fromEntries(
                    Object.entries(prior).filter(([key]) => !key.startsWith(`${photo.id}:`))
                  ));
                  onResetArtboards(photo.id);
                }}
                className="h-7 rounded-[var(--radius-sm)] px-2 text-[0.6875rem] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] whitespace-nowrap"
              >
                {STRINGS.canvas.tidyBoard}
              </button>
            </>
          )}

          {canvasLayoutMode === 'single' && (
            <div className="hidden lg:flex items-center gap-1 ml-1">
              {enabledSizes.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onSelectSize(s.id)}
                  className={`h-7 rounded-[var(--radius-sm)] px-2 text-[0.6875rem] font-medium transition-colors whitespace-nowrap ${
                    activeSize.id === s.id
                      ? 'bg-[var(--brand-accent-soft)] text-[var(--brand-accent)]'
                      : 'text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {s.ratioLabel}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Fixed contextual actions: never cover a photo or artboard. */}
        {selectedSizeIds.length > 0 && (
          <div
            role="toolbar"
            aria-label={STRINGS.canvas.selectedFormatActions}
            data-testid="selected-format-toolbar"
            className="flex min-w-0 items-center gap-1 overflow-x-auto inflight-scroll"
          >
            <span data-testid="selected-format-count" className={`shrink-0 px-1 text-[0.6875rem] text-[var(--text-muted)] ${canvasLayoutMode === 'single' ? 'v2-phone-hide' : ''}`}>
              {selectedSizeIds.length === 1 ? '1 selected' : `${selectedSizeIds.length} selected`}
            </span>
            {([
              { icon: 'split', label: 'Compare', short: 'Compare', run: onToggleCompare, disabled: selectedSizeIds.length !== 1 || splitFor(activeSize.id), pressed: compareMode },
              { icon: 'image-plus', label: 'Add format', short: 'Add', run: () => onOpenFormats?.(), disabled: !onOpenFormats, pressed: false },
              { icon: 'copy', label: 'Duplicate format', short: 'Duplicate', run: () => onDuplicateSize?.(selectedSizeIds[0]), disabled: selectedSizeIds.length !== 1 || !onDuplicateSize, pressed: false },
              { icon: 'crop', label: 'Crop / reposition', short: 'Crop', run: () => {
                const id = selectedSizeIds[0];
                onSelectSize(id);
                onSetLayoutMode('single');
                setRevealSizeId((current) => current === id ? null : id);
              // Every format can be positioned, the video format too: a double-click on its card already opened Crop there.
              }, disabled: selectedSizeIds.length !== 1 || compareMode, pressed: revealSizeId === selectedSizeIds[0] },
              { icon: 'arrows-horizontal', label: 'Flip selected formats', short: 'Flip', run: () => onFlipSizes(photo.id, 'horizontal'), disabled: false, pressed: false },
              { icon: 'rotate', label: 'Rotate selected formats', short: 'Rotate', run: () => onRotateSizes(photo.id), disabled: false, pressed: false },
              { icon: 'trash', label: 'Delete selected format', short: 'Delete', run: () => onRemoveSize?.(selectedSizeIds[0]), disabled: selectedSizeIds.length !== 1 || !onRemoveSize, pressed: false },
            ] as const).map((action) => (
              <button
                key={action.label}
                type="button"
                title={action.label}
                aria-label={action.label}
                aria-pressed={action.pressed}
                disabled={action.disabled}
                onClick={action.run}
                className="inline-flex h-9 min-w-9 shrink-0 items-center justify-center gap-1.5 rounded-[var(--radius-sm)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-40 aria-pressed:bg-[var(--brand-accent-soft)] aria-pressed:text-[var(--brand-accent)] px-2 max-md:h-11 max-md:min-w-11"
              >
                <BrandIcon name={action.icon} size={16} />
                {/* Words beside the icons where there is room (Windows beta: the icons alone were unclear). */}
                <span aria-hidden="true" className="text-xs">{action.short}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Warning banners: Original Unavailable OR Text Overlay Overflow */}
      {(!photo.originalConnected || overflowIssues.length > 0) && (
        <div className="flex flex-col gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2">
          {!photo.originalConnected && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--semantic-warning)]"
            >
              <span className="flex items-center gap-2 font-medium">
                <BrandIcon name="image-off" size={15} />
                <span>{STRINGS.canvas.originalUnavailableTitle}</span>
                <span className="hidden md:inline font-normal text-[var(--text-secondary)]">
                  — {STRINGS.canvas.originalUnavailableBody}
                </span>
              </span>
              <button
                type="button"
                onClick={() => onReconnectOriginal(photo.id)}
                className="inline-flex h-7 items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--bg-surface-raised)] px-2.5 text-[0.6875rem] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
              >
                <BrandIcon name="relink" size={13} />
                <span>{STRINGS.canvas.reconnectOriginal}</span>
              </button>
            </div>
          )}

          {overflowIssues.length > 0 && (
            <div
              role="alert"
              className="flex items-center gap-2 text-xs font-medium text-[var(--semantic-danger)]"
            >
              <BrandIcon name="alert" size={15} />
              <span>
                {STRINGS.canvas.overflowWarning} ({overflowIssues.map((i) => i.sizeLabel).join(', ')})
              </span>
            </div>
          )}
        </div>
      )}

      {/* Stage, with the controls that float over it. They sit outside the scrolling stage, so they stay put when
          the picture is zoomed and scrolled. */}
      <div ref={viewportRef} className="relative flex min-h-0 min-w-0 flex-1">
      <div
        ref={attachStage}
        // Its scrollbars are always there (thin, on a clear track). When they came and went as the zoom crossed Fit, the
        // area the picture is shown in changed by their width, and zooming out moved the picture sideways near Fit (Dave,
        // Windows; headless test browsers hide scrollbars, so only a headed run showed it).
        data-testid="canvas-stage"
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={(e) => handleStagePointerEnd(e, false)}
        onPointerCancel={(e) => handleStagePointerEnd(e, true)}
        onClick={(e) => {
          if (e.target !== e.currentTarget) return;
          if (revealSizeId) setRevealSizeId(null); // Clicking outside the image accepts and exits crop mode.
          if (canvasLayoutMode === 'all-formats') onClearSizeSelection();
        }}
        className={`relative flex flex-1 overflow-scroll inflight-scroll p-2 sm:p-6 ${marginPanning ? 'cursor-grabbing' : stageGestures && canvasZoom > 1.01 ? 'cursor-grab' : ''}`}
        style={{
          // The page itself never pinch-zooms over the photo or its margin: the canvas takes that gesture.
          touchAction: stageGestures ? 'none' : undefined,
          // A quiet, theme-aware working-area grid; artboards and exported images are unaffected.
          backgroundImage: 'radial-gradient(circle, var(--border-default) 0.7px, transparent 0.9px)',
          backgroundSize: '22px 22px',
          backgroundPosition: '11px 11px',
        }}
      >
        {canvasLayoutMode === 'all-formats' ? renderAllFormatsBoard() : renderSingleArtboard()}

      </div>
        {floating && <div data-capture-ignore className="absolute bottom-16 left-3 right-3 z-20 sm:bottom-3 sm:right-auto sm:max-w-lg">{floating}</div>}
      </div>
      {/* The status line under the canvas (Dave, 27 Nov: "nothing should cover the image"). Notes, the selected mask's
          controls, the camera-focus switch and the canvas-only way back live here, never over the picture. */}
      <div data-testid="canvas-status" data-capture-ignore
        className="v2-canvas-status flex min-h-9 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[0.6875rem] text-[var(--text-secondary)]">
        {holdingOriginal && (
          <span role="status" className="shrink-0 font-semibold text-[var(--text-primary)]">{STRINGS.canvas.showingOriginal}</span>
        )}
        {hoveredLook && (
          <span className="shrink-0 font-medium text-[var(--text-primary)]">
            {STRINGS.canvas.previewingLook} <span className="text-[var(--brand-accent)]">{hoveredLook.name}</span>
          </span>
        )}
        {canvasLayoutMode === 'single' && !compareMode && !holdingOriginal && renderMaskLabel()}
        {canvasLayoutMode === 'single' && !compareMode && !holdingOriginal && PhotoSurface && shownCropRect && cropPatch && (
          <div data-testid="crop-suggestion" className="flex shrink-0 flex-wrap items-center gap-1.5 font-medium text-[var(--text-primary)]">
            <span role="status" className="shrink-0">{STRINGS.cropSuggestion.label}</span>
            <button type="button" data-testid="crop-suggestion-accept" className={STATUS_BUTTON}
              onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onUpdateCrop(photo.id, activeSize.id, cropPatch); }}>
              {STRINGS.cropSuggestion.accept}
            </button>
            <button type="button" data-testid="crop-suggestion-dismiss" className={STATUS_BUTTON}
              onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); hideCropIdea(cropKey); }}>
              {STRINGS.cropSuggestion.dismiss}
            </button>
          </div>
        )}
        {canvasLayoutMode === 'single' && !compareMode && !holdingOriginal && PhotoSurface && photo.cameraFocus?.area && (
          <button type="button" data-testid="camera-focus-toggle" aria-pressed={showCameraFocus}
            onClick={() => setShowCameraFocus((shown) => !shown)} className={STATUS_BUTTON}>
            <span aria-hidden="true">{showCameraFocus ? '⊡ ' : '□ '}</span>{showCameraFocus ? STRINGS.canvas.cameraFocusHide : STRINGS.canvas.cameraFocusShow}
          </button>
        )}
        {adviceShowing && advice && <AdviceReadout advice={advice} cvdGuidance={cvdGuidance} />}
        {eyeNote && (
          <div role="status" data-testid="eye-note" onPointerEnter={() => setEyeNoteHeld(true)} onPointerLeave={() => setEyeNoteHeld(false)}
            onFocus={() => setEyeNoteHeld(true)} onBlur={() => setEyeNoteHeld(false)}
            className="flex min-w-0 shrink-0 items-center gap-1.5 text-[var(--text-primary)]">
            <span className="truncate">{eyeNote.text}</span>
            {!eyeNote.busy && (
              <button type="button" aria-label={STRINGS.canvas.dismissNote} onClick={() => setEyeNote(null)}
                className="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]">
                <BrandIcon name="close" size={11} />
              </button>
            )}
          </div>
        )}
        {/* Colour-vision support: which outline is which, by line and name (the outlines themselves are on the photo). */}
        {shownColourAreas && !compareMode && !holdingOriginal && (
          <span data-testid="colour-area-key" className="flex shrink-0 items-center gap-3 text-[var(--text-primary)]">
            {shownColourAreas.map(({ label }, index) => (
              <span key={label} data-testid="colour-area-key-item" className="inline-flex items-center gap-1.5">
                <svg width="20" height="8" viewBox="0 0 20 8" aria-hidden="true" className="shrink-0">
                  <line x1="1" y1="4" x2="19" y2="4" stroke="currentColor" strokeWidth="2" strokeDasharray={index === 0 ? undefined : '4 3'} />
                </svg>
                <span>{label}</span>
              </span>
            ))}
          </span>
        )}
        {shotNote && (
          <div role={shotNote.problem ? 'alert' : 'status'} data-testid="canvas-shot-note" className="flex shrink-0 items-center gap-1 text-[var(--text-primary)]">
            <span>{shotNote.problem && <span aria-hidden="true">⚠ </span>}{shotNote.text}</span>
            {shotNote.problem && (
              <button type="button" onClick={() => setShotNote(null)} aria-label="Dismiss this message"
                className="v2-touch-target min-h-7 rounded-[var(--radius-sm)] px-2 hover:bg-[var(--bg-surface-hover)]">Dismiss</button>
            )}
          </div>
        )}
        {/* A video format needs its one instruction to be usable, so it stays while that format is shown. */}
        {!hideHints && canvasLayoutMode === 'single' && activeSize.kind === 'video' && !eyeNote && !shotNote && (
          <p className="v2-mouse-hint min-w-0 truncate text-[var(--text-muted)]">{STRINGS.canvas.zoomVideoHint}</p>
        )}
        {tip && !hideHints && (
          <div role="status" data-testid="canvas-tip" data-tip={tip}
            onPointerEnter={() => setTipHeld(true)} onPointerLeave={() => setTipHeld(false)}
            onFocus={() => setTipHeld(true)} onBlur={() => setTipHeld(false)}
            className={`flex min-w-0 shrink items-center gap-1.5 text-[var(--text-secondary)] transition-opacity duration-300 ${tipLeaving ? 'opacity-0' : 'opacity-100'}`}>
            <span className="truncate">{tip === 'crop' ? STRINGS.canvas.tipCrop : STRINGS.canvas.tipView}</span>
            <button type="button" aria-label={STRINGS.canvas.dismissNote} onClick={() => setTip(null)}
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]">
              <BrandIcon name="close" size={11} />
            </button>
          </div>
        )}
        {canvasOnly && onToggleCanvasOnly && (
          <span className="ml-auto flex shrink-0 items-center gap-2">
            {/* With the bars hidden the photo can still be culled: its place, and its flag as a word and an icon. */}
            {canvasOnlyPosition && <span data-testid="canvas-only-position" className="text-[var(--text-secondary)]">{canvasOnlyPosition}</span>}
            {onToggleFlag && (
              <button type="button" data-testid="canvas-only-flag" aria-pressed={photo.decision === 'keep'} onClick={onToggleFlag}
                className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--bg-surface-raised)] px-2.5 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]">
                <BrandIcon name={photo.decision === 'keep' ? 'flag' : 'flag-off'} size={14} />
                {photo.decision === 'keep' ? STRINGS.filmstrip.unflagAction : STRINGS.filmstrip.flagAction}
              </button>
            )}
            <button type="button" data-testid="canvas-only-exit" title={STRINGS.canvas.canvasOnlyExit} aria-label={STRINGS.canvas.canvasOnlyExit}
              onClick={onToggleCanvasOnly}
              className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--bg-surface-raised)] px-2.5 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]">
              <BrandIcon name="panel" size={14} />
              {STRINGS.canvas.canvasOnlyBack}
            </button>
          </span>
        )}
        {/* BottomRightCluster: Zoom controls, Grid View toggle, and ONE Full Screen button */}
        <div
          aria-label={STRINGS.canvas.viewportControls}
          role="toolbar"
          data-testid="canvas-viewport-controls"
          className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1"
        >
          <button
            type="button"
            aria-label={STRINGS.canvas.zoomOut}
            // About the middle of the view, like the zoom keys (Dave, 27 Nov: + kept the top-left corner and lost the bird).
            onClick={() => zoomAroundCentre(clamp(canvasZoom / 1.25, 0.25, maxZoom))}
            className="v2-zoom-fine inline-flex h-8 items-center justify-center gap-1 px-1.5 rounded-[var(--radius-sm)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <BrandIcon name="minus" size={14} />
            <span className="text-[0.6875rem] font-semibold">Out</span>
          </button>
          <div className="relative">
            <button
              ref={zoomPercentRef}
              type="button"
              aria-label={STRINGS.canvas.zoomMenu(actualPercent)}
              title={STRINGS.canvas.zoomMenu(actualPercent)}
              aria-haspopup="menu"
              aria-expanded={zoomMenuOpen}
              data-testid="zoom-percent"
              onClick={() => setZoomMenuOpen((open) => !open)}
              className="h-8 min-w-[46px] rounded-[var(--radius-sm)] px-1.5 font-mono text-[0.6875rem] font-medium text-[var(--text-primary)] tabular-nums hover:bg-[var(--bg-surface-hover)]"
            >
              {actualPercent}%
            </button>
            {zoomMenuOpen && (
              <div ref={zoomMenuRef} role="menu" aria-label={STRINGS.canvas.zoomMenuLabel} data-testid="zoom-menu"
                className="absolute bottom-full left-1/2 z-40 mb-2 w-52 -translate-x-1/2 rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--bg-surface-raised)] py-1 shadow-[var(--shadow-popover)]">
                {[
                  { id: 'fit', label: STRINGS.canvas.zoomFitScreen, run: () => zoomAroundCentre(1), current: Math.abs(canvasZoom - 1) < 0.001 },
                  { id: '100', label: STRINGS.canvas.zoomActual, run: () => { if (actualPercent !== 100) zoomToActual(); }, current: actualPercent === 100 },
                  // The camera's own AF point, read from the file (the same data as "Show where the camera focused").
                  { id: 'focus-point', label: STRINGS.canvas.zoomFocusPoint, run: () => zoomToActual(true), current: false,
                    disabled: activeSize.kind !== 'photo' || compareMode || !photo.cameraFocus?.area,
                    reason: !photo.cameraFocus?.area ? STRINGS.canvas.zoomFocusPointNone : undefined },
                  { id: 'eye', label: focusKind === 'subject' ? STRINGS.canvas.zoomSubject : focusKind === 'centre' ? STRINGS.canvas.zoomCentre : STRINGS.canvas.zoomEye, run: () => { void zoomToEye(); }, current: false, disabled: activeSize.kind !== 'photo' || compareMode || Boolean(eyeNote?.busy) },
                ].map((item) => (
                  <button key={item.id} type="button" role="menuitem" data-testid={`zoom-menu-${item.id}`} disabled={item.disabled}
                    title={'reason' in item ? item.reason : undefined}
                    data-zoom-focus={item.id === 'eye' ? (focusKind ?? 'looking') : undefined}
                    onClick={() => { setZoomMenuOpen(false); item.run(); }}
                    className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] disabled:cursor-not-allowed disabled:opacity-50">
                    <span>{item.label}</span>
                    {item.current && <span className="text-[0.625rem] text-[var(--text-muted)]">{STRINGS.canvas.zoomCurrent}</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            type="button"
            aria-label={STRINGS.canvas.zoomIn}
            onClick={() => zoomAroundCentre(clamp(canvasZoom * 1.25, 0.25, maxZoom))}
            className="v2-zoom-fine inline-flex h-8 items-center justify-center gap-1 px-1.5 rounded-[var(--radius-sm)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <BrandIcon name="plus" size={14} />
            <span className="text-[0.6875rem] font-semibold">In</span>
          </button>
          {/* Fit, said in a word (owner, 26 Nov): the full-screen button beside it was taken for "fit" and filled the screen. */}
          <button
            type="button"
            data-testid="zoom-fit"
            title={STRINGS.canvas.zoomFitScreen}
            aria-label={STRINGS.canvas.zoomFitScreen}
            aria-pressed={Math.abs(canvasZoom - 1) < 0.001}
            onClick={() => zoomAroundCentre(1)}
            className="inline-flex h-8 items-center justify-center gap-1 rounded-[var(--radius-sm)] px-1.5 text-[0.6875rem] font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] aria-pressed:text-[var(--text-primary)]"
          >
            <BrandIcon name="fit" size={14} />
            <span>{STRINGS.canvas.zoomFitShort}</span>
          </button>

          <div className="mx-0.5 h-5 w-px bg-[var(--border-subtle)]" aria-hidden="true" />

          <button
            type="button"
            data-testid="grid-toggle"
            title={STRINGS.canvas.gridTitle(gridMode)}
            aria-label={STRINGS.canvas.gridTitle(gridMode)}
            aria-pressed={gridMode !== 'off'}
            onClick={() => setGridMode((mode) => mode === 'off' ? '3x3' : mode === '3x3' ? '4x4' : 'off')}
            className="inline-flex h-8 min-w-8 items-center justify-center gap-1 rounded-[var(--radius-sm)] px-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] aria-pressed:text-[var(--brand-accent)]"
          >
            <BrandIcon name="grid" size={15} />
            <span className="text-[0.6875rem] font-semibold">{gridMode === 'off' ? 'Grid' : gridMode === '3x3' ? '3×3' : '4×4'}</span>
          </button>

          {features.onImageAdvice === true && canvasLayoutMode === 'single' && PhotoSurface && (
            <AdviceToggle shown={adviceOn} onToggle={() => {
              const next: AdviceChoice = adviceOn ? 'off' : 'on';
              setAdviceChoice(next);
              writeAdviceChoice(next);
            }} />
          )}

          {!nativeShell && (<button
            type="button"
            title={STRINGS.canvas.screenshotTitle}
            aria-label={STRINGS.canvas.screenshot}
            data-testid="grab-screenshot"
            onClick={() => void grabScreenshot()}
            className="inline-flex h-8 items-center justify-center gap-1 rounded-[var(--radius-sm)] px-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <BrandIcon name="select-area" size={15} />
            <span className="text-[0.6875rem] font-semibold">Screenshot</span>
          </button>)}

          {onToggleCanvasOnly && (
            <button
              type="button"
              data-testid="canvas-only-toggle"
              title={canvasOnly ? STRINGS.canvas.canvasOnlyExit : STRINGS.canvas.canvasOnlyEnter}
              aria-label={canvasOnly ? STRINGS.canvas.canvasOnlyExit : STRINGS.canvas.canvasOnlyEnter}
              aria-pressed={canvasOnly}
              onClick={onToggleCanvasOnly}
              className="inline-flex h-8 items-center justify-center gap-1 rounded-[var(--radius-sm)] px-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] aria-pressed:text-[var(--brand-accent)]"
            >
              <BrandIcon name="panel-collapse" size={15} />
              <span className="text-[0.6875rem] font-semibold">Focus</span>
            </button>
          )}

          {!nativeShell && (<button
            type="button"
            title={isFullScreen ? STRINGS.canvas.fullScreenExit : STRINGS.canvas.fullScreenEnter}
            aria-label={isFullScreen ? STRINGS.canvas.fullScreenExit : STRINGS.canvas.fullScreenEnter}
            onClick={onToggleFullScreen}
            className="inline-flex h-8 items-center justify-center gap-1 rounded-[var(--radius-sm)] px-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <BrandIcon name={isFullScreen ? 'collapse' : 'expand'} size={15} />
            <span className="text-[0.6875rem] font-semibold">{isFullScreen ? 'Exit' : 'Full screen'}</span>
          </button>)}
        </div>
      </div>
    </main>
  );
}

/** The camera's AF area on the picture: a white box on a dark halo, so it reads on any photograph without relying on
 * colour. Drawn in the picture's own pixels, inside the same SVG as the mask outline. */
function CameraFocusBox({ picture, area }: { picture: { width: number; height: number }; area: { x: number; y: number; width: number; height: number } }) {
  const x = area.x * picture.width, y = area.y * picture.height;
  const width = Math.max(area.width * picture.width, 1), height = Math.max(area.height * picture.height, 1);
  return (
    <g data-testid="camera-focus-box" role="img" aria-label={STRINGS.canvas.cameraFocusBox} style={{ pointerEvents: 'none' }}>
      <title>{STRINGS.canvas.cameraFocusBox}</title>
      <rect x={x} y={y} width={width} height={height} fill="none" stroke="rgba(0,0,0,0.65)" strokeWidth={4} vectorEffect="non-scaling-stroke" />
      <rect x={x} y={y} width={width} height={height} fill="none" stroke="#fff" strokeWidth={2} vectorEffect="non-scaling-stroke" />
    </g>
  );
}

/** Red and green look-alike areas, for Colour-vision support. Only the outlines are on the photo, like the mask outline:
 * each has its own line (solid, then dashed), and its number and colour name are in the key under the canvas, never over
 * the picture (Dave: nothing covers the image). So the two are told apart without seeing colour. White on a dark edge
 * reads on any photo. */
function ColourAreaMarks({ picture, areas }: { picture: { width: number; height: number }; areas: Array<{ label: string; area: { x: number; y: number; width: number; height: number } }> }) {
  return (
    <g data-testid="colour-area-marks" style={{ pointerEvents: 'none' }}>
      {areas.map(({ label, area }, index) => {
        const x = area.x * picture.width, y = area.y * picture.height;
        const width = Math.max(area.width * picture.width, 1), height = Math.max(area.height * picture.height, 1);
        const dash = index === 0 ? undefined : '8 6';
        return (
          <g key={label} data-testid="colour-area" role="img" aria-label={label}>
            <title>{label}</title>
            <rect x={x} y={y} width={width} height={height} fill="none" stroke="rgba(0,0,0,0.7)" strokeWidth={4} strokeDasharray={dash} vectorEffect="non-scaling-stroke" />
            <rect x={x} y={y} width={width} height={height} fill="none" stroke="#fff" strokeWidth={2} strokeDasharray={dash} vectorEffect="non-scaling-stroke" />
          </g>
        );
      })}
    </g>
  );
}
