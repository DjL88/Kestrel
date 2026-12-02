/**
 * The Edit photo area IS the V2 canvas (owner, wireframe comments 30 Nov):
 * - drag (or Space + drag) to move, the wheel, a pinch, Ctrl + wheel or + and − to zoom, Fit · 100% · 200% in one press,
 *   the true zoom level in words, a draggable navigator while zoomed, double-click (double-tap) for 100% and back;
 * - past what the review picture holds it shows real detail: exact 100% tiles of the full develop (engine.detailTiles),
 *   never an enlarged screen copy, with "Refining detail" said while they are made;
 * - the marks (one check overlay, Share-shape guides) live inside the zoomed layer, so they move with the photo;
 * - hold for before; a compare line driven by a range input; the GPU live draft while a control moves;
 * - at fit, a swipe up or down (touch and pen) changes photo; never while zoomed.
 * Under the photo, in words: where the picture came from, Preview / Refining detail / Exact, the zoom, and the legend.
 * A tab that paints (P6's brush) hands a `PhotoPen`: the pen (and the mouse, when it asks) then paints with pressure,
 * a hovering pen shows the brush outline, a resting palm is ignored and a finger still moves and zooms the photo.
 */
import { capturePointer } from './input/capture';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { SkyClipReport } from '../../core/clippedSky';
import type { PhotoCheck } from '../../core/photoChecks';
import type { PhotoEdit } from '../../core/photoEdits';
import type { V3DetailProgress, V3Engine, V3Photo, V3PixelRect, V3Proxy } from '../contract';
import {
  clampCanvasPan, detailStep, fitRatio, fittedSize, maxScale, navigatorBox, needsDetail, nudgePan, panForNavigator, TILE, tileGeneration, tileRects,
  tileScreenRects, tilesToAsk, truePercent, visibleRect, compareOnPicture,
  type Size,
} from './canvasView';
import { gridLines, type GridMode } from './canvasTools';
import { CheckOverlay } from './CheckOverlay';
import { detailAlert, detailWords, readinessBadge, renderWord, screenWords } from './editStatus';
import type { PhotoPen } from './editTabSlots';
import { Icon } from './Icons';
import { usePenSurface, type BrushFeel } from './input/pen';
import { LivePreview } from './live/LivePreview';
import type { OverlayId } from './overlays';
import { PixelDebug, editSource, pixelAttrs, upscaleOf, type PixelSize } from './PixelDebug';
import { PictureFrame, type Zoom } from './PictureFrame';
import { T, say } from './text';
import { ToolRowMore } from './ToolRowMore';

/**
 * The canvas's geometry for the zoom commands. `ratio` is the percent ratio: device pixels per original pixel at fit (the
 * CSS fit ratio times the screen's device pixel ratio), so "100%" is one original pixel per device pixel, as in other
 * editors on a high-density screen (owner, 1 Dec 2026: on a 150% Windows screen the old CSS-pixel 100% enlarged every
 * pixel x1.5 and "it says full detail but it still doesn't look it"). `content` is the fitted picture in CSS pixels.
 */
export interface CanvasGeometry { frame: Size; pixels: Size; ratio: number; content: Size }

