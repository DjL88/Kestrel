/**
 * Measures the shown "after" picture once it is ready: a ≤320 px copy is drawn to a canvas and measured with the pure
 * maths in src/core (photoLook, colourVision). Recomputed only when the picture changes.
 */
import { useEffect, useState } from 'react';
import type { V3Photo } from '../../v3/contract';
import { colourPatches, familyMap, type ColourPatch } from '../../core/colourVision';
import type { ColourFamily } from '../../core/colourCheck';
import { measureLook, type PhotoLook } from '../../core/photoLook';
import { subjectWeights } from '../../core/naturalAuto';

export interface Measured {
  look: PhotoLook;
  patches: ColourPatch[];
  families: (ColourFamily | null)[];
}

const LONG_EDGE = 320;

export function useLook(photo: V3Photo | null): Measured | null {
  const url = photo?.edit.afterUrl ?? null;
  const grid = photo?.edit.auto?.subject && photo.edit.auto.subject.confidence !== 'low' ? photo.edit.auto.subject.grid : null;
  const [measured, setMeasured] = useState<Measured | null>(null);
  useEffect(() => {
    setMeasured(null);
    if (!url) return;
    let cancelled = false;
    const image = new Image();
    image.onload = () => {
      if (cancelled) return;
      const scale = Math.min(1, LONG_EDGE / Math.max(image.naturalWidth, image.naturalHeight));
      const width = Math.max(1, Math.round(image.naturalWidth * scale));
      const height = Math.max(1, Math.round(image.naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      const g = canvas.getContext('2d', { willReadFrequently: true });
      if (!g) return;
      g.drawImage(image, 0, 0, width, height);
      const { data } = g.getImageData(0, 0, width, height);
      const subject = grid ? subjectWeights(grid, width, height) : null;
      setMeasured({ look: measureLook({ data, width, height, subject }), patches: colourPatches(data, width, height), families: familyMap(data, width, height) });
    };
    image.src = url;
    return () => { cancelled = true; };
  }, [url, grid]);
  return measured;
}
