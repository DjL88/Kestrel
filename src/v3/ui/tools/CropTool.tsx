/**
 * Edit's Frame tab (owner decision, wireframe comments 30 Nov 2026): the base frame every Share shape starts from.
 * Straighten, quarter turns, a ratio (As shot, Free, 4:5, 1:1, 3:2, 16:9), "Frame on subject", number fields for every
 * edge and the angle, and a true preview of the result. Nothing is applied until Done, which is one Undo step; Esc
 * puts the frame back as it was. The photo shows whole with the frame drawn on it; drag on the photo to move the
 * frame, or drag a corner to resize it. Arrow keys on the preview move it, Shift+arrows resize it.
 *
 * Not here (contract need): Flip. `PhotoFraming` has no mirror field, so the export could not carry one.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { DEFAULT_FRAMING, drawFramedPhoto, type PhotoFraming } from '../../../core/photoFraming';
import {
  baseFrameForRect, basePixels, baseRect, cleanBaseFrame, frameFields, frameOnSubject, MAX_STRAIGHTEN, nudgeFrame, uprightSize,
  withFrameFields, type FrameFields, type FrameRect,
} from '../../../core/v3Framing';
import { RATIO_CHOICES, ratioChoiceOf, ratioFor, turnFrame, uprightToStored, type RatioChoice } from '../adjustLogic';
import { CommitSlider } from '../CommitSlider';
import type { EditTabSlotProps, PhotoPenPoint } from '../editTabSlots';
import { namedStep } from '../historyStore';
import { useSay } from '../shellContext';
import { T, num, say, type TextKey } from '../text';
import { CropOverlay } from './CropOverlay';
import { analyseUprightLines, lumaFromRgba, proposePerspective, proposeUpright, type PerspectiveMode, type UprightMode } from '../../../core/uprightLines';
import { cleanPerspective, MAX_PERSPECTIVE } from '../../../core/perspective';
import { previewOn, previewsVersion, subscribePreviews } from '../../../core/previewFeatures';

/** Straight lines in the preview (long side 384 px), or null when the picture can't be read. */
async function readLines(url: string) {
  const img = new Image();
  img.src = url;
  await img.decode();
  const scale = Math.min(1, 384 / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale)), h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, w, h);
  return analyseUprightLines(lumaFromRgba(ctx.getImageData(0, 0, w, h).data, w, h), w, h);
}

async function readUpright(url: string, mode: UprightMode) {
  const lines = await readLines(url);
  return lines ? proposeUpright(lines, mode) : null;
}

/** This device's Frame perspective switch (off by default): with it off the tab is exactly as before. */
function usePerspectiveOn(): boolean {
  return useSyncExternalStore(subscribePreviews, () => `${previewsVersion()}:${previewOn('framePerspective')}`, () => 'off').endsWith('true');
}

const RATIO_WORDS: Record<RatioChoice, TextKey> = { shot: 'frameShot', free: 'frameFree', r45: 'frame45', r11: 'frame11', r32: 'frame32', r169: 'frame169' };
const FIELD_WORDS: Record<keyof FrameFields, TextKey> = { x: 'frameX', y: 'frameY', width: 'frameWidth', height: 'frameHeight', angle: 'frameAngle' };
const same = (a: PhotoFraming, b: PhotoFraming) => JSON.stringify(cleanBaseFrame(a)) === JSON.stringify(cleanBaseFrame(b));
const isWhole = (f: PhotoFraming) => same(f, DEFAULT_FRAMING);