export function EditPicture({
  engine, photo, before, onBefore, compare, onCompare, zoom, onZoom, onSwipe, canSwipe, onTwoFingerTap, overlay, checks, sky, shapes, draft, panHeld, pen,
  onGeometry, detailProgress, touchFirst, onProxy, tools, grid = 'off', edited = false,
}: {
  engine: V3Engine;
  photo: V3Photo;
  before: boolean;
  onBefore: (on: boolean) => void;
  /** The compare line's position in % of the viewport's width from the left (not the picture's), or null when it is off. */
  compare: number | null;
  onCompare: (value: number) => void;
  zoom: Zoom;
  onZoom: (next: Zoom) => void;
  onSwipe: (direction: 'next' | 'previous') => void;
  /** Whether there is a pick each way (toward an end the photo gives and springs back). */
  canSwipe?: { next: boolean; previous: boolean };
  /** A two-finger tap on the photo: full screen on and off. */
  onTwoFingerTap?: () => void;
  overlay: OverlayId | null;
  checks: readonly PhotoCheck[];
  sky: SkyClipReport | null;
  shapes: boolean;
  draft: PhotoEdit | null;
  panHeld: boolean;
  pen: PhotoPen | null;
  onGeometry: (geometry: CanvasGeometry) => void;
  /** Full detail for 100% being made for this photo (or failed), from the snapshot; null when none. */
  detailProgress: V3DetailProgress | null;
  touchFirst: boolean;
  /** The working-stage proxy, once the live preview has it (the clipped-sky measure reads it). */
  onProxy?: (proxy: V3Proxy | null) => void;
  /** More buttons for the row under the photo (the phone keeps Before, Compare and Zoom in one row). */
  /**
   * The buttons beside the status words. Given a function, it is handed "This photo" (where the picture comes from, its
   * size, full detail and what the screen shows) for the View panel, and the bar under the photo keeps only what needs
   * attention (owner, 2 Dec: the size and "Full detail" made the bar cluttered and were cut short).
   */
  tools?: ReactNode | ((about: ReactNode) => ReactNode);
  /** The composition grid over the photo (V2's cycle). */
  grid?: GridMode;
  /** The recipe differs from the original look: the frame label says "Edited", else "Original". */
  edited?: boolean;
}) {
  const { edit } = photo;
  const after = edit.afterUrl ?? null;
  const beforeUrl = edit.beforeUrl ?? after;
  // Before the analyse: the camera's mid preview (or the picture at 2,048 px) once made, else the grid thumbnail.
  const waiting = photo.screenUrl ?? photo.thumbUrl;
  const picture = after ?? waiting;
  const toolRow = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState<Size | null>(null);
  const [frame, setFrame] = useState<Size>({ width: 0, height: 0 });
  const [frameEl, setFrameEl] = useState<HTMLDivElement | null>(null);
  const [live, setLive] = useState<boolean | null>(null);
  const dpr = useDevicePixelRatio();
  // What each layer holds, for the pixel readout (data-source on the picture, PixelDebug with ?debug=pixels).
  const [loaded, setLoaded] = useState<PixelSize & { src: string } | null>(null);
  const [exactDrawn, setExactDrawn] = useState<PixelSize & { id: string } | null>(null);
  const [proxySize, setProxySize] = useState<PixelSize | null>(null);
  const [tileCount, setTileCount] = useState(0);

  useEffect(() => setNatural(null), [photo.id]);
  useEffect(() => {
    if (!frameEl || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setFrame((now) => (Math.abs(now.width - width) < 0.5 && Math.abs(now.height - height) < 0.5 ? now : { width, height }));
    });
    observer.observe(frameEl);
    return () => observer.disconnect();
  }, [frameEl]);

  // The original's pixels: the develop's size, else the picture's own.
  const pixels: Size | null = edit.pixels ?? natural;
  const ratio = pixels ? fitRatio(frame, pixels) : 1;
  const content = pixels ? fittedSize(pixels, ratio) : { width: frame.width, height: frame.height };
  // Percentages count device pixels: 100% = one original pixel per device pixel (CanvasGeometry). Layout stays in CSS pixels.
  const percentRatio = ratio * dpr;
  const most = maxScale(percentRatio);
  // Told for each photo too (not only when the size changes), so a zoom carried from the last photo of the same size lands.
  useEffect(() => {
    if (pixels && frame.width > 0) onGeometry({ frame, pixels, ratio: percentRatio, content });
  }, [photo.id, pixels?.width, pixels?.height, frame.width, frame.height, dpr]); // eslint-disable-line react-hooks/exhaustive-deps

  const zoomed = zoom.scale > 1.001;
  const percent = truePercent(zoom.scale, percentRatio);
  const visible = pixels && frame.width > 0 ? visibleRect(frame, pixels, zoom.scale, zoom.pan) : null;
  // Past what the review picture holds on this screen (device pixels count, useDevicePixelRatio).
  const zoomedPast = Boolean(zoomed && pixels && natural && needsDetail(zoom.scale, ratio, natural.width, pixels.width, dpr));
  const detail = zoomedPast && (edit.status === 'ready' || edit.status === 'left-as-shot');
  const [covered, setCovered] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => setCovered(false), [photo.id]);

  // Full detail's words tick each second while it is being made, so the time shown is never frozen.
  const [clock, setClock] = useState(() => now());
  const bright = edit.brightDetail ?? null;
  const making = detailProgress?.step === 'developing' || detailProgress?.step === 'staging' || !!bright;
  useEffect(() => {
    if (!making) return undefined;
    setClock(now());
    const timer = window.setInterval(() => setClock(now()), 1000);
    return () => window.clearInterval(timer);
  }, [making]);
  const detailSaid = detailWords(detailProgress, clock);
  // What the screen shows, and how much each pixel is enlarged on this screen (device pixels count): the review picture
  // (or a RAW's camera preview) enlarged, or full detail from the sensor at 100% × the screen's own scaling.
  const pixelTimes = zoom.scale * percentRatio;
  // Between Fit and 100% the tiles are made at the coarsest step that still fills every device pixel (canvasView.ts).
  const step = detailStep(pixelTimes);
  const screenSaid = screenWords({
    zoomedPast: zoomedPast && !before, covered: detail && covered, reviewEdge: natural ? Math.max(natural.width, natural.height) : 0,
    source: photo.kind === 'raw' ? (edit.fromSensor ? 'sensor' : 'preview') : 'file',
    shownTimes: natural && pixels ? zoom.scale * ratio * dpr * (pixels.width / natural.width) : undefined, pixelTimes,
  });

  const render = renderWord(edit, Boolean(draft));
  // Where the status words go: on a computer or tablet (a phone has no View panel) the settled facts live in
  // View › This photo; the bar keeps the camera's preview (never passed off as the sensor's picture) and the render word
  // while it is still working.
  const aboutInPanel = typeof tools === 'function' && !touchFirst;
  const sourceSaid = sourceWords(photo);
  const sourceInBar = !edit.fromSensor && photo.kind === 'raw';
  // Not full detail on screen (it failed, is being made or waits, or the picture is enlarged past the review picture):
  // short words that always fit, first in the row, the full explanation as the tooltip.
  const alert = before ? null : detailAlert(detailProgress, clock, screenSaid, Boolean(screenSaid) && !(detail && covered));
  const renderBusy = alert !== null || render.state !== 'exact';
  const subject = edit.auto?.subject && edit.auto.subject.confidence !== 'low' ? edit.auto.subject.box : null;
  const legend = overlayLegend(overlay, checks);
  const holdKeys = (on: boolean) => (event: React.KeyboardEvent) => {
    if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); onBefore(on); }
  };
  const contentStyle: CSSProperties = { width: content.width, height: content.height };

  const shownSrc = picture ? (before ? (beforeUrl ?? picture) : picture) : null;
  const source = editSource({
    picture: Boolean(picture), after: Boolean(after), before, screen: Boolean(photo.screenUrl),
    exact: exactDrawn?.id === photo.id, draft: Boolean(draft) && live === true && proxySize !== null, tiles: detail && tileCount > 0,
  });
  const sourceSize: PixelSize | null = source === 'exactBitmap' ? exactDrawn
    : source === 'draft' ? proxySize
      : source === 'tiles' ? pixels
        : loaded && loaded.src === shownSrc ? loaded : null;
  const sourcePx = sourceSize ? { width: sourceSize.width, height: sourceSize.height } : null;
  const upscale = upscaleOf(content, sourcePx, dpr, zoom.scale);

  // V2's frame label above the photo: what is shown and its size in the original's pixels ("Original · 3119×2012").
  const labelTop = Math.floor((frame.height - content.height) / 2) - 20;
  const frameLabel = pixels
    ? say(before || !edited ? 'frameOriginal' : 'frameEdited', { width: String(pixels.width), height: String(pixels.height) })
    : null;

  const sourceEl = sourceSaid ? <span data-testid="v3-source" title={sourceSaid}>{sourceSaid}</span> : null;
  const renderEl = (after || draft) ? (
    <span className="v3-render-word" data-render={render.state} data-testid="v3-render-state" data-draft={draft ? 'yes' : 'no'} data-engine={edit.renderState ?? ''} data-seq={edit.exactSeq ?? 0}
      data-alert={alert ? (alert.failed ? 'failed' : 'not-full') : undefined} title={alert?.long}>
      {alert ? <><Icon name={alert.failed ? 'warning' : 'waiting'} size={13} /><span>{alert.short}</span></> : render.word}
    </span>
  ) : null;
  const screenEl = screenSaid ? <span className="v3-screen-word" title={screenSaid} data-testid="v3-screen-word" data-covered={covered ? 'yes' : 'no'}>{screenSaid}</span> : null;
  const about = (
    <div className="v3-view-about" role="group" aria-labelledby="v3-view-about-head" data-testid="v3-view-about">
      <p className="v3-view-about-head" id="v3-view-about-head">{T.viewAbout}</p>
      {!sourceInBar && sourceEl}
      {!renderBusy && renderEl}
      {screenEl}
    </div>
  );

  return (
    <div className="v3-edit-picture">
      <div className="v3-canvas-wrap">
        <PictureFrame zoom={zoom} onZoom={onZoom} onSwipe={onSwipe} canSwipe={canSwipe} onTwoFingerTap={onTwoFingerTap} onHold={after ? onBefore : undefined}
          className="v3-picture-frame v3-edit-canvas" busy={edit.status === 'developing' || edit.status === 'editing'}
          swipeAxis="y" maxScale={most} content={content} wheelZooms panHeld={panHeld}
          doubleTapScale={pixels ? Math.max(1.001, 1 / percentRatio) : undefined} frameRef={setFrameEl} testId="v3-edit-canvas"
          ignorePointerTypes={pen ? (pen.mousePaints && !panHeld ? ['pen', 'mouse'] : ['pen']) : undefined}
          screen={!before && detail && pixels && visible && frameEl ? (
            <DetailTiles engine={engine} id={photo.id} pixels={pixels} visible={visible} step={step} seq={edit.exactSeq ?? 0} retry={retry} onCovered={setCovered} onCount={setTileCount}
              frameEl={frameEl} frame={frame} zoom={zoom} ratio={ratio} dpr={dpr} />
          ) : null}
          over={(
            <div className="v3-canvas-content" style={contentStyle}>
              {!before && compare !== null && beforeUrl && (
                <>
                  <img className="v3-compare-before" src={beforeUrl} alt="" draggable={false}
                    style={{ clipPath: `inset(0 ${100 - compareOnPicture(compare, frame.width, content.width, zoom.scale, zoom.pan.x)}% 0 0)` }} />
                </>
              )}
              {!before && <CheckOverlay overlay={overlay} checks={checks} subject={subject} sky={sky} shapes={shapes} width={content.width} height={content.height} />}
              {grid !== 'off' && <CompositionGrid mode={grid} scale={zoom.scale} />}
            </div>
          )}>
          <div className="v3-canvas-content" style={contentStyle} aria-label={T.canvasLabel} role="img" {...pixelAttrs(source, sourcePx, upscale)}>
            {shownSrc
              ? <img src={shownSrc} alt={photo.name} draggable={false} data-testid="v3-edit-image"
                onLoad={(event) => {
                  const { naturalWidth: width, naturalHeight: height, src } = event.currentTarget;
                  if (width > 0 && height > 0) setLoaded({ src, width, height });
                  if (width > 0 && height > 0 && !before) setNatural((now) => (now && now.width === width && now.height === height ? now : { width, height }));
                }} />
              : <span className="v3-muted">{T.noPreview}</span>}
            <ExactLayer engine={engine} id={photo.id} seq={edit.exactSeq ?? 0} hidden={before} onDrawn={setExactDrawn} />
            <LivePreview engine={engine} id={photo.id} ready={edit.status === 'ready'} draft={before ? null : draft}
              stageKey={stageKeyOf(edit.recipe)} onAvailable={setLive}
              onProxy={(proxy) => { setProxySize(proxy ? { width: proxy.width, height: proxy.height } : null); onProxy?.(proxy); }} />
          </div>
        </PictureFrame>
        <PixelDebug source={source} size={sourcePx} upscale={upscale} status={edit.status} timing={edit.timing} pool={engine.developPool?.()} />
        {/* V2's frame label, just above the photo's top edge in the canvas's margin; never over the picture (it is left
            out when the photo meets the top, and while zoomed). */}
        {frameLabel && (
          <p className="v3-frame-label" data-testid="v3-frame-label"
            data-room={!zoomed && labelTop >= 0 ? 'yes' : 'no'} style={{ top: Math.max(0, labelTop) }}>{frameLabel}</p>
        )}
        {frameEl && pen && <PenSurface element={frameEl} pen={pen} zoom={zoom} frame={frame} content={content} />}
        {zoomed && pixels && (
          <Navigator picture={edit.afterUrl ?? waiting} box={navigatorBox(visible, pixels)} aspect={pixels.width / pixels.height}
            onMove={(fx, fy) => onZoom({ scale: zoom.scale, pan: panForNavigator(fx, fy, zoom.scale, frame, content, percentRatio) })}
            onNudge={(key, big) => { const pan = nudgePan(zoom.pan, key, big, frame); if (pan) onZoom({ scale: zoom.scale, pan: clampCanvasPan(pan, zoom.scale, frame, content, percentRatio) }); }} />
        )}
        {!before && compare !== null && beforeUrl && (
          <div className="v3-compare-screen" style={{ ['--v3-compare' as string]: `${compare}%` }}>
            <span className="v3-compare-rule" aria-hidden="true" />
            {/* The knob is the slider's thumb: drag it across the viewport, or Left and Right (Shift for 10). Only the
                knob takes the pointer; the rest of the photo still pans and zooms. */}
            <input type="range" min={0} max={100} step={1} value={compare} aria-label={T.compareLine} title={T.compareLine}
              className="v3-compare-range" data-testid="v3-compare-range"
              onKeyDown={(event) => {
                if (!event.shiftKey || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
                event.preventDefault();
                onCompare(Math.max(0, Math.min(100, compare + (event.key === 'ArrowRight' ? 10 : -10))));
              }}
              onPointerDown={(event) => event.stopPropagation()}
              onChange={(event) => onCompare(Number(event.currentTarget.value))} />
          </div>
        )}
      </div>

      {/* One compact row under the photo: the status words on the left, the photo's buttons on the right. */}
      <div className="v3-photo-row">
      <p className="v3-picture-status" aria-live="polite" data-testid="v3-picture-status">
        {after && (
          <span className={`v3-view-label${before ? ' is-before' : ''}`} data-testid="v3-view-label">
            <Icon name={before ? 'eye' : 'tick'} /><span>{before ? T.before : T.after}</span>
          </span>
        )}
        {!aboutInPanel || sourceInBar ? sourceEl : null}
        {(() => {
          // While the background pipeline is still finding this photo's subject or developing it, say so (once it is
          // ready the picture itself shows it).
          const ready = readinessBadge(photo);
          return ready && ready.kind !== 'ready'
            ? <span className="v3-badge-word v3-ready" title={T.tipReadiness} data-testid="v3-edit-ready" data-ready={ready.kind}><Icon name={ready.icon} size={13} /><span>{ready.word}</span></span>
            : null;
        })()}
        {!aboutInPanel || renderBusy ? renderEl : null}
        {bright && (
          // Highlights being brought back: the time so far (never a frozen 0%), an estimated bar, and that editing goes on.
          <span className="v3-bright-word" role="status" data-testid="v3-bright-detail" title={T.brightDetailKeepEditing}>
            <span>{say('brightDetailBringing', { seconds: Math.max(0, Math.round((clock - bright.startedAt) / 1000)) })}</span>
            <progress className="v3-bright-progress" max={1} aria-label={T.brightDetailKeepEditing}
              value={Math.min(0.95, Math.max(0, (clock - bright.startedAt) / Math.max(1, bright.expectedMs)))} />
          </span>
        )}
        {!aboutInPanel && screenEl}
        {detailSaid?.state === 'failed' && !before && (
          <button type="button" className="v3-link-button" data-testid="v3-detail-retry"
            onClick={() => { engine.cancelDetail(photo.id); setRetry((n) => n + 1); }}>{T.detailTryAgain}</button>
        )}
        <output data-testid="v3-zoom-level">{say('zoomLevel', { value: percent })}</output>
        {legend && <span className="v3-legend" data-testid="v3-legend">{legend}</span>}
        {shapes && <span className="v3-legend">{T.legendShapes}</span>}
        {live === false && draft && <span className="v3-muted">{T.liveNoGpu}</span>}
      </p>

      <div className="v3-picture-tools" role="toolbar" aria-label={T.canvasLabel} ref={toolRow}>
        {/* After | Before as one segmented pair (owner's vision board): the shown one is raised and bold. Before is held,
            as before (pointer, Space, Enter or \); After puts the edit back at once. */}
        <span className="v3-segmented v3-after-before" role="group" aria-label={T.photoShows}>
        <button type="button" className="v3-segment" aria-pressed={!before} disabled={!after} onClick={() => onBefore(false)} data-testid="v3-after">
          <span>{T.after}</span>
        </button>
        <button type="button" className="v3-segment" aria-pressed={before} aria-keyshortcuts="\" disabled={!after} title={T.beforeTip}
          data-testid="v3-before"
          onPointerDown={(event) => { capturePointer(event.currentTarget, event.pointerId); onBefore(true); }}
          onPointerUp={() => onBefore(false)} onPointerCancel={() => onBefore(false)} onLostPointerCapture={() => onBefore(false)}
          onKeyDown={holdKeys(true)} onKeyUp={holdKeys(false)} onBlur={() => onBefore(false)}
          onContextMenu={(event) => event.preventDefault()} aria-label={T.holdBefore}>
          <span>{T.before}</span>
        </button>
        </span>
        <button type="button" className="v3-canvas-tool" aria-pressed={compare !== null} aria-keyshortcuts="C" disabled={!after} title={T.compareTip}
          data-testid="v3-compare" onClick={() => onCompare(compare === null ? 50 : -1)}>
          <Icon name="compare" /><span>{T.compare}</span>
        </button>
        <span className="v3-canvas-rule" aria-hidden="true" />
        {typeof tools === 'function' ? tools(about) : tools}
      </div>
      <ToolRowMore row={toolRow} />
      </div>
      {/* The canvas's gestures in words for screen readers; on screen the tooltips and the key sheet teach them. */}
      <p className="v3-hint v3-sr-only">{touchFirst ? T.canvasHintTouch : T.canvasHint}</p>
    </div>
  );
}

