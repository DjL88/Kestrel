/** Add: drop photos or a folder, or choose them. Says plainly what happens to originals. Shows reading progress. */
import { useEffect, useRef, useState } from 'react';
import type { EarlierWork } from '../engine/store';
import type { V4Engine } from '../engine/engine';
import { useSnapshot } from './App';
import { CameraScreen } from './CameraScreen';
import { Icon } from './Icon';

type Picker = Window & {
  showOpenFilePicker?(o: object): Promise<FileSystemFileHandle[]>;
  showDirectoryPicker?(o?: object): Promise<FileSystemDirectoryHandle>;
};
const LOGO = new URL('../../assets/brand/logo/inflight-logo-horizontal-dark.svg', import.meta.url).href;
const IMAGE = /\.(jpe?g|png|webp|tiff?|heic|avif|nef|nrw|cr2|cr3|arw|raf|orf|rw2|dng|pef|srw)$/i;
/** File handles let earlier work reopen the same files. Chrome and Edge on a computer, and only as the top page. */
const canKeep = () => typeof window !== 'undefined' && window.self === window.top && typeof (window as Picker).showOpenFilePicker === 'function';

async function folderFiles(dir: FileSystemDirectoryHandle, out: { file: File; handle: FileSystemFileHandle }[] = []) {
  for await (const entry of (dir as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
    if (entry.kind === 'file' && IMAGE.test(entry.name)) { const handle = entry as FileSystemFileHandle; out.push({ file: await handle.getFile(), handle }); }
    else if (entry.kind === 'directory' && !entry.name.startsWith('.')) await folderFiles(entry as FileSystemDirectoryHandle, out);
  }
  return out;
}

export function AddScreen({ engine, onFiles, onNext }: { engine: V4Engine; onFiles: (files: readonly File[]) => void; onNext: () => void }) {
  const snap = useSnapshot(engine);
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [earlier, setEarlier] = useState<EarlierWork | null>(null);
  useEffect(() => { let live = true; void engine.earlier().then((w) => { if (live) setEarlier(w); }); return () => { live = false; }; }, [engine]);
  const { total, ready, reading, unreadable } = snap.counts;
  const keep = canKeep();
  const [camera, setCamera] = useState(false);
  const hasCamera = typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);
  // Tethering through a folder: the camera's own software (or a card reader) saves into it; new photos come in by themselves.
  const [watching, setWatching] = useState<{ name: string; added: number } | null>(null);
  const watch = useRef<{ stop: boolean } | null>(null);
  useEffect(() => () => { if (watch.current) watch.current.stop = true; }, []);
  const startWatch = async () => {
    try {
      const dir = await (window as Picker).showDirectoryPicker!({ mode: 'read' });
      const token = { stop: false }; watch.current = token;
      const seen = new Set((await folderFiles(dir)).map((p) => `${p.file.name}|${p.file.size}|${p.file.lastModified}`));
      setWatching({ name: dir.name, added: 0 });
      while (!token.stop) {
        await new Promise((r) => setTimeout(r, 2000));
        if (token.stop) break;
        const fresh = (await folderFiles(dir).catch(() => [])).filter((p) => !seen.has(`${p.file.name}|${p.file.size}|${p.file.lastModified}`));
        // A file still being written grows between looks: wait until its size holds.
        if (fresh.length === 0) continue;
        await new Promise((r) => setTimeout(r, 800));
        const settled = (await folderFiles(dir).catch(() => [])).filter((p) => fresh.some((f) => f.file.name === p.file.name && f.file.size === p.file.size));
        for (const p of settled) seen.add(`${p.file.name}|${p.file.size}|${p.file.lastModified}`);
        if (settled.length) { void engine.rememberHandles(settled); engine.addFiles(settled.map((p) => p.file)); setWatching((w) => (w ? { ...w, added: w.added + settled.length } : w)); }
      }
    } catch { /* cancelled */ }
  };
  const pick = async (folderPick: boolean) => {
    if (!keep) { (folderPick ? folder : files).current?.click(); return; }
    try {
      const w = window as Picker;
      const pairs = folderPick
        ? await folderFiles(await w.showDirectoryPicker!({ mode: 'read' }))
        : await Promise.all((await w.showOpenFilePicker!({ multiple: true, types: [{ description: 'Photos', accept: { 'image/*': ['.jpg', '.jpeg', '.png', '.webp', '.tif', '.tiff', '.heic', '.avif', '.nef', '.nrw', '.cr2', '.cr3', '.arw', '.raf', '.orf', '.rw2', '.dng', '.pef', '.srw'] } }] })).map(async (handle) => ({ file: await handle.getFile(), handle })));
      void engine.rememberHandles(pairs);
      onFiles(pairs.map((p) => p.file));
    } catch (error) { if (!(error instanceof DOMException && error.name === 'AbortError')) (folderPick ? folder : files).current?.click(); }
  };
  return (
    <>
      <main className="v4-main">
        <section className="v4-add">
          <img className="if-phone-brand" src={LOGO} alt="InFlight" height={26} />
          <h1>Add photos</h1>
          <p className="muted">Your originals stay where they are. Nothing is uploaded.</p>
          <div className={`v4-drop${over ? ' over' : ''}`} onDragEnter={() => setOver(true)} onDragLeave={() => setOver(false)} onDrop={() => setOver(false)}>
            <p>Drop photos or a folder here, or</p>
            <div className="row">
              <button type="button" className="btn main" onClick={() => void pick(false)}>Choose photos</button>
              <button type="button" className="btn" onClick={() => void pick(true)}>Choose a folder</button>
            </div>
          </div>
          <div className="if-sources">
            {hasCamera && <button type="button" className="if-source" onClick={() => setCamera(true)} data-testid="v4-open-camera"><Icon name="camera" /><b>Camera</b><span className="muted small">Shoot with any lens</span></button>}
            {keep && (watching
              ? <div className="if-source on" aria-live="polite"><Icon name="jobs" /><b>Watching {watching.name}</b><span className="muted small">{watching.added} new · tethered</span><button type="button" className="btn quiet" onClick={() => { if (watch.current) watch.current.stop = true; setWatching(null); }}>Stop</button></div>
              : <button type="button" className="if-source" onClick={() => void startWatch()}><Icon name="jobs" /><b>Tether</b><span className="muted small">Watch a folder your camera saves to</span></button>)}
            <input ref={files} type="file" multiple accept="image/*,.nef,.nrw,.cr2,.cr3,.arw,.raf,.orf,.rw2,.dng,.pef,.srw" hidden data-testid="v4-add-input"
              onChange={(e) => { onFiles([...(e.currentTarget.files ?? [])]); e.currentTarget.value = ''; }} />
            <input ref={folder} type="file" multiple hidden {...{ webkitdirectory: '' }}
              onChange={(e) => { onFiles([...(e.currentTarget.files ?? [])]); e.currentTarget.value = ''; }} />
          </div>
          {total === 0 && earlier && earlier.photos > 0 && (
            <div className="v4-panel" data-testid="v4-earlier">
              <h2>Earlier work</h2>
              <p className="small">
                {earlier.photos} photo{earlier.photos === 1 ? '' : 's'}{earlier.kept ? `, ${earlier.kept} kept` : ''}{earlier.edited ? `, ${earlier.edited} edited` : ''}
                {earlier.touched ? ` · ${new Date(earlier.touched).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}` : ''}
              </p>
              {!(keep && earlier.reopenable > 0) && <p className="small muted">Add the same files again to carry on.</p>}
              <div className="v4-row">
                {keep && earlier.reopenable > 0 && (
                  <button type="button" className="btn main" data-testid="v4-reopen" onClick={() => { void engine.reopenEarlier().then((list) => { if (list.length > 0) onFiles(list); }); }}>Carry on ({earlier.reopenable})</button>
                )}
                <button type="button" className="btn quiet" onClick={() => { void engine.forgetEarlier().then(() => engine.earlier()).then(setEarlier); }}>Forget</button>
              </div>
            </div>
          )}
          <details className="v4-panel hide-in-focus">
            <summary>How it works</summary>
            <ul className="v4-list">
              <li>Your originals stay where they are. Nothing is copied, changed or uploaded.</li>
              <li>RAW files are developed from the sensor data. When that is not possible here, the photo is labelled "Embedded preview only".</li>
              <li>Every photo is measured on this computer with plain maths: sharpness, exposure, noise. No AI models.</li>
              <li>Nothing is ever rejected for you. Photos the app is unsure about are marked "Have a look".</li>
            </ul>
          </details>
          {total > 0 && (
            <div className="v4-panel" aria-live="polite">
              <h2>Reading</h2>
              <p>{reading > 0 ? `Read ${ready + unreadable} of ${total}. You can start choosing now.` : `All ${total} read.`}{unreadable > 0 ? ` ${unreadable} could not be opened.` : ''}</p>
              <div className="v4-progress" aria-hidden="true"><span style={{ width: `${Math.round(((ready + unreadable) / total) * 100)}%` }} /></div>
            </div>
          )}
        </section>
      </main>
      <footer className="v4-foot">
        <span className="grow v4-status">{total === 0 ? 'No photos yet.' : `${total} photo${total === 1 ? '' : 's'} added.`}</span>
        <button type="button" className="btn main" disabled={total === 0} onClick={onNext}>Next: Choose</button>
      </footer>
      {camera && <CameraScreen onShot={(file) => engine.addFiles([file])} onClose={() => setCamera(false)} />}
    </>
  );
}
