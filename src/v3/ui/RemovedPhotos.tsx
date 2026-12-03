import { useId, useRef } from 'react';
import type { RemovedProjectPhoto } from '../contract';
import { Sheet } from './Sheet';
import { T } from './text';

export function RemovedPhotos({ name, rows, onClose, onRestore }: {
  name: string;
  rows: readonly RemovedProjectPhoto[];
  onClose: () => void;
  onRestore: (keys: readonly string[]) => boolean;
}) {
  const intro = useId();
  const all = useRef<HTMLButtonElement>(null);
  const restore = (keys: readonly string[]) => {
    // The clicked row is about to go away. Keep focus in the dialog, or let it return to the opener on close.
    if (onRestore(keys) && keys.length < rows.length) all.current?.focus();
  };
  return (
    <Sheet open title={T.removedPhotosTitle} onClose={onClose} testId="v3-removed-photos">
      <p><strong>{name}</strong></p>
      <p id={intro} className="v3-muted">{T.removedPhotosIntro}</p>
      {rows.length > 0 && <button ref={all} type="button" className="v3-button" onClick={() => restore(rows.map((row) => row.key))}>{T.removedPhotosRestoreAll}</button>}
      <ul aria-describedby={intro}>
        {rows.map((row, index) => (
          <li className="v3-row" key={row.key}>
            <span id={`${intro}-${index}`} style={{ overflowWrap: 'anywhere', flex: 1 }}>{row.name}</span>
            <button type="button" className="v3-button" aria-describedby={`${intro}-${index}`} onClick={() => restore([row.key])}>{T.removedPhotosRestore}</button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
