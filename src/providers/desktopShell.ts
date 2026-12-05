import { requireEmptyExportHandle, writeExclusiveBlob } from '../core/exclusiveExportWrite';
/** True when InFlight is running inside the desktop app rather than a browser tab. */
export const isDesktopApp = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** The app shell on a phone or tablet (Tauri mobile). It has no native RAW commands; it uses the WebAssembly pipeline. */
export const isMobileShell = () => isDesktopApp() && typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

/** The Android app shell. Its web view cannot send raw bytes to a native command (src-tauri/src/sent_file.rs). */
export const isAndroidShell = () => isDesktopApp() && typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);

/**
 * A worker can start workers of its own here. Not in the app shells: under Tauri's own protocol a worker started from
 * inside a worker cannot load the app's files and fails without a word (src/core/ortThreads.ts `ortWorkerPlanFor`).
 */
export const canNestWorkers = () => !isDesktopApp();

/**
 * Which optional model packs this device takes: 'desktop' in the desktop app, 'phone' on a phone or tablet and in an
 * ordinary browser. Desktop-only packs (SAM 2.1, BioCLIP 2) are offered in the desktop app; a development or test build
 * may also offer them in a desktop browser (`VITE_V3_DESKTOP_PACKS_IN_BROWSER=1`, never set for a release), so the
 * same onnxruntime-web path the desktop app's web view runs can be measured in Chromium. A phone never gets them.
 */
const devEnv = (import.meta as { env?: Record<string, string | undefined> }).env;
const desktopPacksInBrowser = devEnv?.VITE_V3_DESKTOP_PACKS_IN_BROWSER === '1';
/** Development proofs only (Worker B, #2079): `VITE_V3_PACKS_ANY_DEVICE=1` offers the desktop packs on any device. */
const packsAnyDevice = devEnv?.VITE_V3_PACKS_ANY_DEVICE === '1';
const phoneLike = () => typeof navigator !== 'undefined'
  && (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && !globalThis.matchMedia?.('(pointer: fine)').matches));
export const packDeviceTier = (): 'desktop' | 'phone' =>
  (packsAnyDevice || (isDesktopApp() ? !isMobileShell() : desktopPacksInBrowser && !phoneLike()) ? 'desktop' : 'phone');

/** InFlight's RAW pipeline is compiled into this shell natively (Windows, macOS, Linux). Same code as the WebAssembly one. */
export const hasNativeRaw = () => isDesktopApp() && !isMobileShell();

/**
 * The app's native 16-bit RAW develop (`develop_raw_rgb16`, crates/kestrel-raw) is here: the desktop app, and the phone
 * and tablet apps since they carry kestrel-raw too. Only V3's develop service uses this; an older phone build without the
 * command fails the call, and the develop service then falls back to WebAssembly (developService.ts).
 */
export const hasNativeDevelop16 = () => isDesktopApp();

const extensionOf = (name: string) => name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '';

/**
 * Ask where to save with the system's own dialog, then write the file there. Returns false if the person cancelled.
 * The app can write only the place they chose.
 */
export async function saveWithDialog(blob: Blob, name: string, requireMatchingExtension = false, signal?: AbortSignal, options: { startInExports?: boolean; onSaved?: (path: string) => void } = {}): Promise<boolean> {
  const [{ save }, { open, remove }] = await Promise.all([import('@tauri-apps/plugin-dialog'), import('@tauri-apps/plugin-fs')]);
  const extension = extensionOf(name);
  // Phone and tablet apps: the system's Save dialog chooses the place and hands back an opaque link (content:// on
  // Android, a security-scoped file URL on iOS), so there is no folder to start in or to remember, no name to check in
  // the link, and no Finder or Explorer to show it in.
  const mobile = isMobileShell();
  // An export starts where the last export went, else Pictures\InFlight Exports, else Pictures: never in whichever
  // folder the system last browsed, which was often the originals' own (Dave, 27 Nov: a ZIP offered D:\Photos\...).
  const start = options.startInExports && !mobile ? await exportStartFolder() : undefined;
  const defaultPath = start ? await import('@tauri-apps/api/path').then(({ join }) => join(start, name)).catch(() => name) : name;
  const path = await save({ defaultPath, filters: extension ? [{ name: extension.toUpperCase(), extensions: [extension] }] : undefined });
  signal?.throwIfAborted();
  if (!path) return false;
  if (options.startInExports && !mobile) {
    const { parentFolder, rememberExportFolder } = await import('../core/exportFolderChoice');
    const folder = parentFolder(path);
    if (folder) rememberExportFolder(typeof localStorage === 'undefined' ? null : localStorage, folder);
  }
  if (requireMatchingExtension && !mobile && extensionOf(path.split(/[\\/]/).at(-1) ?? '') !== extension) {
    throw new Error(`Choose a filename ending in .${extension}.`);
  }
  // Never overwrite an existing photograph or export, even when the save
  // dialog returns an already-used filename. createNew is atomic at open time.
  // Stream large TIFFs instead of allocating another full-size byte array.
  // Mobile pickers can reserve an empty file. Inspect the opened handle before
  // writing, so a provider returning an existing photograph cannot truncate it.
  const openOutput = async () => mobile
    ? requireEmptyExportHandle(await open(path, { write: true }))
    : open(path, { write: true, createNew: true });
  await writeExclusiveBlob(blob, openOutput, () => remove(path), signal);
  options.onSaved?.(path);
  if (mobile) return true;
  // Show the saved file in Finder or Explorer. Saving has still worked if this fails.
  try {
    const { revealItemInDir } = await import('@tauri-apps/plugin-opener');
    void revealItemInDir(path).catch(() => {});
  } catch { /* The file has already been saved. */ }
  return true;
}


