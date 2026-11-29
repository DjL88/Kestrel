/**
 * InFlight V4: the details line for a framed share copy ("Nikon Z 8 · 600 mm · f/6.3 · 1/3200 s · ISO 1,600"), read
 * only from the file's own metadata. A missing value is left out, never guessed. Names (a species, a place) come only
 * from what the person types. Pure.
 */
export interface DetailsExif {
  make?: string;
  model?: string;
  lens?: string;
  iso?: number;
  exposureTime?: number;
  fNumber?: number;
  focalLength?: number;
}

/** "1/3200 s", "0.5 s", "2 s". */
export function shutterText(seconds: number): string {
  if (seconds >= 1) return `${Math.round(seconds * 10) / 10} s`;
  const denominator = Math.round(1 / seconds);
  return denominator >= 2 ? `1/${denominator} s` : `${Math.round(seconds * 10) / 10} s`;
}

/** The camera name without the maker repeated ("NIKON CORPORATION" + "NIKON Z 8" → "Nikon Z 8"). */
export function cameraText(make?: string, model?: string): string | null {
  const m = (model ?? '').trim();
  const k = (make ?? '').trim().split(/\s+/)[0] ?? '';
  if (!m && !k) return null;
  const tidy = (s: string) => s.replace(/\b([A-Z])([A-Z]+)\b/g, (_, a: string, b: string) => a + b.toLowerCase());
  if (!m) return tidy(k);
  return tidy(k && !m.toLowerCase().startsWith(k.toLowerCase()) ? `${k} ${m}` : m);
}

export function detailsLine(exif: DetailsExif): string {
  const ok = (v: number | undefined): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
  const parts = [
    cameraText(exif.make, exif.model),
    ok(exif.focalLength) ? `${Math.round(exif.focalLength)} mm` : null,
    ok(exif.fNumber) ? `f/${Math.round(exif.fNumber * 10) / 10}` : null,
    ok(exif.exposureTime) ? shutterText(exif.exposureTime) : null,
    ok(exif.iso) ? `ISO ${Math.round(exif.iso).toLocaleString('en-GB')}` : null,
  ];
  return parts.filter(Boolean).join(' · ');
}
