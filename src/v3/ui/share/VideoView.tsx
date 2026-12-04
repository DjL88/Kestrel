/**
 * Share › Video (owner-approved wireframes "Desktop · Share › Video" and "Phone · Video", 30 Nov 2026).
 *
 * Desktop: the styles down the left (Zoom to the subject, Zoom out, Before and after, RAW vs Edit, Picks slideshow), the
 * start frame with its start and end boxes to drag, the preview in the chosen shape with a timeline, and the panel
 * (Shape, Length, Movement, Overlay rows at the end, Also show on the Formats canvas, silent). Phone: the preview, then
 * one sheet with the styles as chips, length, shape and the rest; Save sits in the thumb row.
 *
 * The preview draws the engine's own plan with the renderer's own drawing (videoSave.ts), so what plays is what saves.
 * Reduced motion: nothing plays by itself, and the plan itself uses still crops joined by gentle crossfades.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { shapeRatio, type Rect, type VideoPlanResult, type VideoSource } from '../../../core/videoMotion';
import type { V3Photo } from '../../contract';
import { Icon } from '../Icons';
import { photoBase } from '../sharePlan';
import { T, say } from '../text';
import { appNumberFormat } from '../displayFormat';
import {
  CHOICE_WORDS, VIDEO_CHOICES, VIDEO_SHAPES, changeVideo, cropInImage, isZoom, moveBox, NOTICE_WORDS, picturesFor, planBoxes,
  planFor, rawSideOf, reasonWord, resizeBox, snapBox, subjectPx, type Box, type VideoSettings,
} from '../videoPlan';
import { loadImage } from './shareDraw';
import { drawPreview, slideshowPicks, wholeSubject } from './videoSave';
import { fontsReady } from './shareDraw';
import type { CarouselMark } from './CarouselView';

export type VideoSupport = { state: 'checking' } | { state: 'ok' } | { state: 'no'; reason: string };

function useImages(urls: readonly (string | null)[]): (HTMLImageElement | null)[] {
  const key = urls.join('\n');
  const [images, setImages] = useState<(HTMLImageElement | null)[]>([]);
  useEffect(() => {
    let live = true;
    const list = key ? key.split('\n') : [];
    void Promise.all(list.map((url) => (url ? loadImage(url).catch(() => null) : Promise.resolve(null)))).then((got) => { if (live) setImages(got); });
    return () => { live = false; };
  }, [key]);
  return images;
}

export interface VideoPreview {
  plan: VideoPlanResult | null;
  /** The preview's pictures, in the plan's source order. */
  images: HTMLImageElement[];
  /** Moves a crop from the saved pictures' pixels onto the preview's pictures. */
  map: (source: number, crop: Rect) => Rect;
  /** Zoom styles: the photo's base frame inside the preview picture (shares), and the plan picture's size. */
  base: { rect: { x0: number; y0: number; x1: number; y1: number }; width: number; height: number } | null;
  /**
   * The plan was made on the very picture sizes the saved video uses: always for two pictures and the slideshow (the
   * same review pictures), and for a zoom once the photo's full pixel size is known (the save uses the full-size develop).
   * Until then the size is not said, rather than said wrong.
   */
  exact: boolean;
}

const identity = (_: number, crop: Rect) => crop;

