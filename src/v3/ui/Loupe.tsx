/**
 * The selected photo beside the grid: a bigger preview, the person's own decisions (Keep, Reject, Unflag, stars,
 * pick), then what the measurements say in plain words and the camera settings. The app suggests; only these buttons
 * decide.
 */
import type { V3Engine, V3Photo } from '../contract';
import { Decide } from './Decide';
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
        <div className="v3-loupe-empty">
          <Icon name="choose" size={28} />
          <p>{T.nothingSelected}</p>
        </div>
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
      <div className="v3-loupe-title">
        <h2 className="v3-loupe-name">{photo.name}</h2>
        <p className="v3-loupe-meta">
          <span className={`v3-tier v3-tier-${photo.tier ?? 'none'}`}><Icon name={tier.icon} /><span>{tier.word}</span></span>
          {photo.groupSize > 1 && <span className="v3-muted"><Icon name="burst" /> {say('burstOf', { count: photo.groupSize })}</span>}
        </p>
        <ExifLine photo={photo} />
      </div>

      <Decide engine={engine} photo={photo} />

      <section aria-labelledby="v3-measures-title" className="v3-measures">
        <h3 id="v3-measures-title" className="v3-section-heading">{T.measuresHeading}</h3>
        {problem && <p className="v3-note"><Icon name="warning" /> <span>{problem}</span></p>}
        {photo.measures ? (
          <>
            <p className="v3-score">{say('score', { score: Math.round(photo.measures.score) })}</p>
            <ul className="v3-reasons">{reasons.map((reason) => <li key={reason}><Icon name="tick" size={14} /><span>{reason}</span></li>)}</ul>
          </>
        ) : !problem && <p className="v3-muted">{T.stillMeasuring}</p>}
      </section>

      <div className="v3-row v3-loupe-nav">
        <button type="button" className="v3-button v3-quiet" onClick={onPrevious}><Icon name="left" /><span>{T.previousPhoto}</span></button>
        <button type="button" className="v3-button v3-quiet" onClick={onNext}><span>{T.nextPhoto}</span><Icon name="right" /></button>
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