/**
 * V2's composition grid (Canvas.tsx), readable on any photo: a solid light line over a darker halo, one screen pixel
 * at every zoom (the layer is scaled with the photo, so the widths are divided by the zoom). Thirds rings the four points
 * where its lines cross. Never exported, never over the panel; it moves with the photo.
 */
function CompositionGrid({ mode, scale }: { mode: GridMode; scale: number }) {
  const { main, fine, points } = gridLines(mode);
  const s = Math.max(0.01, scale);
  return (
    <>
    <svg className="v3-composition-grid" aria-hidden="true" data-testid="v3-composition-grid" data-grid={mode} viewBox="0 0 100 100" preserveAspectRatio="none">
      {(['halo', 'line'] as const).map((layer) => (
        <g key={layer} fill="none" stroke={layer === 'halo' ? 'black' : 'white'} strokeOpacity={layer === 'halo' ? 0.5 : 0.9}>
          {fine.flatMap((at) => [
            <line key={`fv${at}`} x1={at} y1="0" x2={at} y2="100" vectorEffect="non-scaling-stroke" strokeWidth={(layer === 'halo' ? 2 : 0.6) / s} strokeOpacity={layer === 'halo' ? 0.25 : 0.45} />,
            <line key={`fh${at}`} x1="0" y1={at} x2="100" y2={at} vectorEffect="non-scaling-stroke" strokeWidth={(layer === 'halo' ? 2 : 0.6) / s} strokeOpacity={layer === 'halo' ? 0.25 : 0.45} />,
          ])}
          {main.flatMap((at) => [
            <line key={`v${at}`} x1={at} y1="0" x2={at} y2="100" vectorEffect="non-scaling-stroke" strokeWidth={(layer === 'halo' ? 3 : 1) / s} />,
            <line key={`h${at}`} x1="0" y1={at} x2="100" y2={at} vectorEffect="non-scaling-stroke" strokeWidth={(layer === 'halo' ? 3 : 1) / s} />,
          ])}
        </g>
      ))}
    </svg>
    {points.map((p) => (
      <span key={`${p.x},${p.y}`} className="v3-grid-point" aria-hidden="true" style={{ left: `${p.x}%`, top: `${p.y}%`, transform: `translate(-50%, -50%) scale(${1 / s})` }} />
    ))}
    </>
  );
}

