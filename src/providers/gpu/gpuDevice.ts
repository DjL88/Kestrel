/**
 * The graphics processor through WebGPU, for the edit picture's finish (finishEngine.ts). The one place that asks the
 * platform for an adapter and a device, so every platform (browser, Windows WebView2, macOS WKWebView) behaves the same
 * way and a missing or failing graphics processor only ever means "use the main processor".
 *
 * - Asks for maxTextureDimension2D 16384 when the adapter offers it (a 45 MP frame's long edge is 8,256), else the
 *   adapter's own limit; also the adapter's storage-buffer limits, so a screen-size stage fits in one buffer.
 * - Device loss: `lost` settles once with the browser's reason, and `isLost()` turns true. The caller (finishEngine)
 *   drops the device and its pictures, and the CPU finish runs instead; nothing is retried in a loop.
 */

export interface GpuAdapterSummary {
  vendor: string;
  architecture: string;
  description: string;
  /** A software adapter (SwiftShader and the like), not a real graphics processor. */
  fallback: boolean;
}

export interface GpuHandle {
  device: GPUDevice;
  adapter: GpuAdapterSummary;
  maxTextureDimension2D: number;
  maxStorageBufferBindingSize: number;
  isLost(): boolean;
  /** Settles once, when the device is lost (destroyed, driver reset, timeout). */
  lost: Promise<string>;
}

export type GpuRequest = { ok: true; handle: GpuHandle } | { ok: false; reason: 'no-webgpu' | 'no-adapter' | 'no-device' };

/** WebGPU as the platform has it, or null (older browsers, iOS before 26, a web view without it). */
export function webGpu(): GPU | null {
  try {
    const nav = (typeof navigator === 'undefined' ? undefined : navigator) as (Navigator & { gpu?: GPU }) | undefined;
    return nav?.gpu ?? null;
  } catch {
    return null;
  }
}

export const WANTED_TEXTURE_EDGE = 16384;

export async function requestGpu(): Promise<GpuRequest> {
  const gpu = webGpu();
  if (!gpu) return { ok: false, reason: 'no-webgpu' };
  let adapter: GPUAdapter | null = null;
  try { adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' }); } catch { adapter = null; }
  if (!adapter) return { ok: false, reason: 'no-adapter' };
  const limits = adapter.limits;
  const maxTextureDimension2D = Math.min(WANTED_TEXTURE_EDGE, limits.maxTextureDimension2D);
  const maxStorageBufferBindingSize = Math.min(limits.maxStorageBufferBindingSize, 1 << 30);
  const maxBufferSize = Math.min(limits.maxBufferSize, 1 << 30);
  let device: GPUDevice;
  try {
    device = await adapter.requestDevice({ requiredLimits: { maxTextureDimension2D, maxStorageBufferBindingSize, maxBufferSize } });
  } catch {
    return { ok: false, reason: 'no-device' };
  }
  const info = (adapter as GPUAdapter & { info?: Partial<GPUAdapterInfo> }).info ?? {};
  const summary: GpuAdapterSummary = {
    vendor: info.vendor ?? '', architecture: info.architecture ?? '', description: info.description ?? '',
    fallback: Boolean((info as { isFallbackAdapter?: boolean }).isFallbackAdapter ?? (adapter as { isFallbackAdapter?: boolean }).isFallbackAdapter),
  };
  let lostNow = false;
  const lost = device.lost.then((why) => { lostNow = true; return why.message || why.reason || 'lost'; });
  device.addEventListener?.('uncapturederror', () => { /* reported through the self-test and validation scopes */ });
  return { ok: true, handle: { device, adapter: summary, maxTextureDimension2D, maxStorageBufferBindingSize, isLost: () => lostNow, lost } };
}
