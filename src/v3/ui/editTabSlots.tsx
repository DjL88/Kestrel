/**
 * The bodies of Edit's fixed tabs beyond Auto. P6 owns Adjust, Masks, Frame and More: it replaces the placeholders in
 * `EDIT_TAB_BODIES` with its own components, which take the agreed props `EditTabSlotProps`.
 *
 * P6a: Adjust (14 sliders, Light | Colour | Detail), Masks (local areas, brush with a pen), Frame (the base frame) and
 * More (History; P6b adds the curve, mixer, heal and Copy to similar there).
 */
import type { ComponentType } from 'react';
import type { PhotoEdit } from '../../core/photoEdits';
import type { V3Engine, V3Photo } from '../contract';
import type { BrushFeel, PointerKind } from './input/pen';
import { AdjustTab } from './AdjustTab';
import { MoreTab } from './MoreTab';
import type { EditTab } from './photoKeys';
import { CropTool } from './tools/CropTool';
import { LocalTool } from './tools/LocalTool';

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
  /** On a touch sheet, pin mask actions outside the scrolling tool body. */
  actionsHost?: HTMLElement | null;
}

/** P6a's tab bodies (Adjust, Masks, Frame, More with History). Auto is P5's own tab and is not listed. */
export const EDIT_TAB_BODIES: Record<Exclude<EditTab, 'auto'>, ComponentType<EditTabSlotProps>> = {
  adjust: AdjustTab,
  masks: LocalTool,
  frame: CropTool,
  more: MoreTab,
};
