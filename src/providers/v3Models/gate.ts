/**
 * The one door between InFlight V3 and any learned model (owner decisions of 30 Nov 2026). V3 code may import this folder
 * and nothing else that runs a model (src/v3/noModels.test.ts). Every call here checks, in order: the pack is one of V3's
 * (src/core/v3ModelPacks.ts) and not on its never-list, models/licences.json gives it a non-RED verdict, and the owner's
 * kill switch is not off. Downloads and reads then go through the ordinary optional-pack path (src/providers/
 * optionalModels.ts: pinned SHA-256 and size, checked on arrival and on every read; manifest addresses through
 * modelUpdater's signed model source). Nothing downloads without the person's consent; with every pack off or missing
 * V3 uses each role's classical fallback.
 */
import licenceRegistry from '../../../models/licences.json';
import { ownerSwitchOffForModel } from '../../core/featureSwitches';
import { entryFor, type LicenceRegistry } from '../../core/modelLicences';
import {
  BIOCLIP2, OPTIONAL_MODELS, RFDETR_NANO, SAM21_EXTERNAL_DATA, SAM21_TINY, SIGLIP2_BASE, optionalModelBytes, optionalModelFitsDevice,
  type ModelTier, type OptionalModel,
} from '../../core/optionalModels';
import type { LicenceVerdict } from '../../core/featureSwitches';
import { decideV3Pack, v3Pack, v3PackById, v3PackPermitted, type V3ModelChoices, type V3ModelRole, type V3PackDecision } from '../../core/v3ModelPacks';
import { isDesktopApp, isMobileShell } from '../desktopShell';
import { downloadOptionalModel, optionalModelStatus, readOptionalModelFile, removeOptionalModel, type PackDeps } from '../optionalModels';

const REGISTRY = licenceRegistry as LicenceRegistry;
const PACK_MODELS: Readonly<Record<string, OptionalModel>> = Object.fromEntries([SIGLIP2_BASE, RFDETR_NANO, SAM21_TINY, BIOCLIP2].map((model) => [model.id, model]));

/** The licence verdict models/licences.json gives a pack id, or undefined when it has no entry. */
export const v3PackVerdict = (packId: string, registry: LicenceRegistry = REGISTRY): LicenceVerdict | undefined =>
  entryFor(registry, { name: packId, kind: 'id' })?.verdict;

/** The optional model behind a V3 pack id, only when V3 may use it right now (licence and owner switch). */
export function v3PackModel(packId: string, registry: LicenceRegistry = REGISTRY): OptionalModel | null {
  const model = PACK_MODELS[packId];
  if (!model || !OPTIONAL_MODELS.includes(model)) return null;
  return v3PackPermitted(packId, v3PackVerdict(packId, registry), ownerSwitchOffForModel(packId)) ? model : null;
}

export class V3PackRefused extends Error {
  constructor(readonly packId: string) { super('This is not available right now.'); this.name = 'V3PackRefused'; }
}
const permitted = (packId: string, registry?: LicenceRegistry): OptionalModel => {
  const model = v3PackModel(packId, registry);
  if (!model) throw new V3PackRefused(packId);
  return model;
};

/**
 * Desktop-only packs (SAM 2.1, BioCLIP 2) are offered in the desktop app. Development and browser proofs only, never set
 * for a shipped build: VITE_V3_DESKTOP_PACKS_IN_BROWSER=1 also offers them in a desktop browser (not a phone or
 * tablet), so the onnxruntime-web path the desktop app's web view runs can be measured in Chromium; VITE_V3_PACKS_ANY_DEVICE=1
 * offers them on any device. Licence, owner switch, consent and the SHA-256 checks still apply either way.
 */
const devEnv = (import.meta as { env?: Record<string, string | undefined> }).env;
const PACKS_ANY_DEVICE = devEnv?.VITE_V3_PACKS_ANY_DEVICE === '1';
const desktopPacksInBrowser = devEnv?.VITE_V3_DESKTOP_PACKS_IN_BROWSER === '1';
const phoneLike = () => typeof navigator !== 'undefined' && (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && !globalThis.matchMedia?.('(pointer: fine)').matches));
export const thisDevice = (): ModelTier => (PACKS_ANY_DEVICE || (isDesktopApp() ? !isMobileShell() : desktopPacksInBrowser && !phoneLike()) ? 'desktop' : 'phone');

// ---- Consent: one line on first use, remembered on this device ------------------------------------------------------

const CONSENT_KEY = 'inflight.v3.packConsent.v1';
function readConsent(): Record<string, boolean> {
  try { const parsed = JSON.parse(globalThis.localStorage?.getItem(CONSENT_KEY) ?? '{}') as unknown; return parsed && typeof parsed === 'object' ? parsed as Record<string, boolean> : {}; } catch { return {}; }
}
export const v3PackConsented = (packId: string): boolean => readConsent()[packId] === true;
export function setV3PackConsent(packId: string, agreed: boolean): void {
  try { globalThis.localStorage?.setItem(CONSENT_KEY, JSON.stringify({ ...readConsent(), [packId]: agreed })); } catch { /* storage blocked: asked again next time */ }
}

