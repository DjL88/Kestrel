/**
 * InFlight (concept build): four places you can move between at any time — Library, Photo, Share, Jobs — plus Add.
 * Desktop: a rail on the left. Phone: a tab bar at the bottom with Add in the middle. The photo is always the biggest
 * thing; checks (focus, colour, light) are built in, never a switch.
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
import { JobsScreen } from './JobsScreen';
import { Icon, type IconName } from './Icon';

export type Screen = 'add' | 'choose' | 'edit' | 'export' | 'jobs';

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

const LOGO = new URL('../../assets/brand/logo/inflight-logo-horizontal-dark.svg', import.meta.url).href;

export default function App({ engine }: { engine: V4Engine }) {
  const snap = useSnapshot(engine);
  const [screen, setScreen] = useState<Screen>('add');
  const [vision, setVisionState] = useState<VisionMode>(() => (read('inflight.v4.vision') as VisionMode | null) ?? 'off');
  const setVision = (v: VisionMode) => { setVisionState(v); write('inflight.v4.vision', v); };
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

  const [keysOpen, setKeysOpen] = useState(false);
  // Keys to move between places, on a computer: L Library, E Photo, S Share, J Jobs, A Add; ? lists every key.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const t = e.target;
      if (e.ctrlKey || e.metaKey || e.altKey || (t instanceof HTMLElement && ((t instanceof HTMLInputElement && !['range', 'checkbox', 'radio', 'button'].includes(t.type)) || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA'))) return;
      if (e.key === '?') { setKeysOpen((o) => !o); return; }
      if (e.key === 'Escape') { setKeysOpen(false); return; }
      const to = ({ l: 'choose', e: 'edit', s: 'export', j: 'jobs', a: 'add' } as Record<string, Screen>)[e.key.toLowerCase()];
      if (!to) return;
      const place = places.find((p) => p.id === to);
      if (place?.enabled) { e.preventDefault(); setScreen(to); }
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  });
  const has = snap.counts.ready > 0;
  const places: { id: Screen; label: string; icon: IconName; enabled: boolean; badge?: string }[] = [
    { id: 'choose', label: 'Library', icon: 'library', enabled: snap.counts.total > 0, badge: snap.counts.total ? String(snap.counts.total) : undefined },
    { id: 'edit', label: 'Photo', icon: 'photo', enabled: has },
    { id: 'add', label: 'Add', icon: 'add', enabled: true },
    { id: 'export', label: 'Share', icon: 'share', enabled: has },
    { id: 'jobs', label: 'Jobs', icon: 'jobs', enabled: snap.counts.total > 0, badge: snap.counts.reading ? String(snap.counts.reading) : undefined },
  ];

  return (
    <div className={`v4 at-${screen}${vision !== 'off' ? ` cv-${vision}` : ''}`}>
      <svg width="0" height="0" aria-hidden="true" focusable="false" style={{ position: 'absolute' }}>
        <filter id="v4-cv-red-green" colorInterpolationFilters="linearRGB"><feColorMatrix type="matrix" values={svgMatrixValues('red-green')} /></filter>
        <filter id="v4-cv-blue-yellow" colorInterpolationFilters="linearRGB"><feColorMatrix type="matrix" values={svgMatrixValues('blue-yellow')} /></filter>
      </svg>
      <nav className="if-nav" aria-label="InFlight">
        <h1 className="v4-brand" data-testid="v4-heading"><img src={LOGO} alt="InFlight" height={24} /></h1>
        <ul>
          {places.map((p) => (
            <li key={p.id} className={p.id === 'add' ? 'add' : undefined}>
              <button type="button" aria-current={screen === p.id ? 'page' : undefined} disabled={!p.enabled} onClick={() => setScreen(p.id)} data-testid={`nav-${p.id}`}>
                <Icon name={p.icon} /><span>{p.label}</span>{p.badge && <span className="badge" aria-label={`${p.badge} photos`}>{p.badge}</span>}
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className="if-keys-btn" onClick={() => setKeysOpen(true)} aria-label="Keys">?</button>
      </nav>
      {keysOpen && (
        <div className="if-keys" role="dialog" aria-label="Keys" onClick={() => setKeysOpen(false)}>
          <dl>
            {[['L E S J A', 'Library, Photo, Share, Jobs, Add'], ['← →', 'Previous, next photo'], ['K  X', 'Keep, skip'], ['1–5  0', 'Stars, clear'], ['\\ (hold)', 'Before'], ['C', 'Compare before and after'], ['Ctrl+Z', 'Undo (add Shift to redo)'], ['?', 'Show or hide this']].map(([k, v]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{v}</dd></div>)}
          </dl>
        </div>
      )}
      <div className="if-body">
        {screen === 'add' && <AddScreen engine={engine} onFiles={addFiles} onNext={() => setScreen('choose')} />}
        {screen === 'choose' && <ChooseScreen engine={engine} onOpen={openPhoto} onNext={() => { setOpened(null); setScreen('edit'); }} />}
        {screen === 'edit' && <EditScreen engine={engine} opened={opened} onOpened={setOpened} vision={vision} onVision={setVision} focus={false} onNext={() => setScreen('export')} onBack={() => setScreen('choose')} />}
        {screen === 'export' && <ExportScreen engine={engine} opened={opened} onOpened={setOpened} />}
        {screen === 'jobs' && <JobsScreen engine={engine} onOpen={openPhoto} />}
      </div>
    </div>
  );
}
