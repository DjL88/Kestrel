/**
 * Share › Formats: what a save makes, counted in FILES (each chosen format of each photo, and each "With overlay" copy)
 * and the photos they come from, with one line per format for the receipt. Pure (shareTally.test.ts). A save of one
 * photo in two formats is "2 files from 1 photo", never "1 photo exported".
 */
import type { ShareOutput } from '../../core/shareDoc';
import { T, photoCount, say } from './text';

/** "1 file" / "12 files". */
export function fileCount(n: number): string {
  return n === 1 ? T.fileCountOne : say('fileCountOther', { count: n });
}

/** "2 files from 1 photo". */
export function filesFromPhotos(files: number, photos: number): string {
  return say('filesFromPhotos', { files: fileCount(files), photos: photoCount(photos) });
}

export interface SaveTally {
  files: number;
  photos: number;
  /** Files per format, in the order the formats first appear. */
  formats: { label: string; files: number }[];
}

/** The label of one file's format: the format's name, and "…, with overlay" for an overlay copy. */
export function outputLabel(output: Pick<ShareOutput, 'shape' | 'overlay'>, name: (shape: ShareOutput['shape']) => string): string {
  const format = name(output.shape);
  return output.overlay ? say('withOverlaySuffix', { format }) : format;
}

/** Count the files of a save (or the files a save made), the photos they come from, and the files of each format. */
export function tallyOutputs(outputs: readonly Pick<ShareOutput, 'photoId' | 'shape' | 'overlay'>[], name: (shape: ShareOutput['shape']) => string): SaveTally {
  const photos = new Set<string>();
  const formats = new Map<string, number>();
  for (const output of outputs) {
    photos.add(output.photoId);
    const label = outputLabel(output, name);
    formats.set(label, (formats.get(label) ?? 0) + 1);
  }
  return { files: outputs.length, photos: photos.size, formats: [...formats].map(([label, files]) => ({ label, files })) };
}

/** The receipt's lines: "Instagram 4:5: 1 file", one per format. */
export function formatLines(tally: SaveTally): string[] {
  return tally.formats.map((f) => say('receiptShareFormat', { format: f.label, files: fileCount(f.files) }));
}
