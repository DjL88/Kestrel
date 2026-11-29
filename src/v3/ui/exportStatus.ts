/**
 * Per-file status during an export, worked out from the engine's progress reports. Pure.
 * The engine exports in the order it is given and counts each finished file (saved or failed) in `done`.
 */
import type { V3ExportProgress } from '../contract';

export type FileExportStatus = 'waiting' | 'working' | 'saved' | 'failed';

export function fileStatuses(
  ids: readonly string[], progress: V3ExportProgress | null, running: boolean, names: ReadonlyMap<string, string>,
): Map<string, FileExportStatus> {
  const out = new Map<string, FileExportStatus>();
  const failed = new Set(progress?.failed.map((item) => item.id) ?? []);
  const done = progress?.done ?? 0;
  // `done` may or may not include failures; the files before the current one are finished either way.
  const finished = Math.min(ids.length, Math.max(done, done + failed.size - countFailedBefore(ids, failed, done)));
  ids.forEach((id, index) => {
    if (failed.has(id)) out.set(id, 'failed');
    else if (index < finished) out.set(id, 'saved');
    else if (running && progress?.current && names.get(id) === progress.current && !out.has(id)) out.set(id, 'working');
    else out.set(id, 'waiting');
  });
  if (running && ![...out.values()].includes('working')) {
    const next = ids.find((id) => out.get(id) === 'waiting');
    if (next) out.set(next, 'working');
  }
  return out;
}

function countFailedBefore(ids: readonly string[], failed: ReadonlySet<string>, done: number): number {
  let count = 0;
  for (let i = 0; i < Math.min(done, ids.length); i += 1) if (failed.has(ids[i])) count += 1;
  return count;
}
