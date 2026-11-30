/**
 * The bodies of Edit's fixed tabs beyond Auto. P6 owns Adjust, Masks, Frame and More: it replaces the placeholders in
 * `EDIT_TAB_BODIES` with its own components, which take the agreed props `EditTabSlotProps`.
 *
 * Until P6 lands, Adjust shows the existing Fine-tune sliders (src/v3/ui/sliders.ts, one Undo step per release) so the
 * photo can still be adjusted by hand; Masks, Frame and More say they come next.
 */
import type { ComponentType } from 'react';
import type { PhotoEdit } from '../../core/photoEdits';
import type { V3Engine, V3Photo } from '../contract';
import type { BrushFeel, PointerKind } from './input/pen';
import { CommitSlider } from './CommitSlider';
import type { EditTab } from './photoKeys';
import { SLIDERS, sliderPatch, sliderValue } from './sliders';
import { T, signedValue } from './text';
import { MoreToolsList } from './tools/p6bTools';

/** A pen or brush point on the photo, as fractions of the picture (0..1), with the brush the pressure gives. */
export interface PhotoPenPoint { fx: number; fy: number; feel: BrushFeel; erase: boolean; kind: PointerKind }

/** What a tab that paints on the photo hands the canvas (P6's brush masks and heal). */
export interface PhotoPen {
  /** The brush as set, size in screen px at the current zoom, flow 0..1. */
  brush: () => BrushFeel;
  /** The desktop brush also paints with the mouse (a pen always paints; a finger always moves the photo). */
  mousePaints?: boolean;
  onStrokeStart?: (point: PhotoPenPoint) => void;
  onStrokeMove?: (point: PhotoPenPoint) => void;
  onStrokeEnd?: (point: PhotoPenPoint | null) => void;
}

/** The props every tab body gets (agreed with P6). */
export interface EditTabSlotProps {
  engine: V3Engine;
  id: string;
  photo: V3Photo;
  recipe: PhotoEdit | null;
  /** A live draft for the GPU preview while a control moves (no history); null ends it. */
  onDraft: (recipe: PhotoEdit | null) => void;
  /** Called after the tab made its one engine call for a released control (the draft then waits for Exact). */
  onCommit: () => void;
  /** Ask the canvas to route pen and mouse strokes to this tab (null gives the photo back to pan and zoom). */
  setPen: (pen: PhotoPen | null) => void;
}

function AdjustPlaceholder({ engine, id, photo, recipe, onCommit }: EditTabSlotProps) {
  const ready = photo.edit.status === 'ready' || photo.edit.status === 'left-as-shot';
  return (
    <div className="v3-tab-placeholder" data-testid="v3-adjust-placeholder">
      {SLIDERS.map((spec) => (
        <CommitSlider key={spec.field} label={T[spec.label]} min={spec.min} max={spec.max} step={spec.step}
          value={sliderValue(recipe, spec.field)} format={signedValue} disabled={!ready || !recipe}
          onCommit={(value) => { engine.updateRecipe(id, sliderPatch(spec, value)); onCommit(); }} />
      ))}
    </div>
  );
}

function ComingNext() {
  return <p className="v3-muted v3-tab-placeholder" data-testid="v3-tab-coming">{T.tabComing}</p>;
}

/** P6 replaces these entries. Auto is P5's own tab and is not listed. */
export const EDIT_TAB_BODIES: Record<Exclude<EditTab, 'auto'>, ComponentType<EditTabSlotProps>> = {
  adjust: AdjustPlaceholder,
  masks: ComingNext,
  frame: ComingNext,
  more: MoreToolsList, // P6b's tools until P6a's MoreTab lists them (P6B_TOOLS in tools/p6bTools.tsx)
};
