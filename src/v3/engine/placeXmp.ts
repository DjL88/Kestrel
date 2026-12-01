/**
 * The place in a saved JPEG, only when the person turned it on (Settings › Place names, off by default): the town,
 * region and country in standard XMP fields (photoshop:City, State, Country), added without encoding the picture again
 * (V2's src/core/rasterXmp.ts). Never the GPS position. A file that is not a JPEG (a 16-bit TIFF), or a photo with no
 * place named, is saved as it is; adding the place never stops a file being saved.
 */
import { placeXmpFields } from '../../core/placeName';
import { embedRasterXmp } from '../../core/rasterXmp';
import { readPlaceInFiles } from '../../providers/placeInFiles';
import type { V3Photo } from '../contract';

export async function withPlaceXmp(file: Blob, photo: Pick<V3Photo, 'place'> | null | undefined, on: boolean = readPlaceInFiles()): Promise<Blob> {
  if (!on || !photo?.place) return file;
  // The country in English, as IPTC readers expect it whatever the language of the person saving.
  const fields = placeXmpFields(photo.place, 'en-GB');
  if (!fields.city && !fields.state && !fields.country) return file;
  try {
    return await embedRasterXmp(file, 'jpeg', fields);
  } catch {
    return file; // not a JPEG (a TIFF), or a header it cannot add to: the file as made
  }
}
