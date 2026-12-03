/**
 * Detail at 100%: the entry from More. It asks the canvas for 100% round the subject (the same action as the D key), where
 * the picture is made of exact tiles from the full develop (engine.detailTiles, P1 and P5), never an enlarged screen copy.
 * The first look develops the full size once, with its progress said here in words.
 *
 * Local adapter: the tab slot props have no zoom call, so this sends Edit's own D key (photoKeys.ts 'zoomSubject').
 * The integrator can swap it for a direct prop without changing what the person sees.
 */
import type { EditTabSlotProps } from '../editTabSlots';
import { useSnapshot } from '../useEngine';
import { T } from '../text';
import { detailWords } from '../editStatus';
import { LensFringeControls } from './LensFringeControls';
import { ToolFrame } from './toolKit';

export function showSubjectAt100(): void {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', code: 'KeyD', bubbles: true }));
}

export function DetailTool(props: EditTabSlotProps & { onBack: () => void }) {
  const { engine, id, photo, onBack } = props;
  const snapshot = useSnapshot(engine);
  const ready = photo.edit.status === 'ready' || photo.edit.status === 'left-as-shot';
  const progress = snapshot.detailProgress && snapshot.detailProgress.id === id ? snapshot.detailProgress : null;
  // Words, not a percentage that sits at 0 for minutes: what it waits for, how long it has run, or that it failed.
  const said = detailWords(progress, typeof performance !== 'undefined' ? performance.now() : Date.now());
  return (
    <ToolFrame title={T.toolDetail} tip={T.toolDetailTip} onBack={onBack} testId="v3-tool-detail">
      <div className="v3-tool-row">
        <button type="button" className="v3-button" disabled={!ready} onClick={showSubjectAt100} data-testid="v3-detail-show">{T.detailShow}</button>
      </div>
      <p className="v3-muted v3-tool-hint">{ready ? T.detailWhat : T.detailNotReady}</p>
      {ready && <p className="v3-muted v3-tool-hint">{T.detailFirst}</p>}
      {said && <p className="v3-tool-note" role="status" data-testid="v3-detail-busy">{said.word}</p>}
      {ready && <LensFringeControls key={id} {...props} />}
    </ToolFrame>
  );
}
