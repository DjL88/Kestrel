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
import { decodeRunAnswer, encodePutRequest, encodeRunRequest, type NativeInput } from '../core/nativeModelWire';
import { BUNDLED_PACK_IDS, PACKS_IN_RESOURCES, type OptionalModel } from '../core/optionalModels';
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
  /**
   * Does this installer carry the pack in its models folder? Then the native side copies each file from there on disk
   * (checked against its pin) and the app never reads it into the web view to send it over. Default: from the build.
   */
  inInstaller?: boolean;
}

/** The desktop installer carries this pack as files beside the app (scripts/desktop-packs.mjs). */
export const packInInstaller = (model: OptionalModel): boolean =>
  PACKS_IN_RESOURCES && BUNDLED_PACK_IDS.has(model.id) && Object.values(model.files).every((file) => Boolean(file.file));

/** May this device run packs natively? The desktop app (not a phone shell). */
export const nativeModelsHere = (): boolean => isDesktopApp() && !isMobileShell();

/**
 * Threads for one native model: the import lane's share of the core budget while a photo is also on screen, so the
 * reserve kept for the screen and the foreground lane are left alone (src/core/v3LaneBudget.ts). At most 4.
 */
export function nativeModelThreads(cores: number | null = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency ?? null : null): number {
  // null = the core count is unknown (an explicit `undefined` would take the default, i.e. this machine's cores).
  const budget = coreBudget({ cores: cores ?? undefined, activity: { importing: true, editing: true, exporting: false } });
  return Math.max(1, Math.min(4, budget.import));
}

const tauriInvoke: Invoke = async (command, args) => (await import('@tauri-apps/api/core')).invoke(command, args as never);

interface Opened { id: number; inputs: string[]; outputs: string[]; loadMs: number; threads: number }

/** A native session: the common session interface, plus runs that use or keep readings on the native side. */
export interface NativeModelSession extends OffThreadSession {
  readonly where: 'native';
  /**
   * Run with inputs that may refer to outputs kept by an earlier run, keeping some of this run's outputs under a key.
   * A reference to a reading no longer kept rejects with an error whose message starts "not kept".
   */
  runNative(feeds: Record<string, NativeInput>, options?: { keep?: { key: string; outputs: readonly string[] }; outputs?: readonly string[] }): Promise<Record<string, ModelTensor>>;
}

export const isNativeSession = (session: OffThreadSession): session is NativeModelSession => session.where === 'native';

/** A native session for one pack graph. Throws when it cannot open; the caller then uses the WebAssembly path. */
export async function createNativeSession(id: string, pack: NativeGraph, read: (role: string) => Promise<Uint8Array>, options: NativeOptions = {}): Promise<NativeModelSession> {
  assertModelAllowed(id);
  const invoke = options.invoke ?? tauriInvoke;
  const graphFile = pack.model.files[pack.graph];
  if (!graphFile?.file) throw new Error(`${id}: no graph file.`);
  const files = (pack.external ?? []).map(({ role, path }) => {
    const file = pack.model.files[role];
    if (!file) throw new Error(`${id}: no ${role} file.`);
    return { role, name: path, sha256: file.sha256, resource: file.file };
  });
  const inInstaller = options.inInstaller ?? packInInstaller(pack.model);
  const from = (resource: string | undefined) => (inInstaller && resource ? { resource } : {});
  const request = {
    graph: { name: graphFile.file, sha256: graphFile.sha256, ...from(graphFile.file) },
    files: files.map(({ name, sha256, resource }) => ({ name, sha256, ...from(resource) })),
    threads: options.threads ?? nativeModelThreads(),
  };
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
    run: (feeds) => runNative(feeds),
    runNative: (feeds, runOptions) => runNative(feeds, runOptions),
  };

  async function runNative(feeds: Record<string, NativeInput>, runOptions: { keep?: { key: string; outputs: readonly string[] }; outputs?: readonly string[] } = {}) {
    if (released) throw new Error(`The ${id} model was let go.`);
    const read = runOptions.outputs ?? wanted;
    let raw: ArrayBuffer;
    try {
      raw = await invoke<ArrayBuffer>('native_model_run', encodeRunRequest(session.id, feeds, read, runOptions.keep));
    } catch (problem) {
      // The native side answers with a plain message; kept as the error's message so callers can tell "not kept".
      throw problem instanceof Error ? problem : new Error(String(problem));
    }
    const answer = decodeRunAnswer(raw);
    if (answer.runMs !== null) recordModelRun(id, answer.runMs);
    for (const name of read ?? []) if (!answer.outputs[name]) throw new Error(`The ${id} model did not answer ${name}.`);
    return answer.outputs as Record<string, ModelTensor>;
  }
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
