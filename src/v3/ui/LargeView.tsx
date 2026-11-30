/**
 * The selected photo large (Space opens and closes it, Escape closes it): over the grid on a computer, the whole screen
 * on a phone (tap a photo). On a phone a quick flick up shows the next photo and down the previous one, or the ▲ ▼
 * buttons; sideways does nothing, and no swipe ever decides. The decisions sit in a fixed bar under the photo, in thumb
 * reach. Pinch or + and - zoom; while zoomed a drag moves round the photo and never changes photo. Nothing sits on the photo.
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { V3Engine, V3Photo } from '../contract';
import { classifyUpDown } from './chooseLayout';
import { Decide } from './Decide';
import { Icon } from './Icons';
import { verdictLine } from './Loupe';
import { fitRatio, fittedSize } from './canvasView';
import { PictureFrame, ZoomControls, type Zoom } from './PictureFrame';
import { PixelDebug, pixelAttrs, upscaleOf, type PixelSize } from './PixelDebug';
import { T, say } from './text';
import { tierWord } from './Tile';

export function LargeView({ engine, photo, index, total, zoom, onZoom, onClose, onPrevious, onNext, phone, onBurst }: {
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
}) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => { panel.current?.focus({ preventScroll: true }); }, []);
  const tier = tierWord(photo);

  // Up and down flicks on the photo (touch and pen only, never while zoomed, never with two fingers).
  const flick = useRef<{ x: number; y: number; t: number; pointers: number; many: boolean } | null>(null);
  const down = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse') return;
    if (flick.current) { flick.current.pointers += 1; flick.current.many = true; return; }
    flick.current = { x: event.clientX, y: event.clientY, t: event.timeStamp, pointers: 1, many: false };
  };
  const up = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = flick.current;
    if (!start) return;
    start.pointers -= 1;
    if (start.pointers > 0) return;
    flick.current = null;
    if (start.many || zoom.scale > 1.01) return;
    const swipe = classifyUpDown(event.clientX - start.x, event.clientY - start.y, event.timeStamp - start.t);
    if (swipe === 'next' && index < total - 1) onNext();
    if (swipe === 'previous' && index > 0) onPrevious();
  };
  const cancel = () => { flick.current = null; };

  // The pixel readout: the large view always shows the 512 px thumbnail, contained in the img's box.
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [box, setBox] = useState<PixelSize | null>(null);
  const [natural, setNatural] = useState<PixelSize & { src: string } | null>(null);
  useEffect(() => {
    if (!image || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => setBox({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(image);
    return () => observer.disconnect();
  }, [image]);
  const thumbPx = natural && natural.src === photo.thumbUrl ? { width: natural.width, height: natural.height } : null;
  const shown = thumbPx && box ? fittedSize(thumbPx, fitRatio(box, thumbPx)) : null;
  const upscale = shown ? upscaleOf(shown, thumbPx, typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1, zoom.scale) : null;
  const source = photo.thumbUrl ? 'thumb512' : 'none';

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
        <div className="v3-large-flick" onPointerDown={down} onPointerUp={up} onPointerCancel={cancel} data-testid="v3-large-flick" style={{ position: 'relative' }}>
          <PictureFrame zoom={zoom} onZoom={onZoom} className="v3-large-picture">
            {photo.thumbUrl
              ? <img ref={setImage} src={photo.thumbUrl} alt={photo.name} draggable={false} {...pixelAttrs(source, thumbPx, upscale)}
                onLoad={(event) => {
                  const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
                  if (width > 0 && height > 0 && photo.thumbUrl) setNatural({ src: photo.thumbUrl, width, height });
                }} />
              : <span className="v3-muted">{T.noPreview}</span>}
          </PictureFrame>
          <PixelDebug source={source} size={thumbPx} upscale={upscale} />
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
      </div>
    </div>
  );
}
