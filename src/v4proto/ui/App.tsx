/**
 * InFlight V4 prototype: Add, Choose, Edit, Export on one engine, with one helper, colour-vision guidance and Focus.
 * The top bar is the same on every screen; each screen has one main button, bottom right; nothing moves or appears
 * unless the person asks; no pop-ups.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { V4Engine } from '../engine/engine';
import type { Photo } from '../engine/types';
import type { VisionMode } from '../advice/colourVision';
import { svgMatrixValues } from '../advice/colourVision';
import { AddScreen } from './AddScreen';
import { ChooseScreen } from './ChooseScreen';
import { EditScreen } from './EditScreen';
import { ExportScreen } from './ExportScreen';

export type Screen = 'add' | 'choose' | 'edit' | 'export';

const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* private window */ } };

export function useSnapshot(engine: V4Engine) {
  return useSyncExternalStore((l) => engine.subscribe(l), () => engine.snapshot());
}

/** Which photos go on to Edit: the ones the person kept, else the suggested best. */
/** The photos Edit and Export work through: those kept, else the suggestions; plus the one opened from the grid. */
export function editList(engine: V4Engine, opened: string | null = null) {
  const photos = engine.snapshot().photos.filter((p) => p.state === 'ready');
  const base = baseList(photos);
  const extra = opened && !base.some((p) => p.id === opened) ? photos.find((p) => p.id === opened) : undefined;
  return extra ? [extra, ...base] : base;
}

function baseList(photos: Photo[]) {
  const kept = photos.filter((p) => p.decision === 'keep');
  if (kept.length > 0) return kept;
  // Nothing kept yet: the suggested best, else the good ones, else every photo not skipped. Never a dead end.
  for (const tier of ['best', 'good'] as const) { const some = photos.filter((p) => p.tier === tier && p.decision !== 'skip'); if (some.length > 0) return some; }
  return photos.filter((p) => p.decision !== 'skip');
}

const LOGO_LIGHT = new URL('../../assets/brand/logo/inflight-logo-horizontal-light.svg', import.meta.url).href;
const LOGO_DARK = new URL('../../assets/brand/logo/inflight-logo-horizontal-dark.svg', import.meta.url).href;

export default function App({ engine }: { engine: V4Engine }) {
  const snap = useSnapshot(engine);
  const [screen, setScreen] = useState<Screen>('add');
  const [vision, setVisionState] = useState<VisionMode>(() => (read('inflight.v4.vision') as VisionMode | null) ?? 'off');
  const [focus, setFocusState] = useState(() => read('inflight.v4.focus') === '1');
  const setVision = (v: VisionMode) => { setVisionState(v); write('inflight.v4.vision', v); };
  const setFocus = (v: boolean) => { setFocusState(v); write('inflight.v4.focus', v ? '1' : '0'); };
  const [opened, setOpened] = useState<string | null>(null);
  const openPhoto = (id: string, where: 'edit' | 'export') => { setOpened(id); setScreen(where); };

  const addFiles = useCallback((files: readonly File[]) => {
    const images = files.filter((f) => !f.name.startsWith('.'));
    if (images.length === 0) return;
    engine.addFiles(images);
    setScreen((s) => (s === 'add' ? 'choose' : s));
  }, [engine]);

  useEffect(() => {
    const over = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); };
    const drop = (e: DragEvent) => { if (!e.dataTransfer?.files.length) return; e.preventDefault(); addFiles([...e.dataTransfer.files]); };
    window.addEventListener('dragover', over); window.addEventListener('drop', drop);
    return () => { window.removeEventListener('dragover', over); window.removeEventListener('drop', drop); };
  }, [addFiles]);

  const steps: { id: Screen; label: string; enabled: boolean; done: boolean }[] = [
    { id: 'add', label: 'Add', enabled: true, done: snap.counts.total > 0 },
    { id: 'choose', label: 'Choose', enabled: snap.counts.total > 0, done: snap.counts.kept > 0 },
    { id: 'edit', label: 'Edit', enabled: snap.counts.ready > 0, done: false },
    { id: 'export', label: 'Export', enabled: snap.counts.ready > 0, done: false },
  ];

  return (
    <div className={`v4${focus ? ' focus' : ''}${vision !== 'off' ? ` cv-${vision}` : ''}`}>
      <svg width="0" height="0" aria-hidden="true" focusable="false" style={{ position: 'absolute' }}>
        <filter id="v4-cv-red-green" colorInterpolationFilters="linearRGB"><feColorMatrix type="matrix" values={svgMatrixValues('red-green')} /></filter>
        <filter id="v4-cv-blue-yellow" colorInterpolationFilters="linearRGB"><feColorMatrix type="matrix" values={svgMatrixValues('blue-yellow')} /></filter>
      </svg>
      <header className="v4-top">
        <h1 className="v4-brand" data-testid="v4-heading">
          <picture>
            <source srcSet={LOGO_DARK} media="(prefers-color-scheme: dark)" />
            <img src={LOGO_LIGHT} alt="InFlight" height={28} />
          </picture>
        </h1>
        <nav aria-label="Steps">
          <ol className="v4-steps">
            {steps.map((step, i) => (
              <li key={step.id}>
                <button type="button" className="v4-step" aria-current={screen === step.id ? 'step' : undefined} disabled={!step.enabled} onClick={() => setScreen(step.id)}>
                  <span className="num" aria-hidden="true">{i + 1}</span><span>{step.label}</span>
                  {step.done && screen !== step.id && <span className="done" aria-label="done">✓</span>}
                </button>
              </li>
            ))}
          </ol>
        </nav>
        <div className="v4-tools">
          <button type="button" className="btn" aria-pressed={focus} onClick={() => setFocus(!focus)}>{focus ? 'Focus: on' : 'Focus: off'}</button>
        </div>
      </header>
      {screen === 'add' && <AddScreen engine={engine} onFiles={addFiles} onNext={() => setScreen('choose')} />}
      {screen === 'choose' && <ChooseScreen engine={engine} onOpen={openPhoto} onNext={() => { setOpened(null); setScreen('edit'); }} />}
      {screen === 'edit' && <EditScreen engine={engine} opened={opened} onOpened={setOpened} vision={vision} onVision={setVision} focus={focus} onNext={() => setScreen('export')} onBack={() => setScreen('choose')} />}
      {screen === 'export' && <ExportScreen engine={engine} opened={opened} onOpened={setOpened} />}
    </div>
  );
}