export function CropTool({ engine, id, photo, setPen }: EditTabSlotProps) {
  const tell = useSay();
  const perspectiveOn = usePerspectiveOn();
  const saved = useMemo(() => cleanBaseFrame(photo.edit.framing ?? DEFAULT_FRAMING), [photo.edit.framing]);
  const [pending, setPending] = useState<PhotoFraming>(saved);
  useEffect(() => setPending(saved), [saved, id]);
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const pixels = photo.edit.pixels ?? natural;
  const ready = photo.edit.status === 'ready' || photo.edit.status === 'left-as-shot';
  const width = pixels?.width ?? 0, height = pixels?.height ?? 0;
  const up = uprightSize(width || 1, height || 1, pending.turns);
  const rect: FrameRect = pixels ? baseRect(width, height, pending) : { x0: 0, y0: 0, x1: 1, y1: 1 };
  const changed = !same(pending, saved);

  // Drag on the photo: move the frame, or from near a corner resize it (the opposite corner stays).
  const drag = useRef<{ start: { x: number; y: number }; rect: FrameRect; corner: 'tl' | 'tr' | 'bl' | 'br' | null } | null>(null);
  const latest = useRef({ pending, width, height });
  latest.current = { pending, width, height };
  useEffect(() => {
    if (!ready || !pixels) { setPen(null); return undefined; }
    const toUpright = (p: PhotoPenPoint) => {
      const turns = latest.current.pending.turns;
      const r = uprightToStored({ x0: p.fx, y0: p.fy, x1: p.fx, y1: p.fy }, (4 - (((turns % 4) + 4) % 4)) % 4);
      return { x: r.x0, y: r.y0 };
    };
    setPen({
      brush: () => ({ size: 0, flow: 1 }),
      mousePaints: true,
      onStrokeStart: (p) => {
        const { pending: f, width: w, height: h } = latest.current;
        const at = toUpright(p);
        const r = baseRect(w, h, f);
        const near = (x: number, y: number) => Math.abs(at.x - x) < 0.06 && Math.abs(at.y - y) < 0.06;
        const corner = near(r.x0, r.y0) ? 'tl' : near(r.x1, r.y0) ? 'tr' : near(r.x0, r.y1) ? 'bl' : near(r.x1, r.y1) ? 'br' : null;
        drag.current = { start: at, rect: r, corner };
      },
      onStrokeMove: (p) => {
        const d = drag.current;
        if (!d) return;
        const { pending: f, width: w, height: h } = latest.current;
        const at = toUpright(p);
        const dx = at.x - d.start.x, dy = at.y - d.start.y;
        let next: FrameRect;
        if (d.corner) {
          const r = { ...d.rect };
          if (d.corner === 'tl' || d.corner === 'bl') r.x0 = Math.min(r.x1 - 0.08, Math.max(0, r.x0 + dx)); else r.x1 = Math.max(r.x0 + 0.08, Math.min(1, r.x1 + dx));
          if (d.corner === 'tl' || d.corner === 'tr') r.y0 = Math.min(r.y1 - 0.08, Math.max(0, r.y0 + dy)); else r.y1 = Math.max(r.y0 + 0.08, Math.min(1, r.y1 + dy));
          next = r;
        } else {
          const rw = d.rect.x1 - d.rect.x0, rh = d.rect.y1 - d.rect.y0;
          const x0 = Math.min(1 - rw, Math.max(0, d.rect.x0 + dx)), y0 = Math.min(1 - rh, Math.max(0, d.rect.y0 + dy));
          next = { x0, y0, x1: x0 + rw, y1: y0 + rh };
        }
        // A corner drag frees the ratio; a move keeps the shape exactly.
        setPending(d.corner ? baseFrameForRect(w, h, f, next) : { ...f, x: (next.x0 + next.x1) / 2, y: (next.y0 + next.y1) / 2 });
      },
      onStrokeEnd: () => { drag.current = null; },
    });
    return () => setPen(null);
  }, [ready, Boolean(pixels), setPen]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!ready) return <p className="v3-muted v3-studio-note">{T.studioNotReady}</p>;

  const choose = (choice: RatioChoice) => {
    if (!pixels) return;
    if (choice === 'free') { setPending(baseFrameForRect(width, height, pending, rect)); return; }
    setPending(cleanBaseFrame({ ratio: ratioFor(choice, up.width, up.height), turns: pending.turns, straighten: pending.straighten, perspective: pending.perspective, x: 0.5, y: 0.5 }));
  };
  const onSubject = () => {
    const subject = photo.edit.auto?.subject;
    if (!pixels) return;
    const made = frameOnSubject(width, height, pending, subject ? { box: subject.box, confidence: subject.confidence } : null);
    if (made.ok) setPending(made.framing); else tell('info', T.frameSubjectUnsure);
  };
  // Upright-style Auto level / Auto vertical: lines are read on the untouched picture, so turns are accounted for here.
  const autoUpright = (mode: UprightMode) => {
    const url = photo.edit.afterUrl ?? photo.thumbUrl;
    if (!url) { tell('info', T.frameUprightUnknown); return; }
    readUpright(url, mode).then((p) => {
      if (!p || p.kind === 'unknown') { tell('info', T.frameUprightUnknown); return; }
      const angle = Math.max(-MAX_STRAIGHTEN, Math.min(MAX_STRAIGHTEN, p.straighten));
      setPending((f) => ({ ...f, straighten: angle }));
      const words = { angle: num(angle), lines: num(p.lines), keystone: num(p.keystoneDegrees ?? 0) };
      tell('info', p.keystoneDegrees && p.keystoneDegrees >= 1 ? say('frameUprightKeystone', words) : say('frameUprightDone', words));
    }).catch(() => tell('info', T.frameUprightUnknown));
  };
  // Auto vertical and Auto full with the perspective switch on: turn and pull converging lines parallel (a suggestion).
  const autoPerspective = (mode: PerspectiveMode) => {
    const url = photo.edit.afterUrl ?? photo.thumbUrl;
    if (!url) { tell('info', T.frameUprightUnknown); return; }
    readLines(url).then((lines) => {
      const p = lines ? proposePerspective(lines, mode) : null;
      if (!p || p.kind === 'unknown') { tell('info', T.frameUprightUnknown); return; }
      const angle = Math.max(-MAX_STRAIGHTEN, Math.min(MAX_STRAIGHTEN, p.straighten));
      const keystone = cleanPerspective(p.perspective);
      setPending((f) => { const { perspective: _drop, ...rest } = f; return { ...rest, straighten: angle, ...(keystone ? { perspective: keystone } : {}) }; });
      tell('info', say('frameUprightFull', { angle: num(angle), vertical: num(p.perspective.vertical), horizontal: num(p.perspective.horizontal), lines: num(p.lines) }));
    }).catch(() => tell('info', T.frameUprightUnknown));
  };
  const setKeystone = (key: 'vertical' | 'horizontal', value: number) => setPending((f) => {
    const next = cleanPerspective({ vertical: f.perspective?.vertical ?? 0, horizontal: f.perspective?.horizontal ?? 0, [key]: value });
    const { perspective: _drop, ...rest } = f;
    return next ? { ...rest, perspective: next } : rest;
  });
  const done = () => {
    const shape = T[RATIO_WORDS[ratioChoiceOf(pending, up.width, up.height)]];
    const label = isWhole(pending) ? T.histFrameWhole : say('histFrame', { shape });
    namedStep(engine, id, label, () => engine.setFraming(id, isWhole(pending) ? null : pending));
  };
  const onKeys = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape' && changed) { event.preventDefault(); event.stopPropagation(); setPending(saved); return; }
    if (event.key === 'Enter' && changed && event.target === event.currentTarget) { event.preventDefault(); done(); return; }
    const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!arrow || !pixels || event.target !== event.currentTarget) return;
    event.preventDefault();
    event.stopPropagation();
    const nudged = nudgeFrame(width, height, pending, arrow[0], arrow[1], event.shiftKey, event.altKey);
    // A move keeps the chosen shape exactly (only the centre changes); Shift+arrows resize, which frees the ratio.
    setPending(event.shiftKey ? nudged : { ...pending, x: nudged.x, y: nudged.y });
  };
  const fields = pixels ? frameFields(width, height, pending) : null;
  const result = pixels ? basePixels(width, height, pending) : null;
  const chosen = ratioChoiceOf(pending, up.width, up.height);
  const shown = uprightToStored(rect, pending.turns);

  return (
    <div className="v3-frame-tool" data-testid="v3-frame" onKeyDown={(event) => { if (event.key === 'Escape' && changed) { event.preventDefault(); event.stopPropagation(); setPending(saved); } }}>
      <CropOverlay rect={shown} straighten={pending.turns % 2 ? 0 : pending.straighten} />
      <FramePreview url={photo.edit.afterUrl ?? photo.thumbUrl} framing={pending} onNatural={setNatural} onKeyDown={onKeys} />
      {result && <p className="v3-studio-result" data-testid="v3-frame-result">{say('frameResult', { width: num(result.width), height: num(result.height) })}</p>}

      <div className="v3-studio-pills" role="group" aria-label={T.frameShape}>
        {RATIO_CHOICES.map((choice) => (
          <button key={choice} type="button" className="v3-chip" aria-pressed={chosen === choice} onClick={() => choose(choice)} data-testid={`v3-frame-${choice}`}>
            {T[RATIO_WORDS[choice]]}
          </button>
        ))}
      </div>

      <CommitSlider label={T.frameStraighten} min={-MAX_STRAIGHTEN} max={MAX_STRAIGHTEN} step={0.1} value={pending.straighten}
        format={(v) => `${num(Math.round(v * 10) / 10)}°`} hint={T.tipStraighten} typeable testId="v3-frame-straighten"
        onDraft={(v) => setPending((f) => ({ ...f, straighten: v }))} onCommit={(v) => setPending((f) => ({ ...f, straighten: v }))} />

      {perspectiveOn && (['vertical', 'horizontal'] as const).map((key) => (
        <CommitSlider key={key} label={key === 'vertical' ? T.framePerspVertical : T.framePerspHorizontal} min={-MAX_PERSPECTIVE} max={MAX_PERSPECTIVE} step={0.1}
          value={pending.perspective?.[key] ?? 0} format={(v) => `${num(Math.round(v * 10) / 10)}°`} hint={T.tipPersp} typeable testId={`v3-frame-persp-${key}`}
          onDraft={(v) => setKeystone(key, v)} onCommit={(v) => setKeystone(key, v)} />
      ))}

      <div className="v3-row v3-studio-row">
        <button type="button" className="v3-button" onClick={() => setPending(turnFrame(pending, -1))} title={T.tipTurn} data-testid="v3-frame-left">↺ {T.frameTurnLeft}</button>
        <button type="button" className="v3-button" onClick={() => setPending(turnFrame(pending, 1))} title={T.tipTurn} data-testid="v3-frame-right">↻ {T.frameTurnRight}</button>
      </div>
      <div className="v3-row v3-studio-row">
        <button type="button" className="v3-button" onClick={() => autoUpright('level')} title={T.tipFrameAutoLevel} data-testid="v3-frame-auto-level">{T.frameAutoLevel}</button>
        <button type="button" className="v3-button" onClick={() => (perspectiveOn ? autoPerspective('vertical') : autoUpright('vertical'))} title={T.tipFrameAutoVertical} data-testid="v3-frame-auto-vertical">{T.frameAutoVertical}</button>
        {perspectiveOn && <button type="button" className="v3-button" onClick={() => autoPerspective('full')} title={T.tipFrameAutoFull} data-testid="v3-frame-auto-full">{T.frameAutoFull}</button>}
      </div>
      <div className="v3-row v3-studio-row">
        <button type="button" className="v3-button" onClick={onSubject} title={T.tipFrameOnSubject} data-testid="v3-frame-subject">{T.frameOnSubject}</button>
        <button type="button" className="v3-button v3-quiet" onClick={() => setPending({ ...DEFAULT_FRAMING })} data-testid="v3-frame-whole">{T.frameWhole}</button>
      </div>

      {fields && (
        <fieldset className="v3-number-fields" data-testid="v3-frame-fields">
          <legend className="v3-small-heading">{T.frameFields}</legend>
          {(Object.keys(FIELD_WORDS) as (keyof FrameFields)[]).map((key) => (
            <NumberField key={`${key}-${fields[key]}`} label={T[FIELD_WORDS[key]]} value={fields[key]} testId={`v3-frame-field-${key}`}
              onValue={(value) => setPending(withFrameFields(width, height, pending, { [key]: value }))} />
          ))}
        </fieldset>
      )}

      <p className="v3-hint">{T.frameHint}</p>
      {/* The one action bar every Edit sub-panel uses: sticky at the bottom, so Done never scrolls out of sight. */}
      <div className="v3-panel-actions" data-testid="v3-frame-actions">
        {changed && <p className="v3-studio-pending" data-testid="v3-frame-pending">{T.framePending}</p>}
        <button type="button" className="v3-button" disabled={!changed} aria-keyshortcuts="Escape" onClick={() => setPending(saved)} data-testid="v3-frame-cancel">{T.cancel}</button>
        <button type="button" className="v3-primary" disabled={!changed} onClick={done} data-testid="v3-frame-done">{T.frameDone}</button>
      </div>
    </div>
  );
}

