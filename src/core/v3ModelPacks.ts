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

export type V3ModelRole = 'subjectLabels' | 'subjectBoxes' | 'subjectOutline' | 'speciesBestPicks' | 'eyePoints';

/** What V3 does instead, with no model. Each is existing classical code. */
export type V3Fallback =
  /** No labels: the photo's kind stays unknown (V3 runs no other learned finder for labels; it is never guessed). */
  | 'finderClassesOrUnknown'
  /** No learned finder: the camera's AF point where known, and the classical subject estimate (src/core/classicalSubject.ts). */
  | 'builtInFinder'
  /** The classical subject mask (src/core/subjectMask.ts) refined with the guided filter (src/core/guidedFilter.ts), and the brush. */
  | 'classicalMask'
  /** No species suggestion: the person names the photo. */
  | 'personNames'
  /** No eye model: Zoom to eye centres on the camera's focus area, else the middle of the picture or crop, and says so. */
  | 'focusThenMiddle';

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
  consentKey: 'packLabelsConsent' | 'packBoxesConsent' | 'packOutlineConsent' | 'packSpeciesConsent' | 'packEyesConsent';
  nameKey: 'packLabelsName' | 'packBoxesName' | 'packOutlineName' | 'packSpeciesName' | 'packEyesName';
  fallback: V3Fallback;
}

export const V3_MODEL_PACKS: readonly V3ModelPack[] = [
  { role: 'subjectLabels', packId: 'siglip2-base-p16-224-int8', switchId: 'subject-labels', defaultOn: true, runsOn: 'every-photo', consentKey: 'packLabelsConsent', nameKey: 'packLabelsName', fallback: 'finderClassesOrUnknown' },
  { role: 'subjectBoxes', packId: 'rfdetr-nano-fp16', switchId: 'subject-detector', defaultOn: true, runsOn: 'every-photo', consentKey: 'packBoxesConsent', nameKey: 'packBoxesName', fallback: 'builtInFinder' },
  { role: 'subjectOutline', packId: 'sam21-hiera-tiny', switchId: 'subject-outline', defaultOn: true, runsOn: 'every-photo', consentKey: 'packOutlineConsent', nameKey: 'packOutlineName', fallback: 'classicalMask' },
  { role: 'speciesBestPicks', packId: 'bioclip2-image-fp16', switchId: 'species-best-picks', defaultOn: true, runsOn: 'best-and-picks', consentKey: 'packSpeciesConsent', nameKey: 'packSpeciesName', fallback: 'personNames' },
  // Owner decision 1 Dec 2026: RTMPose-m AP-10K for Zoom to eye (mammals only; run when Zoom to eye is pressed).
  { role: 'eyePoints', packId: 'rtmpose-m-ap10k', switchId: 'eye-points', defaultOn: true, runsOn: 'every-photo', consentKey: 'packEyesConsent', nameKey: 'packEyesName', fallback: 'focusThenMiddle' },
];

/**
 * Packs V3 never uses, whatever a registry or switch says. BiRefNet, EfficientSAM-Ti, U2-Netp and BioCLIP v1 are RED
 * under the licence policy (BiRefNet's DIS5K terms forbid commercial use; the others cannot be shown clean). NAFNet
 * denoise is AMBER and is NOT replaced by anything here: V3 has no learned denoise yet (its edits use V3's own
 * non-learned noise reduction). Whether NAFNet returns to V3 is the owner's decision.
 */
export const V3_NEVER: readonly string[] = ['birefnet-lite-w16', 'efficientsam-ti-fp16', 'u2netp', 'bioclip-image-int8', 'nafnet-sidd-w32-w16'];

export const v3Pack = (role: V3ModelRole): V3ModelPack => V3_MODEL_PACKS.find((pack) => pack.role === role)!;
export const v3PackById = (packId: string): V3ModelPack | undefined => V3_MODEL_PACKS.find((pack) => pack.packId === packId);

/** The person's own on/off per role (Settings). Absent means the pack's default. */
export type V3ModelChoices = Partial<Record<V3ModelRole, boolean>>;

/**
 * The one licence rule for every model V3 may run: the pipeline gate (src/v3/engine/pipelineGate.ts), the per-photo
 * pack rule below and the pack door (src/providers/v3Models/gate.ts) all ask this. GREEN or AMBER in models/licences.json
 * may run; RED, or no entry at all, never does.
 */
export const v3LicenceAllows = (verdict: LicenceVerdict | undefined): verdict is 'green' | 'amber' => verdict === 'green' || verdict === 'amber';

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
  if (!v3LicenceAllows(facts.verdict)) return fallback('licence');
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
  return Boolean(v3PackById(packId)) && !V3_NEVER.includes(packId) && v3LicenceAllows(verdict) && !ownerOff;
}
