/**
 * The current pick, large: the edited picture, and the subject mask on top when asked. Press and hold the photo (or
 * the Hold button, or the \ key) for before; swipe for the next pick; pinch, double-tap or + and - to zoom.
 * Nothing but the picture (and the mask the person asked for) sits on the photo: whether it shows Before or After,
 * the zoom level and what the edit is doing are all said in words beside it. Says plainly whether the picture came
 * from the RAW sensor data.
 */
import { useState, type KeyboardEvent } from 'react';
import type { V3Photo } from '../contract';
import { isWorking } from './editStatus';
import { Icon } from './Icons';
import { PictureFrame, ZoomControls, type Zoom } from './PictureFrame';
import { T, known, say } from './text';

export function EditPicture({ photo, before, onBefore, showMask, onShowMask, zoom, onZoom, onSwipe }: {
  photo: V3Photo;
  before: boolean;
  onBefore: (on: boolean) => void;
  showMask: boolean;
  onShowMask: (on: boolean) => void;
  zoom: Zoom;
  onZoom: (next: Zoom) => void;
  onSwipe: (direction: 'next' | 'previous') => void;
}) {
  const { edit } = photo;
  const [aspect, setAspect] = useState<number | undefined>(undefined);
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
      <PictureFrame zoom={zoom} onZoom={onZoom} onSwipe={onSwipe} onHold={after ? onBefore : undefined}
        className="v3-picture-frame" busy={working} aspect={aspect}>
        {picture
          ? <img src={picture} alt={photo.name} draggable={false} data-testid="v3-edit-image"
            onLoad={(event) => { const { naturalWidth: w, naturalHeight: h } = event.currentTarget; if (w > 0 && h > 0) setAspect(w / h); }} />
          : <span className="v3-muted">{T.noPreview}</span>}
        {showMask && !before && edit.maskUrl && <img className="v3-mask" src={edit.maskUrl} alt="" draggable={false} />}
      </PictureFrame>

      <div className="v3-picture-status" aria-live="polite">
        {after && (
          <span className={`v3-view-label${before ? ' is-before' : ''}`} data-testid="v3-view-label">
            <Icon name={before ? 'eye' : 'tick'} /><span>{before ? T.before : T.after}</span>
          </span>
        )}
        {working && <span className="v3-working"><Icon name="waiting" /><span>{message}</span></span>}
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
          <Icon name="eye" /><span>{T.holdBefore}</span><kbd>\</kbd>
        </button>
        <label className="v3-check">
          <input type="checkbox" checked={showMask} disabled={!edit.maskUrl} onChange={(event) => onShowMask(event.currentTarget.checked)} />
          <Icon name="mask" /><span>{T.showMask}</span> <kbd>M</kbd>
        </label>
        <ZoomControls zoom={zoom} onZoom={onZoom} label={say('zoomLevel', { value: Math.round(zoom.scale * 100) })}
          zoomInLabel={T.zoomIn} zoomOutLabel={T.zoomOut} fitLabel={T.zoomFit} keys={{ in: '+', out: '-', fit: '0' }} />
      </div>
      <p className="v3-hint v3-touch-only">{T.gestureHintEdit}</p>

      {settled && (edit.fromSensor
        ? <p className="v3-badge"><Icon name="sensor" /><span>{T.fromSensor}</span>{edit.pixels && <span className="v3-muted"> · {say('pixels', { width: edit.pixels.width, height: edit.pixels.height })}</span>}</p>
        : photo.kind === 'raw' && <p className="v3-note"><Icon name="warning" /><span>{T.msgEditingPreviewNotRaw}</span></p>)}
      {!working && message && edit.status !== 'ready' && <p className="v3-note" role="note"><span>{message}</span></p>}
    </div>
  );
}
