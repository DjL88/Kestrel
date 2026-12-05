/**
 * Edit's Tools tab: "This photo" (Decide, Copy edit, Paste edit, Reset to original), look and colour, inspection/repair and
 * history/reuse. Each tool opens in the same panel with "‹ Tools" (and Esc) to go back one level, focus returning to its row.
 * The tab always opens on the list (owner, 4 Dec: a remembered open tool made the tab look different each visit).
 */
import { useEffect, useRef, useState } from 'react';
import type { EditTabSlotProps } from './editTabSlots';
import { Decide } from './Decide';
import { copiedEdit, setCopiedEdit } from './editClipboard';
import { Section } from './Section';
import { useSay } from './shellContext';
import { T, type TextKey } from './text';
import { HistoryTool } from './tools/HistoryTool';
import { P6B_TOOLS, changedTools, type P6bToolId } from './tools/p6bTools';
import { ToolFrame } from './tools/toolKit';
import './studio.css';
import './tools/tools.css';

type MoreToolId = P6bToolId | 'history';
interface Row { id: MoreToolId; label: string; tip: string }

const GROUPS: readonly { id: string; label: TextKey }[] = [
  { id: 'look-colour', label: 'moreLookColour' },
  { id: 'check-repair', label: 'moreCheckRepair' },
  { id: 'history-reuse', label: 'moreHistoryReuse' },
];
const GROUP_OF: Record<MoreToolId, string> = {
  styles: 'look-colour', curve: 'look-colour', mixer: 'look-colour', grade: 'look-colour', effects: 'look-colour',
  heal: 'check-repair', detail: 'check-repair', history: 'history-reuse', copy: 'history-reuse',
};

function rows(): Row[] {
  return [
    { id: 'history', label: T.moreHistory, tip: T.histHint },
    ...P6B_TOOLS.map((tool) => ({ id: tool.id, label: T[tool.label], tip: tool.id === 'effects' ? `${T.maskWholePhoto} · ${T[tool.tip]}` : T[tool.tip] })),
  ];
}

export function MoreTab(props: EditTabSlotProps) {
  const [tool, setToolState] = useState<MoreToolId | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const returnTo = useRef<MoreToolId | null>(null);
  const setTool = setToolState;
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
  const options = rows();
  return (
    <div className="v3-more-root">
    <ThisPhoto {...props} />
    <nav className="v3-more-tools" aria-label={T.toolsListTitle} data-testid="v3-more-tools">
      <h3 className="v3-tool-title">{T.toolsListTitle}</h3>
      <div ref={listRef} className="v3-more-groups" data-testid="v3-more">
        {GROUPS.map((group) => (
          <section key={group.id} className="v3-more-group" aria-labelledby={`v3-more-${group.id}-heading`} data-testid={`v3-more-group-${group.id}`}>
            <h4 className="v3-small-heading" id={`v3-more-${group.id}-heading`}>{T[group.label]}</h4>
            <ul>
              {options.filter((row) => GROUP_OF[row.id] === group.id).map((row) => (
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
          </section>
        ))}
      </div>
    </nav>
    </div>
  );
}

/** The person's own decision and edit commands for this photo: the one visible home of Copy edit, Paste edit and Reset to original. */
function ThisPhoto({ engine, photo, id }: EditTabSlotProps) {
  const tell = useSay();
  const [asking, setAsking] = useState(false);
  const [, bump] = useState(0);
  const ready = photo.edit.status === 'ready' || photo.edit.status === 'left-as-shot';
  const from = copiedEdit();
  const canPaste = !!from && from !== id;
  const copy = () => { setCopiedEdit(id); tell('info', T.msgEditCopied); bump((n) => n + 1); };
  const paste = () => { if (from && from !== id && engine.copyEditTo(from, [id]) > 0) tell('info', T.msgEditPasted); };
  const reset = () => { setAsking(false); engine.resetEdit(id); tell('info', T.toolsResetDone); };
  return (
    <Section title={T.toolsThisPhoto} hint={T.toolsThisPhotoHint} testId="v3-tools-this-photo">
      <Decide engine={engine} photo={photo} />
      <div className="v3-more-this-photo-actions" role="group" aria-label={T.toolsThisPhoto}>
        <button type="button" className="v3-button" onClick={copy} data-testid="v3-tools-copy-edit" aria-keyshortcuts="Control+Shift+C Meta+Shift+C">{T.ctxCopyEdit}</button>
        <button type="button" className="v3-button" onClick={paste} aria-disabled={!canPaste} data-testid="v3-tools-paste-edit"
          aria-keyshortcuts="Control+Shift+V Meta+Shift+V" onClickCapture={(event) => { if (!canPaste) { event.preventDefault(); event.stopPropagation(); } }}>{T.ctxPasteEdit}</button>
        <button type="button" className="v3-button" onClick={() => setAsking(true)} aria-disabled={!ready} data-testid="v3-tools-reset"
          onClickCapture={(event) => { if (!ready) { event.preventDefault(); event.stopPropagation(); } }}>{T.toolsResetOriginal}</button>
      </div>
      {!canPaste && <p className="v3-muted v3-small" data-testid="v3-tools-paste-reason">{T.toolsPasteNone}</p>}
      {!ready && <p className="v3-muted v3-small">{T.toolsResetNotYet}</p>}
      {asking && (
        <div className="v3-more-reset-ask" role="alertdialog" aria-label={T.toolsResetOriginal} data-testid="v3-tools-reset-ask">
          <p>{T.toolsResetAsk}</p>
          <div className="v3-panel-actions">
            <button type="button" className="v3-button v3-primary" onClick={reset} data-testid="v3-tools-reset-yes" autoFocus>{T.toolsResetYes}</button>
            <button type="button" className="v3-button" onClick={() => setAsking(false)}>{T.toolsResetCancel}</button>
          </div>
        </div>
      )}
    </Section>
  );
}
