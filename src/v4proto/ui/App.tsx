/**
 * InFlight V4 prototype (/v4proto): the reset concept from INFLIGHT-PLAN.md. Four steps (Add, Choose, Edit, Export)
 * over the one shared engine (the V3 engine, unchanged), with one helper in Edit, colour-vision guidance built in, a
 * Focus setting, on-photo overlays, a local-or-cloud choice for heavy jobs, and a framed share copy with the photo's
 * details. Classical maths only: no learned model is reached (src/v3/noModels.test.ts walks this folder too).
 *
 * Calm by rule: the steps bar, Colour vision and Focus are in the same place on every screen; nothing moves or appears
 * unless the person asks; no pop-ups.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { V3Engine } from '../../v3/contract';
import type { VisionMode } from '../../core/colourVision';
import { AddScreen } from '../../v3/ui/AddScreen';
import { ChooseScreen } from '../../v3/ui/ChooseScreen';
import { FilePickers, type FilePickersHandle } from '../../v3/ui/FilePickers';
import { dragHasFiles, filesFromDrop } from '../../v3/ui/drop';
import { useSnapshot } from '../../v3/ui/useEngine';
import { useTheme } from '../../v3/ui/useMedia';
import { EditScreen } from './EditScreen';
import { ExportScreen } from './ExportScreen';
import { TopBar, type Screen } from './TopBar';
import { VisionFilters } from './VisionFilters';

const VISION_KEY = 'inflight.v4.vision';
const FOCUS_KEY = 'inflight.v4.focus';
const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* private window */ } };

export default function App({ engine }: { engine: V3Engine }) {
  const snapshot = useSnapshot(engine);
  const theme = useTheme();
  const [screen, setScreen] = useState<Screen>('add');
  const [vision, setVisionState] = useState<VisionMode>(() => (read(VISION_KEY) as VisionMode | null) ?? 'off');
  const [focus, setFocusState] = useState(() => read(FOCUS_KEY) === '1');
  const pickers = useRef<FilePickersHandle>(null);
  const hasPhotos = snapshot.photos.length > 0;

  const setVision = (mode: VisionMode) => { setVisionState(mode); write(VISION_KEY, mode); };
  const setFocus = (on: boolean) => { setFocusState(on); write(FOCUS_KEY, on ? '1' : '0'); };

  useEffect(() => { if (!hasPhotos) setScreen('add'); }, [hasPhotos]);

  const addFiles = useCallback((files: readonly File[]) => {
    if (files.length === 0) return;
    engine.addFiles(files);
    setScreen((current) => (current === 'add' ? 'choose' : current));
  }, [engine]);
  useDropAnywhere(addFiles);

  return (
    <div className={`inflight-v2 v3-root v4-root${focus ? ' v4-focus' : ''}${vision !== 'off' ? ` v4-vision-${vision}` : ''}`} data-v2-theme={theme}>
      <VisionFilters />
      <TopBar
        screen={screen}
        canChoose={hasPhotos}
        canEdit={snapshot.counts.picks > 0}
        onScreen={setScreen}
        vision={vision}
        onVision={setVision}
        focus={focus}
        onFocus={setFocus}
      />
      <main className="v3-main" id="v4-main">
        {screen === 'add' && (
          <AddScreen
            snapshot={snapshot}
            onAddPhotos={() => pickers.current?.openFiles()}
            onAddFolder={() => pickers.current?.openFolder()}
            onContinue={hasPhotos ? () => setScreen('choose') : undefined}
          />
        )}
        {screen === 'choose' && <ChooseScreen engine={engine} snapshot={snapshot} onEdit={() => setScreen('edit')} />}
        {screen === 'edit' && <EditScreen engine={engine} snapshot={snapshot} vision={vision} focus={focus} onChoose={() => setScreen('choose')} onExport={() => setScreen('export')} />}
        {screen === 'export' && <ExportScreen engine={engine} snapshot={snapshot} />}
      </main>
      <FilePickers ref={pickers} onFiles={addFiles} />
    </div>
  );
}

function useDropAnywhere(addFiles: (files: readonly File[]) => void) {
  useEffect(() => {
    const over = (event: DragEvent) => { if (dragHasFiles(event)) event.preventDefault(); };
    const drop = (event: DragEvent) => {
      if (!event.dataTransfer || !dragHasFiles(event)) return;
      event.preventDefault();
      void filesFromDrop(event.dataTransfer).then(addFiles);
    };
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => { window.removeEventListener('dragover', over); window.removeEventListener('drop', drop); };
  }, [addFiles]);
}
