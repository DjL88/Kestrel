/**
 * Copy this edit to similar photos: picks taken with the same camera within 15 minutes. It shows the count and the
 * photos, asks first, then copies (engine.copyEditTo: the person's changes and Auto switches, one Undo step on each photo;
 * each photo keeps its own frame). A pick whose camera or time is unknown is never guessed to be similar.
 */
import { useMemo, useState } from 'react';
import type { EditTabSlotProps } from '../editTabSlots';
import { useSnapshot } from '../useEngine';
import { T, say } from '../text';
import { similarPhotos } from '../toolsLogic';
import { ToolFrame } from './toolKit';

export function CopyToSimilar({ engine, id, photo, onBack }: EditTabSlotProps & { onBack: () => void }) {
  const snapshot = useSnapshot(engine);
  const source = snapshot.photos.find((p) => p.id === id) ?? photo;
  const { matches, unknown, sourceKnown } = useMemo(() => similarPhotos(snapshot.photos, source), [snapshot.photos, source]);
  const [asking, setAsking] = useState(false);
  const [done, setDone] = useState<number | null>(null);
  const ready = Boolean(source.edit.recipe);
  const count = matches.length;

  const copy = () => {
    setAsking(false);
    setDone(engine.copyEditTo(id, matches.map((p) => p.id)));
  };

  return (
    <ToolFrame title={T.toolCopy} tip={T.toolCopyTip} onBack={onBack} testId="v3-tool-copy">
      <p className="v3-tool-hint">{T.copyRule}</p>
      {!sourceKnown ? <p className="v3-muted" data-testid="v3-copy-count">{T.copyNoSource}</p> : (
        <p data-testid="v3-copy-count"><b>{count === 0 ? T.copyNone : count === 1 ? T.copyCountOne : say('copyCount', { count })}</b></p>
      )}
      {sourceKnown && unknown > 0 && <p className="v3-muted" data-testid="v3-copy-unknown">{say('copyUnknown', { count: unknown })}</p>}
      {count > 0 && (
        <ul className="v3-copy-list" aria-label={T.copyList} data-testid="v3-copy-list">
          {matches.slice(0, 12).map((p) => (
            <li key={p.id}>
              {p.thumbUrl ? <img src={p.thumbUrl} alt="" width={40} height={40} /> : <span className="v3-copy-thumb" aria-hidden="true" />}
              <span>{p.name}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="v3-muted v3-tool-hint">{T.copyWhat}</p>
      {asking ? (
        <div className="v3-tool-confirm" role="group" aria-label={say('copyAsk', { count })} data-testid="v3-copy-confirm">
          <p><b>{say('copyAsk', { count })}</b></p>
          <div className="v3-tool-row">
            <button type="button" className="v3-button v3-small v3-tool-yes" onClick={copy} data-testid="v3-copy-yes" autoFocus>{T.copyYes}</button>
            <button type="button" className="v3-button v3-small" onClick={() => setAsking(false)} data-testid="v3-copy-no">{T.copyCancel}</button>
          </div>
        </div>
      ) : (
        <div className="v3-tool-row">
          <button type="button" className="v3-button" disabled={!ready || count === 0} onClick={() => { setDone(null); setAsking(true); }} data-testid="v3-copy-start">
            {say('copyStart', { count })}
          </button>
        </div>
      )}
      {done !== null && <p className="v3-tool-note" role="status" data-testid="v3-copy-done">{say('copyDone', { count: done })}</p>}
    </ToolFrame>
  );
}
