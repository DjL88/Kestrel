/**
 * Add: a calm front door in one centred column. The promise first ("Your originals stay where they are"), then a drop
 * area with Add photos and Add a folder, Carry on (or Forget, after asking) when photos are already open in this window,
 * how it works in four lines (no tour), what it opens, and the privacy promise. On a phone Add photos sits in the thumb
 * row in the bottom third, and Add a folder is hidden where the browser cannot pick folders, with a line that says so.
 */
import { useState } from 'react';
import { chordLabel } from '../../v2/ui/commands/keymap';
import type { V3Snapshot } from '../contract';
import { Icon, type IconName } from './Icons';
import { isMacPlatform } from './input/commands';
import { PlacePrimary, useShellLayout } from './shellContext';
import { Kite } from './ShellIcons';
import { T, say } from './text';

const HOW: readonly { icon: IconName; step: 'placeAdd' | 'placeChoose' | 'placeEdit' | 'placeShare'; text: 'howAdd' | 'howChoose' | 'howEdit' | 'howShare' }[] = [
  { icon: 'add', step: 'placeAdd', text: 'howAdd' },
  { icon: 'choose', step: 'placeChoose', text: 'howChoose' },
  { icon: 'edit', step: 'placeEdit', text: 'howEdit' },
  { icon: 'export', step: 'placeShare', text: 'howShare' },
];

/** Folder picking needs `webkitdirectory`; phones and tablets (iOS, iPadOS) do not offer it even where the property exists. */
export function canPickFolders(): boolean {
  if (typeof document === 'undefined' || typeof navigator === 'undefined') return true;
  const input = document.createElement('input');
  const mobileApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
  return 'webkitdirectory' in input && !mobileApple && !/Android/.test(navigator.userAgent);
}

export function AddScreen({ snapshot, onAddPhotos, onAddFolder, onCarryOn, onForget }: {
  snapshot: V3Snapshot;
  onAddPhotos: () => void;
  onAddFolder: () => void;
  onCarryOn?: () => void;
  onForget?: () => void;
}) {
  const layout = useShellLayout();
  const [confirming, setConfirming] = useState(false);
  const count = snapshot.photos.length;
  const folders = canPickFolders();
  const addPhotos = (
    <button type="button" className="v3-primary v3-big" onClick={onAddPhotos} data-testid="v3-add-photos">
      <Icon name="add" size={22} />
      <span>{count > 0 ? T.addMore : T.addPhotos}</span>
    </button>
  );
  return (
    <section className="v3-add" aria-labelledby="v3-add-title">
      <header className="v3-add-head">
        <Kite size={56} />
        <h2 id="v3-add-title" className="v3-add-title">{T.addPromise}</h2>
        <p className="v3-muted">{T.tagline}</p>
      </header>

      <div className="v3-dropzone">
        <span className="v3-dropzone-icon" aria-hidden="true"><Icon name="drop" size={28} /></span>
        <div className="v3-add-actions">
          {layout === 'phone' ? <PlacePrimary>{addPhotos}</PlacePrimary> : addPhotos}
          {folders && (
            <button type="button" className="v3-button v3-tall" onClick={onAddFolder}>
              <Icon name="folder" size={20} />
              <span>{T.addFolder}</span>
            </button>
          )}
        </div>
        {!folders && <p className="v3-muted">{T.folderUnsupported}</p>}
        <p className="v3-muted">{T.addOrDrop} · {say('openKeyHint', { keys: chordLabel('Mod+KeyO', isMacPlatform()) })}</p>
      </div>

      {count > 0 && onCarryOn && (
        <div className="v3-card v3-carry-on" data-testid="v3-carry-on">
          <p><strong>{say('carryOnTitle', { count, edited: snapshot.counts.edited })}</strong></p>
          {confirming ? (
            <div role="group" aria-label={T.forget} className="v3-confirm">
              <p>{T.forgetConfirm}</p>
              <button type="button" className="v3-button" onClick={() => { setConfirming(false); onForget?.(); }}>{T.forgetYes}</button>
              <button type="button" className="v3-button v3-quiet" onClick={() => setConfirming(false)} autoFocus>{T.cancel}</button>
            </div>
          ) : (
            <div className="v3-row">
              <button type="button" className="v3-button" onClick={onCarryOn}><span>{T.carryOn}</span><Icon name="right" /></button>
              {onForget && <button type="button" className="v3-button v3-quiet" onClick={() => setConfirming(true)}><Icon name="restart" /><span>{T.forget}</span></button>}
            </div>
          )}
        </div>
      )}

      <section className="v3-how" aria-labelledby="v3-how-title">
        <h3 id="v3-how-title" className="v3-section-heading">{T.howHeading}</h3>
        <ol className="v3-how-list">
          {HOW.map((item) => (
            <li key={item.step}>
              <span className="v3-how-icon" aria-hidden="true"><Icon name={item.icon} size={20} /></span>
              <span className="v3-how-text">
                <strong>{T[item.step]}</strong>
                <span className="v3-muted">{T[item.text]}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>

      <div className="v3-add-facts">
        <div className="v3-card">
          <h3 className="v3-section-heading">{T.acceptedHeading}</h3>
          <ul className="v3-plain-list">
            <li>{T.acceptedRaw}</li>
            <li>{T.acceptedJpeg}</li>
            <li>{snapshot.canDecodeHeic === false ? T.acceptedHeicNo : T.acceptedHeic}</li>
            <li>{T.acceptedOther}</li>
          </ul>
          {!snapshot.canDevelopRaw && (
            <p className="v3-note"><Icon name="warning" /> <span>{T.rawUnavailable}</span></p>
          )}
        </div>
        <p className="v3-card v3-privacy"><Icon name="shield" size={22} /> <span>{T.privacy}</span></p>
      </div>
    </section>
  );
}