/** The plan the preview plays, made on the same picture sizes the saved video uses. */
export function useVideoPreview(settings: VideoSettings, photo: V3Photo | null, picks: readonly V3Photo[], reducedMotion: boolean, rows: number): VideoPreview {
  const kind = picturesFor(settings.style);
  const shown = kind === 'picks' ? slideshowPicks(picks) : [];
  const urls = !photo ? [] : kind === 'one' ? [photo.edit.afterUrl ?? photo.thumbUrl] : kind === 'two' ? [photo.edit.beforeUrl, photo.edit.afterUrl] : shown.map((p) => p.edit.afterUrl);
  const loaded = useImages(urls);
  return useMemo((): VideoPreview => {
    const empty: VideoPreview = { plan: null, images: [], map: identity, base: null, exact: false };
    if (!photo || loaded.length !== urls.length || loaded.some((img) => !img)) return empty;
    const images = loaded as HTMLImageElement[];
    const natural = (img: HTMLImageElement) => ({ width: img.naturalWidth, height: img.naturalHeight });
    if (kind === 'one') {
      const img = natural(images[0]);
      const base = photoBase(photo, img);
      const size = { width: base.width, height: base.height };
      const plan = planFor(settings, [{ ...size, subject: subjectPx(base.subject, size) }], { reducedMotion, overlayRows: rows });
      return { plan, images, base: { rect: base.rect, ...size }, map: (_, crop) => cropInImage(crop, size, base.rect, img), exact: !!base.picture };
    }
    const sources: VideoSource[] = kind === 'two'
      ? images.map((img) => ({ ...natural(img), subject: subjectPx(wholeSubject(photo), natural(images[1])) }))
      : images.map((img, i) => ({ ...natural(img), subject: subjectPx(wholeSubject(shown[i]), natural(img)) }));
    const plan = planFor(settings, sources, { reducedMotion, overlayRows: rows, rawSide: rawSideOf(photo) });
    return { plan, images, base: null, map: identity, exact: true };
  }, [photo, loaded, settings, reducedMotion, rows, kind]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** The styles, as large cards (desktop, left column) or short chips (phone sheet). */
function StyleChoice({ settings, onSettings, phone }: { settings: VideoSettings; onSettings: (s: VideoSettings) => void; phone: boolean }) {
  const arrows = (event: ReactKeyboardEvent<HTMLElement>) => {
    const at = VIDEO_CHOICES.indexOf(settings.style);
    const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = VIDEO_CHOICES[(at + step + VIDEO_CHOICES.length) % VIDEO_CHOICES.length];
    onSettings(changeVideo(settings, { style: next }));
    (event.currentTarget.querySelector(`[data-style="${next}"]`) as HTMLElement | null)?.focus();
  };
  return (
    <div className={phone ? 'v3-video-chips' : 'v3-video-styles'} role="radiogroup" aria-label={T.videoStyle} onKeyDown={arrows}>
      {!phone && <h3 className="v3-small-heading">{T.videoStyle}</h3>}
      {VIDEO_CHOICES.map((style) => {
        const words = CHOICE_WORDS[style];
        const chosen = settings.style === style;
        return (
          <button key={style} type="button" role="radio" aria-checked={chosen} tabIndex={chosen ? 0 : -1} data-style={style}
            className={phone ? 'v3-share-chip' : 'v3-video-style'} title={T[words.hint]} data-testid={`v3-video-style-${style}`}
            onClick={() => onSettings(changeVideo(settings, { style }))}>
            {phone ? <>{chosen ? '✓ ' : ''}{T[words.short]}</> : <><strong>{chosen ? '✓ ' : ''}{T[words.label]}</strong><span>{T[words.hint]}</span></>}
          </button>
        );
      })}
    </div>
  );
}

/** One draggable box on the start frame: drag or arrows move it, the corner or + and − resize it. */
function BoxHandle({ box, label, kind, width, height, onBox, onGuides, onReset }: { box: Box; label: string; kind: 'start' | 'end'; width: number; height: number; onBox: (b: Box) => void; onGuides?: (g: { x: number | null; y: number | null }) => void; onReset?: () => void }) {
  const drag = useRef<{ x: number; y: number; box: Box; resize: boolean; sign: number } | null>(null);
  const down = (event: ReactPointerEvent<HTMLElement>, resize: boolean, sign = 1) => {
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, box, resize, sign };
  };
  const move = (event: ReactPointerEvent<HTMLElement>) => {
    const from = drag.current;
    if (!from) return;
    const dx = (event.clientX - from.x) / width, dy = (event.clientY - from.y) / height;
    if (from.resize) {
      // The corner follows the pointer along the box's diagonal; the box keeps its shape.
      const grow = Math.max(from.box.w + dx * from.sign, (from.box.h + dy * from.sign) * (from.box.w / from.box.h));
      const sized = resizeBox(from.box, grow / from.box.w);
      onBox(moveBox(sized, from.box.x - sized.x, from.box.y - sized.y));
    } else {
      const snapped = snapBox(moveBox(from.box, dx, dy), event.altKey);
      onGuides?.({ x: snapped.x, y: snapped.y });
      onBox(snapped.box);
    }
  };
  const up = () => { drag.current = null; onGuides?.({ x: null, y: null }); };
  const keys = (event: ReactKeyboardEvent<HTMLElement>) => {
    const step = event.shiftKey ? 0.05 : 0.01;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (moves[event.key]) { event.preventDefault(); onBox(moveBox(box, ...moves[event.key])); }
    else if (event.key === '+' || event.key === '=') { event.preventDefault(); onBox(resizeBox(box, 1.1)); }
    else if (event.key === '-' || event.key === '−') { event.preventDefault(); onBox(resizeBox(box, 1 / 1.1)); }
  };
  return (
    <div className={`v3-video-box is-${kind}`} role="button" tabIndex={0} aria-label={`${label}. ${T.videoBoxTip}`} title={T.videoBoxTip}
      data-testid={`v3-video-box-${kind}`}
      style={{ left: box.x * width, top: box.y * height, width: box.w * width, height: box.h * height }}
      onPointerDown={(event) => down(event, false)} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={keys} onDoubleClick={onReset}>
      <span className="v3-video-box-name" aria-hidden="true">{label}</span>
      {([['tl', -1], ['tr', 1], ['bl', -1], ['br', 1]] as const).map(([corner, sign]) => (
        <span key={corner} className={`v3-video-box-corner is-${corner}`} aria-hidden="true" data-corner={corner}
          onPointerDown={(event) => down(event, true, sign)} onPointerMove={move} onPointerUp={up} />
      ))}
    </div>
  );
}

/** The photo's base frame with the start and end boxes (zoom styles, desktop). */
function StartFrame({ settings, onSettings, preview, phone }: { settings: VideoSettings; onSettings: (s: VideoSettings) => void; preview: VideoPreview; phone: boolean }) {
  const [guides, setGuides] = useState<{ x: number | null; y: number | null }>({ x: null, y: null });
  const plan = preview.plan;
  const base = preview.base;
  const img = preview.images[0];
  if (!plan || !plan.ok || !base || !img) return null;
  const planned = planBoxes(plan);
  if (!planned) return null;
  const aspect = base.width / base.height;
  const room = phone ? Math.max(200, (typeof window === 'undefined' ? 390 : window.innerWidth) - 32) : 340;
  const tall = phone ? 150 : 230;
  const width = Math.round(Math.min(room, tall * aspect)), height = Math.round(width / aspect);
  const bw = base.rect.x1 - base.rect.x0, bh = base.rect.y1 - base.rect.y0;
  // The boxes shown are the plan's (the engine's corrections included), so what is drawn is what will be used.
  const set = (which: 'start' | 'end', box: Box) => onSettings(changeVideo(settings, { start: planned.start, end: planned.end, [which]: box }));
  return (
    <figure className="v3-video-figure">
      <figcaption className="v3-muted v3-small">{T.videoStartFrame}</figcaption>
      <div className="v3-video-frame" style={{ width, height }} data-testid="v3-video-frame" title={T.videoGuideNote}>
        <img src={img.src} alt="" draggable={false}
          style={{ width: `${100 / bw}%`, height: `${100 / bh}%`, left: `${(-base.rect.x0 / bw) * 100}%`, top: `${(-base.rect.y0 / bh) * 100}%` }} />
        <BoxHandle box={planned.start} label={T.videoStartBox} kind="start" width={width} height={height} onBox={(b) => set('start', b)} onGuides={setGuides} onReset={() => onSettings(changeVideo(settings, { start: null }))} />
        <BoxHandle box={planned.end} label={T.videoEndBox} kind="end" width={width} height={height} onBox={(b) => set('end', b)} onGuides={setGuides} onReset={() => onSettings(changeVideo(settings, { end: null }))} />
        {guides.x !== null && <span className="v3-video-guide is-x" aria-hidden="true" data-testid="v3-video-guide" style={{ left: guides.x * width }} />}
        {guides.y !== null && <span className="v3-video-guide is-y" aria-hidden="true" data-testid="v3-video-guide" style={{ top: guides.y * height }} />}
      </div>
      <p className="v3-muted v3-small v3-video-under">
        <span>{T.videoDragBoxes}</span>
        
        {(settings.start || settings.end) && (
          <button type="button" className="v3-button v3-small" title={T.videoResetBoxes} onClick={() => onSettings(changeVideo(settings, { start: null, end: null }))}>{T.videoResetBoxes}</button>
        )}
      </p>
    </figure>
  );
}

const SECONDS = appNumberFormat({ minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function VideoView({ settings, onSettings, preview, rows, phone, reducedMotion, mark = null }: {
  settings: VideoSettings; onSettings: (s: VideoSettings) => void; preview: VideoPreview; rows: string[]; phone: boolean; reducedMotion: boolean;
  /** The Formats watermark (drawn when "Add my watermark" is on). */
  mark?: CarouselMark | null;
}) {
  const drawnMark = settings.mark ? mark : null;
  const [markFonts, setMarkFonts] = useState(0);
  useEffect(() => {
    let on = true;
    if (drawnMark) void fontsReady([{ overlay: { on: false, at: 'centre', rows: [] }, watermark: drawnMark.mark, border: { kind: 'none', width: 0 } }]).then(() => { if (on) setMarkFonts((n) => n + 1); });
    return () => { on = false; };
  }, [drawnMark]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const plan = preview.plan && preview.plan.ok ? preview.plan : null;
  const frames = plan?.frameCount ?? 0;
  const ratio = plan ? plan.output.width / plan.output.height : shapeRatio(settings.shape);
  const maxH = phone ? Math.min(356, typeof window === 'undefined' ? 356 : Math.round(window.innerHeight * (isZoom(settings.style) ? 0.26 : 0.42))) : 400;
  // A landscape (16:9) video is limited by the width there is: a phone keeps its 16 px sides, nothing scrolls sideways.
  const maxW = phone ? Math.max(200, (typeof window === 'undefined' ? 390 : window.innerWidth) - 32) : 640;
  const height = Math.min(maxH, Math.round(maxW / ratio)), width = Math.round(height * ratio);
  const endRows = settings.overlayEnd ? rows : [];

  // A new plan starts from its first frame (and stops playing).
  useEffect(() => { setAt(0); setPlaying(false); }, [plan]);

  useEffect(() => {
    const el = canvas.current;
    if (!el || !plan) return;
    const dpr = Math.min(2, typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1);
    const w = Math.round(width * dpr), h = Math.round(height * dpr);
    if (el.width !== w) el.width = w;
    if (el.height !== h) el.height = h;
    const ctx = el.getContext('2d');
    if (ctx) drawPreview(ctx, plan, at, preview.images, preview.map, endRows, w, h, drawnMark);
  }, [plan, at, preview, width, height, endRows, drawnMark, markFonts]);

  useEffect(() => {
    if (!playing || !plan) return undefined;
    let raf = 0;
    const startAt = performance.now() - (at / plan.fps) * 1000;
    const tick = (now: number) => {
      const index = Math.floor(((now - startAt) / 1000) * plan.fps);
      if (index >= plan.frameCount - 1) { setAt(plan.frameCount - 1); setPlaying(false); return; }
      setAt(index);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, plan]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = () => {
    if (!plan) return;
    if (!playing && at >= plan.frameCount - 1) setAt(0);
    setPlaying((p) => !p);
  };
  const time = say('videoTime', { at: SECONDS.format(plan ? at / plan.fps : 0), total: SECONDS.format(plan ? plan.durationSeconds : settings.seconds) });
  const playLabel = playing ? T.videoPause : T.videoPlay;
  const failed = preview.plan && !preview.plan.ok ? T[reasonWord(preview.plan.reason)] : null;

  return (
    <div className="v3-video" data-testid="v3-share-video">
      {!phone && <StyleChoice settings={settings} onSettings={onSettings} phone={false} />}
      <div className="v3-video-main">
        <div className="v3-video-board">
          {isZoom(settings.style) && !reducedMotion && <StartFrame settings={settings} onSettings={onSettings} preview={preview} phone={phone} />}
          <figure className="v3-video-figure">
            {!phone && <figcaption className="v3-muted v3-small">{say('videoPreview', { shape: settings.shape })}</figcaption>}
            <div className="v3-video-screen" style={{ width, height }}>
              {plan ? <canvas ref={canvas} className="v3-video-canvas" data-testid="v3-video-preview" role="img" aria-label={say('videoPreview', { shape: settings.shape })} />
                : <div className="v3-share-waiting">{failed ?? T.sharePreviewWaiting}</div>}
            </div>
          </figure>
        </div>
        {plan && (
          <div className="v3-video-timeline">
            {/* Play and the length sit under the picture on a phone too: nothing is drawn over the photo. */}
            <button type="button" className="v3-video-play" aria-label={playLabel} title={playLabel} onClick={toggle} data-testid="v3-video-play">{playing ? '❚❚' : '▶'}</button>
            <input type="range" min={0} max={Math.max(0, frames - 1)} step={1} value={at} aria-label={T.videoTimeline} title={T.videoTimeline} aria-valuetext={time}
              onChange={(event) => { setPlaying(false); setAt(Number(event.currentTarget.value)); }} data-testid="v3-video-scrub" />
            <span className="v3-video-time" aria-hidden="true">{time}</span>
            {phone && <span className="v3-video-length-note v3-muted v3-small">{say('videoSeconds', { n: settings.seconds })} · {settings.shape}</span>}
          </div>
        )}
      </div>
    </div>
  );
}

/** The Video panel (desktop dock) or sheet (phone). */
export function VideoPanelControls({ settings, onSettings, onReset, preview, photo, phone, support, mark = null }: {
  settings: VideoSettings; onSettings: (s: VideoSettings) => void; onReset?: () => void; preview: VideoPreview; photo: V3Photo; phone: boolean; support: VideoSupport;
  mark?: CarouselMark | null;
}) {
  const plan = preview.plan && preview.plan.ok ? preview.plan : null;
  const raw = settings.style === 'rawVsEdit' ? rawSideOf(photo) : null;
  const seg = <V extends string>(label: string, values: readonly V[], value: V, word: (v: V) => string, tip: (v: V) => string, pick: (v: V) => void, id?: string) => (
    <div className="v3-share-seg" role="radiogroup" aria-label={label} data-testid={id}>
      {values.map((v) => <button key={v} type="button" role="radio" aria-checked={value === v} title={tip(v)} onClick={() => pick(v)}>{word(v)}</button>)}
    </div>
  );
  const shape = (
    <>
      {!phone && <h3 className="v3-small-heading">{T.videoShape}</h3>}
      {seg(T.videoShape, VIDEO_SHAPES, settings.shape, (s) => s, (s) => say('videoShapeTip', { shape: s }), (s) => onSettings(changeVideo(settings, { shape: s })), 'v3-video-shape')}
    </>
  );
  const length = (
    <label className="v3-share-slider v3-video-length" title={T.videoLengthTip}>
      <span>{T.videoLength}</span>
      <input type="range" min={6} max={15} step={1} value={settings.seconds} data-testid="v3-video-length"
        onChange={(event) => onSettings(changeVideo(settings, { seconds: Number(event.currentTarget.value) }))} />
      <output>{say('videoSeconds', { n: settings.seconds })}</output>
    </label>
  );
  return (
    <div className="v3-video-panel">
      {phone && <StyleChoice settings={settings} onSettings={onSettings} phone />}
      {phone ? <>{length}{shape}</> : <>{shape}{length}</>}
      <h3 className="v3-small-heading">{T.videoMovement}</h3>
      {seg(T.videoMovement, ['calm', 'lively'] as const, settings.easing, (e) => (e === 'calm' ? T.videoCalm : T.videoLively),
        (e) => (e === 'calm' ? T.videoCalmTip : T.videoLivelyTip), (easing) => onSettings(changeVideo(settings, { easing })))}
      {settings.style === 'beforeAfter' && (
        <>
          <h3 className="v3-small-heading">{T.videoTransition}</h3>
          {seg(T.videoTransition, ['wipe', 'crossfade'] as const, settings.blend, (b) => (b === 'wipe' ? T.videoWipe : T.videoCrossfade),
            (b) => (b === 'wipe' ? T.videoWipe : T.videoCrossfade), (blend) => onSettings(changeVideo(settings, { blend })))}
        </>
      )}
      <label className="v3-check" title={T.videoOverlayEndTip}>
        <input type="checkbox" checked={settings.overlayEnd} onChange={(event) => onSettings(changeVideo(settings, { overlayEnd: event.currentTarget.checked }))} data-testid="v3-video-overlay-end" />
        <span>{T.videoOverlayEnd}</span>
      </label>
      <label className="v3-check" title={T.videoOnFormatsTip}>
        <input type="checkbox" checked={settings.onFormats} onChange={(event) => onSettings(changeVideo(settings, { onFormats: event.currentTarget.checked }))} data-testid="v3-video-on-formats" />
        <span>{T.videoOnFormats}</span>
      </label>
      {raw && raw !== 'rawDecode' && <p className="v3-small" role="note"><Icon name="warning" size={14} /> {raw === 'embeddedPreview' ? T.videoRawIsPreview : T.videoRawIsOriginal}</p>}
      {plan && plan.notices.length > 0 && (
        <details className="v3-small" data-testid="v3-video-notices-fold">
          <summary>{say('videoNoticesSummary', { n: plan.notices.length })}</summary>
          <ul className="v3-plain-list" data-testid="v3-video-notices">
            {plan.notices.map((notice) => <li key={notice}><Icon name="warning" size={14} /> {T[NOTICE_WORDS[notice]]}</li>)}
          </ul>
        </details>
      )}
      <label className="v3-check" title={mark ? T.videoMarkTip : T.shareMarkNone}>
        <input type="checkbox" checked={!!settings.mark && !!mark} disabled={!mark} onChange={(event) => onSettings(changeVideo(settings, { mark: event.currentTarget.checked }))} data-testid="v3-video-mark" />
        <span>{T.shareMarkOn}</span>
      </label>
      {!mark && <p className="v3-muted v3-small">{T.shareMarkNone}</p>}
      {settings.shape === '16:9' && <p className="v3-muted v3-small">{T.videoShapeLandscape}</p>}
      {/* What the save makes, before saving: the plan's own size, length and frame count (the very plan the job uses). */}
      {plan && preview.exact && <p className="v3-small" data-testid="v3-video-will-save">{say('willSaveVideo', { width: plan.output.width, height: plan.output.height, seconds: plan.durationSeconds, frames: plan.frameCount })}</p>}
      <p className="v3-muted v3-small">{phone ? T.videoSilentPhone : T.videoSilent}</p>
      {support.state === 'checking' && <p className="v3-muted v3-small" role="status">{T.videoChecking}</p>}
      {support.state === 'no' && <p className="v3-small" role="status" data-testid="v3-video-unsupported"><Icon name="warning" size={14} /> {T.videoNoEncoder}</p>}
      {onReset && <button type="button" className="v3-button v3-small" title={T.videoResetDefaults} onClick={onReset} data-testid="v3-video-reset-defaults">{T.videoResetDefaults}</button>}
    </div>
  );
}

/** The ▶ video card on the Formats canvas ("Also show on the Formats canvas"): opens the Video tab. */
export function VideoCard({ settings, onOpen, compact }: { settings: VideoSettings; onOpen: () => void; compact: boolean }) {
  const ratio = shapeRatio(settings.shape);
  const words = say('videoCard', { shape: settings.shape, seconds: settings.seconds });
  if (compact) {
    return <button type="button" className="v3-share-chip" title={T.videoCardTip} onClick={onOpen} data-testid="v3-share-video-card">▶ {words}</button>;
  }
  return (
    <button type="button" className="v3-video-card" title={T.videoCardTip} onClick={onOpen} data-testid="v3-share-video-card">
      <span className="v3-video-card-shape" style={{ aspectRatio: String(ratio) }} aria-hidden="true">▶</span>
      <span>{words}</span>
    </button>
  );
}
