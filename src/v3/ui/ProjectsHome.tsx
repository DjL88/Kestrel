/**
 * Projects home (from V2's Projects hub, restyled for V3): one card per shoot with its cover, name, counts and when it
 * was last edited, and a ⋯ menu (Rename, Remove from list; on a touch screen a swipe left shows the same Remove); New, Carry on and Sort (last edited, name, newest) above,
 * and V2's Recently deleted (30 days, Restore or Delete now) folded away below. Opening the open shoot goes to
 * Choose; opening another asks for its photos again (its choices come back). A first-run line says no account is
 * needed, once, and can be dismissed. Nothing here is needed to add, choose, edit or share.
 */
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { SWIPE_REVEAL, swipeIntent, swipeOffset, swipeSettles } from './projectSwipe';
import { language } from '../../i18n/messages';
import { Icon } from './Icons';
import {
  PROJECT_SORTS, carryOnTarget, daysLeft, editedWhen, orderedProjects, searchProjects, toV2Project, type V3DeletedRecord, type V3ProjectRecord,
  type V3ProjectSort, type V3ProjectsState,
} from './projects';
import { T, photoCount, say } from './text';

const SORT_WORD: Record<V3ProjectSort, 'projectsSortEdited' | 'projectsSortName' | 'projectsSortCreated'> = {
  edited: 'projectsSortEdited', name: 'projectsSortName', created: 'projectsSortCreated',
};

export function ProjectsHome({ state, photosOpen, greeting, showHint, onNew, onOpen, onRename, onRemove, onRestore, onPurge, onSort, onSignIn, onDismissHint, onBackUp, onRestoreBackup, onRemovedPhotos }: {
  state: V3ProjectsState;
  photosOpen: number;
  /** "Welcome back, Sam" when signed in; null signed out. */
  greeting: string | null;
  showHint: boolean;
  onNew: () => void;
  onOpen: (id: string) => void;
  onRename: (id: string, title: string) => void;
  /** To Recently deleted (30 days). */
  onRemove: (id: string) => void;
  onRemovedPhotos?: (id: string) => void;
  onRestore: (id: string) => void;
  /** Gone for good from Recently deleted (asked first). */
  onPurge: (id: string) => void;
  onSort: (sort: V3ProjectSort) => void;
  onSignIn: () => void;
  onDismissHint: () => void;
  onBackUp?: (id: string) => void;
  onRestoreBackup?: () => void;
}) {
  const all = orderedProjects(state, language);
  const [query, setQuery] = useState('');
  // Search shows once a list is long enough to need it (board: "Search projects" beside New project).
  const searchable = all.length > 3;
  const list = searchable ? searchProjects(all, query) : all;
  const deleted = state.deleted ?? [];
  const last = carryOnTarget(state);
  // The open shoot already has Carry on below (with Forget); this one picks up a shoot that is not open.
  const carryOn = last && !(last.id === state.activeId && photosOpen > 0) ? last : null;
  const headingId = useId();
  const sortId = useId();
  if (all.length === 0 && deleted.length === 0 && !greeting && !showHint && !onRestoreBackup) return null;
  return (
    <section className="v3-projects" aria-labelledby={list.length ? headingId : undefined} data-testid="v3-projects">
      {greeting && <p className="v3-welcome-back" data-testid="v3-welcome-back"><strong>{greeting}</strong></p>}
      {showHint && (
        <p className="v3-account-hint" data-testid="v3-account-hint">
          <Icon name="shield" /> <span>{T.accountHintLine}</span>
          <button type="button" className="v3-button v3-small v3-quiet" onClick={onSignIn} title={T.accountSignIn}>{T.accountSignInShort}</button>
          <button type="button" className="v3-icon-button v3-account-hint-close" onClick={onDismissHint} aria-label={T.dismiss} title={T.dismiss}>
            <span aria-hidden="true">×</span>
          </button>
        </p>
      )}
      {all.length > 0 && (
        <>
          <header className="v3-projects-head">
            <h2 id={headingId} className="v3-section-heading">{T.projectsHeading}</h2>
            <div className="v3-row">
              {searchable && (
                <span className="v3-projects-search">
                  <input type="search" className="v3-input" value={query} onChange={(event) => setQuery(event.currentTarget.value)}
                    placeholder={T.homeSearchProjects} aria-label={T.homeSearchProjects} data-testid="v3-projects-search" />
                </span>
              )}
              {carryOn && (
                <button type="button" className="v3-button" onClick={() => onOpen(carryOn.id)} title={T.projectsCarryOnHint} data-testid="v3-projects-carry-on">
                  <span>{say('projectsCarryOnNamed', { name: carryOn.title })}</span><Icon name="right" />
                </button>
              )}
              <button type="button" className="v3-button" onClick={onNew} title={T.projectsNewHint} data-testid="v3-projects-new">
                <Icon name="add" /><span>{T.projectsNew}</span>
              </button>
              {list.length > 1 && (
                <span className="v3-projects-sort">
                  <label htmlFor={sortId} className="v3-muted">{T.projectsSort}</label>
                  <select id={sortId} className="v3-input" value={state.sort ?? 'edited'} data-testid="v3-projects-sort"
                    onChange={(event) => onSort(event.currentTarget.value as V3ProjectSort)}>
                    {PROJECT_SORTS.map((sort) => <option key={sort} value={sort}>{T[SORT_WORD[sort]]}</option>)}
                  </select>
                </span>
              )}
            </div>
          </header>
          {list.length === 0 && query.trim() && (
            <p className="v3-muted" role="status" data-testid="v3-projects-search-none">{say('homeSearchNone', { text: query.trim() })}</p>
          )}
          <ul className="v3-project-list" aria-labelledby={headingId}>
            {list.map((record) => (
              <ProjectCard key={record.id} record={record} open={record.id === state.activeId && photosOpen > 0}
                onRemovedPhotos={onRemovedPhotos && record.removedPhotos?.length ? () => onRemovedPhotos(record.id) : undefined}
                onBackUp={onBackUp && state.activeId === record.id && photosOpen > 0 ? () => onBackUp(record.id) : undefined}
                onOpen={() => onOpen(record.id)} onRename={(title) => onRename(record.id, title)} onRemove={() => onRemove(record.id)} />
            ))}
          </ul>
        </>
      )}
      {onRestoreBackup && <button type="button" className="v3-link-button" onClick={onRestoreBackup} data-testid="v3-project-backup-restore">{T.projectBackupRestore}</button>}
      {deleted.length > 0 && <RecentlyDeleted deleted={deleted} onRestore={onRestore} onPurge={onPurge} />}
    </section>
  );
}

