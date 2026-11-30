/**
 * "Your camera, measured": which camera profile gives a photo its starting look.
 *
 * Profiles are learned per camera model and picture style (crates/kestrel-raw/src/camera_profile). A camera with no
 * profile of its own still gets a sensible start, by borrowing the look of the nearest relative. First match wins:
 *
 *   1. the person's own profile for this model and picture style;
 *   2. the person's own profile for this model, nearest style (the brand's Standard-equivalent, else any);
 *   3. a shipped or shared profile for this model and style, else for this model's nearest style;
 *   4. the same series (Z6, Z6II and Z6III);
 *   5. the same family (any Z);
 *   6. the same brand (any Nikon);
 *   7. InFlight's neutral look.
 *
 * Only the LOOK (tone curve and picture style) is ever borrowed. Colour matrix, white balance and noise handling are
 * properties of a sensor, so they come only from a profile of the same model, never from a relative. A borrowed look is
 * also softened (applied at less than full strength), more the further away the relative is, and the reason is always
 * given in plain words ("Look: Nikon Z family (no Z6III profile yet)"). Pure: no I/O.
 */

export interface CameraProfileRef {
  /** Stable id of the profile (file stem or shared-catalogue id). */
  id: string;
  make: string;
  model: string;
  /** Picture style name as the camera writes it ("AUTO", "STANDARD", "Landscape", ...). */
  style: string;
  /** Where it came from: learned from the person's own pairs, or shipped/shared. */
  source: 'own' | 'shared';
}

export interface CameraIdentity {
  make: string;
  model: string;
  style?: string | null;
}

export type MatchLevel =
  | 'own-model-style'
  | 'own-model-nearest-style'
  | 'shared-model-style'
  | 'shared-model-nearest-style'
  | 'series'
  | 'family'
  | 'brand'
  | 'neutral';

export interface ProfileMatch {
  level: MatchLevel;
  /** The profile whose look is used, or null for InFlight's neutral look. */
  look: CameraProfileRef | null;
  /**
   * The profile whose colour matrix, white balance and noise handling may be used: only ever one of the same model.
   * Null means Kestrel's own develop values (never a relative's).
   */
  sensor: CameraProfileRef | null;
  /** How strongly the look is applied, 0..1 (1 = the camera's own look in full). */
  strength: number;
  /** 1 − strength: how much a borrowed look is softened. */
  softening: number;
  /** Stable key for the reason (for translation). */
  reasonKey: string;
  /** The reason in plain British English. */
  reason: string;
}

/** Strength of the look at each level: borrowed looks are softened more the further away they are. */
export const LOOK_STRENGTH: Record<MatchLevel, number> = {
  'own-model-style': 1,
  'own-model-nearest-style': 0.85,
  'shared-model-style': 0.95,
  'shared-model-nearest-style': 0.8,
  series: 0.75,
  family: 0.6,
  brand: 0.45,
  neutral: 0,
};

export interface NormalisedModel {
  /** Lower-case brand: "nikon", "canon", "sony", "fujifilm", ... */
  brand: string;
  /** Family letters: "z", "d", "r", "ilce", "xt", ... (may be empty). */
  family: string;
  /** Model number within the family: "6", "850", "5" (may be empty). */
  number: string;
  /** Generation as a lower-case Roman numeral ("ii", "iii") or other suffix, "" for the first. */
  generation: string;
}

const BRANDS: Array<[RegExp, string]> = [
  [/nikon/, 'nikon'],
  [/canon/, 'canon'],
  [/sony/, 'sony'],
  [/fuji/, 'fujifilm'],
  [/om digital|olympus/, 'olympus'],
  [/panasonic/, 'panasonic'],
  [/leica/, 'leica'],
  [/pentax|ricoh/, 'pentax'],
  [/hasselblad/, 'hasselblad'],
  [/sigma/, 'sigma'],
];

const ROMAN = ['', 'i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'];

export function normaliseBrand(make: string): string {
  const m = make.toLowerCase();
  for (const [re, b] of BRANDS) if (re.test(m)) return b;
  return m.trim().split(/\s+/)[0] ?? '';
}

