/**
 * Group by Subjects: the classical subject finder (src/core/classicalSubject.ts, no learned model) run on each grid
 * preview, off the page's thread, and the subject's look (colour, shape, size) sent back. One picture at a time.
 */
import { findSubjectClassical } from '../../core/classicalSubject';
import { subjectLook } from './chooseGroups';

interface Ask { id: string; bitmap: ImageBitmap; focusBox: { x: number; y: number; w: number; h: number } | null }

self.onmessage = (event: MessageEvent<Ask>) => {
  const { id, bitmap, focusBox } = event.data;
  let look = null;
  try {
    const width = bitmap.width, height = bitmap.height;
    const canvas = new OffscreenCanvas(width, height);
    const g = canvas.getContext('2d', { willReadFrequently: true });
    if (g) {
      g.drawImage(bitmap, 0, 0);
      const rgba = g.getImageData(0, 0, width, height).data;
      look = subjectLook(findSubjectClassical({ rgba, width, height, focusBox }), rgba, width, height);
    }
  } catch {
    look = null;
  } finally {
    bitmap.close();
  }
  (self as unknown as Worker).postMessage({ id, look });
};
