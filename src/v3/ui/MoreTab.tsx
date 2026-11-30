/**
 * Edit's More tab: one fixed list of tools (Tone curve, Colour mixer, Spot heal, Detail at 100%, History, Copy to
 * similar), each opening in the same panel with "‹ More" (and Esc) to go back one level, focus returning to its row.
 * The tool that is open survives the panel remounting (docking, phone sheet height), so the list never jumps.
 */
import { useEffect, useRef, useState } from 'react';
import type { EditTabSlotProps } from './editTabSlots';
import { T } from './text';
import { HistoryTool } from './tools/HistoryTool';
import { P6B_TOOLS, changedTools, type P6bToolId } from './tools/p6bTools';
import { ToolFrame } from './tools/toolKit';
import './studio.css';
import './tools/tools.css';

type MoreToolId = P6bToolId | 'history';
interface Row { id: MoreToolId; label: string; tip: string }

function rows(): Row[] {
  const out: Row[] = P6B_TOOLS.map((tool) => ({ id: tool.id, label: T[tool.label], tip: T[tool.tip] }));
  out.splice(out.findIndex((row) => row.id === 'copy'), 0, { id: 'history', label: T.moreHistory, tip: T.histHint });
  return out;
}

let openTool: MoreToolId | null = null;

export function MoreTab(props: EditTabSlotProps) {
  const [tool, setToolState] = useState<MoreToolId | null>(openTool);
  const listRef = useRef<HTMLUListElement>(null);
  const returnTo = useRef<MoreToolId | null>(null);
  const setTool = (next: MoreToolId | null) => { openTool = next; setToolState(next); };
  const back = () => { returnTo.current = tool; setTool(null); };
  useEffect(() => {
    if (tool || !returnTo.current) return;
    listRef.current?.querySelector<HTMLButtonElement>(`[data-more-tool="${returnTo.current}"]`)?.focus();
    returnTo.current = null;
  }, [tool]);

  if (tool === 'history') {
    return (
      <ToolFrame title={T.moreHistory} tip="" onBack={back} testId="v3-more-tool">
        <HistoryTool engine={props.engine} photo={props.photo} />
      </ToolFrame>
    );
  }
  const entry = P6B_TOOLS.find((t) => t.id === tool);
  if (entry) {
    const { Component } = entry;
    return <Component {...props} onBack={back} />;
  }
  const changed = changedTools(props);
  return (
    <nav className="v3-more-tools" aria-label={T.toolsTitle} data-testid="v3-more-tools">
      <h3 className="v3-tool-title">{T.toolsTitle}</h3>
      <ul ref={listRef} data-testid="v3-more">
        {rows().map((row) => (
          <li key={row.id}>
            <button type="button" className="v3-more-tool" data-tool={row.id} data-more-tool={row.id} data-testid={`v3-more-${row.id}`}
              title={row.tip} onClick={() => setTool(row.id)}>
              <span className="v3-more-tool-words">
                <b>{row.label}</b>
                <span className="v3-muted">{row.tip}</span>
              </span>
              {row.id !== 'history' && changed.has(row.id) && <span className="v3-tab-changed"><span aria-hidden="true" className="v3-dot" /><span>{T.tabChanged}</span></span>}
              <span aria-hidden="true" className="v3-more-tool-go">›</span>
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
