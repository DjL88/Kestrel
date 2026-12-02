/// <reference lib="webworker" />
/**
 * A tone helper for the V3 edit worker (tonePool.ts): tones one band of whole 16-bit RGB pixels with the same
 * `applyToneRgb16` the export uses, and hands the band back. It also denoises one own-denoise tile with the same
 * `runTileTask` as the one-thread path, and answers a probe at once. It keeps nothing between jobs.
 */
import { applyToneRgb16 } from '../../core/master16';
import { runTileTask } from '../../core/ownDenoiseImage';
import type { HelperPort, HelperRequest, ToneReply } from './tonePool';

function answer(request: HelperRequest): ToneReply {
  try {
    if ('probe' in request) return { job: request.job, buffer: new ArrayBuffer(0) };
    if ('tile' in request) return { job: request.job, buffer: runTileTask(request.tile).buffer as ArrayBuffer };
    applyToneRgb16(new Uint16Array(request.buffer), request.edit);
    return { job: request.job, buffer: request.buffer };
  } catch (error) {
    return { job: request.job, error: error instanceof Error ? error.message : 'helper failed' };
  }
}

/**
 * Asked by the edit worker itself (a worker it started), or, in the app shells where a worker cannot start one, by the
 * page: it then hands this helper one end of a channel (`HelperPort`) and the edit worker the other, and the work comes
 * and goes on that port.
 */
self.onmessage = (event: MessageEvent<HelperRequest | HelperPort>) => {
  const data = event.data;
  if ('port' in data) {
    const { port } = data;
    port.onmessage = (asked: MessageEvent<HelperRequest>) => {
      const reply = answer(asked.data);
      port.postMessage(reply, 'buffer' in reply ? [reply.buffer] : []);
    };
    return;
  }
  const reply = answer(data);
  self.postMessage(reply, 'buffer' in reply ? [reply.buffer] : []);
};
