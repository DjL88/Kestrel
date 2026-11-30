/**
 * InFlight V3: four calm screens (Add photos → Choose → Edit best → Export) over one `V3Engine`.
 * The app shell owns the screen, the file pickers, drop-anywhere and the polite status line; each screen is its own
 * component. Every word comes from the `v3` i18n area (`text.ts`).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { V3Engine } from '../contract';
import { AddScreen } from './AddScreen';
import { ChooseScreen } from './ChooseScreen';
import { EditScreen } from './EditScreen';
import { ExportScreen } from './ExportScreen';
import { FilePickers, type FilePickersHandle } from './FilePickers';
import { StepsBar, type Screen } from './StepsBar';
import { dragHasFiles, filesFromDrop } from './drop';
import { coarseProgress } from './format';
import { isEditing, isSettled } from './filters';
import { T, say } from './text';
import { useSnapshot } from './useEngine';
import { useTheme } from './useMedia';

export default function App({ engine }: { engine: V3Engine }) {
  const snapshot = useSnapshot(engine);
  const theme = useTheme();
  const [screen, setScreen] = useState<Screen>('add');
  const [dragging, setDragging] = useState(false);
  const pickers = useRef<FilePickersHandle>(null);
  const main = useRef<HTMLElement>(null);
  const hasPhotos = snapshot.photos.length > 0;
  const picks = snapshot.counts.picks;

  // With no photos there is only the Add screen; the first photos take the person straight to Choose.
  useEffect(() => { if (!hasPhotos) setScreen('add'); }, [hasPhotos]);

  const addFiles = useCallback((files: readonly File[]) => {
    if (files.length === 0) return;
    engine.addFiles(files);
    setScreen((current) => (current === 'add' ? 'choose' : current));
  }, [engine]);

  useDropAnywhere(addFiles, setDragging);
  // Each screen starts at its top.
  useEffect(() => { main.current?.scrollTo?.({ top: 0 }); }, [screen]);

  const status = useMemo(() => {
    const { total, measured, arriving } = snapshot.counts;
    if (arriving > 0 || snapshot.importing) return say('measuring', { done: coarseProgress(measured, total), total });
    const pickPhotos = snapshot.photos.filter((photo) => photo.picked);
    const working = pickPhotos.some((photo) => isEditing(photo.edit.status));
    if (working) {
      const settled = pickPhotos.filter((photo) => isSettled(photo.edit.status)).length;
      return say('summaryWorking', { done: coarseProgress(settled, pickPhotos.length), total: pickPhotos.length });
    }
    return total > 0 ? say('allMeasured', { total }) : '';
  }, [snapshot]);

  return (
    <div className="inflight-v2 v3-root" data-v2-theme={theme} data-screen={screen}>
      <StepsBar
        screen={screen}
        canChoose={hasPhotos}
        canEdit={picks > 0}
        onScreen={setScreen}
        onStartAgain={hasPhotos ? () => { engine.clear(); setScreen('add'); } : undefined}
        theme={theme}
      />
      <main ref={main} className="v3-main" id="v3-main">
        {screen === 'add' && (
          <AddScreen
            snapshot={snapshot}
            onAddPhotos={() => pickers.current?.openFiles()}
            onAddFolder={() => pickers.current?.openFolder()}
            onContinue={hasPhotos ? () => setScreen('choose') : undefined}
          />
        )}
        {screen === 'choose' && <ChooseScreen engine={engine} snapshot={snapshot} onEdit={() => setScreen('edit')} />}
        {screen === 'edit' && <EditScreen engine={engine} snapshot={snapshot} onChoose={() => setScreen('choose')} onExport={() => setScreen('export')} />}
        {screen === 'export' && <ExportScreen engine={engine} snapshot={snapshot} />}
      </main>
      <FilePickers ref={pickers} onFiles={addFiles} />
      <div className="v3-sr-only" role="status" aria-live="polite">{status}</div>
      {dragging && <div className="v3-drop" aria-hidden="true"><p>{T.dropHere}</p></div>}
    </div>
  );
}

/** Photos or a folder dropped anywhere on the page are added. Only drags that carry files show the drop sign. */
function useDropAnywhere(addFiles: (files: readonly File[]) => void, setDragging: (on: boolean) => void) {
  useEffect(() => {
    let depth = 0;
    const enter = (event: DragEvent) => { if (!dragHasFiles(event)) return; event.preventDefault(); depth += 1; setDragging(true); };
    const over = (event: DragEvent) => { if (!dragHasFiles(event)) return; event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'; };
    const leave = (event: DragEvent) => { if (!dragHasFiles(event)) return; depth = Math.max(0, depth - 1); if (depth === 0) setDragging(false); };
    const drop = (event: DragEvent) => {
      if (!event.dataTransfer || !dragHasFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setDragging(false);
      void filesFromDrop(event.dataTransfer).then(addFiles);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, [addFiles, setDragging]);
}