/** The recipe fields the proxy already holds; a change to them needs a new proxy. */
function stageKeyOf(recipe: PhotoEdit | null): string {
  if (!recipe) return '';
  const r = recipe as unknown as Record<string, unknown>;
  return JSON.stringify([r.denoise, r.denoiseLuminance, r.denoiseOwn, r.denoiseZones, r.heal]);
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export function sourceWords(photo: V3Photo): string {
  const { edit } = photo;
  if (edit.fromSensor && edit.pixels) {
    const sensor = say('sourceSensor', { width: edit.pixels.width, height: edit.pixels.height });
    // Desktop: the native develop failed and the app's WebAssembly decoder made this picture (developService.ts). Said, not hidden.
    return edit.message === 'msgDevelopedPortable' ? `${sensor} · ${T.msgDevelopedPortable}` : sensor;
  }
  // A RAW still being developed shows the camera's preview for now; once it could not be developed, it says so plainly.
  if (photo.kind === 'raw') return edit.status === 'queued' || edit.status === 'developing' || edit.status === 'editing' ? T.sourcePreviewForNow : T.sourcePreview;
  if (edit.pixels) return say('sourceFile', { width: edit.pixels.width, height: edit.pixels.height });
  return '';
}

function overlayLegend(overlay: OverlayId | null, checks: readonly PhotoCheck[]): string | null {
  if (!overlay) return null;
  if (overlay === 'subject') return T.legendSubject;
  if (overlay === 'thirds') return T.legendThirds;
  if (overlay === 'sky') return T.legendSky;
  const key = checks.find((check) => check.id === overlay)?.evidence?.legendKey;
  return key ? (T as unknown as Record<string, string>)[key] ?? null : null;
}

/**
 * The exact picture as the engine's bitmap, drawn the moment it lands (the JPEG for the img follows later at low
 * priority), so "Exact" in the status is always the exact picture on screen.
 */
function ExactLayer({ engine, id, seq, hidden, onDrawn }: {
  engine: V3Engine; id: string; seq: number; hidden: boolean; onDrawn?: (drawn: { id: string; width: number; height: number }) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState<{ id: string; seq: number } | null>(null);
  useEffect(() => {
    const canvas = ref.current;
    const bitmap = seq > 0 ? engine.exactBitmap(id) : null;
    if (!canvas || !bitmap) return;
    try {
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
      setDrawn({ id, seq });
      onDrawn?.({ id, width: bitmap.width, height: bitmap.height });
    } catch { /* a bitmap already let go: the img shows the same picture */ }
  }, [engine, id, seq]);
  const showing = !hidden && drawn !== null && drawn.id === id;
  return <canvas ref={ref} className={showing ? 'v3-exact-layer is-showing' : 'v3-exact-layer'} aria-hidden="true" data-testid="v3-exact-layer" data-seq={drawn?.seq ?? 0} />;
}

/**
 * The screen's device pixels per CSS pixel, kept up to date when it changes (the window moves to another screen, or the
 * browser zoom changes): a matchMedia query for the current resolution stops matching, and is asked again.
 */
function useDevicePixelRatio(): number {
  const [dpr, setDpr] = useState(readDevicePixelRatio);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const query = window.matchMedia(`(resolution: ${dpr}dppx)`);
    const changed = () => setDpr(readDevicePixelRatio());
    query.addEventListener?.('change', changed);
    return () => query.removeEventListener?.('change', changed);
  }, [dpr]);
  return dpr;
}

