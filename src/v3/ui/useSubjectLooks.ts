/**
 * Subject looks for Group by Subjects, worked out only once the person asks for that grouping: each measured photo's
 * grid preview, shrunk to 160 px, goes to subjectLookWorker.ts. Results are kept for the window (by photo and preview),
 * so switching grouping back and forth is instant. Progress is reported so the screen can say "Finding subjects…".
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { V3Photo } from '../contract';
import type { SubjectLook } from './chooseGroups';

const LOOK_EDGE = 160;
const cache = new Map<string, SubjectLook | null>();
const keyOf = (photo: V3Photo) => `${photo.id}|${photo.thumbUrl ?? ''}`;

export function useSubjectLooks(photos: readonly V3Photo[], enabled: boolean): { looks: ReadonlyMap<string, SubjectLook | null>; done: number; total: number } {
  const [version, setVersion] = useState(0);
  const worker = useRef<Worker | null>(null);
  const busy = useRef(false);
  const wanted = photos.filter((photo) => photo.stage === 'measured' && photo.thumbUrl);
  const todo = enabled ? wanted.filter((photo) => !cache.has(keyOf(photo))) : [];
  const next = todo[0] ?? null;

  useEffect(() => () => { worker.current?.terminate(); worker.current = null; busy.current = false; }, []);

  useEffect(() => {
    if (!next || busy.current || typeof Worker === 'undefined' || typeof createImageBitmap !== 'function') return;
    busy.current = true;
    const key = keyOf(next);
    const finish = (look: SubjectLook | null) => {
      cache.set(key, look);
      busy.current = false;
      setVersion((v) => v + 1);
    };
    void (async () => {
      try {
        const blob = await (await fetch(next.thumbUrl!)).blob();
        const bitmap = await createImageBitmap(blob, { resizeWidth: LOOK_EDGE, resizeQuality: 'medium' });
        if (!worker.current) worker.current = new Worker(new URL('./subjectLookWorker.ts', import.meta.url), { type: 'module', name: 'inflight-v3-subjects' });
        const w = worker.current;
        const reply = await new Promise<SubjectLook | null>((resolve) => {
          w.onmessage = (event: MessageEvent<{ id: string; look: SubjectLook | null }>) => resolve(event.data.look);
          w.onerror = (event) => { event.preventDefault(); resolve(null); };
          w.postMessage({ id: next.id, bitmap, focusBox: next.exif.focusBox ?? null }, [bitmap]);
        });
        finish(reply);
      } catch {
        finish(null);
      }
    })();
  }, [next, version]);

  // `wanted` follows `photos`; `version` changes each time a look lands.
  return useMemo(() => {
    const looks = new Map<string, SubjectLook | null>();
    let done = 0;
    for (const photo of photos) {
      if (photo.stage !== 'measured' || !photo.thumbUrl) continue;
      const key = keyOf(photo);
      if (cache.has(key)) { looks.set(photo.id, cache.get(key) ?? null); done += 1; }
    }
    return { looks, done: enabled ? done : 0, total: enabled ? wanted.length : 0 };
  }, [photos, version, enabled, wanted.length]);
}