/** A typed number that applies on Enter or leaving the field (each a pending change; Done makes the step). */
export function NumberField({ label, value, onValue, testId, step = 0.1 }: { label: string; value: number; onValue: (value: number) => void; testId?: string; step?: number }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const apply = () => {
    const n = Number(text.replace(',', '.'));
    if (Number.isFinite(n) && n !== value) onValue(n); else setText(String(value));
  };
  return (
    <label className="v3-number-field">
      <span>{label}</span>
      <input type="number" inputMode="decimal" step={step} value={text} data-testid={testId}
        onChange={(event) => setText(event.currentTarget.value)} onBlur={apply}
        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); apply(); } }} />
    </label>
  );
}

/** The framed result, drawn by the same framing maths the preview of every Share shape uses; focusable for the arrows. */
function FramePreview({ url, framing, onNatural, onKeyDown }: {
  url: string | null; framing: PhotoFraming; onNatural: (size: { width: number; height: number }) => void; onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    if (!url) return undefined;
    let live = true;
    const img = new Image();
    img.src = url;
    img.decode().then(() => { if (live) { setImage(img); onNatural({ width: img.naturalWidth, height: img.naturalHeight }); } }).catch(() => undefined);
    return () => { live = false; };
  }, [url]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!image || !canvas.current) return;
    const long = Math.max(image.naturalWidth, image.naturalHeight);
    try { drawFramedPhoto(image, canvas.current, framing, { scale: Math.min(1, 320 / long) * (1 / Math.max(0.08, framing.size ?? 1)) }); } catch { /* no canvas */ }
  }, [image, framing]);
  return (
    <div className="v3-frame-preview">
      <canvas ref={canvas} tabIndex={0} role="img" aria-label={`${T.frameFields}. ${T.frameHint}`} onKeyDown={onKeyDown} data-testid="v3-frame-preview" />
    </div>
  );
}