function readDevicePixelRatio(): number {
  const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio;
  return Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
}

/**
 * Exact 100% tiles of the visible part, asked for once the view settles, drawn at their place in the picture. Says
 * (onCovered) whether every visible tile has landed, so the words under the photo never claim detail that is not there.
 * Leaving (zooming out, Before, another photo) only stops waiting requests: the engine keeps the photo's full develop.
 */
function DetailTiles({ engine, id, pixels, visible, step, seq, retry, onCovered, onCount, frameEl, frame, zoom, ratio, dpr }: {
  engine: V3Engine; id: string; pixels: Size; visible: V3PixelRect;
  /** Original pixels per tile pixel (canvasView.ts detailStep): 1 at 100% and closer, 2, 4… between Fit and 100%. */
  step: number;
  seq: number; retry: number; onCovered: (covered: boolean) => void;
  onCount?: (count: number) => void;
  /** The frame, its CSS size, the zoom, the CSS fit ratio and the device pixel ratio: where each tile lands on screen. */
  frameEl: HTMLElement; frame: Size; zoom: Zoom; ratio: number; dpr: number;
}) {
  // The tiles drawn so far belong to one generation: this photo, this render and this step. Another photo, a new render
  // or another step makes them unfit (a coarser step's would be enlarged), so they are read as none at once, in the same
  // render, and the request below never skips a new tile because an old one sat at the same origin.
  const generation = tileGeneration(id, seq, step);
  const [held, setHeld] = useState<{ generation: string; map: Map<string, { rect: V3PixelRect; bitmap: ImageBitmap }> }>(
    () => ({ generation, map: new Map() }),
  );
  const edge = TILE * step;
  // The complete viewport needs exact tiles. A fixed tile limit leaves the outer part on the review picture
  // indefinitely on large or high-density displays.
  const rects = useMemo(() => tileRects(visible, pixels, edge, Number.POSITIVE_INFINITY),
    [visible.x, visible.y, visible.width, visible.height, pixels.width, pixels.height, edge]); // eslint-disable-line react-hooks/exhaustive-deps
  const key = rects.map((r) => `${r.x},${r.y}`).join(' ');
  const origins = useMemo(() => new Set(key.split(' ')), [key]);
  const tiles = useMemo(() => new Map(held.generation === generation
    ? [...held.map].filter(([origin]) => origins.has(origin)) : []), [held, generation, origins]);
  const owned = useRef(new Set<ImageBitmap>());
  const latest = useRef(held);
  useEffect(() => {
    let live = true;
    // Keep only overlapping tiles when the viewport moves. A long pan should not keep the whole photo in bitmaps.
    const prior = latest.current;
    const map = new Map(prior.generation === generation ? [...prior.map].filter(([origin]) => origins.has(origin)) : []);
    if (prior.generation !== generation || map.size !== prior.map.size) {
      latest.current = { generation, map };
      setHeld(latest.current);
    }
    const wanted = tilesToAsk(rects, { generation, origins: map }, generation);
    if (!wanted.length) return undefined;
    const timer = window.setTimeout(() => {
      void engine.detailTiles(id, wanted, step).then((got) => {
        if (!live) {
          for (const tile of got) tile.bitmap.close();
          return;
        }
        if (!got.length) return;
        for (const tile of got) owned.current.add(tile.bitmap);
        const next = new Map(latest.current.map);
        for (const tile of got) next.set(`${tile.rect.x},${tile.rect.y}`, { rect: tile.rect, bitmap: tile.bitmap });
        latest.current = { generation, map: next };
        setHeld(latest.current);
      });
    }, 160);
    return () => { live = false; window.clearTimeout(timer); };
  }, [engine, id, generation, key, retry, step]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const retained = new Set([...tiles.values(), ...latest.current.map.values()].map((tile) => tile.bitmap));
    for (const bitmap of owned.current) {
      if (retained.has(bitmap)) continue;
      bitmap.close();
      owned.current.delete(bitmap);
    }
  }, [tiles]);
  useEffect(() => {
    const bitmaps = owned.current;
    return () => {
      for (const bitmap of bitmaps) bitmap.close();
      bitmaps.clear();
    };
  }, []);
  const covered = rects.length > 0 && tiles.size === rects.length;
  useEffect(() => { onCovered(covered); }, [covered]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { onCovered(false); engine.cancelDetail(id); }, [engine, id]); // eslint-disable-line react-hooks/exhaustive-deps
  const tellCount = useRef(onCount);
  tellCount.current = onCount;
  useEffect(() => { tellCount.current?.(tiles.size); }, [tiles.size]);
  useEffect(() => () => tellCount.current?.(0), []);
  const canvas = useRef<HTMLCanvasElement>(null);
  // Drawn in screen space onto whole device pixels (tileScreenRects): at 100% each original pixel is one device pixel,
  // copied, never resampled. The canvas is moved by the frame's own fraction of a device pixel so its grid is the screen's.
  // A step tile (between Fit and 100%) holds 1/step of the original's pixels per side and lands on the same screen rectangle.
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const box = frameEl.getBoundingClientRect();
    const width = Math.max(1, Math.round(frame.width * dpr)), height = Math.max(1, Math.round(frame.height * dpr));
    if (element.width !== width) element.width = width;
    if (element.height !== height) element.height = height;
    const fx = box.left * dpr - Math.floor(box.left * dpr), fy = box.top * dpr - Math.floor(box.top * dpr);
    element.style.width = `${width / dpr}px`; element.style.height = `${height / dpr}px`;
    element.style.transform = `translate(${-fx / dpr}px, ${-fy / dpr}px)`;
    const g = element.getContext('2d');
    if (!g) return;
    g.clearRect(0, 0, width, height);
    const placed = tileScreenRects([...tiles.values()].map((t) => t.rect), pixels, frame, zoom, ratio, dpr);
    // Past 100% the pixels are shown as pixels (inspection); below, smoothed.
    g.imageSmoothingEnabled = zoom.scale * ratio * dpr < 0.999;
    [...tiles.values()].forEach((tile, i) => { const r = placed[i]; g.drawImage(tile.bitmap, r.x, r.y, r.width, r.height); });
  }, [tiles, frameEl, frame.width, frame.height, zoom.scale, zoom.pan.x, zoom.pan.y, ratio, dpr, pixels.width, pixels.height]);
  return (
    <canvas ref={canvas} className="v3-detail-screen" aria-hidden="true" data-testid="v3-detail-tiles" data-count={tiles.size} data-step={step} />
  );
}

