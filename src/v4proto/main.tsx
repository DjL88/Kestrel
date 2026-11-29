/**
 * InFlight V4 prototype entry (v4proto.html). The reset concept (INFLIGHT-PLAN.md) on the shared V3 engine.
 * Classical maths only; no learned model is reached (src/v3/noModels.test.ts walks src/v4proto as well).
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
import '../v3/ui/v3.css';
import './ui/v4.css';
import { createV3Engine } from '../v3/engine/engine';
import App from './ui/App';
import { ErrorBoundary } from '../v3/ui/ErrorBoundary';

const engine = createV3Engine();
window.addEventListener('pagehide', (event) => { if (!event.persisted) engine.dispose(); });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App engine={engine} />
    </ErrorBoundary>
  </StrictMode>,
);
