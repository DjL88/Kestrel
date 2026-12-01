import { lazy, Suspense } from 'react';
import {createRoot} from 'react-dom/client';
import { Splash } from './components/Splash.tsx';
import '@fontsource/plus-jakarta-sans/latin-400.css';
import '@fontsource/plus-jakarta-sans/latin-600.css';
import '@fontsource/plus-jakarta-sans/latin-700.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/atkinson-hyperlegible/latin-400.css';
import '@fontsource/atkinson-hyperlegible/latin-700.css';
import './index.css';
import { setGpuRenderer, setGpuRendererWhenReady } from './core/canvasEdit.ts';
import { renderEditOnGpu, renderEditOnGpuWhenReady } from './providers/webglEdit.ts';
import { applyDisplay, loadDisplay } from './providers/browserTheme.ts';
import { isDesktopApp } from './providers/desktopShell.ts';
import { keepsNativeMenu } from './core/appChrome.ts';
import { manageOfflineWorker } from './providers/offlineWorker.ts';
import { installOverlayBack } from './providers/overlayBack.ts';
import { v3StartPage } from './v2/engineClient/workflowPreview.ts';

// Open InFlight V3 (Settings → Preview features) holds over a restart in the desktop app: go straight to V3, before V2
// draws anything. Switched off, nothing changes. Storage that cannot be read counts as off.
const startInV3 = (() => { try { return v3StartPage(window.location.pathname, isDesktopApp(), localStorage); } catch { return null; } })();
if (startInV3) window.location.replace(startInV3);

// The InFlight workspace (V2). The previous Library and Editor were retired on 26 Nov 2026.
const V2Root = lazy(() => import('./v2/V2Root.tsx'));

// No browser right-click menu in the app (Open Image in New Window, Download Image, Inspect Element), except in text fields.
document.addEventListener('contextmenu', (event) => { if (!keepsNativeMenu(event.target as HTMLElement | null)) event.preventDefault(); });

applyDisplay(loadDisplay());
installOverlayBack();
setGpuRenderer(renderEditOnGpu);
setGpuRendererWhenReady(renderEditOnGpuWhenReady);

if (!startInV3) createRoot(document.getElementById('root')!).render(
  <><Suspense fallback={null}><V2Root /></Suspense><Splash /></>,
);

void manageOfflineWorker(import.meta.env.PROD, isDesktopApp());
