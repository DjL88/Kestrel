/**
 * More › History: the named steps of this photo, oldest first, the one you are on marked "Now". Choosing a step goes
 * back (or forward) to it through the engine's own Undo and Redo, so it always agrees with Mod+Z.
 */
import { useSyncExternalStore } from 'react';
import type { V3Engine, V3Photo } from '../../contract';
import { editSignature } from '../adjustLogic';
import { goToStep, historyLog, historyVersion, subscribeHistory } from '../historyStore';
import { T, say } from '../text';

export function HistoryTool({ engine, photo }: { engine: V3Engine; photo: V3Photo }) {
  useSyncExternalStore(subscribeHistory, historyVersion, historyVersion);
  const signature = editSignature(photo.edit);
  historyLog.start(photo.id, '', signature);
  const entries = historyLog.entries(photo.id);
  const at = historyLog.position(photo.id, signature);
  const word = (label: string, index: number) => label || (index === 0 ? T.histOpened : T.histOther);
  return (
    <div className="v3-history-tool" data-testid="v3-history">
      <p className="v3-hint">{T.histHint}</p>
      <ol className="v3-history-list">
        {entries.map((entry, index) => {
          const now = index === at;
          return (
            <li key={`${index}-${entry.signature.length}`}>
              <button type="button" className="v3-history-step" aria-current={now ? 'step' : undefined} data-testid="v3-history-step"
                data-ahead={at >= 0 && index > at ? 'yes' : 'no'} aria-label={now ? `${word(entry.label, index)} · ${T.histNow}` : say('histGoTo', { step: word(entry.label, index) })}
                onClick={() => { if (!now) goToStep(engine, photo.id, index); }}>
                <span>{word(entry.label, index)}</span>
                {now && <span className="v3-history-now"><span aria-hidden="true">●</span> {T.histNow}</span>}
              </button>
            </li>
          );
        })}
        {at < 0 && (
          <li><span className="v3-history-step is-now" aria-current="step"><span>{T.histOther}</span> <span className="v3-history-now">● {T.histNow}</span></span></li>
        )}
      </ol>
    </div>
  );
}