// ---- The person's own on/off per role (Settings › Models), remembered on this device -----------------------------------

const CHOICE_KEY = 'inflight.v3.packChoices.v1';
export function v3PackChoices(): V3ModelChoices {
  try {
    const parsed = JSON.parse(globalThis.localStorage?.getItem(CHOICE_KEY) ?? '{}') as Record<string, unknown>;
    const out: V3ModelChoices = {};
    for (const [role, on] of Object.entries(parsed ?? {})) if (typeof on === 'boolean' && v3PackRoles.includes(role as V3ModelRole)) out[role as V3ModelRole] = on;
    return out;
  } catch { return {}; }
}
export function setV3PackChoice(role: V3ModelRole, on: boolean): void {
  try { globalThis.localStorage?.setItem(CHOICE_KEY, JSON.stringify({ ...v3PackChoices(), [role]: on })); } catch { /* storage blocked: the default stands */ }
}
const v3PackRoles: readonly V3ModelRole[] = ['subjectLabels', 'subjectBoxes', 'subjectOutline', 'speciesBestPicks'];

// ---- What V3 asks ----------------------------------------------------------------------------------------------------

export interface V3PackState {
  decision: V3PackDecision;
  /** Download size in bytes, for the consent line ({size}). */
  bytes: number;
}

/** Model or fallback for one role on one photo, with everything this device knows. Never touches the network. */
export async function v3PackState(role: V3ModelRole, options: { choices?: V3ModelChoices; bestOrPick?: boolean; device?: ModelTier; deps?: PackDeps } = {}): Promise<V3PackState> {
  const pack = v3Pack(role);
  const model = PACK_MODELS[pack.packId];
  const verdict = v3PackVerdict(pack.packId);
  const ownerOff = ownerSwitchOffForModel(pack.packId);
  const allowed = Boolean(model) && v3PackPermitted(pack.packId, verdict, ownerOff);
  const status = allowed ? await optionalModelStatus(model, options.deps).catch(() => 'unavailable' as const) : 'unavailable';
  const decision = decideV3Pack(role, {
    verdict, ownerOff, choice: options.choices?.[role] ?? v3PackChoices()[role],
    fitsDevice: Boolean(model) && optionalModelFitsDevice(model, options.device ?? thisDevice()),
    // 'unavailable' covers a build without the pack's address or manifest, a bundled pack missing, and the owner switch.
    offered: status !== 'unavailable',
    ready: status === 'ready', consented: v3PackConsented(pack.packId), bestOrPick: options.bestOrPick ?? false,
  });
  return { decision, bytes: model ? optionalModelBytes(model) : 0 };
}

/** Download a pack after the person agreed (consent line or Settings). Records the consent; checks every file's SHA-256. */
export async function downloadV3Pack(packId: string, onProgress: (fraction: number) => void, signal?: AbortSignal, deps?: PackDeps): Promise<void> {
  const model = permitted(packId);
  setV3PackConsent(packId, true);
  await downloadOptionalModel(model, onProgress, signal, deps);
}

/** Remove a downloaded pack and forget the consent, so it is asked again before any new download. */
export async function removeV3Pack(packId: string, deps?: PackDeps): Promise<void> {
  const model = PACK_MODELS[packId];
  if (!model || !v3PackById(packId)) throw new V3PackRefused(packId);
  setV3PackConsent(packId, false);
  await removeOptionalModel(model, deps);
}

/** The checked bytes of one file of a permitted, downloaded pack. Throws (never returns a bad file) otherwise. */
export async function readV3PackFile(packId: string, role: string, deps?: PackDeps): Promise<Uint8Array> {
  return readOptionalModelFile(permitted(packId), role, deps);
}

/**
 * Both SAM 2.1 graphs with their external data under the names the graphs expect, ready for
 * `InferenceSession.create(model, { externalData })`.
 */
export async function readSam21Graphs(deps?: PackDeps): Promise<Record<'encoder' | 'decoder', { model: Uint8Array; externalData: { path: string; data: Uint8Array }[] }>> {
  const graph = async (part: 'encoder' | 'decoder') => ({
    model: await readV3PackFile(SAM21_TINY.id, part, deps),
    externalData: [{ path: SAM21_EXTERNAL_DATA[part].path, data: await readV3PackFile(SAM21_TINY.id, SAM21_EXTERNAL_DATA[part].data, deps) }],
  });
  return { encoder: await graph('encoder'), decoder: await graph('decoder') };
}

/** The SigLIP 2 label vectors (committed, about 160 KB), loaded only when the labels pack is used. */
export async function readSiglip2LabelVectors(): Promise<import('../../core/subjectLabels').LabelVectorFile> {
  permitted(SIGLIP2_BASE.id);
  return (await import('../../assets/siglip2/vectors.json')).default as import('../../core/subjectLabels').LabelVectorFile;
}
