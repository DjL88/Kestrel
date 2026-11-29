/**
 * The person's own decisions on one photo: Keep, Reject, Unflag, stars and Add to picks. Used beside the grid and in
 * the large view, so the same buttons are always in the same order. Each shows its state with a word or a shape
 * (pressed outline and tick, filled star), never colour alone, and names its key.
 */
import type { V3Engine, V3Photo } from '../contract';
import { Icon } from './Icons';
import { T, say } from './text';

export function Decide({ engine, photo, compact = false }: { engine: V3Engine; photo: V3Photo; compact?: boolean }) {
  return (
    <div className={`v3-decide-all${compact ? ' is-compact' : ''}`}>
      <div className="v3-decide" role="group" aria-label={T.selectedLabel}>
        <button type="button" className="v3-button v3-keep" aria-pressed={photo.decision === 'keep'} aria-keyshortcuts="P"
          onClick={() => engine.setDecision(photo.id, 'keep')}>
          <Icon name="keep" /><span>{T.keep}</span><kbd>P</kbd>
        </button>
        <button type="button" className="v3-button v3-reject" aria-pressed={photo.decision === 'reject'} aria-keyshortcuts="X"
          onClick={() => engine.setDecision(photo.id, 'reject')}>
          <Icon name="reject" /><span>{T.reject}</span><kbd>X</kbd>
        </button>
        {/* Keep and Reject only ever set: a second tap (a nervous double-tap on a phone) must not quietly clear the
            decision. Clearing is its own button, in the compact large view too, and U. */}
        <button type="button" className="v3-button v3-quiet" disabled={photo.decision === null} aria-keyshortcuts="U"
          onClick={() => engine.setDecision(photo.id, null)}>
          <span>{T.unflag}</span><kbd>U</kbd>
        </button>
        <button type="button" className="v3-button" aria-pressed={photo.picked} onClick={() => engine.setPicked(photo.id, !photo.picked)}>
          <Icon name="pick" /><span>{photo.picked ? T.removeFromPicks : T.addToPicks}</span>
        </button>
      </div>

      <div className="v3-rate" role="group" aria-label={T.rating}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" className="v3-star" aria-pressed={photo.rating === n} aria-label={say('rateStars', { count: n })}
            aria-keyshortcuts={String(n)} onClick={() => engine.setRating(photo.id, photo.rating === n ? 0 : n)}>
            <Icon name={n <= photo.rating ? 'starFilled' : 'star'} size={22} />
          </button>
        ))}
        {!compact && (
          <button type="button" className="v3-button v3-quiet v3-small" disabled={photo.rating === 0} aria-keyshortcuts="0"
            onClick={() => engine.setRating(photo.id, 0)}>{T.clearStars}</button>
        )}
      </div>
    </div>
  );
}
