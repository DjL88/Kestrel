/**
 * InFlight's entry (index.html, and the old v3.html link). InFlight is V3 only: the desktop app, the phone and tablet
 * shells and the web open this page (src/core/appEntry.ts). The engine does the work, the UI shows it. V3 shows the
 * engine's own JPEG previews, so it needs no WebGL edit renderer. Nothing here imports V2's workspace (src/v2/V2Root),
 * so V2 is not in the app; V3 still reuses V2's shared modules (core, providers, i18n, tokens) where it uses them.
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/plus-jakarta-sans/latin-400.css';
import '@fontsource/plus-jakarta-sans/latin-600.css';
import '@fontsource/plus-jakarta-sans/latin-700.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/outfit/latin-400.css';
import '@fontsource/outfit/latin-600.css';
import '@fontsource/outfit/latin-700.css';
import '../index.css';
import '../v2/ui/v2.css';
import './ui/v3.css';
import { keepsNativeMenu } from '../core/appChrome';
import { isDesktopApp } from '../providers/desktopShell';
import { loadPublicFlags } from '../providers/featureFlagsStore';
import { manageOfflineWorker } from '../providers/offlineWorker';
import { installOverlayBack } from '../providers/overlayBack';
import { installV3MenuBridge } from '../providers/v3MenuBridge';
import { statPaths } from '../providers/v3LinkedFiles';
import { createV3Engine } from './engine/engine';
import { openLocationStore, openPhotoStore } from './engine/persistence';
import App from './ui/App';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { bringV2ProjectsAcross, readV2Catalogue } from './ui/v2Projects';
import { EngineTooOld } from './ui/EngineTooOld';
import { webEngineTooOld, type WebEngineScope } from '../core/webEngine';

// A web engine too old to read photos (Safari before 16.4 on an un-updated Mac, or an old browser) is told so in plain
// words, and nothing starts: no engine, no workers, nothing read or written (src/core/webEngine.ts).
if (webEngineTooOld(globalThis as WebEngineScope)) {
  createRoot(document.getElementById('root')!).render(<EngineTooOld />);
} else {
  startInFlight();
}

function startInFlight() {
  // No browser right-click menu except in text fields, the phone's Back button closes the open dialog, and the native
  // desktop menu reaches V3 through its adapter.
  document.addEventListener('contextmenu', (event) => { if (!keepsNativeMenu(event.target as HTMLElement | null)) event.preventDefault(); });
  installOverlayBack();
  // Without the menu bridge V3 still works by its own keys and buttons.
  installV3MenuBridge().catch(() => {});

  const engine = createV3Engine();
  // Stop background work when the page really goes away (not when it is only kept in the back-forward cache).
  window.addEventListener('pagehide', (event) => { if (!event.persisted) engine.dispose(); });

  // The owner's switches (src/core/featureSwitches.ts), loaded as V2 loaded them: the verified copy kept on this device at
  // once, refreshed in the background when over a day old. Offline, the kept copy (or each feature's default) applies.
  void loadPublicFlags().catch(() => {});

  const render = () => createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ErrorBoundary>
        <App engine={engine} />
      </ErrorBoundary>
    </StrictMode>,
  );

  /** The longest V3 waits for V2's projects before it opens anyway; whatever is not across yet is tried again next time. */
  const CARRY_WAIT_MS = 4_000;

  // InFlight V2's projects come across once, before Projects is drawn (src/v3/ui/v2Projects.ts). V2's catalogue is only
  // read, never changed. Any failure opens V3 as usual.
  const carryPhotos = openPhotoStore();
  void Promise.race([
    bringV2ProjectsAcross({
      catalogue: readV2Catalogue,
      stat: isDesktopApp() ? statPaths : null,
      photos: carryPhotos,
      locations: openLocationStore(),
      storage: (() => { try { return localStorage; } catch { return null; } })(),
    }).finally(() => carryPhotos.close()),
    new Promise((resolve) => { setTimeout(resolve, CARRY_WAIT_MS); }),
  ]).catch(() => undefined).then(render);

  // The web app keeps its offline app shell, as V2 did: a production browser build registers offline.js, so the app opens
  // again without a network. The desktop app bundles its own files, so there it removes the worker an older installer left
  // in the webview, which could otherwise serve an old shell instead of this one.
  void manageOfflineWorker(import.meta.env.PROD, isDesktopApp());
}
