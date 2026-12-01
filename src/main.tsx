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

// InFlight V2, kept in the repository but not shipped: InFlight is V3 only (src/core/appEntry.ts). No shipped page loads
// this file; only V2's own browser specs do, through a test build (KESTREL_V2_ROOT=1, playwright.v2.config.ts).
const V2Root = lazy(() => import('./v2/V2Root.tsx'));

// No browser right-click menu in the app (Open Image in New Window, Download Image, Inspect Element), except in text fields.
document.addEventListener('contextmenu', (event) => { if (!keepsNativeMenu(event.target as HTMLElement | null)) event.preventDefault(); });

applyDisplay(loadDisplay());
installOverlayBack();
setGpuRenderer(renderEditOnGpu);
setGpuRendererWhenReady(renderEditOnGpuWhenReady);

createRoot(document.getElementById('root')!).render(
  <><Suspense fallback={null}><V2Root /></Suspense><Splash /></>,
);

void manageOfflineWorker(import.meta.env.PROD, isDesktopApp());
