/**
 * What Share says when a save ends (pure; saveWords.test.ts). Before 30 Nov it said "Saved 0 files. Originals
 * untouched. 1 more saving in Jobs." for a photo still being saved, and never where anything went.
 */
import type { V3ExportedFile } from '../../contract';
import { savedWhereWords } from '../jobs';
import { T, known, say } from '../text';

export interface SaveOutcome {
  saved: number;
  inJob: number;
  failed: { name: string; reason: string }[];
  files?: Pick<V3ExportedFile, 'where' | 'folder'>[];
}

export function shareSaveWords(done: SaveOutcome, stopped: boolean, desktop: boolean): string {
  const parts: string[] = [];
  if (stopped) parts.push(say('saveStopped', { count: done.saved }));
  else if (done.saved > 0) parts.push(done.files?.length ? savedWhereWords(done.files, desktop) : say('saveDone', { count: done.saved }));
  if (done.inJob > 0) parts.push(say('saveInJobsWhere', { count: done.inJob }));
  if (done.failed.length) parts.push(known(done.failed[0].reason) ?? T.msgShareCouldNotDraw);
  else if (!stopped && done.saved === 0 && done.inJob === 0) parts.push(T.savedNothing);
  return parts.join(' ');
}

/** Saving still going on in Jobs is news, not a success yet; a failure is an error. */
export function shareSaveLevel(done: SaveOutcome): 'error' | 'info' | 'done' {
  if (done.failed.length) return 'error';
  return done.saved === 0 ? 'info' : 'done';
}
