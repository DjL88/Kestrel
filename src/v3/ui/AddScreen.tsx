/** Screen 1: one big Add photos button, Add a folder, what it opens, and the privacy promise. */
import type { V3Snapshot } from '../contract';
import { Icon } from './Icons';
import { T, photoCount } from './text';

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
      <div className="v3-add-actions">
        <button type="button" className="v3-primary v3-big" onClick={onAddPhotos}>
          <Icon name="add" size={22} />
          <span>{count > 0 ? T.addMore : T.addPhotos}</span>
        </button>
        <button type="button" className="v3-button" onClick={onAddFolder}>
          <Icon name="folder" />
          <span>{T.addFolder}</span>
        </button>
      </div>
      <p className="v3-muted">{T.dropHint}</p>
      {onContinue && (
        <p>
          <button type="button" className="v3-button" onClick={onContinue}>
            <span>{T.continueChoose}</span>
            <span className="v3-muted">({photoCount(count)})</span>
          </button>
        </p>
      )}
      <div className="v3-card">
        <h3>{T.acceptedHeading}</h3>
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
      <p className="v3-privacy"><Icon name="tick" /> <span>{T.privacy}</span></p>
    </section>
  );
}
