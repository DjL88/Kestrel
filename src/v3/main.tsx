/**
 * InFlight V3 entry (v3.html). A small, model-free front end beside V2: the engine does the work, the UI shows it.
 * V3 shows the engine's own JPEG previews, so it needs no WebGL edit renderer.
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
import { previewText } from '../i18n/areas/preview';
import { installOverlayBack } from '../providers/overlayBack';
import { installV3MenuBridge } from '../providers/v3MenuBridge';
import { leaveV3Preview, workflowPreviewOn } from '../v2/engineClient/workflowPreview';
import { createV3Engine } from './engine/engine';
import App from './ui/App';
import { ErrorBoundary } from './ui/ErrorBoundary';

// The same shell as V2 (src/main.tsx): no browser right-click menu except in text fields, the phone's Back button
// closes the open dialog, and the native desktop menu reaches V3 through its adapter. V2's offline service worker is
// left out for now (owner decision).
document.addEventListener('contextmenu', (event) => { if (!keepsNativeMenu(event.target as HTMLElement | null)) event.preventDefault(); });
installOverlayBack();
// Without the menu bridge V3 still works by its own keys and buttons.
installV3MenuBridge().catch(() => {});

const engine = createV3Engine();
// Stop background work when the page really goes away (not when it is only kept in the back-forward cache).
window.addEventListener('pagehide', (event) => { if (!event.persisted) engine.dispose(); });

// Opened from V2 (Settings → Preview features → Open InFlight V3): a way back, outside V3's own screens so it stays
// even if a screen fails.
const openedFromV2 = workflowPreviewOn('v3Desktop');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App engine={engine} />
    </ErrorBoundary>
    {openedFromV2 && (
      <button type="button" className="v3-back-to-v2" onClick={leaveV3Preview}>
        <span aria-hidden="true">← </span>{previewText.v3DesktopBack}
      </button>
    )}
  </StrictMode>,
);
