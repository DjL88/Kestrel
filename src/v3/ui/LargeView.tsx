/**
 * The selected photo large (Space opens and closes it, Escape closes it): over the grid on a computer, the whole screen
 * on a phone (tap a photo). A swipe up shows the next photo and down the previous one (the photo follows the finger and
 * springs, as in Edit: `PictureFrame`), or the ▲ ▼ buttons; sideways does nothing, and no swipe ever decides. The decisions sit in a fixed bar under the photo, in thumb
 * reach. Pinch or + and - zoom; while zoomed a drag moves round the photo and never changes photo. Nothing sits on the photo.
 */
import { useEffect, useRef, useState } from 'react';
import type { V3Engine, V3Photo } from '../contract';
import { cullPictureLoaded } from './cullPaint';
import { Decide } from './Decide';
import { Icon } from './Icons';
import { verdictLine } from './Loupe';
import { PictureFrame, ZoomControls, type Zoom } from './PictureFrame';
import { PixelDebug, containedSize, pixelAttrs, upscaleOf, type PixelSize, type PixelSource } from './PixelDebug';
import { T, say } from './text';
import { tierWord } from './Tile';
import { SubjectField } from './SubjectField';

export function LargeView({ engine, photo, index, total, zoom, onZoom, onClose, onPrevious, onNext, phone, onBurst, onEdit, moveOn, onMoveOn }: {
  engine: V3Engine;
  photo: V3Photo;
  index: number;
  total: number;
  zoom: Zoom;
  onZoom: (next: Zoom) => void;
  onClose: () => void;
  onPrevious: () => void;
  onNext: () => void;
  phone: boolean;
  /** Opens the burst's top three at 100% (shown only for a photo in a burst). */
  onBurst?: () => void;
  /** Open this photo in Edit (it joins the picks first if it is not one). */
  onEdit?: () => void;
  /** "After deciding, go to the next photo": shown beside the decisions on a phone (a computer has it in "This photo"). */
  moveOn?: boolean;
  onMoveOn?: (on: boolean) => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => { panel.current?.focus({ preventScroll: true }); }, []);
  const tier = tierWord(photo);
  // The camera's mid preview (or the picture at 2,048 px) once made; the grid thumbnail until then.
  const picture = photo.screenUrl ?? photo.thumbUrl;

  // Up and down swipes on the photo (touch and pen only, never while zoomed, never with two fingers; Settings › Gestures
  // › Swipe off leaves the ▲ ▼ buttons and the arrow keys): `PictureFrame` moves the photo with the finger.

  // The pixel readout: the large view shows the camera's mid preview once made, else the 512 px thumbnail, contained in
  // the img's box (object-fit: contain, so enlarged to fill it).
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [box, setBox] = useState<PixelSize | null>(null);
  const [natural, setNatural] = useState<PixelSize & { src: string } | null>(null);
  useEffect(() => {
    if (!image || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => setBox({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(image);
    return () => observer.disconnect();
  }, [image]);
  const shownPx = natural && natural.src === picture ? { width: natural.width, height: natural.height } : null;
  const shown = box ? containedSize(box, shownPx) : null;
  const upscale = shown ? upscaleOf(shown, shownPx, typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1, zoom.scale) : null;
  const source: PixelSource = !picture ? 'none' : photo.screenUrl ? 'screenPreview' : 'thumb512';

  const position = index >= 0 ? say('photoPosition', { index: index + 1, total }) : '';
  return (
    <div ref={panel} className={`v3-large${phone ? ' is-phone' : ''}`} role="region" aria-label={photo.name} tabIndex={-1} data-testid="v3-large">
      <div className="v3-large-bar">
        <button type="button" className="v3-button" onClick={onClose} aria-keyshortcuts="Escape">
          <Icon name="left" /><span>{phone ? T.back : T.closeLarge}</span><kbd>Esc</kbd>
        </button>
        <span className="v3-large-name">{photo.name}</span>
        {position && <span className="v3-large-position">{position}</span>}
      </div>
      <div className="v3-large-stage">
        {!phone && (
          <button type="button" className="v3-step-photo" onClick={onPrevious} aria-label={T.previousPhoto} title={T.chTipPrevious}
            disabled={index <= 0}><Icon name="left" size={26} /></button>
        )}
        <div className="v3-large-flick" data-testid="v3-large-flick" style={{ position: 'relative' }}>
          <PictureFrame zoom={zoom} onZoom={onZoom} className="v3-large-picture" swipeAxis="y"
            onSwipe={(direction) => (direction === 'next' ? onNext() : onPrevious())} canSwipe={{ next: index < total - 1, previous: index > 0 }}>
            {picture
              ? <img ref={setImage} src={picture} alt={photo.name} draggable={false} data-testid="v3-large-image" {...pixelAttrs(source, shownPx, upscale)}
                onLoad={(event) => {
                  const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
                  if (width > 0 && height > 0) setNatural({ src: picture, width, height });
                  cullPictureLoaded(photo.id, 'large', photo.screenUrl ? 'screen' : 'thumb', event.currentTarget);
                }} />
              : <span className="v3-muted">{T.noPreview}</span>}
          </PictureFrame>
          <PixelDebug source={source} size={shownPx} upscale={upscale} />
        </div>
        {!phone && (
          <button type="button" className="v3-step-photo" onClick={onNext} aria-label={T.nextPhoto} title={T.chTipNext}
            disabled={index >= total - 1}><Icon name="right" size={26} /></button>
        )}
      </div>
      <div className="v3-large-tools">
        <p className={`v3-verdict v3-tier v3-tier-${photo.tier ?? 'none'}`}><Icon name={tier.icon} /><span>{verdictLine(photo)}</span></p>
        <ZoomControls zoom={zoom} onZoom={onZoom} label={say('zoomLevel', { value: Math.round(zoom.scale * 100) })}
          zoomInLabel={T.zoomIn} zoomOutLabel={T.zoomOut} fitLabel={T.zoomFit} keys={{ in: '+', out: '-' }} />
        {onBurst && photo.groupSize > 1 && (
          <button type="button" className="v3-button" aria-keyshortcuts="B" title={T.bcTipOpen} onClick={onBurst} data-testid="v3-large-burst">
            <Icon name="burst" /><span>{T.chOpenBurst}</span>{!phone && <kbd>B</kbd>}
          </button>
        )}
        {onEdit && photo.stage !== 'unreadable' && (
          <button type="button" className="v3-button" aria-keyshortcuts="Enter" title={T.cmTipEdit} onClick={onEdit} data-testid="v3-large-edit">
            <Icon name="edit" /><span>{photo.picked ? T.cmEdit : T.cmEditAndPick}</span>{!phone && <kbd>Enter</kbd>}
          </button>
        )}
        {phone && photo.stage === 'measured' && <SubjectField engine={engine} photo={photo} compact />}
        {/* The Subject field arrives when the measuring ends. Its room is held until then, so it never pushes the zoom
            buttons (and the rest) up from under a finger that is already on one. */}
        {phone && photo.stage !== 'measured' && photo.stage !== 'unreadable' && <div className="v3-subject-slot" aria-hidden="true" />}
        {phone && <p className="v3-hint">{T.chSwipeHint}</p>}
      </div>
      <div className="v3-large-decide">
        {phone && (
          <div className="v3-updown" role="group" aria-label={T.chSwipeHint}>
            <button type="button" className="v3-button v3-updown-button" onClick={onPrevious} disabled={index <= 0} title={T.chTipPrevious}
              aria-label={T.previousPhoto}><span aria-hidden="true">▲</span></button>
            <button type="button" className="v3-button v3-updown-button" onClick={onNext} disabled={index >= total - 1} title={T.chTipNext}
              aria-label={T.nextPhoto}><span aria-hidden="true">▼</span></button>
          </div>
        )}
        <Decide engine={engine} photo={photo} compact showPick={!phone} />
        {phone && onMoveOn && (
          <label className="v3-check" title={T.chTipMoveOn}>
            <input type="checkbox" checked={Boolean(moveOn)} onChange={(event) => onMoveOn(event.currentTarget.checked)} data-testid="v3-move-on" />
            <span>{T.chMoveOn}</span>
          </label>
        )}
      </div>
    </div>
  );
}