/** Model lines whose brand is unambiguous, for when Make is missing ("Z6III" alone). Otherwise unknown (""). */
const MODEL_BRANDS: Array<[RegExp, string]> = [
  [/^(nikon\s*)?(z\s*\d|z\s*f|z\s*fc|d\d{2,4})/, 'nikon'],
  [/^(canon\s*)?eos/, 'canon'],
  [/^(sony\s*)?ilce/, 'sony'],
  [/^(fujifilm\s*)?(x-|gfx)/, 'fujifilm'],
];

function inferBrand(model: string): string {
  const m = model.trim().toLowerCase();
  for (const [re, b] of BRANDS) if (re.test(m)) return b;
  for (const [re, b] of MODEL_BRANDS) if (re.test(m)) return b;
  return '';
}

/** A generation suffix as a Roman numeral: "_3", "3", "iii", "mark iii", "mk3", "m3" → "iii". */
function generation(raw: string): string {
  let s = raw.replace(/^[\s_-]+/, '').replace(/^(mark|mk\.?|m)(?=[\s_-]*(\d+|[ivx]+)$)/, '').replace(/^[\s_-]+/, '');
  if (s === '') return '';
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return n >= 1 && n < ROMAN.length ? (n === 1 ? '' : ROMAN[n]!) : s;
  }
  if (/^[ivx]+$/.test(s)) return s === 'i' ? '' : s;
  return s;
}

/**
 * Normalise a camera model so different spellings meet: "NIKON Z 6_3", "Z6III" and "Nikon Z6 III" all become
 * nikon / z / 6 / iii. The brand comes from `make` when given, otherwise from the model text.
 */
export function normaliseModel(make: string, model: string): NormalisedModel {
  const brand = make.trim() ? normaliseBrand(make) : inferBrand(model);
  let m = model.toLowerCase();
  // Drop the brand and marketing words.
  m = m.replace(/nikon|canon|sony|fujifilm|fuji|olympus|om digital solutions|om-d|panasonic|lumix|leica|pentax|ricoh|hasselblad|sigma|corporation|eos|alpha|digital camera/g, ' ');
  m = m.replace(/\s+/g, ' ').trim();
  const compact = m.replace(/[\s-]+/g, '');
  const match = /^([a-z]*?)(\d+)(.*)$/.exec(compact);
  if (!match) return { brand, family: compact, number: '', generation: '' };
  const [, family = '', number = '', rest = ''] = match;
  return { brand, family, number, generation: generation(rest) };
}

/** Compact display of a model: "Z6III", "D850", "R5". */
export function modelLabel(n: NormalisedModel): string {
  return `${n.family.toUpperCase()}${n.number}${n.generation.toUpperCase()}`;
}

function brandLabel(brand: string): string {
  return brand === 'fujifilm' ? 'Fujifilm' : brand.charAt(0).toUpperCase() + brand.slice(1);
}

/** The brand's Standard-equivalent picture style. */
export function standardStyle(brand: string): string[] {
  switch (brand) {
    case 'fujifilm':
      return ['provia', 'provia/standard', 'standard'];
    case 'olympus':
      return ['natural', 'standard'];
    default:
      return ['standard', 'std', 'st'];
  }
}

const sameStyle = (a: string | null | undefined, b: string) => (a ?? '').trim().toLowerCase() === b.trim().toLowerCase();

function sameModel(a: NormalisedModel, b: NormalisedModel): boolean {
  return a.brand === b.brand && a.family === b.family && a.number === b.number && a.generation === b.generation;
}

