/**
 * One photo in the Choose grid: the preview, then UNDER it (never on it) a caption row: the measured tier as an icon and
 * a word, the person's stars, the decision (Kept / Set aside), Pick, the burst size, "Your choice" with the camera's own
 * rating, "Camera preview" for a RAW (the picture shown is the camera's, not a develop), and for a pick or a best photo
 * what the background pipeline has ready (Finding subject / Developing / Ready to edit), and "No subject found" when the
 * models found nothing here but found the subject elsewhere in the scene (kept for a look, never set aside). Nothing is shown by colour
 * alone. In Select mode a tick box shape and the word Selected show the choice. Memoised: a 5,000-photo grid only
 * re-renders tiles whose photo changed.
 */
import { memo, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import type { V3Photo } from '../contract';
import { cameraStars } from './filters';
import { isSubjectKind, type SubjectKind } from '../../core/subjectKinds';
import { shownSubjectName, subjectNameOf } from './subjectNames';
import { copyNumberOf } from './canvasTools';
import { captureFileLabel } from '../../core/capturePairs';
import { Icon, type IconName } from './Icons';
import { T, say } from './text';
import { readinessBadge } from './editStatus';
import { hasSpeciesGuess, kindWord, useSpeciesNames } from './subjectWords';
import type { SpeciesNameIndex } from '../../core/speciesNames';
import { speciesNameIndex } from '../../providers/speciesNames';

export const tileDomId = (id: string) => `v3-tile-${id.replace(/[^A-Za-z0-9_-]/g, '_')}`;

/** Press this long on a tile (touch) to start selecting several photos, ms. */
export const LONG_PRESS_MS = 500;

export function tierWord(photo: Pick<V3Photo, 'tier' | 'stage'>): { icon: IconName; word: string } {
  if (photo.stage === 'unreadable') return { icon: 'warning', word: T.unreadable };
  switch (photo.tier) {
    case 'best': return { icon: 'best', word: T.chTierBest };
    case 'good': return { icon: 'good', word: T.chTierGood };
    case 'review': return { icon: 'review', word: T.chTierLook };
    default: return { icon: 'waiting', word: T.chTierWaiting };
  }
}

/**
 * What the photo shows, for its label: the subject name as a plain name (the person's as typed; a species suggestion in
 * the reader's language, V2's translated names), else the kind; null when nothing is known. Always just the name
 * (owner, 1 Dec 2026): how sure it is is said apart from it (subjectUnsure), never written into the name.
 */
export function subjectLine(photo: Pick<V3Photo, 'found' | 'subjectName'>, names: SpeciesNameIndex | undefined = speciesNameIndex()): string | null {
  const name = shownSubjectName(subjectNameOf(photo), names);
  if (name) return name.name;
  const kind = isSubjectKind(photo.found?.kind) ? photo.found!.kind as SubjectKind : null;
  return kind ? kindWord(kind) : null;
}

/**
 * The name a tile shows in words, or null when no name is known (never the bare kind, so a shoot of birds is not "Birds" on
 * every tile). A person's own name is plain. A model's name is a suggestion even at a high share (owner's rule: a guessed
 * species is shown as a suggestion to confirm, never as fact): marked "?" (said as "Suggested"), and "Not sure" below the
 * sure share. The title carries the whole name, since the tile cuts a long one short.
 */
export function tileSubject(photo: Pick<V3Photo, 'found' | 'subjectName'>, names: SpeciesNameIndex | undefined = speciesNameIndex()):
  { name: string; mark: 'suggested' | 'not-sure' | null; title: string } | null {
  const name = shownSubjectName(subjectNameOf(photo), names);
  if (!name) return null;
  if (name.source !== 'model') return { name: name.name, mark: null, title: name.name };
  return name.sure
    ? { name: name.name, mark: 'suggested', title: `${name.name}: ${T.tipSpeciesSure}` }
    : { name: name.name, mark: 'not-sure', title: `${name.name}: ${T.tipSpeciesMayBe}` };
}

/** The name shown is a model's suggestion below the sure share (core/subjectKinds.ts SPECIES_SURE_SHARE): mark it "Not sure". A person's name is always sure; unknown stays unknown. */
export function subjectUnsure(photo: Pick<V3Photo, 'found' | 'subjectName'>): boolean {
  const name = subjectNameOf(photo);
  return !!name && !name.sure;
}

/**
 * Everything a screen reader hears for a tile, in one line. The words shown on the tile come first, in the order they
 * are shown (so the name contains what a speech-input user reads off the screen: WCAG 2.5.3, axe
 * label-content-name-mismatch), then what the tile shows only as shapes or not at all: the burst in words, the stars,
 * the camera's rating, the subject and "Selected".
 */
export function tileLabel(photo: V3Photo, selected = false, compact = false, burstOpen = false): string {
  const parts: string[] = [photo.name];
  const file = captureFileLabel(photo.kind, Boolean(photo.pairedWith));
  if (file) parts.push(file);
  if (!photo.thumbUrl) parts.push(photo.stage === 'unreadable' ? T.unreadable : T.noPreview);
  // A folded burst shows "×4" after the tier; a burst opened in place shows this frame's rank ("Best", "2 of 4").
  const burstShown = photo.groupSize <= 1 ? null : !burstOpen ? say('chBurstCount', { count: photo.groupSize })
    : photo.groupRank === 0 ? T.bxBest : say('bxRank', { rank: photo.groupRank + 1, count: photo.groupSize });
  parts.push(burstShown ? `${tierWord(photo).word} ${burstShown}` : tierWord(photo).word);
  if (photo.noSubject) parts.push(T.chNoSubject);
  if (photo.decision === 'keep') parts.push(T.chKept);
  if (photo.decision === 'reject') parts.push(T.chSetAside);
  if (photo.picked) parts.push(T.chPick);
  const copy = copyNumberOf(photo);
  if (copy) parts.push(say('copyLabel', { n: copy }));
  const camera = cameraStars(photo);
  const ready = readinessBadge(photo);
  if (ready) parts.push(ready.word);
  if (!compact && photo.kind === 'raw') parts.push(T.chCameraPreview);
  // Not shown in words on the tile:
  if (photo.groupSize > 1) parts.push(say('burstOf', { count: photo.groupSize }));
  if (photo.rating > 0) parts.push(say('starsOf', { count: photo.rating }));
  else if (camera > 0) parts.push(say('chRatedInCamera', { count: camera }));
  else parts.push(T.noStars);
  if (compact && photo.kind === 'raw') parts.push(T.chCameraPreview);
  const what = subjectLine(photo);
  if (what) parts.push(what);
  if (subjectUnsure(photo)) parts.push(T.foundNotSure);
  else if (tileSubject(photo)?.mark === 'suggested') parts.push(T.foundSuggested);
  if (selected) parts.push(T.chSelectedMark);
  return parts.join(', ');
}

export const Tile = memo(function Tile({ photo, top, left, width, height, selected, checked = false, selecting = false, compact = false, onSelect, onOpen, onMenu, burstOpen = false, onExpand, nameLine = false }: {
  photo: V3Photo;
  top: number;
  left: number;
  width: number;
  height: number;
  /** The photo shown in the panel. */
  selected: boolean;
  /** Ticked in Select mode. */
  checked?: boolean;
  selecting?: boolean;
  /** Phone: a two-line caption. */
  compact?: boolean;
  onSelect: (id: string, how: { range: boolean; toggle: boolean }) => void;
  onOpen: (id: string) => void;
  /** Right-click, or a long press on touch: the photo's menu (Edit first) at that point. */
  onMenu?: (id: string, at: { x: number; y: number }) => void;
  /** This frame's burst is shown in place: the tile says its rank ("Best" or "2 of 6") instead of "×6". */
  burstOpen?: boolean;
  /** Pressing "×6" on a folded burst shows every frame in place. */
  onExpand?: (id: string) => void;
  /** The grid has a third caption line (some shown photo is named): the name sits there, with "Camera preview" at its right. */
  nameLine?: boolean;
}) {
  const tier = tierWord(photo);
  // V2's translated species names: loaded once a species is named, and the label re-renders when they arrive.
  useSpeciesNames(hasSpeciesGuess(photo));
  const press = useRef<{ timer: number; x: number; y: number; fired: boolean } | null>(null);
  const camera = cameraStars(photo);
  const cameraRating = photo.rating === 0 ? camera : 0;
  const ready = readinessBadge(photo);
  const copy = copyNumberOf(photo);
  const subject = tileSubject(photo);
  const source = !compact && photo.kind === 'raw';
  // RAW, JPEG or RAW + JPEG (one shot, both files kept), in words.
  const fileLabel = captureFileLabel(photo.kind, Boolean(photo.pairedWith));
  const third = nameLine || !!subject;
  // A working copy is a status in its own right. When the grid reserves a subject line, reserve the
  // preceding status line too: a subject should not jump up or down when a pick or readiness changes.
  const showBadges = third || !!(photo.decision || photo.picked || (compact && photo.rating > 0) || ready || photo.noSubject || copy || (source && !third));

  const down = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' || !onMenu) return;
    const start = { x: event.clientX, y: event.clientY };
    const state = { timer: 0, ...start, fired: false };
    state.timer = window.setTimeout(() => { state.fired = true; onMenu?.(photo.id, start); }, LONG_PRESS_MS);
    press.current = state;
  };
  const move = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = press.current;
    if (state && Math.hypot(event.clientX - state.x, event.clientY - state.y) > 10) { clearTimeout(state.timer); press.current = null; }
  };
  const up = () => { if (press.current) clearTimeout(press.current.timer); };

  return (
    <div
      id={tileDomId(photo.id)}
      role="option"
      aria-selected={selecting ? checked : selected}
      aria-label={tileLabel(photo, selecting && checked, compact, burstOpen)}
      data-testid="v3-tile"
      data-tier={photo.tier ?? 'none'}
      data-photo-id={photo.id}
      className={`v3-tile${selected ? ' is-selected' : ''}${checked ? ' is-checked' : ''}${photo.decision === 'reject' ? ' is-rejected' : ''}`}
      style={{ transform: `translate(${left}px, ${top}px)`, width, height }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onContextMenu={(event) => {
        if (!onMenu) return;
        event.preventDefault();
        // A long press already opened the menu (touch browsers send contextmenu too).
        if (!press.current?.fired) onMenu(photo.id, { x: event.clientX, y: event.clientY });
      }}
      onClick={(event) => {
        if (press.current?.fired) { press.current = null; return; }
        onSelect(photo.id, { range: event.shiftKey, toggle: event.ctrlKey || event.metaKey });
      }}
      onDoubleClick={() => onOpen(photo.id)}
    >
      <div className="v3-tile-picture" style={{ height: width }} data-testid="v3-tile-picture">
        {photo.thumbUrl
          ? <img src={photo.thumbUrl} alt="" loading="lazy" decoding="async" draggable={false} />
          : <span className={`v3-tile-wait${photo.stage === 'unreadable' ? '' : ' v3-busy'}`}>{photo.stage === 'unreadable' ? T.unreadable : T.noPreview}</span>}
      </div>
      <div className="v3-tile-caption" data-testid="v3-tile-caption">
        <span className="v3-tile-line">
          {selecting && (
            <span className={`v3-tick${checked ? ' is-on' : ''}`} aria-hidden="true">{checked ? <Icon name="tick" size={12} /> : null}</span>
          )}
          <span className={`v3-tier v3-tier-${photo.tier ?? 'none'}`}><Icon name={tier.icon} size={14} /><span>{tier.word}</span></span>
          {/* A real space between the tier and the burst word, so the words read apart (and match the tile's name). */}
          {photo.groupSize > 1 && ' '}
          {photo.groupSize > 1 && (burstOpen ? (
            <span className="v3-badge-word v3-burst-count" data-testid="v3-tile-rank">
              {photo.groupRank === 0 && <Icon name="best" size={13} />}
              <span>{photo.groupRank === 0 ? T.bxBest : say('bxRank', { rank: photo.groupRank + 1, count: photo.groupSize })}</span>
            </span>
          ) : onExpand ? (
            // A click target for a mouse or a finger, not a nested control (axe nested-interactive): the keyboard and
            // screen readers have "Show all" in the bar above the grid.
            <span className="v3-badge-word v3-burst-count v3-burst-expand" data-testid="v3-burst-expand"
              title={say('bxShowAll', { count: photo.groupSize })}
              onPointerDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}
              onClick={(event) => { event.stopPropagation(); onExpand(photo.id); }}>
              <span>{say('chBurstCount', { count: photo.groupSize })}</span>
            </span>
          ) : (
            <span className="v3-badge-word v3-burst-count" title={say('burstOf', { count: photo.groupSize })}>
              <span>{say('chBurstCount', { count: photo.groupSize })}</span>
            </span>
          ))}
          {cameraRating > 0 && (
            <span className="v3-stars v3-camera-stars" title={say('chRatedInCamera', { count: cameraRating })} data-testid="v3-camera-stars" aria-hidden="true">
              {Array.from({ length: cameraRating }, (_, index) => <Icon key={index} name="starFilled" size={12} />)}
            </span>
          )}
          {!compact && <Stars rating={photo.rating} />}
          {fileLabel && <span className="v3-badge-word v3-file-kind" data-testid="v3-file-kind" data-file-kind={fileLabel}>{fileLabel}</span>}
        </span>
        {showBadges && (
          <span className="v3-tile-line v3-tile-badges" style={third ? { minHeight: '1lh' } : undefined}>
            {photo.noSubject && <span className="v3-badge-word is-no-subject" data-testid="v3-no-subject"><Icon name="review" size={13} /><span>{T.chNoSubject}</span></span>}
            {photo.decision === 'keep' && <span className="v3-badge-word"><Icon name="keep" size={13} /><span>{T.chKept}</span></span>}
            {photo.decision === 'reject' && <span className="v3-badge-word is-reject"><Icon name="reject" size={13} /><span>{T.chSetAside}</span></span>}
            {photo.picked && <span className="v3-badge-word is-pick"><Icon name="pick" size={13} /><span>{T.chPick}</span></span>}
            {!!copy && <span className="v3-badge-word is-copy" data-testid="v3-copy-badge"><span>{say('copyLabel', { n: copy })}</span></span>}
            {compact && photo.rating > 0 && <Stars rating={photo.rating} />}
            {ready && (
              <span className={`v3-badge-word v3-ready is-${ready.kind}`} title={`${ready.word} · ${T.tipReadiness}`} data-testid="v3-ready-badge" data-ready={ready.kind}>
                <Icon name={ready.icon} size={13} /><span>{ready.word}</span>
              </span>
            )}
            {source && !third && <span className="v3-tile-source" title={T.chCameraPreview}>{T.chCameraPreview}</span>}
          </span>
        )}
        {/* The subject stays on its own line. Compact tiles keep the source and uncertainty cues without repeating
            long labels; the full words remain in the tile's accessible name and on hover. */}
        {third && (subject || source) && (
          <span className="v3-tile-line v3-tile-named">
            {subject && (
              <span className="v3-tile-subject" title={subject.title} data-testid="v3-tile-subject" data-mark={subject.mark ?? 'none'}>
                <span className="v3-tile-subject-name">{subject.name}</span>
                {subject.mark === 'suggested' && <span className="v3-tile-subject-mark" aria-hidden="true">?</span>}
                {subject.mark === 'not-sure' && (
                  <span className="v3-tile-subject-mark" title={T.foundNotSure}>
                    <span className="v3-tile-uncertainty-word">{T.foundNotSure}</span>
                    <span className="v3-tile-compact-symbol" aria-hidden="true">?</span>
                  </span>
                )}
              </span>
            )}
            {source && (
              <span className={`v3-tile-source${subject ? ' v3-tile-source-named' : ''}`} title={T.chCameraPreview}>
                <span className="v3-tile-source-word">{T.chCameraPreview}</span>
                {subject && <span className="v3-tile-compact-symbol"><Icon name="sensor" size={12} /></span>}
              </span>
            )}
          </span>
        )}
      </div>
    </div>
  );
});

/** Stars as shapes (filled and outline), never colour alone. Read out by the tile's label. */
export function Stars({ rating }: { rating: number }) {
  if (rating <= 0) return null;
  return (
    <span className="v3-stars" aria-hidden="true">
      {[1, 2, 3, 4, 5].map((n) => <Icon key={n} name={n <= rating ? 'starFilled' : 'star'} size={12} />)}
    </span>
  );
}
