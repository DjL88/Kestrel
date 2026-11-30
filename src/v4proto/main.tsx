/**
 * InFlight V4 prototype entry (v4proto.html): the reset concept from INFLIGHT-PLAN.md, built fresh in src/v4proto.
 * Classical maths only; no learned model is reached (src/v3/noModels.test.ts walks src/v4proto too).
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/plus-jakarta-sans/latin-400.css';
import '@fontsource/plus-jakarta-sans/latin-600.css';
import '@fontsource/plus-jakarta-sans/latin-700.css';
import './ui/v4.css';
import { createEngine } from './engine/engine';
import App from './ui/App';

const engine = createEngine();
window.addEventListener('pagehide', (event) => { if (!event.persisted) engine.dispose(); });

createRoot(document.getElementById('root')!).render(<StrictMode><App engine={engine} /></StrictMode>);