/** Choose the profile for a photo's camera and picture style. */
export function matchCameraProfile(camera: CameraIdentity, profiles: readonly CameraProfileRef[]): ProfileMatch {
  const want = normaliseModel(camera.make, camera.model);
  const label = modelLabel(want);
  const withN = profiles.map((p) => ({ p, n: normaliseModel(p.make, p.model) }));
  const sameBrand = withN.filter((x) => x.n.brand === want.brand && want.brand !== '');
  const model = sameBrand.filter((x) => sameModel(x.n, want));
  const own = model.filter((x) => x.p.source === 'own');
  const shared = model.filter((x) => x.p.source === 'shared');
  const style = camera.style ?? '';
  const preferStandard = (xs: typeof withN) => {
    const std = standardStyle(want.brand);
    return [...xs].sort((a, b) => {
      const ia = std.findIndex((s) => sameStyle(a.p.style, s));
      const ib = std.findIndex((s) => sameStyle(b.p.style, s));
      const ra = ia < 0 ? 99 : ia;
      const rb = ib < 0 ? 99 : ib;
      return ra - rb || a.p.id.localeCompare(b.p.id);
    });
  };
  const result = (level: MatchLevel, look: CameraProfileRef | null, reasonKey: string, reason: string): ProfileMatch => {
    const strength = LOOK_STRENGTH[level];
    // Sensor properties only from the same model.
    const sensor = look && model.some((x) => x.p === look) ? look : (own[0]?.p ?? shared[0]?.p ?? null);
    return { level, look, sensor, strength, softening: Math.round((1 - strength) * 100) / 100, reasonKey, reason };
  };

  const ownExact = own.find((x) => style !== '' && sameStyle(x.p.style, style));
  if (ownExact) return result('own-model-style', ownExact.p, 'cameraLook.own', `Look: your ${brandLabel(want.brand)} ${label}, ${ownExact.p.style}`);
  if (own.length > 0) {
    const nearest = preferStandard(own)[0]!.p;
    return result(
      'own-model-nearest-style',
      nearest,
      'cameraLook.ownNearestStyle',
      `Look: your ${brandLabel(want.brand)} ${label}, ${nearest.style} (no ${style || 'matching'} profile yet)`,
    );
  }
  const sharedExact = shared.find((x) => style !== '' && sameStyle(x.p.style, style));
  if (sharedExact) return result('shared-model-style', sharedExact.p, 'cameraLook.shared', `Look: ${brandLabel(want.brand)} ${label}, ${sharedExact.p.style}`);
  if (shared.length > 0) {
    // This model's own profile in another style is still nearer than any relative.
    const nearest = preferStandard(shared)[0]!.p;
    return result(
      'shared-model-nearest-style',
      nearest,
      'cameraLook.sharedNearestStyle',
      `Look: ${brandLabel(want.brand)} ${label}, ${nearest.style} (no ${style || 'matching'} profile yet)`,
    );
  }

  const pick = (xs: typeof withN) => {
    // Prefer own over shared, the same style, then the Standard-equivalent.
    const sorted = preferStandard(xs).sort((a, b) => {
      const sa = sameStyle(a.p.style, style) ? 0 : 1;
      const sb = sameStyle(b.p.style, style) ? 0 : 1;
      const oa = a.p.source === 'own' ? 0 : 1;
      const ob = b.p.source === 'own' ? 0 : 1;
      return sa - sb || oa - ob;
    });
    return sorted[0]?.p;
  };
  const fam = want.family.toUpperCase();
  if (want.number !== '') {
    const series = pick(sameBrand.filter((x) => x.n.family === want.family && x.n.number === want.number));
    if (series)
      return result('series', series, 'cameraLook.series', `Look: ${brandLabel(want.brand)} ${fam}${want.number} series (no ${label} profile yet)`);
  }
  if (want.family !== '') {
    const family = pick(sameBrand.filter((x) => x.n.family === want.family));
    if (family) return result('family', family, 'cameraLook.family', `Look: ${brandLabel(want.brand)} ${fam} family (no ${label} profile yet)`);
  }
  const brand = pick(sameBrand);
  if (brand) return result('brand', brand, 'cameraLook.brand', `Look: ${brandLabel(want.brand)} (no ${label} profile yet)`);
  return result('neutral', null, 'cameraLook.neutral', `Look: InFlight neutral (no ${want.brand ? `${brandLabel(want.brand)} ` : ''}profile yet)`);
}
