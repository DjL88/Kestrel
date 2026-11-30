/**
 * Which picture of a photo is on screen: the camera's own embedded JPEG, or a picture InFlight developed from the RAW's
 * sensor data (screen-sized in the background, or full size on demand). The provider records this when it makes each
 * preview address, so a label reads a fact, never an assumption. Non-RAW files show their own pixels and need no label.
 */
export type PictureSource = 'camera-preview' | 'raw-review' | 'raw-full' | 'original';

/** How a RAW's sensor data was compressed, as read from the file's own headers ('other' = anything not Nikon HE/HE*). */
export type RawCodec = 'nikon-he' | 'nikon-he-star' | 'other';

export const RAW_CODECS: readonly RawCodec[] = ['nikon-he', 'nikon-he-star', 'other'];

export function isRawCodec(value: unknown): value is RawCodec {
  return typeof value === 'string' && (RAW_CODECS as readonly string[]).includes(value);
}

/** What a label needs to say. Absent when there is nothing to say (a JPEG, or no picture yet). */
export interface PictureProvenance {
  /** 'camera' = the camera's embedded preview; 'raw' = developed by InFlight from the sensor data. */
  kind: 'camera' | 'raw';
  /** For 'raw': a screen-size copy (the background develop, or any develop drawn at screen size) or the full sensor size. */
  size?: 'screen' | 'full';
  /** Named only when the file's headers said so. Unknown stays unnamed. */
  codec?: 'nikon-he' | 'nikon-he-star';
  /** For 'camera': the camera's full-size JPEG shown for the zoomed-in part, until InFlight's full-size develop is ready. */
  zoomed?: true;
}

/** What the picture view reports about the picture it has on screen now, beyond the address it was given. */
export interface ShownPicture {
  /** Zoomed in, the part on screen is drawn from this full-resolution picture (absent when no such part is shown). */
  detail?: PictureSource;
  /** The picture under it is the editor's own drawing at screen size, not the source's own pixels. */
  screenCopy: boolean;
}

/**
 * The label for the picture actually on screen: the zoomed-in part's own source when one is drawn (the full-size develop,
 * or the camera's full-size JPEG while that develop is made), and a full develop drawn at screen size is a screen-size
 * copy. Never says more than is shown: a source that is not a RAW picture (a JPEG's own pixels) changes nothing.
 */
export function shownProvenance(base: PictureProvenance | undefined, shown: ShownPicture | undefined): PictureProvenance | undefined {
  if (!base || !shown) return base;
  const named = base.codec ? { codec: base.codec } : {};
  if (shown.detail === 'raw-full') return { kind: 'raw', size: 'full', ...named };
  if (shown.detail === 'camera-preview') return { kind: 'camera', zoomed: true, ...named };
  if (base.kind === 'raw' && base.size === 'full' && shown.screenCopy) return { kind: 'raw', size: 'screen', ...named };
  return base;
}

export function pictureProvenance(source: PictureSource | undefined, codec: RawCodec | undefined): PictureProvenance | undefined {
  if (!source || source === 'original') return undefined;
  const named = codec === 'nikon-he' || codec === 'nikon-he-star' ? { codec } : {};
  if (source === 'camera-preview') return { kind: 'camera', ...named };
  return { kind: 'raw', size: source === 'raw-full' ? 'full' : 'screen', ...named };
}
