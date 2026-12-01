/**
 * Share › "Include camera details" (off by default): the original's own camera, lens, exposure and capture dates in a
 * saved JPEG (src/core/exportExif.ts). Applied where the engine saves each file, so a file made on this device and one
 * made by the processing service get the same details. Location is never written.
 */
import { exportExifTiff, withExifJpeg, type ExportCameraDetails } from '../../core/exportExif';
import type { V3Exif } from '../contract';

export function cameraDetailsOf(exif: V3Exif): ExportCameraDetails {
  return {
    camera: exif.model, lens: exif.lens, exposureTime: exif.exposureTime, fNumber: exif.fNumber, iso: exif.iso,
    focalLength: exif.focalLength, capture: exif.capture,
  };
}

/** The saved JPEG with the photo's camera details; any other file type is returned as it is. */
export async function withCameraDetails(file: Blob, exif: V3Exif, now = new Date()): Promise<Blob> {
  if (file.type !== 'image/jpeg') return file;
  const bytes = new Uint8Array(await file.arrayBuffer());
  return new Blob([withExifJpeg(bytes, exportExifTiff(cameraDetailsOf(exif), now)) as BlobPart], { type: 'image/jpeg' });
}
