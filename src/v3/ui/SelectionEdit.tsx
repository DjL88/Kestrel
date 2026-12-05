/**
 * The selection bar's Stars, Copy edit and Paste edit: each one labelled, so the photo menu is not their only home.
 * Stars act on every ticked photo (the one star they all share, pressed again, removes it); Copy edit takes the edit of
 * the photo shown beside the grid; Paste edit puts the copied edit on the ticked photos. When one cannot act, it is greyed
 * and the reason is written beside it, never just missing.
 */
import { useId, useState } from 'react';
import type { V3Photo } from '../contract';
import { commonValue, starsFor } from './ChooseMenu';
import { copiedEdit, setCopiedEdit } from './editClipboard';
import { Icon } from './Icons';
import { T, say } from './text';

export function SelectionEdit({ ids, byId, shown, onRate, onCopy, onPaste }: {
  ids: readonly string[];
  byId: ReadonlyMap<string, V3Photo>;
  /** The photo shown beside the grid: its edit is the one copied. */
  shown: V3Photo | null;
  onRate: (stars: number) => void;
  onCopy: (id: string) => void;
  onPaste: (from: string) => void;
}) {
  const reasonId = useId();
  // The clipboard is a plain variable; this makes the bar draw again once something is copied.
  const [, redraw] = useState(0);
  const common = commonValue(ids.map((id) => Math.max(0, Math.min(5, Math.round(byId.get(id)?.rating || 0)))));
  const from = copiedEdit();
  const fromPhoto = from ? byId.get(from) : undefined;
  const canCopy = Boolean(shown?.edit.recipe);
  const canPaste = Boolean(from);
  const copyReason = canCopy ? null : T.selNoEditToCopy;
  const pasteReason = canPaste ? null : T.toolsPasteNone;
  return (
    <>
      <span className="v3-selection-stars" role="group" aria-label={T.chStarsHeading} data-testid="v3-selection-stars">
        <span className="v3-selection-label" aria-hidden="true">{T.chStarsHeading}</span>
        {[1, 2, 3, 4, 5].map((n) => {
          const removes = common === n;
          const label = removes ? T.clearStars : say('rateStars', { count: n });
          return (
            <button key={n} type="button" className="v3-button v3-selection-star" aria-pressed={common === n} aria-label={label} title={label}
              data-testid={`v3-selection-star-${n}`} onClick={() => onRate(starsFor(n, common ?? -1))}>
              <Icon name={common !== undefined && n <= common ? 'starFilled' : 'star'} size={16} /><span aria-hidden="true">{n}</span>
            </button>
          );
        })}
      </span>
      <button type="button" className="v3-button" disabled={!canCopy} aria-describedby={copyReason ? `${reasonId}-copy` : undefined}
        title={T.cmTipCopyEdit} data-testid="v3-selection-copy"
        onClick={() => { if (shown) { setCopiedEdit(shown.id); onCopy(shown.id); redraw((now) => now + 1); } }}>
        <Icon name="copy" size={16} /><span>{T.ctxCopyEdit}</span>
      </button>
      {copyReason && <span className="v3-muted v3-selection-reason" id={`${reasonId}-copy`} data-testid="v3-selection-copy-reason">{copyReason}</span>}
      <button type="button" className="v3-button" disabled={!canPaste} aria-describedby={pasteReason ? `${reasonId}-paste` : undefined}
        title={fromPhoto ? say('cmTipPasteTo', { name: fromPhoto.name }) : T.cmTipNothingCopied} data-testid="v3-selection-paste" onClick={() => { if (from) onPaste(from); }}>
        <Icon name="copy" size={16} /><span>{T.ctxPasteEdit}</span>
      </button>
      {pasteReason && <span className="v3-muted v3-selection-reason" id={`${reasonId}-paste`} data-testid="v3-selection-paste-reason">{pasteReason}</span>}
    </>
  );
}
