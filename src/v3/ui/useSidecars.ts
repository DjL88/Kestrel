/**
 * XMP sidecars for the V3 session (rules in `sidecars.ts`): `.xmp` files added with the photos wait until their photo
 * has been read, then bring in its stars and pick where the person has not chosen; one message says what came in.
 * "Save XMP" saves the open shoot's stars and picks: the system's save dialog in the desktop app, the share sheet in the
 * phone apps, a download in a browser. Nothing is written beside or into an original.
 */
import { useCallback, useEffect, useRef } from 'react';
import type { V3Engine, V3Snapshot } from '../contract';
import { isDesktopApp, isMobileShell, saveWithDialog } from '../../providers/desktopShell';
import { readSidecar, sidecarDownload, sidecarStep, sidecarTarget, sidecarsToSave, stemOf, type SidecarWords } from './sidecars';
import { T, say } from './text';

interface Waiting { target: string; words: SidecarWords }
interface Tally { read: number; rejectsLeft: number; unused: number }

const emptyTally = (): Tally => ({ read: 0, rejectsLeft: 0, unused: 0 });

async function saveBlob(blob: Blob, name: string): Promise<boolean> {
  if (isMobileShell()) {
    const shared = { files: [new File([blob], name, { type: blob.type })] };
    if (navigator.canShare?.(shared)) { await navigator.share(shared); return true; }
    // Android's web view has no share sheet and no download manager: the system's Save dialog instead (a download
    // link there saved nothing and still said it had).
    return saveWithDialog(blob, name);
  }
  if (isDesktopApp()) return saveWithDialog(blob, name, true);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

export function useSidecars({ engine, snapshot, tell }: {
  engine: V3Engine;
  snapshot: V3Snapshot;
  tell: (kind: 'info' | 'done' | 'error', text: string) => void;
}) {
  const waiting = useRef<Waiting[]>([]);
  /** Sidecars still being read from disk: the summary waits for them too. */
  const parsing = useRef(0);
  const tally = useRef<Tally>(emptyTally());

  const settle = useCallback((now: V3Snapshot) => {
    if (!waiting.current.length && !parsing.current) return;
    const still: Waiting[] = [];
    for (const entry of waiting.current) {
      const step = sidecarStep(entry.target, entry.words, now.photos, !now.importing);
      if (step.kind === 'wait') { still.push(entry); continue; }
      if (step.kind === 'skip') { tally.current.unused += 1; continue; }
      if (step.rating !== null) engine.setRating(step.id, step.rating);
      if (step.keep) engine.setDecision(step.id, 'keep');
      tally.current.read += 1;
      if (step.rejectLeft) tally.current.rejectsLeft += 1;
    }
    waiting.current = still;
    if (still.length || parsing.current) return;
    const { read, rejectsLeft, unused } = tally.current;
    tally.current = emptyTally();
    // One message (one shows at a time): what came in, a reject left for the person, any sidecar not used.
    const text = [
      read ? say('msgXmpRead', { count: read }) : '',
      rejectsLeft ? say('msgXmpRejectsLeft', { count: rejectsLeft }) : '',
      unused ? say('msgXmpUnused', { count: unused }) : '',
    ].filter(Boolean).join(' ');
    if (text) tell(read ? 'done' : 'info', text);
  }, [engine, tell]);

  useEffect(() => { settle(snapshot); }, [snapshot, settle]);

  /** Sidecars added with these photo names (the ones just added; the open ones are looked at too). */
  const take = useCallback((sidecars: readonly File[], added: readonly string[]) => {
    if (!sidecars.length) return;
    const names = [...added, ...engine.snapshot().photos.filter((photo) => !photo.copyOf).map((photo) => photo.name)];
    parsing.current += 1;
    void Promise.all(sidecars.map(async (file) => {
      const target = sidecarTarget(stemOf(file.name), names);
      if (target === null || target === 'ambiguous') return null;
      const words = await readSidecar(file);
      return words ? { target, words } : null;
    })).then((read) => {
      for (const entry of read) {
        if (entry) waiting.current.push(entry);
        else tally.current.unused += 1;
      }
    }).finally(() => {
      parsing.current -= 1;
      settle(engine.snapshot());
    });
  }, [engine, settle]);

  /** Save the open shoot's stars and picks as XMP files. */
  const save = useCallback(async (shootName: string) => {
    const { files, sameName } = sidecarsToSave(engine.snapshot().photos);
    const output = sidecarDownload(files, shootName);
    if (!output) { tell('info', sameName ? say('msgXmpSameName', { count: sameName }) : T.msgXmpNothing); return; }
    try {
      if (!await saveBlob(output.blob, output.name)) return;
    } catch (reason) {
      if (reason instanceof Error && reason.name === 'AbortError') return;
      tell('error', T.msgXmpSaveFailed);
      return;
    }
    tell('done', [say('msgXmpSaved', { count: files.length, name: output.name }), sameName ? say('msgXmpSameName', { count: sameName }) : '']
      .filter(Boolean).join(' '));
  }, [engine, tell]);

  return { take, save };
}
