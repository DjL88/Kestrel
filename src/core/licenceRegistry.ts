/**
 * The committed model licence registry (models/licences.json), typed, for code that must decide at run time whether a
 * model may run (V3's pipeline gate, src/v3/engine/pipelineGate.ts). The registry's rules and its CI gate are in
 * src/core/modelLicences.ts and src/core/modelLicences.test.ts.
 */
import registryFile from '../../models/licences.json';
import type { LicenceRegistry } from './modelLicences';

export const LICENCE_REGISTRY = registryFile as unknown as LicenceRegistry;
