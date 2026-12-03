import { useRef } from 'react';
import { say } from '../text';
import './formatBoard.css';

export interface BoardOffset { x: number; y: number }
export const ZERO_BOARD_OFFSET: BoardOffset = { x: 0, y: 0 };

interface GripProps {
  name: string;
  zoom: number;
  offset: BoardOffset;
  onFocus: () => void;
  onMove: (offset: BoardOffset) => void;
}

/** A board-only handle. The photo underneath still reframes; this never edits the saved crop. */
export function FormatBoardGrip({ name, zoom, offset, onFocus, onMove }: GripProps) {
  const drag = useRef<{ id: number; x: number; y: number; zoom: number; offset: BoardOffset } | null>(null);
  const label = say('shareMoveFormatCard', { name });
  return (
    <button type="button" className="v3-icon-button v3-format-grip" title={label} aria-label={label}
      aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Home" data-testid="v3-share-move-card"
      onFocus={onFocus}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return;
        event.stopPropagation();
        event.currentTarget.focus({ preventScroll: true });
        drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, offset, zoom };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        event.stopPropagation();
        const start = drag.current;
        if (start?.id !== event.pointerId) return;
        onMove({ x: start.offset.x + (event.clientX - start.x) / start.zoom, y: start.offset.y + (event.clientY - start.y) / start.zoom });
      }}
      onPointerUp={(event) => {
        event.stopPropagation();
        if (drag.current?.id === event.pointerId) drag.current = null;
      }}
      onPointerCancel={(event) => {
        event.stopPropagation();
        const start = drag.current;
        if (start?.id !== event.pointerId) return;
        drag.current = null;
        onMove(start.offset);
      }}
      onLostPointerCapture={(event) => {
        const start = drag.current;
        if (start?.id !== event.pointerId) return;
        drag.current = null;
        onMove(start.offset);
      }}
      onKeyDown={(event) => {
        if (event.ctrlKey || event.altKey || event.metaKey) return;
        const d = (event.shiftKey ? 40 : 10) / zoom;
        const next = event.key === 'ArrowLeft' ? { ...offset, x: offset.x - d }
          : event.key === 'ArrowRight' ? { ...offset, x: offset.x + d }
            : event.key === 'ArrowUp' ? { ...offset, y: offset.y - d }
              : event.key === 'ArrowDown' ? { ...offset, y: offset.y + d }
                : event.key === 'Home' ? ZERO_BOARD_OFFSET : null;
        if (next) { event.preventDefault(); event.stopPropagation(); onMove(next); }
      }}>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
        {[4, 8, 12].map((y) => <g key={y}><circle cx="5.5" cy={y} r="1.2" /><circle cx="10.5" cy={y} r="1.2" /></g>)}
      </svg>
    </button>
  );
}
