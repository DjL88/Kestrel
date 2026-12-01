/**
 * Which processor finishes the edit picture on screen: the graphics processor through WebGPU (gpuFinish.ts), the
 * existing WebGL2 draft (src/providers/webglEdit.ts), or the exact CPU finish. The ladder is the same on every platform:
 *
 *   WebGPU, when the 'gpu-finish' flag is on, Settings → Graphics processor is Auto, and the start-up self-test passed
 *   → WebGL2, when the graphics processor is allowed but WebGPU is missing, failed its self-test, failed a render or was lost
 *   → the main processor (CPU), always available.
 *
 * Exports never come here: they stay on the exact CPU path (issue #890, option (a)).
 * Not yet wired into the V3 engine: that follows once the sharp-preview work (src/v3/engine, EditPicture) has merged.
 */
import { requestGpu, type GpuAdapterSummary } from './gpuDevice';
import { GpuFinisher } from './gpuFinish';
import { runSelfTest, type SelfTestResult } from './selfTest';

import { gpuFinishFlagOn, type FlagStore as Store, type GraphicsChoice } from './gpuFlag';

export { GPU_FINISH_FLAG, GPU_FINISH_FLAG_KEY, gpuFinishFlagOn, type GraphicsChoice } from './gpuFlag';
export type FinishEngine = 'webgpu' | 'webgl2' | 'cpu';
export type EngineReason =
  | 'graphics-off' | 'flag-off' | 'self-test-passed' | 'self-test-failed' | 'no-webgpu' | 'no-adapter' | 'no-device' | 'lost'
  | 'software-adapter' | 'no-webgl2' | 'render-failed';

export interface WebGpuState { status: 'unknown' | 'passed' | 'failed' | 'unavailable' | 'lost'; reason?: EngineReason }

/** The ladder itself, pure. `webgpu` is what the device and its self-test said; `webgl2` whether WebGL2 can be made. */
export function chooseFinishEngine(input: { graphics: GraphicsChoice; flagOn: boolean; webgpu: WebGpuState; webgl2: boolean }): { engine: FinishEngine; reason: EngineReason } {
  if (input.graphics === 'off') return { engine: 'cpu', reason: 'graphics-off' };
  if (input.flagOn && input.webgpu.status === 'passed') return { engine: 'webgpu', reason: 'self-test-passed' };
  const why: EngineReason = !input.flagOn ? 'flag-off' : input.webgpu.reason ?? (input.webgpu.status === 'lost' ? 'lost' : 'self-test-failed');
  if (input.webgl2) return { engine: 'webgl2', reason: input.flagOn ? why : 'flag-off' };
  return { engine: 'cpu', reason: input.flagOn ? why : 'no-webgl2' };
}

export function webgl2Available(): boolean {
  try {
    if (typeof document === 'undefined') return false;
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!gl;
  } catch {
    return false;
  }
}

export interface GpuFinishSession {
  finisher: GpuFinisher;
  adapter: GpuAdapterSummary;
  selfTest: SelfTestResult;
}

let session: Promise<{ ok: true; session: GpuFinishSession } | { ok: false; state: WebGpuState; adapter?: GpuAdapterSummary; selfTest?: SelfTestResult }> | null = null;
let lostOnce = false;
let generation = 0;
let allowSoftware = false;

/**
 * A software adapter (SwiftShader and the like) passes the self-test but is slower than the CPU finish (measured: about
 * 27 s against 17 to 21 s for one 2560 x 1707 frame), so the ladder skips it. Tests turn this on to check the shaders
 * on runners without a graphics processor.
 */
export function allowSoftwareAdapterForTests(on: boolean): void { allowSoftware = on; }

/**
 * The WebGPU finisher, after its self-test, made once. A device loss drops it; the next call makes one more attempt,
 * and a second loss leaves the WebGPU rung off for this session (no retry loop).
 */
export function gpuFinishSession() {
  if (session) return session;
  const gen = ++generation;
  session = (async () => {
    const request = await requestGpu();
    if (!request.ok) return { ok: false as const, state: { status: 'unavailable' as const, reason: request.reason } };
    const { handle } = request;
    if (handle.adapter.fallback && !allowSoftware) {
      handle.device.destroy();
      return { ok: false as const, state: { status: 'unavailable' as const, reason: 'software-adapter' as const }, adapter: handle.adapter };
    }
    let finisher: GpuFinisher;
    try {
      finisher = await GpuFinisher.create(handle);
    } catch {
      handle.device.destroy();
      return { ok: false as const, state: { status: 'failed' as const, reason: 'self-test-failed' as const }, adapter: handle.adapter };
    }
    const selfTest = await runSelfTest(finisher);
    if (!selfTest.passed) {
      finisher.destroy();
      handle.device.destroy();
      return { ok: false as const, state: { status: 'failed' as const, reason: 'self-test-failed' as const }, adapter: handle.adapter, selfTest };
    }
    void handle.lost.then(() => {
      if (gen !== generation) return;
      finisher.destroy();
      if (lostOnce) {
        session = Promise.resolve({ ok: false as const, state: { status: 'lost' as const, reason: 'lost' as const }, adapter: handle.adapter });
      } else {
        lostOnce = true;
        session = null;
      }
    });
    return { ok: true as const, session: { finisher, adapter: handle.adapter, selfTest } };
  })();
  return session;
}

/**
 * A render or stage upload that failed on the graphics processor (out of memory, a validation error, a device loss
 * mid-render) leaves the WebGPU rung off for this session: the finisher and its device are dropped, and the ladder moves
 * on to WebGL2 or the main processor. No retry loop.
 */
async function demoteAfterRenderFailure(failed: GpuFinishSession) {
  generation += 1;
  const state = { ok: false as const, state: { status: 'failed' as const, reason: 'render-failed' as const }, adapter: failed.adapter, selfTest: failed.selfTest };
  session = Promise.resolve(state);
  try { failed.finisher.destroy(); failed.finisher.gpu.device.destroy(); } catch { /* already gone */ }
  return state;
}

/** Where the edit picture's finish runs now, starting the WebGPU session (and its self-test) only when it could be used. */
export async function finishEngineNow(graphics: GraphicsChoice, storage?: Store): Promise<{ engine: FinishEngine; reason: EngineReason; session?: GpuFinishSession }> {
  const flagOn = gpuFinishFlagOn(storage);
  if (graphics === 'off' || !flagOn) return chooseFinishEngine({ graphics, flagOn, webgpu: { status: 'unknown' }, webgl2: graphics !== 'off' && webgl2Available() });
  let made = await gpuFinishSession();
  if (made.ok && made.session.finisher.faulted) made = await demoteAfterRenderFailure(made.session);
  const webgpu: WebGpuState = made.ok ? { status: 'passed' } : made.state;
  const choice = chooseFinishEngine({ graphics, flagOn, webgpu, webgl2: webgl2Available() });
  return made.ok && choice.engine === 'webgpu' ? { ...choice, session: made.session } : choice;
}

/** For tests: forget the session (destroying its device). */
export async function resetGpuFinishSession(): Promise<void> {
  const was = session;
  generation += 1;
  session = null;
  lostOnce = false;
  const made = await was?.catch(() => null);
  if (made && made.ok) { made.session.finisher.destroy(); made.session.finisher.gpu.device.destroy(); }
}
