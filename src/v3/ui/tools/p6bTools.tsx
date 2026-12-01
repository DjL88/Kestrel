/**
 * The P6b More tools: each entry is the tool's id, its words and its component, which takes the tab slot props plus
 * `onBack`. MoreTab lists them beside History.
 */
import type { ComponentType } from 'react';
import type { EditTabSlotProps } from '../editTabSlots';
import { effectsChanged, gradeChanged } from '../effectsLogic';
import { T, type TextKey } from '../text';
import { CopyToSimilar } from './CopyToSimilar';
import { CurveTool } from './CurveTool';
import { DetailTool } from './DetailTool';
import { EffectsTool } from './EffectsTool';
import { GradeTool } from './GradeTool';
import { HealTool } from './HealTool';
import { MixerTool } from './MixerTool';
import { StylesTool } from './StylesTool';
import './tools.css';

export type P6bToolId = 'styles' | 'curve' | 'mixer' | 'grade' | 'effects' | 'heal' | 'detail' | 'copy';
export type MoreToolProps = EditTabSlotProps & { onBack: () => void };

export interface MoreToolEntry { id: P6bToolId; label: TextKey; tip: TextKey; Component: ComponentType<MoreToolProps> }

/** In the order the spec lists them (More: … Tone curve, Colour mixer, Spot heal, Detail at 100%, … Copy to similar). */
export const P6B_TOOLS: readonly MoreToolEntry[] = [
  // Styles first: looks on top of Auto (owner, 30 Nov 2026).
  { id: 'styles', label: 'toolStyles', tip: 'toolStylesTip', Component: StylesTool },
  { id: 'curve', label: 'toolCurve', tip: 'toolCurveTip', Component: CurveTool },
  { id: 'mixer', label: 'toolMixer', tip: 'toolMixerTip', Component: MixerTool },
  // V2's Colour grading and Effects (dehaze, vignette, grain) back (owner, 1 Dec 2026).
  { id: 'grade', label: 'toolGrade', tip: 'toolGradeTip', Component: GradeTool },
  { id: 'effects', label: 'toolEffects', tip: 'toolEffectsTip', Component: EffectsTool },
  { id: 'heal', label: 'toolHeal', tip: 'toolHealTip', Component: HealTool },
  { id: 'detail', label: 'toolDetail', tip: 'toolDetailTip', Component: DetailTool },
  { id: 'copy', label: 'toolCopy', tip: 'toolCopyTip', Component: CopyToSimilar },
];

/** Which tools hold changes on this photo (shown as the word "Changed", never colour alone). */
export function changedTools(props: EditTabSlotProps): Set<P6bToolId> {
  const out = new Set<P6bToolId>();
  const recipe = props.recipe;
  if (recipe?.curve && recipe.curve.some(([x, y]) => Math.abs(x - y) > 1e-6)) out.add('curve');
  if (recipe?.mixer && [recipe.mixer.hue, recipe.mixer.saturation, recipe.mixer.luminance].some((list) => list.some((v) => v !== 0))) out.add('mixer');
  if (gradeChanged(recipe)) out.add('grade');
  if (effectsChanged(recipe)) out.add('effects');
  if (recipe?.heal?.some((spot) => !spot.hidden)) out.add('heal');
  return out;
}
