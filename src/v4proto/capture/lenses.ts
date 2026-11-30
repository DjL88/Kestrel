/**
 * The phone's cameras as people know them: Ultra wide, Main, Tele, Front. Browsers name each camera differently
 * ("Back Ultra Wide Camera" on iPhone, "camera2 2, facing back" on Android), so this reads what it can from the
 * label and keeps the browser's own words when it cannot tell. Pure.
 */
export interface Lens { id: string; name: string; back: boolean; order: number }

export function lensName(label: string, index: number): { name: string; back: boolean; order: number } {
  const l = label.toLowerCase();
  const back = !/front|user|facetime|selfie/.test(l);
  if (!back) return { name: 'Front', back, order: 10 };
  if (/ultra ?wide|0\.5x|wide angle/.test(l)) return { name: 'Ultra wide', back, order: 0 };
  if (/tele|zoom|[235]x\b/.test(l)) return { name: 'Tele', back, order: 3 };
  if (/dual|triple/.test(l)) return { name: 'Auto', back, order: 2 };
  if (/back|rear|environment|camera/.test(l) && !/\d,/.test(l)) return { name: 'Main', back, order: 1 };
  const tidy = label.replace(/\(.*?\)/g, '').replace(/camera2?\s*/i, 'Camera ').trim();
  return { name: tidy || `Camera ${index + 1}`, back, order: 5 + index / 100 };
}

/** One entry per camera, best order first (ultra wide, main, auto, tele, others, front); duplicates numbered. */
export function lensList(devices: readonly { deviceId: string; label: string }[]): Lens[] {
  const list = devices.map((d, i) => ({ id: d.deviceId, ...lensName(d.label, i) })).sort((a, b) => a.order - b.order);
  const seen = new Map<string, number>();
  return list.map((lens) => {
    const n = (seen.get(lens.name) ?? 0) + 1; seen.set(lens.name, n);
    return n > 1 ? { ...lens, name: `${lens.name} ${n}` } : lens;
  });
}

/** Share of a small RGBA frame that is blown out (any channel at 254+) or crushed (all channels at 3 or below). */
export function frameClipping(rgba: Uint8ClampedArray): { bright: number; dark: number } {
  let bright = 0, dark = 0;
  const n = rgba.length / 4;
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
    if (r >= 254 || g >= 254 || b >= 254) bright += 1;
    else if (r <= 3 && g <= 3 && b <= 3) dark += 1;
  }
  return { bright: bright / n, dark: dark / n };
}

/** A file name for a new capture: InFlight-20261130-041523.jpg (local time). */
export function captureName(at: Date, n = 0): string {
  const p = (v: number) => String(v).padStart(2, '0');
  return `InFlight-${at.getFullYear()}${p(at.getMonth() + 1)}${p(at.getDate())}-${p(at.getHours())}${p(at.getMinutes())}${p(at.getSeconds())}${n ? `-${n}` : ''}.jpg`;
}