/** Where an export's Save As starts: see saveStartFolder. Undefined leaves it to the system. */
async function exportStartFolder(): Promise<string | undefined> {
  try {
    const { lastExportFolder, saveStartFolder } = await import('../core/exportFolderChoice');
    const last = lastExportFolder(typeof localStorage === 'undefined' ? null : localStorage);
    if (last) return last;
    const { pictureDir, join } = await import('@tauri-apps/api/path');
    const pictures = await pictureDir();
    const inflightExports = await join(pictures, 'InFlight Exports');
    const inflightExportsExists = await import('@tauri-apps/plugin-fs').then(({ exists }) => exists(inflightExports)).catch(() => false);
    return saveStartFolder({ pictures, inflightExports, inflightExportsExists });
  } catch {
    return undefined;
  }
}

/**
 * An explicitly selected local desktop folder. V2 keeps its own run subfolder.
 * V3 writes in the chosen folder itself, with each output opened exclusively.
 * The app-lifetime task queue owns the files after the export dialog closes.
 */
/**
 * clickedAt: when the person pressed Save files. The folder picker's timing is then left as a finished task in Tasks on
 * this device (src/core/pickerTiming.ts), so a slow picker can be told apart from a slow app. Nothing is sent anywhere.
 */
export async function chooseDesktopExportFolder(clickedAt?: number, { direct = false } = {}) {
  if (!isDesktopApp() || isMobileShell()) throw new Error('Folder-based background export needs the desktop app.');
  const [{ open: choose }, { open: openFile, mkdir, remove, writeFile, exists }, { join }, { createDesktopFolderDestination }, { exportRunFolder }] = await Promise.all([
    import('@tauri-apps/plugin-dialog'),
    import('@tauri-apps/plugin-fs'),
    import('@tauri-apps/api/path'),
    import('../core/desktopExportFolder'),
    import('../core/exportPlace'),
  ]);
  const { lastExportFolder, rememberExportFolder, reasonOf } = await import('../core/exportFolderChoice');
  const { engineText } = await import('../i18n/areas/engine');
  const storage = typeof localStorage === 'undefined' ? null : localStorage;
  // recursive: the export writes into "InFlight Exports/<run>" inside the chosen folder, so the grant must cover the
  // folders inside it too; without it the app refused to make them ("Could not start this export").
  const askedAt = Date.now();
  const chosen = await choose({ directory: true, multiple: false, recursive: true, defaultPath: lastExportFolder(storage), title: 'Choose where to save InFlight exports' });
  if (clickedAt !== undefined) {
    const { pickerDurations } = await import('../core/pickerTiming');
    const durations = pickerDurations({ clickedAt, askedAt, answeredAt: Date.now() });
    if (durations) {
      const { tasks } = await import('../core/taskStore');
      tasks.start(engineText.workspace.pickerTimingTitle).finish(engineText.workspace.pickerTiming(durations.appSeconds, durations.pickerSeconds));
    }
  }
  if (typeof chosen !== 'string' || !chosen) return null; // Folder picker cancelled.
  let root = chosen;
  if (!direct) {
    const folder = exportRunFolder(new Date(), crypto.randomUUID()).slice('export/'.length);
    root = await join(chosen, 'InFlight Exports', folder);
    try {
      await mkdir(root, { recursive: true });
    } catch (error) {
      throw new Error(engineText.workspace.exportFolderUnwritable(chosen, reasonOf(error)));
    }
  }
  rememberExportFolder(storage, chosen);
  return createDesktopFolderDestination(root, {
    join: (...parts) => join(...parts),
    mkdir: async path => { await mkdir(path, { recursive: true }); },
    openExclusive: path => openFile(path, { write: true, createNew: true }),
    removeIncomplete: async path => { await remove(path); },
    // In a fresh V2 run the one-call raw write avoids serialising every byte. In the user's V3
    // folder, acquire an exclusive handle first so a failed open cannot trigger removal of a pre-existing file.
    ...(!direct ? {
      writeNew: (path: string, bytes: Uint8Array) => writeFile(path, bytes, { createNew: true }),
      exists: (path: string) => exists(path),
    } : {}),
  });
}
