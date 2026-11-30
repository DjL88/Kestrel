/**
 * Edit's More tab: a fixed list of tools, each opening in the same panel with "‹ More" (and Esc) to go back one level.
 * P6a brings History. The tone curve, colour mixer, spot heal and Copy to similar are package P6b's and are listed,
 * switched off, until it lands, so the list never moves.
 */
import { useState, type KeyboardEvent } from 'react';
import type { EditTabSlotProps } from './editTabSlots';
import { T, type TextKey } from './text';
import { HistoryTool } from './tools/HistoryTool';
import './studio.css';

type MoreToolId = 'history' | 'curve' | 'mixer' | 'heal' | 'copy';
const MORE_TOOLS: readonly { id: MoreToolId; word: TextKey; ready: boolean }[] = [
  { id: 'curve', word: 'moreCurve', ready: false },
  { id: 'mixer', word: 'moreMixer', ready: false },
  { id: 'heal', word: 'moreHeal', ready: false },
  { id: 'history', word: 'moreHistory', ready: true },
  { id: 'copy', word: 'moreCopy', ready: false },
];

let openTool: MoreToolId | null = null;

export function MoreTab(props: EditTabSlotProps) {
  const [tool, setToolState] = useState<MoreToolId | null>(openTool);
  const setTool = (next: MoreToolId | null) => { openTool = next; setToolState(next); };
  const back = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape' || !tool) return;
    event.preventDefault();
    event.stopPropagation();
    setTool(null);
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`[data-more-tool="${tool}"]`)?.focus());
  };
  if (tool) {
    const word = MORE_TOOLS.find((t) => t.id === tool)?.word ?? 'moreHistory';
    return (
      <div className="v3-more" data-testid="v3-more-tool" data-tool={tool} onKeyDown={back}>
        <div className="v3-more-head">
          <button type="button" className="v3-button v3-quiet" onClick={() => setTool(null)} aria-keyshortcuts="Escape" data-testid="v3-more-back">‹ {T.moreBack}</button>
          <h3 className="v3-small-heading">{T[word]}</h3>
        </div>
        {tool === 'history' && <HistoryTool engine={props.engine} photo={props.photo} />}
      </div>
    );
  }
  return (
    <ul className="v3-more-list" data-testid="v3-more">
      {MORE_TOOLS.map(({ id, word, ready }) => (
        <li key={id}>
          <button type="button" className="v3-more-item" disabled={!ready} onClick={() => setTool(id)} data-more-tool={id} data-testid={`v3-more-${id}`}>
            <span>{T[word]}</span>
            <span aria-hidden="true">{ready ? '›' : ''}</span>
            {!ready && <span className="v3-muted v3-more-later">{T.moreComing}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}
