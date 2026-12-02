import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';
import {offlineBuild} from './offline-build.ts';
import { excludeRedModels } from './scripts/red-model-files.mjs';
import { excludeResourcePacks } from './scripts/pack-resources.mjs';
import { buildInfoDefines, buildInfoPlugin, readGit, resolveProvenance } from './scripts/build-provenance.mjs';
import { appEntryScript, V2_ENTRY, withEntryScript } from './src/core/appEntry.ts';

export default defineConfig(({ command }) => {
  // Stamp the source revision into the shipped UI (Settings > Build information) and build-info.json, so an older Windows
  // installer cannot appear identical to a newer Mac app merely because versions match. A release build
  // (KESTREL_RELEASE=1) refuses to build from an unknown revision or a changed tree (G10). The dev server never refuses.
  const target = process.env.KESTREL_DESKTOP_BUILD === '1' || process.env.TAURI_ENV_PLATFORM ? 'desktop' : 'web';
  const provenance = resolveProvenance({
    env: command === 'build' ? process.env : { ...process.env, KESTREL_RELEASE: '0' },
    git: readGit(import.meta.dirname),
    target,
  });
  // InFlight is V3 only: index.html opens V3. Only V2's own browser specs ask for V2 at the root (KESTREL_V2_ROOT=1), and a
  // release or desktop build refuses that (src/core/appEntry.ts).
  const entry = appEntryScript(process.env);
  const v2AtRoot: Plugin = {
    name: 'kestrel-app-entry',
    transformIndexHtml: { order: 'pre', handler: (html, context) => (context.filename.endsWith('index.html') ? withEntryScript(html, entry) : html) },
  };
  return {
    plugins: [react(), tailwindcss(), offlineBuild(), buildInfoPlugin(provenance), excludeRedModels(),
      // Desktop installers carry the model packs as resources beside the app, not in its embedded web files.
      excludeResourcePacks(), v2AtRoot],
    define: buildInfoDefines(provenance),
    // Build the on-device runtime up front. Found only when first used, a dev server can re-bundle it mid-session and the
    // page then fails with "Failed to fetch dynamically imported module".
    // A V2 test build (KESTREL_V2_ROOT=1) opens V2 at /, but the dependency scan reads index.html as written, which loads V3.
    // Scanning V2's entry too pre-bundles V2's dependencies up front; otherwise the dev server finds them on the first V2
    // page and reloads it mid-test ("Execution context was destroyed", tests/v2-dev-*.spec.ts).
    optimizeDeps: { include: ['onnxruntime-web/wasm', 'onnxruntime-web/webgpu'], ...(entry === V2_ENTRY ? { entries: ['**/*.html', V2_ENTRY.slice(1)] } : {}) },
    // Workers are built as ES modules (they are all started with { type: 'module' }), so onnxruntime stays its own chunk
    // inside a worker too. With the default single-file worker, onnxruntime's thread helpers are started from the
    // worker's own file (import.meta.url), run the worker's code instead of the runtime's, and never answer: on the
    // cross-origin isolated desktop app (2-4 threads) every model in a worker then waited for ever at 0% CPU.
    worker: { format: 'es' },
    // InFlight V3 at index.html, and the same V3 at the old v3.html link. V2 has no page here, so it is not in the build.
    build: {
      rollupOptions: {
        input: {
          main: path.resolve(import.meta.dirname, 'index.html'),
          v3: path.resolve(import.meta.dirname, 'v3.html'),
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
