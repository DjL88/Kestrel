/**
 * A burst opened in place in Choose (owner, 1 Dec: "I can't open a burst to choose or check the decision"). Above the
 * grid, while the selected photo is in a folded burst, one bar says "Burst of 6" with a "Show all 6" button. Opened,
 * the bar lists every frame best first: its picture, "Best" (with the best icon) or "2 of 6", the measured tier, the
 * decision in words, and Keep / Set aside buttons for that frame; the grid shows every frame too. "Fold the burst"
 * goes back to the one best tile. Nothing is decided here unless a button is pressed; nothing is shown by colour alone.
 */
import type { V3Engine, V3Photo } from '../contract';
import { burstMembers } from './burstView';
import { Icon } from './Icons';
import { T, say } from './text';
import { tierWord } from './Tile';

export function BurstBar({ engine, photos, groupId, open, selectedId, onShow, onFold, onSelect }: {
  engine: Pick<V3Engine, 'setDecision'>;
  photos: readonly V3Photo[];
  groupId: string;
  open: boolean;
  selectedId: string | null;
  onShow: () => void;
  onFold: () => void;
  onSelect: (id: string) => void;
}) {
  const frames = burstMembers(photos, groupId);
  const count = frames.length;
  if (count <= 1) return null;
  return (
    <section className="v3-bx-bar" aria-label={say('burstOf', { count })} data-testid="v3-bx-bar" data-open={open ? 'yes' : 'no'}>
      <div className="v3-bx-bar-head">
        <strong><Icon name="burst" size={16} /> <span>{open ? say('bxHeading', { count }) : say('burstOf', { count })}</span></strong>
        <button type="button" className="v3-button" aria-expanded={open} aria-controls="v3-bx-frames"
          title={open ? T.bxTipFold : T.bxTipShowAll} onClick={open ? onFold : onShow} data-testid="v3-bx-toggle">
          <span>{open ? T.bxFold : say('bxShowAll', { count })}</span>
        </button>
      </div>
      {open && (
        <ol className="v3-bx-frames" id="v3-bx-frames" data-testid="v3-bx-frames">
          {frames.map((photo) => {
            const best = photo.groupRank === 0;
            const rank = best ? T.bxBest : say('bxRank', { rank: photo.groupRank + 1, count });
            const tier = tierWord(photo);
            const decided = photo.decision === 'keep' ? T.chKept : photo.decision === 'reject' ? T.chSetAside : T.chUndecided;
            return (
              <li key={photo.id} className={`v3-bx-frame${photo.id === selectedId ? ' is-selected' : ''}`} data-testid="v3-bx-frame"
                data-photo-id={photo.id} data-rank={photo.groupRank + 1} data-decision={photo.decision ?? 'none'}
                aria-label={`${photo.name}, ${rank}, ${tier.word}, ${decided}`}>
                <button type="button" className="v3-bx-frame-picture" onClick={() => onSelect(photo.id)} aria-label={`${photo.name}, ${rank}`}
                  aria-current={photo.id === selectedId ? 'true' : undefined}>
                  {photo.thumbUrl ? <img src={photo.thumbUrl} alt="" draggable={false} /> : <span className="v3-muted">{T.noPreview}</span>}
                </button>
                <p className="v3-bx-frame-rank" data-testid="v3-bx-rank">
                  {best && <Icon name="best" size={14} />}<strong>{rank}</strong> <span className="v3-muted">· {tier.word}</span>
                </p>
                <p className="v3-bx-frame-decision" data-testid="v3-bx-decision">
                  {photo.decision === 'keep' && <Icon name="keep" size={13} />}
                  {photo.decision === 'reject' && <Icon name="reject" size={13} />}
                  <span>{decided}</span>
                </p>
                <span className="v3-bx-frame-actions">
                  <button type="button" className="v3-button" aria-pressed={photo.decision === 'keep'} title={T.chTipKeep}
                    onClick={() => engine.setDecision(photo.id, photo.decision === 'keep' ? null : 'keep')} data-testid="v3-bx-keep">
                    <Icon name="keep" size={14} /><span>{T.chKeep}</span>
                  </button>
                  <button type="button" className="v3-button" aria-pressed={photo.decision === 'reject'} title={T.chTipSetAside}
                    onClick={() => engine.setDecision(photo.id, photo.decision === 'reject' ? null : 'reject')} data-testid="v3-bx-aside">
                    <Icon name="reject" size={14} /><span>{T.chSetAside}</span>
                  </button>
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
