/// <reference lib="webworker" />
/**
 * A tone helper for the V3 edit worker (tonePool.ts): tones one band of whole 16-bit RGB pixels with the same
 * `applyToneRgb16` the export uses, and hands the band back. It keeps nothing between jobs.
 */
import { applyToneRgb16 } from '../../core/master16';
import type { ToneReply, ToneRequest } from './tonePool';

self.onmessage = (event: MessageEvent<ToneRequest>) => {
  const { job, buffer, edit } = event.data;
  let reply: ToneReply;
  try {
    applyToneRgb16(new Uint16Array(buffer), edit);
    reply = { job, buffer };
  } catch (error) {
    reply = { job, error: error instanceof Error ? error.message : 'tone failed' };
  }
  self.postMessage(reply, 'buffer' in reply ? [reply.buffer] : []);
};
