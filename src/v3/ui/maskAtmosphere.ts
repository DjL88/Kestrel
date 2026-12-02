/** Non-generative V3 effect presets. Store ordinary mask geometry and tone edits, not a new render path. */
import type { Mask } from '../../core/maskTypes';
import { gradientLayer, nextMaskId, ovalLayer, type MaskBuild } from '../../core/v3Masks';

export const ATMOSPHERE_KINDS = ['light', 'haze'] as const;
export type AtmosphereKind = (typeof ATMOSPHERE_KINDS)[number];
const prefix = (kind: AtmosphereKind) => `v3-atmosphere-${kind}-`;
const BRIGHTNESS = 0.014;
const HAZE_CONTRAST = 0.012;
const HAZE_LIFT = 0.0035;

export function atmosphereKind(mask: Mask): AtmosphereKind | undefined {
  if (mask.kind === 'radial' && mask.id.startsWith(prefix('light'))) return 'light';
  if (mask.kind === 'linear' && mask.id.startsWith(prefix('haze'))) return 'haze';
}

function percent(amount: number): number {
  return Number.isFinite(amount) ? Math.round(Math.max(0, Math.min(100, amount))) : 0;
}

export function atmosphereAmount(mask: Mask, kind: AtmosphereKind): number {
  return percent(kind === 'light' ? (mask.edit.brightness ?? 0) / BRIGHTNESS : -(mask.edit.contrast ?? 0) / HAZE_CONTRAST);
}

export function withAtmosphereAmount(mask: Mask, kind: AtmosphereKind, amount: number): Mask {
  const value = percent(amount);
  const edit = { ...mask.edit };
  // Existing midtone lift preserves black/white and bounds clipping of saturated highlights.
  if (kind === 'light') {
    if (value) edit.brightness = value * BRIGHTNESS;
    else delete edit.brightness;
  } else {
    // A veiling effect: lift darker tones and soften highlights. The existing Warmth control can tint it.
    if (value) {
      edit.contrast = -value * HAZE_CONTRAST;
      edit.brightness = value * HAZE_LIFT;
    } else {
      delete edit.contrast;
      delete edit.brightness;
    }
  }
  return { ...mask, edit };
}

export function atmosphereLayer(masks: readonly Mask[], kind: AtmosphereKind): MaskBuild {
  const id = nextMaskId(masks, prefix(kind));
  const base = kind === 'light' ? ovalLayer(id) : gradientLayer(id);
  if (!base.ok) return base;
  const shape: Mask = base.mask.kind === 'linear'
    ? { ...base.mask, y1: 0.16, y2: 0.67, feather: 0.84 }
    : { ...base.mask, feather: 0.8 };
  return { ok: true, mask: withAtmosphereAmount(shape, kind, 38) };
}