/** The navigator: the whole picture small, the part in view boxed. Drag or click to move the view; arrows nudge it. */
function Navigator({ picture, box, aspect, onMove, onNudge }: {
  picture: string | null;
  box: { x: number; y: number; w: number; h: number };
  aspect: number;
  onMove: (fx: number, fy: number) => void;
  onNudge: (key: string, big: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const at = (event: React.PointerEvent) => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    onMove((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height);
  };
  const width = 160;
  return (
    <div className="v3-navigator" ref={ref} style={{ width, height: Math.round(width / Math.max(0.2, aspect)) }} data-testid="v3-navigator"
      role="group" aria-label={T.navigator} title={T.navigatorTip}
      onPointerDown={(event) => { event.stopPropagation(); dragging.current = true; capturePointer(event.currentTarget, event.pointerId); at(event); }}
      onPointerMove={(event) => { if (dragging.current) at(event); }}
      onPointerUp={() => { dragging.current = false; }} onPointerCancel={() => { dragging.current = false; }}>
      {picture && <img src={picture} alt="" draggable={false} />}
      <button type="button" className="v3-navigator-box" aria-label={T.navigatorTip}
        style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }}
        onKeyDown={(event) => { if (event.key.startsWith('Arrow')) { event.preventDefault(); event.stopPropagation(); onNudge(event.key, event.shiftKey); } }} />
      <span className="v3-navigator-word" aria-hidden="true">{T.navigator}</span>
    </div>
  );
}

