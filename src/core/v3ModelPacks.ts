/**
 * The model packs InFlight V3 may use, and the one rule that decides, per photo job, whether V3 runs a pack or its
 * classical fallback (owner decisions of 30 Nov 2026). Pure: no runtime, no file names, no network. The provider side,
 * src/providers/v3Models/gate.ts, is the only way V3 reaches a model; it feeds this rule the licence verdict from
 * models/licences.json, the owner's kill switch, the person's own choice, their consent and whether the pack is on this
 * device. src/v3/noModels.test.ts holds V3 to that.
 *
 * Every role has a classical fallback that already works with every model off, so V3 is complete without any pack.
 */
import type { LicenceVerdict } from './featureSwitches';

export type V3ModelRole = 'subjectLabels' | 'subjectBoxes' | 'subjectOutline' | 'speciesBestPicks';

/** What V3 does instead, with no model. Each is existing classical code. */
export type V3Fallback =
  /** Labels from the subject finder's own classes (YOLOX-tiny when on), else the label stays unknown. */
  | 'finderClassesOrUnknown'
  /** The built-in subject finder alone (YOLOX-tiny), or the classical subject estimate (src/core/classicalSubject.ts). */
  | 'builtInFinder'
  /** The classical subject mask (src/core/subjectMask.ts) refined with the guided filter (src/core/guidedFilter.ts), and the brush. */
  | 'classicalMask'
  /** No species suggestion: the person names the photo. */
  | 'personNames';

export interface V3ModelPack {
  role: V3ModelRole;
  /** The optional pack id (src/core/optionalModels.ts) and its catalogue / licence registry id. */
  packId: string;
  /** The owner kill switch that covers it (src/core/featureSwitches.ts). */
  switchId: string;
  /** On unless the person turns it off. Downloads still wait for their one-line consent on first use. */
  defaultOn: boolean;
  /** Which photos it runs on. Species names run on the best photos and picks only. */
  runsOn: 'every-photo' | 'best-and-picks';
  /** The words key for the consent line in src/i18n/areas/v3/packs.ts. */
  consentKey: 'packLabelsConsent' | 'packBoxesConsent' | 'packOutlineConsent' | 'packSpeciesConsent';
  nameKey: 'packLabelsName' | 'packBoxesName' | 'packOutlineName' | 'packSpeciesName';
  fallback: V3Fallback;
}

export const V3_MODEL_PACKS: readonly V3ModelPack[] = [
  { role: 'subjectLabels', packId: 'siglip2-base-p16-224-int8', switchId: 'subject-labels', defaultOn: true, runsOn: 'every-photo', consentKey: 'packLabelsConsent', nameKey: 'packLabelsName', fallback: 'finderClassesOrUnknown' },
  { role: 'subjectBoxes', packId: 'rfdetr-nano-fp16', switchId: 'subject-detector', defaultOn: true, runsOn: 'every-photo', consentKey: 'packBoxesConsent', nameKey: 'packBoxesName', fallback: 'builtInFinder' },
  { role: 'subjectOutline', packId: 'sam21-hiera-tiny', switchId: 'subject-outline', defaultOn: true, runsOn: 'every-photo', consentKey: 'packOutlineConsent', nameKey: 'packOutlineName', fallback: 'classicalMask' },
  { role: 'speciesBestPicks', packId: 'bioclip2-image-fp16', switchId: 'species-best-picks', defaultOn: true, runsOn: 'best-and-picks', consentKey: 'packSpeciesConsent', nameKey: 'packSpeciesName', fallback: 'personNames' },
];

/**
 * Packs V3 never uses, whatever a registry or switch says: RED under the licence policy (BiRefNet's DIS5K terms forbid
 * commercial use; EfficientSAM-Ti, U2-Netp and BioCLIP v1 cannot be shown clean), or replaced by a pack above.
 */
export const V3_NEVER: readonly string[] = ['birefnet-lite-w16', 'efficientsam-ti-fp16', 'u2netp', 'bioclip-image-int8', 'nafnet-sidd-w32-w16'];

export const v3Pack = (role: V3ModelRole): V3ModelPack => V3_MODEL_PACKS.find((pack) => pack.role === role)!;
export const v3PackById = (packId: string): V3ModelPack | undefined => V3_MODEL_PACKS.find((pack) => pack.packId === packId);

/** The person's own on/off per role (Settings). Absent means the pack's default. */
export type V3ModelChoices = Partial<Record<V3ModelRole, boolean>>;

export interface V3PackFacts {
  /** The verdict in models/licences.json, or undefined when the pack has no entry (then it never runs). */
  verdict: LicenceVerdict | undefined;
  /** The owner's kill switch for it is off on this device. */
  ownerOff: boolean;
  /** The person's own choice for this role, if any. */
  choice: boolean | undefined;
  /** The pack is offered on this device class (a desktop pack is never offered on a phone). */
  fitsDevice: boolean;
  /** This build can offer the pack at all (pinned and with an address, or bundled). */
  offered: boolean;
  /** Every file of the pack is on this device and checked. */
  ready: boolean;
  /** The person has agreed to download it (the one-line consent, or a Download press in Settings). */
  consented: boolean;
  /** The photo is a best photo or a pick (for packs that run on those only). */
  bestOrPick: boolean;
}

export type V3FallbackWhy = 'licence' | 'never' | 'owner-off' | 'person-off' | 'device' | 'not-offered' | 'not-this-photo' | 'needs-consent' | 'not-downloaded';
export type V3PackDecision =
  | { use: 'model'; packId: string }
  | { use: 'fallback'; fallback: V3Fallback; why: V3FallbackWhy; packId: string };

/**
 * Model or fallback, for one role on one photo. The order matters: licence first (a RED or unknown model never runs),
 * then the owner's switch, the person's choice, the device, whether this build offers it, whether the job applies to
 * this photo, and last whether it is downloaded (asking for consent once if it is not).
 */
export function decideV3Pack(role: V3ModelRole, facts: V3PackFacts): V3PackDecision {
  const pack = v3Pack(role);
  const fallback = (why: V3FallbackWhy): V3PackDecision => ({ use: 'fallback', fallback: pack.fallback, why, packId: pack.packId });
  if (V3_NEVER.includes(pack.packId)) return fallback('never');
  if (facts.verdict === undefined || facts.verdict === 'red') return fallback('licence');
  if (facts.ownerOff) return fallback('owner-off');
  if (!(facts.choice ?? pack.defaultOn)) return fallback('person-off');
  if (!facts.fitsDevice) return fallback('device');
  if (!facts.offered) return fallback('not-offered');
  if (pack.runsOn === 'best-and-picks' && !facts.bestOrPick) return fallback('not-this-photo');
  if (facts.ready) return { use: 'model', packId: pack.packId };
  return fallback(facts.consented ? 'not-downloaded' : 'needs-consent');
}

/** May V3 download or load this pack at all (licence and switches only; consent and device are asked separately)? */
export function v3PackPermitted(packId: string, verdict: LicenceVerdict | undefined, ownerOff: boolean): boolean {
  return Boolean(v3PackById(packId)) && !V3_NEVER.includes(packId) && verdict !== undefined && verdict !== 'red' && !ownerOff;
}
