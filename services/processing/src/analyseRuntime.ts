/**
 * The analyse models on onnxruntime-node (native CPU), loaded from the checked files on disk. Imported only when the
 * service starts with models (main.ts), so the unit tests and the develop-only service never need the runtime.
 */
import type { AnalyseRuntime, GraphSession } from './analyse';

/** The few parts of onnxruntime-node used here, so type checks never need the package installed (it is the service's own dependency). */
interface OrtTensor { data: unknown; dims: readonly number[] }
interface OrtModule {
  Tensor: new (type: 'float32' | 'int64', data: Float32Array | BigInt64Array, dims: number[]) => OrtTensor;
  InferenceSession: { create(path: string, options: Record<string, unknown>): Promise<{ run(feeds: Record<string, OrtTensor>, outputs?: string[]): Promise<Record<string, OrtTensor>> }> };
}
/** Resolved at run time from services/processing/node_modules; the name is a variable so the app's type check does not follow it. */
const ORT_MODULE = 'onnxruntime-node';

export async function onnxRuntime(options: { threadsPerSession?: number } = {}): Promise<AnalyseRuntime> {
  const ort = await import(/* @vite-ignore */ ORT_MODULE) as OrtModule;
  const tensor = (value: { data: Float32Array | BigInt64Array; dims: readonly number[] }) =>
    value.data instanceof BigInt64Array ? new ort.Tensor('int64', value.data, [...value.dims]) : new ort.Tensor('float32', value.data, [...value.dims]);
  return {
    async load(_model, graphs) {
      const sessions: Record<string, GraphSession> = {};
      for (const [name, path] of Object.entries(graphs)) {
        // From the path, so a graph's external data is read from beside it under the name the graph gives.
        const session = await ort.InferenceSession.create(path, {
          executionProviders: ['cpu'], graphOptimizationLevel: 'all', logSeverityLevel: 3,
          ...(options.threadsPerSession ? { intraOpNumThreads: options.threadsPerSession } : {}),
        });
        sessions[name] = {
          async run(feeds, outputs) {
            const input = Object.fromEntries(Object.entries(feeds).map(([key, value]) => [key, tensor(value)]));
            const out = outputs ? await session.run(input, [...outputs]) : await session.run(input);
            return Object.fromEntries(Object.entries(out).map(([key, value]) => [key, { data: value.data as Float32Array, dims: value.dims }]));
          },
        };
      }
      return sessions;
    },
  };
}
