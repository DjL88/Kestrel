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
import '../index.css';
import '../v2/ui/v2.css';
import './ui/v3.css';
import { keepsNativeMenu } from '../core/appChrome';
import { isDesktopApp } from '../providers/desktopShell';
import { manageOfflineWorker } from '../providers/offlineWorker';
import { installOverlayBack } from '../providers/overlayBack';
import { installV3MenuBridge } from '../providers/v3MenuBridge';
import { createV3Engine } from './engine/engine';
import App from './ui/App';
import { ErrorBoundary } from './ui/ErrorBoundary';

// No browser right-click menu except in text fields, the phone's Back button closes the open dialog, and the native
// desktop menu reaches V3 through its adapter.
document.addEventListener('contextmenu', (event) => { if (!keepsNativeMenu(event.target as HTMLElement | null)) event.preventDefault(); });
installOverlayBack();
// Without the menu bridge V3 still works by its own keys and buttons.
installV3MenuBridge().catch(() => {});

const engine = createV3Engine();
// Stop background work when the page really goes away (not when it is only kept in the back-forward cache).
window.addEventListener('pagehide', (event) => { if (!event.persisted) engine.dispose(); });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App engine={engine} />
    </ErrorBoundary>
  </StrictMode>,
);

// The desktop app bundles its own files: remove the offline worker an older installer left in the webview, so it can
// never serve an old shell instead of this one. A browser tab registers nothing new here (V3 has no offline worker yet).
void manageOfflineWorker(false, isDesktopApp());
