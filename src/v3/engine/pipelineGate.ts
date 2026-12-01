/**
 * The licence gate for every model V3's background pipeline may run (pipelineGate.test.ts, noModels.test.ts).
 *
 * V3 reaches a model only through `pipelineRunners.ts`, and that file asks this gate first. A model is allowed only when
 * models/licences.json has an entry for its id with a GREEN or AMBER verdict (RED never runs, whatever else says), and
 * the owner has not switched it off (src/core/featureSwitches.ts, the kill switches of #1958). A model with no entry is
 * refused, so adding a model to V3 always starts with its licence record. Every refusal leaves the classical path.
 */
import { LICENCE_REGISTRY } from '../../core/licenceRegistry';
import type { LicenceRegistry } from '../../core/modelLicences';
import { ownerSwitchOffForModel } from '../../core/featureSwitches';
import { v3LicenceAllows } from '../../core/v3ModelPacks';
import type { PipelineStage } from './pipelineScheduler';

export type ModelStage = Exclude<PipelineStage, 'develop' | 'edit'>;

export interface PipelineModel {
  /** The id used by the catalogue, the licence registry and the kill switches. */
  id: string;
  /** What it does in the pipeline. */
  job: string;
  /** Memory one loaded session holds (counted while it stays loaded, not only while it runs), in MB: measured where noted, else a cautious estimate. */
  memoryMB: number;
}

/**
 * The models each stage may use, best first. Ids must match models/licences.json and src/core/optionalModels.ts:
 * every one is a pack in src/core/optionalModels.ts with an entry in models/licences.json. SigLIP 2 and SAM 2.1 run through
 * the pack door (src/providers/v3Models/), which asks its own gate as well (src/core/v3ModelPacks.ts: consent, device).
 */
export const PIPELINE_MODELS: Readonly<Record<ModelStage, readonly PipelineModel[]>> = {
  labels: [{ id: 'siglip2-base-p16-224-int8', job: 'What the photo shows (SigLIP 2 ViT-B/16 on the ≤512 px preview).', memoryMB: 450 }],
  boxes: [{ id: 'rfdetr-nano-fp16', job: 'Where the subjects are (RF-DETR Nano), fused with the camera AF point.', memoryMB: 250 }],
  species: [{ id: 'bioclip2-image-fp16', job: 'Which species, on the subject crop of the best and the picks (BioCLIP 2).', memoryMB: 1950 }], // 1.95 GB peak measured natively (docs/models.md)
  mask: [{ id: 'sam21-hiera-tiny', job: 'The subject outline, prompted by the fused box (SAM 2.1 hiera-tiny).', memoryMB: 1600 }], // peak measured for the encoder and decoder (docs/models.md)
};

export type GateAnswer =
  | { ok: true; id: string; verdict: 'green' | 'amber' }
  | { ok: false; id: string; why: 'no-licence-entry' | 'red' | 'switched-off' };

export { LICENCE_REGISTRY };

/** May this model run? Pure given its inputs; the defaults read the committed registry and the owner's switches. */
export function gateModel(id: string, registry: LicenceRegistry = LICENCE_REGISTRY, switchedOff: (id: string) => boolean = ownerSwitchOffForModel): GateAnswer {
  // The same id match as src/core/modelLicences.ts entryFor (kept local so V3 does not pull in the scanner's text).
  const entry = registry.models.find((model) => model.id === id || model.ids.includes(id));
  if (!entry) return { ok: false, id, why: 'no-licence-entry' };
  // The one licence rule V3 shares with its pack door (src/core/v3ModelPacks.ts v3LicenceAllows).
  if (!v3LicenceAllows(entry.verdict)) return { ok: false, id, why: 'red' };
  if (switchedOff(id)) return { ok: false, id, why: 'switched-off' };
  return { ok: true, id, verdict: entry.verdict };
}

/** The model a stage would use now, or null for the classical path. */
export function modelForStage(stage: ModelStage, gate: (id: string) => GateAnswer = (id) => gateModel(id)): PipelineModel | null {
  return PIPELINE_MODELS[stage].find((model) => gate(model.id).ok) ?? null;
}