/**
 * V2's Recently deleted, folded away by default: each shoot with the days it has left, Restore, and Delete now after a
 * plain question. Only the list entry goes: photos, originals and per-file choices are never touched.
 */
function RecentlyDeleted({ deleted, onRestore, onPurge }: {
  deleted: readonly V3DeletedRecord[];
  onRestore: (id: string) => void;
  onPurge: (id: string) => void;
}) {
  const [asking, setAsking] = useState<string | null>(null);
  const now = Date.now();
  const description = useId();
  const createdFormat = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'medium' });
  return (
    <details className="v3-projects-deleted" data-testid="v3-projects-deleted">
      <summary>{say('projectsDeletedHeading', { count: deleted.length })}</summary>
      <p className="v3-muted">{T.projectsDeletedLead}</p>
      <ul className="v3-plain-list">
        {deleted.map((record, index) => {
          const detailsId = `${description}-${index}`;
          const created = new Date(record.createdAt);
          const validDate = Number.isFinite(created.getTime());
          return (
            <li key={record.id} className="v3-projects-deleted-item" data-testid="v3-project-deleted">
              <span className="v3-project-text">
                <span id={detailsId}>
                  <strong className="v3-project-name">{record.title}</strong>
                  <span className="v3-muted" style={{ display: 'block' }}>
                    {photoCount(record.photoCount)}
                    {validDate && <> · <time dateTime={created.toISOString()}>{say('projectsDeletedCreated', { date: createdFormat.format(created) })}</time></>}
                  </span>
                </span>
                <span className="v3-muted">{say('projectsDeletedDaysLeft', { count: daysLeft(record, now) })}</span>
              </span>
              {asking === record.id ? (
                <span role="group" aria-label={T.projectsDeletedPurge} className="v3-confirm">
                  <span>{say('projectsDeletedPurgeConfirm', { name: record.title })}</span>
                  <button type="button" className="v3-button" aria-describedby={detailsId} onClick={() => { setAsking(null); onPurge(record.id); }}>{T.projectsDeletedPurgeYes}</button>
                  <button type="button" className="v3-button v3-quiet" onClick={() => setAsking(null)} autoFocus>{T.cancel}</button>
                </span>
              ) : (
                <span className="v3-row">
                  <button type="button" className="v3-button v3-small" onClick={() => onRestore(record.id)} aria-describedby={detailsId}
                    title={say('projectsDeletedRestoreHint', { name: record.title })} data-testid="v3-project-restore">
                    <Icon name="undo" /><span>{T.projectsDeletedRestore}</span>
                  </button>
                  <button type="button" className="v3-button v3-small v3-quiet" aria-describedby={detailsId}
                    onClick={() => setAsking(record.id)}>{T.projectsDeletedPurge}</button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </details>
  );
}

function ProjectCard({ record, open, onOpen, onRename, onRemove, onBackUp, onRemovedPhotos }: {
  record: V3ProjectRecord;
  open: boolean;
  onOpen: () => void;
  onRename: (title: string) => void;
  onRemove: () => void;
  onBackUp?: () => void;
  onRemovedPhotos?: () => void;
}) {
  const project = toV2Project(record, editedWhen(record.lastUpdatedAt, Date.now(), language));
  const [menu, setMenu] = useState(false);
  const [mode, setMode] = useState<'view' | 'rename' | 'remove'>('view');
  const [name, setName] = useState(record.title);
  const menuButton = useRef<HTMLButtonElement>(null);
  const menuList = useRef<HTMLDivElement>(null);
  const nameId = useId();

  useEffect(() => {
    if (!menu) return undefined;
    menuList.current?.querySelector<HTMLElement>('button')?.focus();
    const close = (event: PointerEvent) => { if (!menuList.current?.contains(event.target as Node) && event.target !== menuButton.current) setMenu(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [menu]);

  const closeMenu = () => { setMenu(false); menuButton.current?.focus(); };
  const onMenuKey = (event: ReactKeyboardEvent) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeMenu(); return; }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const items = [...(menuList.current?.querySelectorAll<HTMLElement>('button') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    items[(at + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
  };
  const save = (event: FormEvent) => { event.preventDefault(); onRename(name); setMode('view'); };

  // Swipe left on a touch screen: the card slides to show Remove. Only a clearly sideways move counts, so scrolling the
  // list up and down stays the page's (touch-action: pan-y); a mouse never swipes. After a swipe, the tap that ends it
  // does not open the project.
  const [offset, setOffset] = useState(0);
  const [dragging, setDragging] = useState(false);
  const gesture = useRef<{ id: number; x: number; y: number; from: number; intent: 'sideways' | 'scroll' | null } | null>(null);
  const swiped = useRef(false);
  const revealed = offset <= -SWIPE_REVEAL / 2 && !dragging;
  const onSwipeDown = (event: ReactPointerEvent) => {
    if (event.pointerType === 'mouse' || mode !== 'view') return;
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, from: offset, intent: null };
    swiped.current = false;
  };
  const onSwipeMove = (event: ReactPointerEvent<HTMLElement>) => {
    const g = gesture.current;
    if (!g || g.id !== event.pointerId) return;
    const dx = event.clientX - g.x;
    if (g.intent === null) {
      g.intent = swipeIntent(dx, event.clientY - g.y);
      if (g.intent === 'sideways') {
        try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* a pointer already gone: the moves still come to the card */ }
        setDragging(true); swiped.current = true;
      }
    }
    if (g.intent === 'sideways') setOffset(swipeOffset(g.from, dx));
  };
  const onSwipeEnd = (event: ReactPointerEvent) => {
    const g = gesture.current;
    if (!g || g.id !== event.pointerId) return;
    gesture.current = null;
    if (g.intent !== 'sideways') return;
    setDragging(false);
    setOffset((now) => (swipeSettles(now) ? -SWIPE_REVEAL : 0));
  };
  const closeSwipe = () => setOffset(0);
  useEffect(() => {
    if (!revealed) return undefined;
    // A press anywhere else puts the card back.
    const away = (event: PointerEvent) => { if (!(event.target as Element | null)?.closest?.(`[data-project-id="${record.id}"]`)) closeSwipe(); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [revealed, record.id]);

  return (
    <li className="v3-project" data-testid="v3-project" data-open={open ? 'true' : undefined} data-menu={menu ? 'true' : undefined}
      data-project-id={record.id} data-swiped={offset < 0 ? 'true' : undefined}
      // Right-click on a computer, a long press on a touch screen (browsers send both as this event): the same ⋯ menu.
      onContextMenu={(event) => { if (mode !== 'view') return; event.preventDefault(); setMenu(true); }}>
      <div className="v3-project-swipe">
      {/* Behind the card: Remove, shown by a swipe left. Hidden from the keyboard and screen readers until shown (the ⋯ menu
          has the same Remove for them). */}
      <button type="button" className="v3-project-swipe-remove" aria-hidden={revealed ? undefined : 'true'} tabIndex={revealed ? 0 : -1}
        onClick={() => { closeSwipe(); setMode('remove'); }} data-testid="v3-project-swipe-remove" style={{ width: SWIPE_REVEAL }}>
        <Icon name="reject" /><span>{T.projectRemove}</span>
      </button>
      <button type="button" className="v3-project-open" title={say('projectOpenHint', { name: project.name })}
        style={offset ? { transform: `translateX(${offset}px)` } : undefined} data-dragging={dragging ? 'true' : undefined}
        onPointerDown={onSwipeDown} onPointerMove={onSwipeMove} onPointerUp={onSwipeEnd} onPointerCancel={onSwipeEnd}
        onClick={() => { if (swiped.current || offset < 0) { swiped.current = false; closeSwipe(); return; } onOpen(); }}>
        <span className="v3-project-cover">
          {project.coverUrl
            ? <img src={project.coverUrl} alt="" />
            : <span className="v3-project-nocover"><Icon name="folder" size={28} /><span className="v3-sr-only">{T.projectNoCover}</span></span>}
        </span>
        <span className="v3-project-text">
          <strong className="v3-project-name">{project.name}</strong>
          <span className="v3-muted">{say('shootCounts', { photos: photoCount(project.photoCount), picks: project.flaggedCount })}</span>
          <span className="v3-muted">{say('projectEdited', { when: project.updatedAt })}</span>
          {open && <span className="v3-project-here"><Icon name="right" /> {T.projectOpenHere}</span>}
        </span>
      </button>
      </div>
      <div className="v3-project-more">
        <button ref={menuButton} type="button" className="v3-icon-button" aria-haspopup="menu" aria-expanded={menu}
          aria-label={say('projectMenu', { name: project.name })} title={say('projectMenu', { name: project.name })}
          onClick={() => setMenu((was) => !was)} data-testid="v3-project-menu">
          <span aria-hidden="true">⋯</span>
        </button>
        {menu && (
          <div ref={menuList} role="menu" className="v3-project-menu" onKeyDown={onMenuKey}>
            <button type="button" role="menuitem" className="v3-button v3-quiet" onClick={() => { setMenu(false); setName(record.title); setMode('rename'); }}>{T.projectRename}</button>
            {onRemovedPhotos && <button type="button" role="menuitem" className="v3-button v3-quiet" onClick={() => { closeMenu(); onRemovedPhotos(); }}>{T.removedPhotosTitle}</button>}
            {onBackUp && <button type="button" role="menuitem" className="v3-button v3-quiet" onClick={() => { closeMenu(); onBackUp(); }}>{T.projectBackupSave}</button>}
            <button type="button" role="menuitem" className="v3-button v3-quiet" onClick={() => { setMenu(false); setMode('remove'); }}>{T.projectRemove}</button>
          </div>
        )}
      </div>
      {mode === 'rename' && (
        <form className="v3-project-rename v3-row" onSubmit={save}>
          <label htmlFor={nameId} className="v3-sr-only">{T.projectNameLabel}</label>
          <input id={nameId} className="v3-input" value={name} maxLength={120} autoFocus onChange={(event) => setName(event.currentTarget.value)}
            onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setMode('view'); } }} />
          <button type="submit" className="v3-button" disabled={!name.trim()}>{T.projectSave}</button>
          <button type="button" className="v3-button v3-quiet" onClick={() => setMode('view')}>{T.cancel}</button>
        </form>
      )}
      {mode === 'remove' && (
        <div role="group" aria-label={T.projectRemove} className="v3-confirm v3-project-confirm">
          <p>{say('projectRemoveToDeleted', { name: project.name })}</p>
          <button type="button" className="v3-button" onClick={() => { setMode('view'); onRemove(); }}>{T.projectRemoveYes}</button>
          <button type="button" className="v3-button v3-quiet" onClick={() => setMode('view')} autoFocus>{T.cancel}</button>
        </div>
      )}
    </li>
  );
}
