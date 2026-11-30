/** Add: drop photos or a folder, or choose them. Says plainly what happens to originals. Shows reading progress. */
import { useEffect, useRef, useState } from 'react';
import type { EarlierWork } from '../engine/store';
import type { V4Engine } from '../engine/engine';
import { useSnapshot } from './App';

export function AddScreen({ engine, onFiles, onNext }: { engine: V4Engine; onFiles: (files: readonly File[]) => void; onNext: () => void }) {
  const snap = useSnapshot(engine);
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [earlier, setEarlier] = useState<EarlierWork | null>(null);
  useEffect(() => { let live = true; void engine.earlier().then((w) => { if (live) setEarlier(w); }); return () => { live = false; }; }, [engine]);
  const { total, ready, reading, unreadable } = snap.counts;
  return (
    <>
      <main className="v4-main">
        <section className="v4-add">
          <h1>Add photos</h1>
          <p className="muted">Your originals stay where they are. Nothing is uploaded.</p>
          <div className={`v4-drop${over ? ' over' : ''}`} onDragEnter={() => setOver(true)} onDragLeave={() => setOver(false)} onDrop={() => setOver(false)}>
            <p>Drop photos or a folder here, or</p>
            <div className="row">
              <button type="button" className="btn main" onClick={() => files.current?.click()}>Choose photos</button>
              <button type="button" className="btn" onClick={() => folder.current?.click()}>Choose a folder</button>
            </div>
            <input ref={files} type="file" multiple accept="image/*,.nef,.nrw,.cr2,.cr3,.arw,.raf,.orf,.rw2,.dng,.pef,.srw" hidden data-testid="v4-add-input"
              onChange={(e) => { onFiles([...(e.currentTarget.files ?? [])]); e.currentTarget.value = ''; }} />
            <input ref={folder} type="file" multiple hidden {...{ webkitdirectory: '' }}
              onChange={(e) => { onFiles([...(e.currentTarget.files ?? [])]); e.currentTarget.value = ''; }} />
          </div>
          {total === 0 && earlier && earlier.photos > 0 && (
            <div className="v4-panel" data-testid="v4-earlier">
              <h2>Earlier work in this browser</h2>
              <p>
                {earlier.photos} photo{earlier.photos === 1 ? '' : 's'} with saved choices{earlier.kept ? `, ${earlier.kept} kept` : ''}{earlier.edited ? `, ${earlier.edited} edited by you` : ''}
                {earlier.touched ? `. Last changed ${new Date(earlier.touched).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}` : ''}.
              </p>
              <p className="small muted">Add the same files again and your choices, edits and framing come back. Only these small records are kept here, never the photos. For example: {earlier.names.join(', ')}{earlier.photos > earlier.names.length ? ', …' : ''}</p>
              <div><button type="button" className="btn quiet" onClick={() => { void engine.forgetEarlier().then(() => engine.earlier()).then(setEarlier); }}>Forget earlier work</button></div>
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
    </>
  );
}
