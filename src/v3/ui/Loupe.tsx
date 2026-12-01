/**
 * "This photo", beside the grid (a docking panel on a computer): a larger preview, the verdict in bold ("Best · top of
 * 6 in its burst"), at most three plain reasons, the camera settings, the person's decisions, "Your choice" (their keeps
 * and stars, and the camera's own rating or protect mark, which never change the measured tier), where it was taken near
 * (from its GPS position, on this device), the burst and the
 * focus check at 100%. The app suggests; only the buttons decide.
 */
import type { V3Engine, V3Photo } from '../contract';
import { Decide } from './Decide';
import { cameraStars } from './filters';
import { Icon } from './Icons';
import { shutterText } from './format';
import { T, known, num, say } from './text';
import { subjectLine, tierWord } from './Tile';
import { hasSpeciesGuess, useSpeciesNames } from './subjectWords';
import { placeStatus } from './placeWords';
import { isSubjectKind, speciesShown, type SubjectKind } from '../../core/subjectKinds';

/** At most three reasons, in the order the measurements gave them. */
export const MAX_REASONS = 3;

export function verdictLine(photo: V3Photo): string {
  const tier = tierWord(photo).word;
  if (photo.groupSize <= 1) return tier;
  if (photo.groupRank === 0) return say('chVerdictBurstTop', { tier, count: photo.groupSize });
  return say('chVerdictBurstRank', { tier, rank: photo.groupRank + 1, count: photo.groupSize });
}

/** "Your choice" lines: what the person did here, and what the camera's file says (never written back). */
export function choiceLines(photo: V3Photo): string[] {
  const lines: string[] = [];
  if (photo.decision === 'keep') lines.push(T.chKeptByYou);
  if (photo.rating > 0) lines.push(say('chStarredByYou', { count: photo.rating }));
  const camera = cameraStars(photo);
  if (camera > 0) lines.push(say('chRatedInCamera', { count: camera }));
  if (photo.exif.cameraFlag === 'protected') lines.push(T.chProtectedInCamera);
  if (photo.exif.cameraFlag === 'rejected') lines.push(T.chCameraRejected);
  return lines;
}

export function Loupe({ engine, photo, onOpenLarge, onFocusCheck, onToggleBurst, burstOpen }: {
  engine: V3Engine;
  photo: V3Photo | null;
  onOpenLarge: () => void;
  onFocusCheck: () => void;
  onToggleBurst: () => void;
  burstOpen: boolean;
}) {
  // V2's translated species names for the "what it shows" line; re-renders when they arrive.
  useSpeciesNames(photo ? hasSpeciesGuess(photo) : false);
  if (!photo) {
    return (
      <div className="v3-loupe" data-testid="v3-this-photo">
        <div className="v3-loupe-empty">
          <Icon name="choose" size={28} />
          <p>{T.chNothingSelected}</p>
        </div>
        <p className="v3-keys">{T.chKeysHelp}</p>
      </div>
    );
  }
  const tier = tierWord(photo);
  const reasons = (photo.measures?.reasons ?? []).map(known).filter((text): text is string => Boolean(text)).slice(0, MAX_REASONS);
  const problem = known(photo.problem);
  const choices = choiceLines(photo);
  const picture = photo.screenUrl ?? photo.thumbUrl;
  return (
    <div className="v3-loupe" data-testid="v3-this-photo">
      <button type="button" className="v3-loupe-picture" onClick={onOpenLarge} aria-label={`${T.openLarge}: ${photo.name}`} aria-keyshortcuts="Space">
        {picture ? <img src={picture} alt="" draggable={false} data-testid="v3-loupe-image" /> : <span className="v3-muted">{T.noPreview}</span>}
      </button>
      <div className="v3-loupe-title">
        <p className={`v3-verdict v3-tier v3-tier-${photo.tier ?? 'none'}`} data-testid="v3-verdict"><Icon name={tier.icon} size={18} /><span>{verdictLine(photo)}</span></p>
        <ExifLine photo={photo} />
        {photo.kind === 'raw' && <p className="v3-source-line">{T.chSourceRaw}</p>}
        <p className="v3-source-line v3-place-line" title={T.placeTip} data-testid="v3-place-line">{T.placeLabel}: {placeStatus(photo)}</p>
        {(() => {
          // What it shows, from the subject labels and species packs: always just the name. Below the sure share a
          // separate "Not sure" marker (icon and words, never colour alone) says it is a suggestion.
          const line = subjectLine(photo);
          if (!line) return null;
          const kind = isSubjectKind(photo.found?.kind) ? photo.found!.kind as SubjectKind : null;
          const species = speciesShown(photo.found?.species ?? null, kind);
          return (
            <p className="v3-found-line" title={species ? (species.sure ? T.tipSpeciesSure : T.tipSpeciesMayBe) : T.chTipKindGroup} data-testid="v3-found-line">
              <span data-testid="v3-found-name">{line}</span>
              {species && !species.sure && (
                <span className="v3-found-unsure" data-testid="v3-found-unsure" title={T.tipSpeciesMayBe}><Icon name="unsure" size={16} /> {T.foundNotSure}</span>
              )}
            </p>
          );
        })()}
      </div>

      {problem && <p className="v3-note"><Icon name="warning" /> <span>{problem}</span></p>}
      {reasons.length > 0 && (
        <ul className="v3-reasons" aria-label={T.measuresHeading}>
          {reasons.map((reason) => <li key={reason}><Icon name="tick" size={14} /><span>{reason}</span></li>)}
        </ul>
      )}
      {!photo.measures && !problem && <p className="v3-muted">{T.stillMeasuring}</p>}

      <Decide engine={engine} photo={photo} />

      {choices.length > 0 && (
        <div className="v3-yours" data-testid="v3-your-choice">
          <strong>{T.chYourChoice}</strong>
          <span>{choices.join(' · ')}</span>
        </div>
      )}

      <div className="v3-loupe-tools">
        {photo.groupSize > 1 && (
          <button type="button" className="v3-button" aria-keyshortcuts="B" aria-expanded={burstOpen} title={T.bcTipOpen} onClick={onToggleBurst}
            data-testid="v3-open-burst">
            <Icon name="burst" /><span>{burstOpen ? T.chCloseBurst : T.chOpenBurst}</span><kbd>B</kbd>
          </button>
        )}
        <button type="button" className="v3-button" aria-keyshortcuts="Z" title={T.chTipFocus} onClick={onFocusCheck} data-testid="v3-focus-button">
          <Icon name="zoomIn" /><span>{T.chFocusCheck}</span><kbd>Z</kbd>
        </button>
      </div>
      <p className="v3-keys">{T.chKeysHelp}</p>
    </div>
  );
}

export function ExifLine({ photo }: { photo: V3Photo }) {
  const { exif } = photo;
  const parts: string[] = [photo.name];
  const shutter = shutterText(exif.exposureTime);
  if (shutter) parts.push(say('exifShutter', { value: shutter }));
  if (exif.fNumber) parts.push(say('exifAperture', { value: String(Math.round(exif.fNumber * 10) / 10) }));
  if (exif.iso) parts.push(say('exifIso', { value: exif.iso }));
  if (exif.focalLength) parts.push(say('exifFocal', { value: num(Math.round(exif.focalLength)) }));
  const camera = [exif.make, exif.model].filter(Boolean).join(' ');
  return (
    <p className="v3-exif">
      <span>{parts.join(' · ')}</span>
      {camera && <span>{camera}</span>}
    </p>
  );
}
