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
import { createV3Engine } from './engine/engine';
import App from './ui/App';
import { ErrorBoundary } from './ui/ErrorBoundary';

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
