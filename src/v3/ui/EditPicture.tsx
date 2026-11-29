/**
 * The current pick, large: the edited picture, press and hold (or hold \) for before, and the subject mask on top when
 * asked. Labelled Before/After in words. Says plainly whether it came from the RAW sensor data.
 */
import type { KeyboardEvent } from 'react';
import type { V3Photo } from '../contract';
import { isWorking } from './editStatus';
import { Icon } from './Icons';
import { T, known, say } from './text';

export function EditPicture({ photo, before, onBefore, showMask, onShowMask }: {
  photo: V3Photo;
  before: boolean;
  onBefore: (on: boolean) => void;
  showMask: boolean;
  onShowMask: (on: boolean) => void;
}) {
  const { edit } = photo;
  const after = edit.afterUrl ?? null;
  const shown = before ? (edit.beforeUrl ?? after) : after;
  const picture = shown ?? photo.thumbUrl;
  const working = isWorking(edit.status);
  const settled = edit.status === 'ready' || edit.status === 'left-as-shot';
  const message = known(edit.message)
    ?? (edit.status === 'developing' ? T.msgDeveloping
      : edit.status === 'editing' ? T.msgEditing
        : edit.status === 'queued' ? T.waitingTurn
          : edit.status === 'left-as-shot' ? T.msgLeftAsShot
            : edit.status === 'failed' ? T.statusFailed : null);
  const holdKeys = (on: boolean) => (event: KeyboardEvent) => {
    if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); onBefore(on); }
  };

  return (
    <div className="v3-edit-picture">
      <div className="v3-picture-frame" aria-busy={working}>
        {picture ? <img src={picture} alt={photo.name} draggable={false} /> : <span className="v3-muted">{T.noPreview}</span>}
        {showMask && !before && edit.maskUrl && <img className="v3-mask" src={edit.maskUrl} alt="" draggable={false} />}
        {after && <span className="v3-picture-label">{before ? T.before : T.after}</span>}
        {working && <span className="v3-picture-working"><Icon name="waiting" /><span>{message}</span></span>}
      </div>

      <div className="v3-picture-tools">
        <button
          type="button"
          className="v3-button"
          aria-pressed={before}
          aria-keyshortcuts="\"
          disabled={!after}
          onPointerDown={(event) => { event.currentTarget.setPointerCapture?.(event.pointerId); onBefore(true); }}
          onPointerUp={() => onBefore(false)}
          onPointerCancel={() => onBefore(false)}
          onLostPointerCapture={() => onBefore(false)}
          onKeyDown={holdKeys(true)}
          onKeyUp={holdKeys(false)}
          onBlur={() => onBefore(false)}
          onContextMenu={(event) => event.preventDefault()}
        >
          <Icon name="eye" /><span>{T.holdBefore}</span>
        </button>
        <span className="v3-muted v3-small">{T.holdKey}</span>
        <label className="v3-check">
          <input type="checkbox" checked={showMask} disabled={!edit.maskUrl} onChange={(event) => onShowMask(event.currentTarget.checked)} />
          <Icon name="mask" /><span>{T.showMask}</span> <kbd>M</kbd>
        </label>
      </div>

      {settled && (edit.fromSensor
        ? <p className="v3-badge"><Icon name="sensor" /><span>{T.fromSensor}</span>{edit.pixels && <span className="v3-muted"> · {say('pixels', { width: edit.pixels.width, height: edit.pixels.height })}</span>}</p>
        : photo.kind === 'raw' && <p className="v3-note"><Icon name="warning" /><span>{T.msgEditingPreviewNotRaw}</span></p>)}
      {!working && message && edit.status !== 'ready' && <p className="v3-note" role="note"><span>{message}</span></p>}
    </div>
  );
}
