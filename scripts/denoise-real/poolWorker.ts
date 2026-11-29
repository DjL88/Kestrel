import { parentPort } from 'node:worker_threads';
import { runTileTask, type TileTask } from '../../src/core/ownDenoiseImage';

parentPort!.on('message', (task: TileTask) => {
  const out = runTileTask(task);
  parentPort!.postMessage(out, [out.buffer as ArrayBuffer]);
});
