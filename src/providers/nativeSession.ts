/**
 * V3's subject model packs on the desktop app's own ONNX Runtime (src-tauri/src/native_models.rs): several threads and
 * native kernels instead of the web view's single-threaded WebAssembly, measured about ten times faster on the same
 * inputs. Only inference moves: every input is still prepared, and every answer read, by the same shared code, behind
 * the same session interface the WebAssembly path uses (OffThreadSession). Anywhere else (a browser, a phone), and
 * whenever the native session cannot open (an older runtime without a kernel the graph needs, a file that no longer
 * matches its pin), `createModelSession` uses the WebAssembly path exactly as before.
 *
 * The pack files reach the native side from this device's own checked copy (src/providers/optionalModels.ts reads them
 * only after their pinned SHA-256 check), are checked against the same pins again there, and are kept in the app's
 * cache so later sessions open without sending them again. Nothing is fetched.
 */
import { assertModelAllowed } from '../core/featureSwitches';
import { recordModelLoad, recordModelRun } from '../core/modelStats';
import { decodeRunAnswer, encodePutRequest, encodeRunRequest } from '../core/nativeModelWire';
import type { OptionalModel } from '../core/optionalModels';
import { coreBudget } from '../core/v3LaneBudget';
import { isDesktopApp, isMobileShell } from './desktopShell';
import type { ModelTensor, OffThreadSession } from './offThreadSession';

type Invoke = <T>(command: string, args?: unknown) => Promise<T>;

/** A pack's graph for a native session: the graph file's role, and its external weights (role, and the name the graph uses). */
export interface NativeGraph {
  model: OptionalModel;
  graph: string;
  external?: readonly { role: string; path: string }[];
}

export interface NativeOptions {
  /** The outputs the caller reads (each must come back as float32). Default: every float32 output. */
  outputs?: readonly string[];
  /** For tests: the Tauri bridge. */
  invoke?: Invoke;
  /** For tests: the threads to ask for. Default: from the core budget (`nativeModelThreads`). */
  threads?: number;
}

/** May this device run packs natively? The desktop app (not a phone shell). */
export const nativeModelsHere = (): boolean => isDesktopApp() && !isMobileShell();

/**
 * Threads for one native model: the import lane's share of the core budget while a photo is also on screen, so the
 * reserve kept for the screen and the foreground lane are left alone (src/core/v3LaneBudget.ts). At most 4.
 */
export function nativeModelThreads(cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : undefined): number {
  const budget = coreBudget({ cores, activity: { importing: true, editing: true, exporting: false } });
  return Math.max(1, Math.min(4, budget.import));
}

const tauriInvoke: Invoke = async (command, args) => (await import('@tauri-apps/api/core')).invoke(command, args as never);

interface Opened { id: number; inputs: string[]; outputs: string[]; loadMs: number; threads: number }

/** A native session for one pack graph. Throws when it cannot open; the caller then uses the WebAssembly path. */
export async function createNativeSession(id: string, pack: NativeGraph, read: (role: string) => Promise<Uint8Array>, options: NativeOptions = {}): Promise<OffThreadSession> {
  assertModelAllowed(id);
  const invoke = options.invoke ?? tauriInvoke;
  const graphFile = pack.model.files[pack.graph];
  if (!graphFile?.file) throw new Error(`${id}: no graph file.`);
  const files = (pack.external ?? []).map(({ role, path }) => {
    const file = pack.model.files[role];
    if (!file) throw new Error(`${id}: no ${role} file.`);
    return { role, name: path, sha256: file.sha256 };
  });
  const request = { graph: { name: graphFile.file, sha256: graphFile.sha256 }, files: files.map(({ name, sha256 }) => ({ name, sha256 })), threads: options.threads ?? nativeModelThreads() };
  const roles = [{ role: pack.graph, name: graphFile.file, sha256: graphFile.sha256 }, ...files];
  let opened = await invoke<Opened | { missing: string[] }>('native_model_open', request);
  if ('missing' in opened) {
    // First use on this device: the checked files go over once, and are kept (checked again on every open).
    for (const sha256 of opened.missing) {
      const file = roles.find((r) => r.sha256 === sha256);
      if (!file) throw new Error(`${id}: the native side asked for an unknown file.`);
      await invoke('native_model_put', encodePutRequest(graphFile.sha256, file.name, file.sha256, await read(file.role)));
    }
    opened = await invoke<Opened | { missing: string[] }>('native_model_open', request);
    if ('missing' in opened) throw new Error(`${id}: the native model files could not be kept.`);
  }
  const session = opened;
  if (Number.isFinite(session.loadMs)) recordModelLoad(id, session.loadMs);
  const wanted = options.outputs;
  let released = false;
  return {
    inputNames: session.inputs,
    outputNames: wanted ? [...wanted] : session.outputs,
    where: 'native',
    release: () => {
      if (released) return;
      released = true;
      void invoke('native_model_close', { id: session.id }).catch(() => undefined);
    },
    run: async (feeds) => {
      if (released) throw new Error(`The ${id} model was let go.`);
      const answer = decodeRunAnswer(await invoke<ArrayBuffer>('native_model_run', encodeRunRequest(session.id, feeds, wanted)));
      if (answer.runMs !== null) recordModelRun(id, answer.runMs);
      for (const name of wanted ?? []) if (!answer.outputs[name]) throw new Error(`The ${id} model did not answer ${name}.`);
      return answer.outputs as Record<string, ModelTensor>;
    },
  };
}

/**
 * The session for a pack graph: native in the desktop app, else (and whenever native cannot open) the WebAssembly
 * session `wasm` makes, exactly as before.
 */
export async function createModelSession(id: string, pack: NativeGraph, read: (role: string) => Promise<Uint8Array>, wasm: () => Promise<OffThreadSession>,
  options: NativeOptions & { here?: boolean } = {}): Promise<OffThreadSession> {
  if (options.here ?? nativeModelsHere()) {
    try {
      return await createNativeSession(id, pack, read, options);
    } catch (problem) {
      console.warn(`The ${id} model could not run natively here; using the built-in runtime.`, problem);
    }
  }
  return wasm();
}
