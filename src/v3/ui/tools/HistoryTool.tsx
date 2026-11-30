/**
 * More › History: the named steps of this photo, oldest first, the one you are on marked "Now". Choosing a step goes
 * back (or forward) to it through the engine's own Undo and Redo, so it always agrees with Mod+Z.
 */
import { useSyncExternalStore } from 'react';
import type { V3Engine, V3Photo } from '../../contract';
import { editSignature } from '../adjustLogic';
import { goToStep, historyLog, historyVersion, subscribeHistory } from '../historyStore';
import BrandIcon from '../../../v2/ui/icons/BrandIcon';
import { copyNumberOf, versionsOf } from '../canvasTools';
import { useEditVersions } from '../editVersions';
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
      <Versions />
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

/**
 * The versions of this photo, simply (owner, 30 Nov: "in history we show the fork option like V2, but make it dead easy
 * to grasp"): the original and each copy as one row, the one on screen marked "Now", and one button to make a copy.
 */
function Versions() {
  const versions = useEditVersions();
  if (!versions) return null;
  const list = versionsOf(versions.photos, versions.currentId);
  return (
    <section className="v3-versions" aria-labelledby="v3-versions-title" data-testid="v3-versions">
      <h4 id="v3-versions-title" className="v3-small-heading">{T.versionsTitle}</h4>
      {list.length > 1 && (
        <ol className="v3-history-list">
          {list.map((photo) => {
            const n = copyNumberOf(photo);
            const name = n ? say('copyLabel', { n }) : T.versionOriginal;
            const now = photo.id === versions.currentId;
            return (
              <li key={photo.id}>
                <button type="button" className="v3-history-step" aria-current={now ? 'step' : undefined} data-testid="v3-version"
                  aria-label={now ? `${name} · ${T.histNow}` : say('versionOpen', { name })} onClick={() => { if (!now) versions.open(photo.id); }}>
                  <span>{name}</span>
                  {now && <span className="v3-history-now"><span aria-hidden="true">●</span> {T.histNow}</span>}
                </button>
              </li>
            );
          })}
        </ol>
      )}
      <p className="v3-hint">{T.versionsHint}</p>
      <button type="button" className="v3-button" onClick={versions.makeCopy} data-testid="v3-history-make-copy">
        <BrandIcon name="copy" size={15} /><span>{T.copyMake}</span>
      </button>
    </section>
  );
}
