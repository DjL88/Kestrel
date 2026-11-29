/**
 * Screen 1: a calm welcome. One big Add photos button and Add a folder inside a drop area, then how the four steps work
 * (one screen, no tour), what it opens, and the privacy promise.
 */
import type { V3Snapshot } from '../contract';
import { Icon, type IconName } from './Icons';
import { T, photoCount } from './text';

const HOW: readonly { icon: IconName; step: 'stepAdd' | 'stepChoose' | 'stepEdit' | 'stepExport'; text: 'howAdd' | 'howChoose' | 'howEdit' | 'howExport' }[] = [
  { icon: 'add', step: 'stepAdd', text: 'howAdd' },
  { icon: 'choose', step: 'stepChoose', text: 'howChoose' },
  { icon: 'edit', step: 'stepEdit', text: 'howEdit' },
  { icon: 'export', step: 'stepExport', text: 'howExport' },
];

export function AddScreen({ snapshot, onAddPhotos, onAddFolder, onContinue }: {
  snapshot: V3Snapshot;
  onAddPhotos: () => void;
  onAddFolder: () => void;
  onContinue?: () => void;
}) {
  const count = snapshot.photos.length;
  return (
    <section className="v3-add" aria-labelledby="v3-add-title">
      <h2 id="v3-add-title" className="v3-add-title">{T.tagline}</h2>

      <div className="v3-dropzone">
        <span className="v3-dropzone-icon" aria-hidden="true"><Icon name="drop" size={28} /></span>
        <div className="v3-add-actions">
          <button type="button" className="v3-primary v3-big" onClick={onAddPhotos}>
            <Icon name="add" size={22} />
            <span>{count > 0 ? T.addMore : T.addPhotos}</span>
          </button>
          <button type="button" className="v3-button v3-tall" onClick={onAddFolder}>
            <Icon name="folder" size={20} />
            <span>{T.addFolder}</span>
          </button>
        </div>
        <p className="v3-muted">{T.dropHint}</p>
        {onContinue && (
          <button type="button" className="v3-button" onClick={onContinue}>
            <span>{T.continueChoose}</span>
            <span className="v3-muted">({photoCount(count)})</span>
            <Icon name="right" />
          </button>
        )}
      </div>

      <section className="v3-how" aria-labelledby="v3-how-title">
        <h3 id="v3-how-title" className="v3-section-heading">{T.howHeading}</h3>
        <ol className="v3-how-list">
          {HOW.map((item, index) => (
            <li key={item.step}>
              <span className="v3-how-icon" aria-hidden="true"><Icon name={item.icon} size={20} /></span>
              <span className="v3-how-text">
                <strong><span className="v3-how-number">{index + 1}.</span> {T[item.step]}</strong>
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
