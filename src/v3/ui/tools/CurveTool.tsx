/**
 * Point curve on the photo's tones (the PhotoEdit `curve`, the same table the GPU preview and the 16-bit export read).
 * Up to 8 points. Click the line to add a point and drag it; Tab moves between points and the arrows move the focused one
 * (Shift for bigger steps); Delete removes it; In and Out number fields place it by keyboard. Each release is one Undo step.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { CurvePoint } from '../../../core/curveMixer';
import type { EditTabSlotProps } from '../editTabSlots';
import { T, say } from '../text';
import {
  GENTLE_S, STRAIGHT_CURVE, V3_CURVE_POINTS, addCurvePoint, curveAt, curvePoints, isStraight, nudgeCurvePoint, placeCurvePoint, removeCurvePoint,
} from '../toolsLogic';
import { NumberField, ToolFrame, useTip } from './toolKit';

const SIZE = 240;
const PAD = 12;
const toX = (x: number) => PAD + x * SIZE;
const toY = (y: number) => PAD + (1 - y) * SIZE;
const pct = (v: number) => Math.round(v * 100);

export function CurveTool({ engine, id, photo, recipe, onDraft, onCommit, onBack }: EditTabSlotProps & { onBack: () => void }) {
  const ready = Boolean(recipe) && (photo.edit.status === 'ready' || photo.edit.status === 'left-as-shot');
  const saved = useMemo(() => curvePoints(recipe?.curve), [recipe?.curve]);
  const [points, setPoints] = useState<CurvePoint[]>(saved);
  const [selected, setSelected] = useState(1 < saved.length - 1 ? 1 : 0);
  const [note, setNote] = useState<string | null>(null);
  const busy = useRef(false);
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<number | null>(null);
  const pending = useRef<CurvePoint[] | null>(null);
  const graphTip = useTip(T.curveGraphTip);
  const gentleTip = useTip(T.curveGentleTip);

  // Undo, Redo or another photo: show what the recipe holds (never while the person is moving a point).
  useEffect(() => {
    if (busy.current) return;
    setPoints(saved);
    setSelected((at) => Math.min(at, saved.length - 1));
  }, [saved]);
  useEffect(() => () => onDraft(null), [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const draft = (next: CurvePoint[]) => {
    busy.current = true;
    pending.current = next;
    setPoints(next);
    if (recipe) onDraft({ ...recipe, curve: next });
  };
  const commit = (next: CurvePoint[] | null = pending.current) => {
    busy.current = false;
    pending.current = null;
    if (!next || !ready) return;
    if (JSON.stringify(next) === JSON.stringify(saved)) { onDraft(null); return; }
    engine.updateRecipe(id, { curve: next.map(([x, y]) => [x, y] as CurvePoint) });
    onCommit();
  };
  const commitNow = (next: CurvePoint[]) => { draft(next); commit(next); };

  const focusPoint = (index: number) => {
    window.requestAnimationFrame(() => svg.current?.querySelector<SVGElement>(`[data-point="${index}"]`)?.focus());
  };
  const atPointer = (event: ReactPointerEvent<SVGSVGElement>) => {
    const box = svg.current!.getBoundingClientRect();
    const scale = (SIZE + PAD * 2) / box.width;
    return { x: ((event.clientX - box.left) * scale - PAD) / SIZE, y: 1 - ((event.clientY - box.top) * scale - PAD) / SIZE };
  };

  const onPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!ready || event.button > 0) return;
    const target = (event.target as Element).closest('[data-point]');
    event.preventDefault();
    let index: number;
    if (target) index = Number(target.getAttribute('data-point'));
    else {
      const { x, y } = atPointer(event);
      const added = addCurvePoint(points, x, Math.abs(y - curveAt(points, x)) < 0.08 ? undefined : y);
      if (!added) { setNote(points.length >= V3_CURVE_POINTS ? T.curveFull : null); return; }
      setNote(null);
      index = added.index;
      draft(added.points);
    }
    setSelected(index);
    drag.current = index;
    svg.current?.setPointerCapture?.(event.pointerId);
    focusPoint(index);
  };
  const onPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (drag.current === null) return;
    const { x, y } = atPointer(event);
    draft(placeCurvePoint(pending.current ?? points, drag.current, x, y));
  };
  const onPointerUp = () => {
    if (drag.current === null) return;
    drag.current = null;
    commit();
  };

  const onPointKey = (index: number) => (event: KeyboardEvent<SVGElement>) => {
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault(); event.stopPropagation();
      const next = removeCurvePoint(points, index);
      if (!next) { setNote(T.curveEndsStay); return; }
      setNote(null);
      commitNow(next);
      const at = Math.max(0, index - 1);
      setSelected(at); focusPoint(at);
      return;
    }
    const next = nudgeCurvePoint(pending.current ?? points, index, event.key, event.shiftKey);
    if (!next) return;
    event.preventDefault();
    event.stopPropagation(); // the arrows move the point, never the photo
    draft(next);
  };
  const onPointKeyUp = (event: KeyboardEvent<SVGElement>) => {
    if (event.key.startsWith('Arrow')) { event.stopPropagation(); commit(); }
  };

  const path = useMemo(() => {
    const steps = 64;
    let d = '';
    for (let i = 0; i <= steps; i += 1) {
      const x = i / steps;
      d += `${i ? 'L' : 'M'}${toX(x).toFixed(1)},${toY(curveAt(points, x)).toFixed(1)}`;
    }
    return d;
  }, [points]);

  const current = points[selected] ?? points[0];
  const addMiddle = () => {
    let best = 0, gap = -1;
    for (let i = 0; i < points.length - 1; i += 1) if (points[i + 1][0] - points[i][0] > gap) { gap = points[i + 1][0] - points[i][0]; best = i; }
    const added = addCurvePoint(points, (points[best][0] + points[best + 1][0]) / 2);
    if (!added) { setNote(T.curveFull); return; }
    setNote(null);
    commitNow(added.points);
    setSelected(added.index);
    focusPoint(added.index);
  };

  return (
    <ToolFrame title={T.toolCurve} tip={T.toolCurveTip} onBack={onBack} testId="v3-tool-curve">
      <p className="v3-muted v3-tool-hint">{T.curveHint}</p>
      <div className="v3-curve-wrap">
        <svg ref={svg} className="v3-curve" viewBox={`0 0 ${SIZE + PAD * 2} ${SIZE + PAD * 2}`} role="group" aria-label={T.curveGraph}
          data-testid="v3-curve" data-points={JSON.stringify(points)} {...graphTip.props}
          onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
          <rect x={PAD} y={PAD} width={SIZE} height={SIZE} className="v3-curve-bg" />
          {[0.25, 0.5, 0.75].map((g) => (
            <g key={g} className="v3-curve-grid">
              <line x1={toX(g)} y1={PAD} x2={toX(g)} y2={PAD + SIZE} />
              <line x1={PAD} y1={toY(g)} x2={PAD + SIZE} y2={toY(g)} />
            </g>
          ))}
          <line x1={toX(0)} y1={toY(0)} x2={toX(1)} y2={toY(1)} className="v3-curve-diagonal" />
          <path d={path} className="v3-curve-line" />
          {points.map(([x, y], index) => (
            <g key={index} transform={`translate(${toX(x)} ${toY(y)})`}>
              <circle r={22} className="v3-curve-hit" data-point={index} />
              <circle r={index === selected ? 8 : 6} className={index === selected ? 'v3-curve-point is-selected' : 'v3-curve-point'}
                data-point={index} role="slider" tabIndex={0} aria-label={say('curvePoint', { n: index + 1 })}
                aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct(y)} aria-valuetext={say('curvePointValue', { x: pct(x), y: pct(y) })}
                aria-disabled={!ready} data-testid="v3-curve-point"
                onFocus={() => setSelected(index)} onKeyDown={onPointKey(index)} onKeyUp={onPointKeyUp} />
            </g>
          ))}
        </svg>
        {graphTip.node}
      </div>
      <div className="v3-tool-fields" role="group" aria-label={say('curvePoint', { n: selected + 1 })}>
        <span className="v3-tool-field-name">{say('curvePoint', { n: selected + 1 })}</span>
        <NumberField label={T.curveIn} value={pct(current[0])} min={0} max={100} step={1} testId="v3-curve-in"
          onCommit={(value) => commitNow(placeCurvePoint(points, selected, value / 100, current[1]))} />
        <NumberField label={T.curveOut} value={pct(current[1])} min={0} max={100} step={1} testId="v3-curve-out"
          onCommit={(value) => commitNow(placeCurvePoint(points, selected, current[0], value / 100))} />
      </div>
      {note && <p className="v3-tool-note" role="status">{note}</p>}
      <div className="v3-tool-row">
        <button type="button" className="v3-button v3-small" disabled={!ready || points.length >= V3_CURVE_POINTS} onClick={addMiddle} data-testid="v3-curve-add">{T.curveAdd}</button>
        <button type="button" className="v3-button v3-small" disabled={!ready || selected <= 0 || selected >= points.length - 1}
          onClick={() => { const next = removeCurvePoint(points, selected); if (next) { commitNow(next); setSelected(Math.max(0, selected - 1)); } }}
          data-testid="v3-curve-remove">{T.curveRemove}</button>
        <button type="button" className="v3-button v3-small" disabled={!ready} onClick={() => { commitNow(GENTLE_S()); setSelected(1); }} data-testid="v3-curve-gentle" {...gentleTip.props}>{T.curveGentle}</button>
        {gentleTip.node}
        <button type="button" className="v3-button v3-small" disabled={!ready || isStraight(points)} onClick={() => { commitNow(STRAIGHT_CURVE()); setSelected(0); }} data-testid="v3-curve-straight">{T.curveStraight}</button>
      </div>
    </ToolFrame>
  );
}