/** Routes pen (and, when asked, mouse) strokes on the photo to the tab that paints, as picture fractions. */
function PenSurface({ element, pen, zoom, frame, content }: { element: HTMLDivElement; pen: PhotoPen; zoom: Zoom; frame: Size; content: Size }) {
  const ref = useRef<HTMLElement | null>(element);
  ref.current = element;
  const [hover, setHover] = useState<{ x: number; y: number; feel: BrushFeel } | null>(null);
  const view = useRef({ zoom, frame, content });
  view.current = { zoom, frame, content };
  const toPhoto = (x: number, y: number) => {
    const { zoom: z, frame: f, content: c } = view.current;
    const px = (x - f.width / 2 - z.pan.x) / z.scale;
    const py = (y - f.height / 2 - z.pan.y) / z.scale;
    return { fx: px / Math.max(1, c.width) + 0.5, fy: py / Math.max(1, c.height) + 0.5 };
  };
  usePenSurface(ref, {
    brush: () => pen.brush(),
    mousePaints: pen.mousePaints,
    onStrokeStart: (p) => pen.onStrokeStart?.({ ...toPhoto(p.x, p.y), feel: p.feel, erase: p.erase, kind: p.kind }),
    onStrokeMove: (p) => pen.onStrokeMove?.({ ...toPhoto(p.x, p.y), feel: p.feel, erase: p.erase, kind: p.kind }),
    onStrokeEnd: (p) => pen.onStrokeEnd?.(p ? { ...toPhoto(p.x, p.y), feel: p.feel, erase: p.erase, kind: p.kind } : null),
    onHover: setHover,
  });
  if (!hover) return null;
  const size = Math.max(4, hover.feel.size);
  return <span className="v3-pen-hover" aria-hidden="true" data-testid="v3-pen-hover" style={{ left: hover.x - size / 2, top: hover.y - size / 2, width: size, height: size }} />;
}
