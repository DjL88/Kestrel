/**
 * The P6b More tools as a list P6a's MoreTab can show beside its own (Crop, Local areas, History): each entry is the
 * tool's id, its words and its component, which takes the tab slot props plus `onBack`. Until MoreTab lands,
 * `MoreToolsList` is the More tab body: a fixed list, each tool opening in the same panel with "‹ More" (and Esc) to go back.
 */
import { useEffect, useRef, useState, type ComponentType } from 'react';
import type { EditTabSlotProps } from '../editTabSlots';
import { T, type TextKey } from '../text';
import { CopyToSimilar } from './CopyToSimilar';
import { CurveTool } from './CurveTool';
import { DetailTool } from './DetailTool';
import { HealTool } from './HealTool';
import { MixerTool } from './MixerTool';
import './tools.css';

export type P6bToolId = 'curve' | 'mixer' | 'heal' | 'detail' | 'copy';
export type MoreToolProps = EditTabSlotProps & { onBack: () => void };

export interface MoreToolEntry { id: P6bToolId; label: TextKey; tip: TextKey; Component: ComponentType<MoreToolProps> }

/** In the order the spec lists them (More: … Tone curve, Colour mixer, Spot heal, Detail at 100%, … Copy to similar). */
export const P6B_TOOLS: readonly MoreToolEntry[] = [
  { id: 'curve', label: 'toolCurve', tip: 'toolCurveTip', Component: CurveTool },
  { id: 'mixer', label: 'toolMixer', tip: 'toolMixerTip', Component: MixerTool },
  { id: 'heal', label: 'toolHeal', tip: 'toolHealTip', Component: HealTool },
  { id: 'detail', label: 'toolDetail', tip: 'toolDetailTip', Component: DetailTool },
  { id: 'copy', label: 'toolCopy', tip: 'toolCopyTip', Component: CopyToSimilar },
];

/** Which tools hold changes on this photo (shown as the word "Changed", never colour alone). */
function changedTools(props: EditTabSlotProps): Set<P6bToolId> {
  const out = new Set<P6bToolId>();
  const recipe = props.recipe;
  if (recipe?.curve && recipe.curve.some(([x, y]) => Math.abs(x - y) > 1e-6)) out.add('curve');
  if (recipe?.mixer && [recipe.mixer.hue, recipe.mixer.saturation, recipe.mixer.luminance].some((list) => list.some((v) => v !== 0))) out.add('mixer');
  if (recipe?.heal?.some((spot) => !spot.hidden)) out.add('heal');
  return out;
}

export function MoreToolsList(props: EditTabSlotProps) {
  const [open, setOpen] = useState<P6bToolId | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const returnTo = useRef<P6bToolId | null>(null);
  useEffect(() => {
    if (open || !returnTo.current) return;
    listRef.current?.querySelector<HTMLButtonElement>(`[data-tool="${returnTo.current}"]`)?.focus();
    returnTo.current = null;
  }, [open]);
  const entry = P6B_TOOLS.find((tool) => tool.id === open);
  if (entry) {
    const { Component } = entry;
    return <Component {...props} onBack={() => { returnTo.current = entry.id; setOpen(null); }} />;
  }
  const changed = changedTools(props);
  return (
    <nav className="v3-more-tools" aria-label={T.toolsTitle} data-testid="v3-more-tools">
      <h3 className="v3-tool-title">{T.toolsTitle}</h3>
      <ul ref={listRef}>
        {P6B_TOOLS.map((tool) => (
          <li key={tool.id}>
            <button type="button" className="v3-more-tool" data-tool={tool.id} data-testid={`v3-more-${tool.id}`} title={T[tool.tip]} onClick={() => setOpen(tool.id)}>
              <span className="v3-more-tool-words">
                <b>{T[tool.label]}</b>
                <span className="v3-muted">{T[tool.tip]}</span>
              </span>
              {changed.has(tool.id) && <span className="v3-tab-changed"><span aria-hidden="true" className="v3-dot" /><span>{T.tabChanged}</span></span>}
              <span aria-hidden="true" className="v3-more-tool-go">›</span>
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
