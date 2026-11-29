/**
 * Adjust: the full sliders in four groups (Light, Colour, Detail, Noise), one group open at a time so the panel is
 * never a wall of sliders. Every slider commits on release, as one Undo step. Ranges stay inside what the renderer
 * accepts (src/core/photoEdits.ts and src/v3/ui/sliders.ts).
 */
import { useState } from 'react';
import type { V3Engine, V3Photo } from '../../v3/contract';
import type { PhotoEdit } from '../../core/photoEdits';
import { CommitSlider } from '../../v3/ui/CommitSlider';
import { signedValue } from '../../v3/ui/text';

type Field = 'exposure' | 'contrast' | 'highlights' | 'shadows' | 'whites' | 'blacks' | 'warmth' | 'tint' | 'vibrance' | 'colour' | 'texture' | 'clarity' | 'sharpen' | 'dehaze' | 'denoiseOwn' | 'denoise';
interface Spec { field: Field; label: string; min: number; max: number; step: number }

export const GROUPS: readonly { name: string; sliders: readonly Spec[] }[] = [
  { name: 'Light', sliders: [
    { field: 'exposure', label: 'Exposure', min: -5, max: 5, step: 0.05 },
    { field: 'contrast', label: 'Contrast', min: -2, max: 2, step: 0.05 },
    { field: 'highlights', label: 'Highlights', min: -2, max: 2, step: 0.05 },
    { field: 'shadows', label: 'Shadows', min: -2, max: 2, step: 0.05 },
    { field: 'whites', label: 'Whites', min: -2, max: 2, step: 0.05 },
    { field: 'blacks', label: 'Blacks', min: -2, max: 2, step: 0.05 },
  ] },
  { name: 'Colour', sliders: [
    { field: 'warmth', label: 'Warmth', min: -1, max: 1, step: 0.05 },
    { field: 'tint', label: 'Tint', min: -2, max: 2, step: 0.05 },
    { field: 'vibrance', label: 'Vibrance', min: -2, max: 2, step: 0.05 },
    { field: 'colour', label: 'Saturation', min: -2, max: 2, step: 0.05 },
  ] },
  { name: 'Detail', sliders: [
    { field: 'texture', label: 'Texture', min: -2, max: 2, step: 0.05 },
    { field: 'clarity', label: 'Clarity', min: -2, max: 2, step: 0.05 },
    { field: 'sharpen', label: 'Sharpen', min: 0, max: 2, step: 0.05 },
    { field: 'dehaze', label: 'Dehaze', min: -2, max: 2, step: 0.05 },
  ] },
  { name: 'Noise', sliders: [
    { field: 'denoiseOwn', label: 'Noise reduction', min: 0, max: 2, step: 0.05 },
    { field: 'denoise', label: 'Colour noise', min: 0, max: 2, step: 0.05 },
  ] },
];

const valueOf = (recipe: PhotoEdit | null, field: Field) => {
  const v = recipe ? (recipe[field] as number | undefined) : undefined;
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
};

export function AdjustPanel({ engine, photo }: { engine: V3Engine; photo: V3Photo }) {
  const [open, setOpen] = useState<string | null>(null);
  const ready = (photo.edit.status === 'ready' || photo.edit.status === 'left-as-shot') && Boolean(photo.edit.recipe);
  return (
    <section className="v4-adjust" aria-label="Adjust">
      {GROUPS.map((group) => {
        const isOpen = open === group.name;
        return (
          <div key={group.name} className="v4-group">
            <button type="button" className="v4-group-head" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : group.name)}>
              <span aria-hidden="true">{isOpen ? '▾' : '▸'}</span><span>{group.name}</span>
            </button>
            {isOpen && (
              <div className="v3-panel-block">
                {group.sliders.map((spec) => (
                  <CommitSlider key={spec.field} label={spec.label} min={spec.min} max={spec.max} step={spec.step}
                    value={valueOf(photo.edit.recipe, spec.field)} format={signedValue} disabled={!ready}
                    onCommit={(value) => {
                      const clamped = Math.min(spec.max, Math.max(spec.min, value));
                      engine.updateRecipe(photo.id, { [spec.field]: Math.round(clamped * 100) / 100 } as Partial<PhotoEdit>);
                    }} />
                ))}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}
