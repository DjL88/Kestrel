/**
 * The selected photo large (Space opens and closes it, Escape closes it). Over the grid on a computer, the whole screen
 * on a phone. Swipe or the arrow buttons for the next photo, pinch or + and - to zoom, and the person's decisions
 * underneath, so a phone can cull without going back to the grid. Nothing sits on top of the photo.
 */
import { useEffect, useRef } from 'react';
import type { V3Engine, V3Photo } from '../contract';
import { Decide } from './Decide';
import { Icon } from './Icons';
import { PictureFrame, ZoomControls, type Zoom } from './PictureFrame';
import { T, say } from './text';
import { tierWord } from './Tile';

export function LargeView({ engine, photo, index, total, zoom, onZoom, onClose, onPrevious, onNext }: {
  engine: V3Engine;
  photo: V3Photo;
  index: number;
  total: number;
  zoom: Zoom;
  onZoom: (next: Zoom) => void;
  onClose: () => void;
  onPrevious: () => void;
  onNext: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => { panel.current?.focus({ preventScroll: true }); }, []);
  const tier = tierWord(photo);
  return (
    <div ref={panel} className="v3-large" role="region" aria-label={photo.name} tabIndex={-1} data-testid="v3-large">
      <div className="v3-large-bar">
        <button type="button" className="v3-button" onClick={onClose}><Icon name="left" /><span>{T.closeLarge}</span><kbd>Esc</kbd></button>
        <span className="v3-large-name">{photo.name}</span>
        {index >= 0 && <span className="v3-large-position">{say('photoPosition', { index: index + 1, total })}</span>}
        <span className={`v3-tier v3-tier-${photo.tier ?? 'none'}`}><Icon name={tier.icon} /><span>{tier.word}</span></span>
      </div>
      <div className="v3-large-stage">
        <button type="button" className="v3-step-photo" onClick={onPrevious} aria-label={T.previousPhoto} title={T.previousPhoto}
          disabled={index <= 0}><Icon name="left" size={26} /></button>
        <PictureFrame zoom={zoom} onZoom={onZoom} className="v3-large-picture"
          onSwipe={(direction) => (direction === 'next' ? onNext() : onPrevious())}>
          {photo.thumbUrl ? <img src={photo.thumbUrl} alt={photo.name} draggable={false} /> : <span className="v3-muted">{T.noPreview}</span>}
        </PictureFrame>
        <button type="button" className="v3-step-photo" onClick={onNext} aria-label={T.nextPhoto} title={T.nextPhoto}
          disabled={index >= total - 1}><Icon name="right" size={26} /></button>
      </div>
      <div className="v3-large-tools">
        <ZoomControls zoom={zoom} onZoom={onZoom} label={say('zoomLevel', { value: Math.round(zoom.scale * 100) })}
          zoomInLabel={T.zoomIn} zoomOutLabel={T.zoomOut} fitLabel={T.zoomFit} keys={{ in: '+', out: '-' }} />
        <p className="v3-hint v3-touch-only">{T.gestureHintChoose}</p>
      </div>
      <Decide engine={engine} photo={photo} compact />
    </div>
  );
}
