/// <reference lib="webworker" />
/**
 * A tone helper for the V3 edit worker (tonePool.ts): tones one band of whole 16-bit RGB pixels with the same
 * `applyToneRgb16` the export uses, and hands the band back. It also denoises one own-denoise tile with the same
 * `runTileTask` as the one-thread path, and answers a probe at once. It keeps nothing between jobs.
 */
import { applyToneRgb16 } from '../../core/master16';
import { runTileTask } from '../../core/ownDenoiseImage';
import type { HelperRequest, ToneReply } from './tonePool';

self.onmessage = (event: MessageEvent<HelperRequest>) => {
  const request = event.data;
  let reply: ToneReply;
  try {
    if ('probe' in request) reply = { job: request.job, buffer: new ArrayBuffer(0) };
    else if ('tile' in request) reply = { job: request.job, buffer: runTileTask(request.tile).buffer as ArrayBuffer };
    else {
      applyToneRgb16(new Uint16Array(request.buffer), request.edit);
      reply = { job: request.job, buffer: request.buffer };
    }
  } catch (error) {
    reply = { job: request.job, error: error instanceof Error ? error.message : 'helper failed' };
  }
  self.postMessage(reply, 'buffer' in reply ? [reply.buffer] : []);
};
