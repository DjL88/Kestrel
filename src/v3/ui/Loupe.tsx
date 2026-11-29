/**
 * The selected photo beside the grid: a bigger preview, what the measurements say in plain words, and the person's
 * own decisions (Keep, Reject, Unflag, stars, pick). The app suggests; only these buttons decide.
 */
import type { V3Engine, V3Photo } from '../contract';
import { Icon } from './Icons';
import { shutterText } from './format';
import { T, known, num, say } from './text';
import { tierWord } from './Tile';

export function Loupe({ engine, photo, onOpenLarge, onPrevious, onNext, large }: {
  engine: V3Engine;
  photo: V3Photo | null;
  onOpenLarge: () => void;
  onPrevious: () => void;
  onNext: () => void;
  large: boolean;
}) {
  if (!photo) {
    return (
      <aside className="v3-loupe" aria-label={T.selectedLabel}>
        <p className="v3-muted">{T.nothingSelected}</p>
        <p className="v3-keys">{T.keysHelp}</p>
      </aside>
    );
  }
  const tier = tierWord(photo);
  const reasons = (photo.measures?.reasons ?? []).map(known).filter((text): text is string => Boolean(text));
  const problem = known(photo.problem);
  return (
    <aside className="v3-loupe" aria-label={T.selectedLabel}>
      {!large && (
        <button type="button" className="v3-loupe-picture" onClick={onOpenLarge} aria-label={`${T.openLarge}: ${photo.name}`}>
          {photo.thumbUrl ? <img src={photo.thumbUrl} alt="" draggable={false} /> : <span className="v3-muted">{T.noPreview}</span>}
        </button>
      )}
      <h2 className="v3-loupe-name">{photo.name}</h2>
      <p className="v3-loupe-meta">
        <span className={`v3-tier v3-tier-${photo.tier ?? 'none'}`}><Icon name={tier.icon} /><span>{tier.word}</span></span>
        {photo.groupSize > 1 && <span className="v3-muted"><Icon name="burst" /> {say('burstOf', { count: photo.groupSize })}</span>}
      </p>
      <ExifLine photo={photo} />

      <section aria-labelledby="v3-measures-title" className="v3-measures">
        <h3 id="v3-measures-title">{T.measuresHeading}</h3>
        {problem && <p className="v3-note"><Icon name="warning" /> <span>{problem}</span></p>}
        {photo.measures ? (
          <>
            <p className="v3-score">{say('score', { score: Math.round(photo.measures.score) })}</p>
            <ul className="v3-plain-list">{reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
          </>
        ) : !problem && <p className="v3-muted">{T.stillMeasuring}</p>}
      </section>

      <div className="v3-decide">
        <button type="button" className="v3-button" aria-pressed={photo.decision === 'keep'} aria-keyshortcuts="P"
          onClick={() => engine.setDecision(photo.id, 'keep')}>
          <Icon name="keep" /><span>{T.keep}</span><kbd>P</kbd>
        </button>
        <button type="button" className="v3-button" aria-pressed={photo.decision === 'reject'} aria-keyshortcuts="X"
          onClick={() => engine.setDecision(photo.id, 'reject')}>
          <Icon name="reject" /><span>{T.reject}</span><kbd>X</kbd>
        </button>
        <button type="button" className="v3-button v3-quiet" disabled={photo.decision === null} aria-keyshortcuts="U"
          onClick={() => engine.setDecision(photo.id, null)}>
          <span>{T.unflag}</span><kbd>U</kbd>
        </button>
      </div>

      <div className="v3-rate" role="group" aria-label={T.rating}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" className="v3-star" aria-pressed={photo.rating === n} aria-label={say('rateStars', { count: n })}
            aria-keyshortcuts={String(n)} onClick={() => engine.setRating(photo.id, photo.rating === n ? 0 : n)}>
            <Icon name={n <= photo.rating ? 'starFilled' : 'star'} size={20} />
          </button>
        ))}
        <button type="button" className="v3-button v3-quiet v3-small" disabled={photo.rating === 0} aria-keyshortcuts="0"
          onClick={() => engine.setRating(photo.id, 0)}>{T.clearStars}</button>
      </div>

      <div className="v3-row">
        <button type="button" className="v3-button" aria-pressed={photo.picked} onClick={() => engine.setPicked(photo.id, !photo.picked)}>
          <Icon name="pick" /><span>{photo.picked ? T.removeFromPicks : T.addToPicks}</span>
        </button>
      </div>
      <div className="v3-row">
        <button type="button" className="v3-button v3-quiet" onClick={onPrevious} aria-label={T.previousPhoto}><Icon name="left" /><span>{T.previousPhoto}</span></button>
        <button type="button" className="v3-button v3-quiet" onClick={onNext} aria-label={T.nextPhoto}><span>{T.nextPhoto}</span><Icon name="right" /></button>
      </div>
      <p className="v3-keys">{T.keysHelp}</p>
    </aside>
  );
}

function ExifLine({ photo }: { photo: V3Photo }) {
  const { exif } = photo;
  const parts: string[] = [];
  if (exif.iso) parts.push(say('exifIso', { value: exif.iso }));
  const shutter = shutterText(exif.exposureTime);
  if (shutter) parts.push(say('exifShutter', { value: shutter }));
  if (exif.fNumber) parts.push(say('exifAperture', { value: String(Math.round(exif.fNumber * 10) / 10) }));
  if (exif.focalLength) parts.push(say('exifFocal', { value: num(Math.round(exif.focalLength)) }));
  const camera = [exif.make, exif.model].filter(Boolean).join(' ');
  if (parts.length === 0 && !camera) return null;
  return (
    <p className="v3-exif">
      {camera && <span>{camera}</span>}
      {parts.length > 0 && <span>{parts.join(' · ')}</span>}
    </p>
  );
}
