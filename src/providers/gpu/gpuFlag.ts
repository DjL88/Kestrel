/**
 * The 'gpu-finish' flag and the Settings › Graphics processor choice, kept apart from finishEngine.ts so the settings
 * sheet can read them without pulling the WebGPU finisher and its shaders into the main bundle. On by default (the
 * start-up self-test and the automatic fallbacks still decide what runs); a device can turn it off with '0'.
 */

/** The flag's key in this device's storage: '0' turns the WebGPU finish off; anything else (or nothing) leaves it on. */
export const GPU_FINISH_FLAG_KEY = 'kestrel.flag.gpu-finish';
export const GPU_FINISH_FLAG = 'gpu-finish';

export type FlagStore = Pick<Storage, 'getItem'> | null | undefined;
const defaultStore = (): FlagStore => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };

export function gpuFinishFlagOn(storage: FlagStore = defaultStore()): boolean {
  try { return storage?.getItem(GPU_FINISH_FLAG_KEY) !== '0'; } catch { return true; }
}

/** Settings › Graphics processor. */
export type GraphicsChoice = 'auto' | 'off';
