import { formatBytes } from '../../../core/cloudPlan';
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { CANVAS_TIPS_EVENT } from '../utils/canvasTips';
import type { AssistMode, DockPosition, PanelId, ThemeMode } from '../contract';
import { STRINGS } from '../strings';
import { chordLabel, type Keymap } from '../commands/keymap';
import BrandIcon, { BrandLogo, SocialLogo } from '../icons/BrandIcon';
import FlightModeChip from './FlightModeChip';
import { useIsPro } from '../../../components/BrandLogo';
import { instagramReadyText } from '../../../i18n/areas/instagramReady';
import { instagramReadyBusy } from '../../engineClient/instagramReadyStore';

interface TopBarProps {
  /**
   * The File, Edit and View menus (wide screens only). On by default: the desktop app's native menu is the older V1
   * menu and has no V2 actions such as Removed photos, so hiding these left those actions with no way in.
   */
  showMenus?: boolean;
  photoName: string;
  /** Phone only: where this photo is in the project, e.g. "2 of 20". */
  photoPosition?: string;
  /**
   * The same effective keymap App.tsx's dispatcher runs, lifted down as a prop rather than
   * loaded independently here. Before this, TopBar re-read the saved keymap itself and only
   * refreshed on focus/focusin/storage, while App.tsx's dispatcher (prior to #976) didn't
   * refresh at all - a same-tab rebind could show a shortcut here that the editor wouldn't
   * actually run. One source of truth removes that drift by construction.
   */
  keymap: Keymap;
  assistMode: AssistMode;
  theme: ThemeMode;
  activePanel: PanelId | null;
  canUndo: boolean;
  canRedo: boolean;
  hasClipboardRecipe: boolean;
  compareMode: boolean;
  gridViewOpen: boolean;
  filmstripCollapsed: boolean;
  onBack: () => void;
  onSetAssistMode: (mode: AssistMode) => void;
  onExport: () => void;
  /** File > Export again with last settings (G09). Absent: not offered (no photo, or a collage). */
  onQuickExport?: () => void;
  /** Ready to post (a preview): one press edits, frames and saves the chosen photos in their ticked formats. Absent = no button. */
  instagramReady?: { onRun: () => void };
  /** Print and soft proof the shown photo. */
  onPrint?: () => void;
  /** Opens Share (shared projects, #1387). Absent: no Share button. */
  onShare?: () => void;
  /** File › Save a portfolio: the offline portfolio, with no account and nothing uploaded. Absent: no item. */
  onPortfolio?: () => void;
  /**
   * Store in the cloud, for a signed-in Pro account (absent otherwise: no button at all). `limit` is shown beside the
   * button only when the account is close to a limit or at it.
   */
  storeInCloud?: { onOpen: () => void; onTopUp: () => void; limit: import('../../../core/storeInCloud').CloudLimitNote | null };
  /** Who else is in this shared project (PresenceAvatars). */
  presence?: React.ReactNode;
  onOpenRemoved: () => void;
  onSaveXmp?: () => void;
  onBackUpNow?: () => void;
  onSaveBackupFile?: () => void;
  /** The open project's last automatic backup, in words, shown under Back up now. */
  backupNote?: string;
  onReadXmp?: () => void;
  /** File menu: bring in a Lightroom Classic catalogue. */
  onReadLightroom?: () => void;
  /** File menu: save everything in open formats. */
  onExportOpenFormats?: () => void;
  onOpenSettings: () => void;
  onImport: () => void;
  /** An upright tablet shows Import in the bar itself (its filmstrip is busy with photos). */
  importInBar?: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onCopyRecipe: () => void;
  onPasteRecipe: () => void;
  onResetPhoto: () => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onToggleFilmstrip: () => void;
  onToggleGridView: () => void;
  onToggleCompare: () => void;
  onDockActivePanel: (dock: DockPosition) => void;
  onResetLayout: () => void;
  onToggleTheme: () => void;
  /** The sample store's design aid only; the real workspace leaves it out, since it changes nothing there. */
  onToggleDemoUnavailable?: () => void;
  /** False when no photo is open: Copy and Reset adjustments then have nothing to act on. */
  hasActivePhoto?: boolean;
}

type OpenMenu = 'file' | 'edit' | 'view' | null;

export default function TopBar({
  showMenus = true,
  photoName,
  photoPosition,
  keymap: shortcutMap,
  assistMode,
  theme,
  activePanel,
  canUndo,
  canRedo,
  hasClipboardRecipe,
  compareMode,
  gridViewOpen,
  filmstripCollapsed,
  onBack,
  onSetAssistMode,
  onExport,
  onQuickExport,
  instagramReady,
  onPrint,
  onShare,
  onPortfolio,
  storeInCloud,
  presence,
  onOpenRemoved,
  onSaveXmp,
  onBackUpNow,
  onSaveBackupFile,
  backupNote,
  onReadXmp,
  onReadLightroom,
  onExportOpenFormats,
  onOpenSettings,
  onImport,
  importInBar = false,
  onUndo,
  onRedo,
  onCopyRecipe,
  onPasteRecipe,
  onResetPhoto,
  onSelectAll,
  onClearSelection,
  onToggleFilmstrip,
  onToggleGridView,
  onToggleCompare,
  onDockActivePanel,
  onResetLayout,
  onToggleTheme,
  onToggleDemoUnavailable,
  hasActivePhoto = true,
}: TopBarProps) {
  const isPro = useIsPro();
  const instagramBusy = useSyncExternalStore(instagramReadyBusy.subscribe, instagramReadyBusy.getSnapshot, instagramReadyBusy.getSnapshot);
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuTriggers = useRef<Partial<Record<Exclude<OpenMenu, null>, HTMLButtonElement | null>>>({});
  const isMac = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent);
  /** The key the editor really runs for a command (the same keymap as App.tsx), or nothing when it is unbound. */
  const keyFor = (id: keyof Keymap): string | undefined => (shortcutMap[id] ? chordLabel(shortcutMap[id], isMac) : undefined);

  useEffect(() => {
    if (!openMenu) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        menuTriggers.current[openMenu]?.focus();
        setOpenMenu(null);
      }
    };
    window.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [openMenu]);

  useEffect(() => {
    if (!openMenu) return;
    // Focus the first enabled action rather than leaving keyboard users on a trigger
    // while its menu has opened over the workspace.
    const menu = menuRef.current?.querySelector<HTMLElement>('[role="menu"]');
    menu?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }, [openMenu]);

  const handleMenuKeys = (event: React.KeyboardEvent<HTMLElement>) => {
    if (!openMenu || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End')) return;
    const menu = menuRef.current?.querySelector<HTMLElement>('[role="menu"]');
    if (!menu?.contains(event.target as Node)) return;
    const actions = Array.from(menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
    if (!actions.length) return;
    event.preventDefault();
    const current = actions.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? actions.length - 1
      : event.key === 'ArrowDown' ? (current + 1) % actions.length
      : (current < 0 ? 0 : current - 1 + actions.length) % actions.length;
    actions[next]?.focus();
  };

  const runAndClose = (fn: () => void) => {
    fn();
    setOpenMenu(null);
  };

  return (
    <header
      className="relative z-40 flex h-[var(--topbar-height)] shrink-0 items-center justify-between gap-1 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 md:gap-4 md:px-4"
      aria-label={STRINGS.shellLabels.studioHeader}
    >
      {/* Left zone: Back button + InFlight logo + File / Edit / View desktop menus */}
      <div className="flex min-w-0 items-center gap-2 md:shrink-0 md:gap-3" ref={menuRef}>
        <button
          type="button"
          onClick={onBack}
          aria-label={STRINGS.topBar.backToProjects}
          className="inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-sm)] px-2 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] whitespace-nowrap shrink-0"
        >
          <BrandIcon name="arrow-left" size={16} />
          <span>{STRINGS.topBar.backShort}</span>
        </button>

        <div className="hidden h-5 w-px bg-[var(--border-subtle)] shrink-0 md:block" aria-hidden="true" />

        <div className="hidden items-center px-1 shrink-0 md:flex">
          <BrandLogo height={38} pro={isPro} light={theme === 'light'} className="h-auto w-[92px] md:w-[100px] lg:w-[124px]" />
        </div>

        {/* Phone: the photo's name and where it is in the project, in place of the logo (owner wireframe, 26.3). */}
        <div className="flex min-w-0 flex-col leading-tight md:hidden" data-testid="phone-photo-title">
          <span className="truncate text-sm font-semibold text-[var(--text-primary)]">{photoName}</span>
          {photoPosition && <span className="truncate text-xs text-[var(--text-secondary)]">{photoPosition}</span>}
        </div>

        {/* Desktop menus: File, Edit, View */}
        {showMenus && <nav onKeyDown={handleMenuKeys} className="hidden lg:flex items-center gap-1 ml-1" aria-label={STRINGS.topBar.applicationMenus}>
          {/* File Menu */}
          <div className="relative">
            <button
              type="button"
              ref={(node) => { menuTriggers.current.file = node; }}
              aria-haspopup="menu"
              aria-expanded={openMenu === 'file'}
              onClick={() => setOpenMenu((m) => (m === 'file' ? null : 'file'))}
              className={`h-8 rounded-[var(--radius-sm)] px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                openMenu === 'file'
                  ? 'bg-[var(--bg-surface-active)] text-[var(--text-primary)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
              }`}
            >
              {STRINGS.topBar.fileMenu}
            </button>
            {openMenu === 'file' && (
              <div
                role="menu"
                className="absolute left-0 top-full mt-1.5 w-56 rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--bg-surface-raised)] py-1.5 shadow-[var(--shadow-popover)]"
              >
                <MenuItem
                  icon="image-plus"
                  label={STRINGS.topBar.fileActions.importPhotos}
                  onClick={() => runAndClose(onImport)}
                />
                <MenuItem
                  icon="export"
                  label={STRINGS.topBar.fileActions.exportSelected}
                  shortcut={keyFor('file.export')}
                  onClick={() => runAndClose(onExport)}
                />
                {onQuickExport && (
                  <MenuItem icon="export" label={STRINGS.exportDialog.quickExport} onClick={() => runAndClose(onQuickExport)} />
                )}
                {onPrint && <MenuItem icon="export" label={STRINGS.print.menu} onClick={() => runAndClose(onPrint)} />}
                {onPortfolio && <MenuItem icon="export" label={STRINGS.share.portfolioMenu} onClick={() => runAndClose(onPortfolio)} />}
                <div className="my-1 h-px bg-[var(--border-subtle)]" />
                <MenuItem
                  icon="restore"
                  label={STRINGS.topBar.fileActions.removedPhotos}
                  onClick={() => runAndClose(onOpenRemoved)}
                />
                {onSaveXmp && onReadXmp && (
                  <>
                    <div className="my-1 h-px bg-[var(--border-subtle)]" />
                    <MenuItem icon="save" label={STRINGS.xmp.saveMenu} onClick={() => runAndClose(onSaveXmp)} />
                    <MenuItem icon="folder-open" label={STRINGS.xmp.readMenu} onClick={() => runAndClose(onReadXmp)} />
                    {onReadLightroom && <MenuItem icon="folder-open" label={STRINGS.lightroom.readMenu} onClick={() => runAndClose(onReadLightroom)} />}
                    {onExportOpenFormats && <MenuItem icon="save" label={STRINGS.openExport.menu} onClick={() => runAndClose(onExportOpenFormats)} />}
                  </>
                )}
                {onBackUpNow && onSaveBackupFile && (
                  <>
                    <div className="my-1 h-px bg-[var(--border-subtle)]" />
                    <MenuItem icon="cloud" label={STRINGS.backup.backUpNow} onClick={() => runAndClose(onBackUpNow)} />
                    {backupNote && <p role="note" data-testid="backup-note" className="px-3 pb-1.5 pl-[2.375rem] text-[0.6875rem] leading-snug text-[var(--text-muted)]">{backupNote}</p>}
                    <MenuItem icon="save" label={STRINGS.backup.saveFile} onClick={() => runAndClose(onSaveBackupFile)} />
                  </>
                )}
                <div className="my-1 h-px bg-[var(--border-subtle)]" />
                <MenuItem
                  icon="settings"
                  label={STRINGS.topBar.fileActions.settings}
                  shortcut={keyFor('app.settings')}
                  onClick={() => runAndClose(onOpenSettings)}
                />
                <MenuItem
                  icon="folder"
                  label={STRINGS.topBar.fileActions.backToProjects}
                  onClick={() => runAndClose(onBack)}
                />
              </div>
            )}
          </div>

          {/* Edit Menu */}
          <div className="relative">
            <button
              type="button"
              ref={(node) => { menuTriggers.current.edit = node; }}
              aria-haspopup="menu"
              aria-expanded={openMenu === 'edit'}
              onClick={() => setOpenMenu((m) => (m === 'edit' ? null : 'edit'))}
              className={`h-8 rounded-[var(--radius-sm)] px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                openMenu === 'edit'
                  ? 'bg-[var(--bg-surface-active)] text-[var(--text-primary)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
              }`}
            >
              {STRINGS.topBar.editMenu}
            </button>
            {openMenu === 'edit' && (
              <div
                role="menu"
                className="absolute left-0 top-full mt-1.5 w-56 rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--bg-surface-raised)] py-1.5 shadow-[var(--shadow-popover)]"
              >
                <MenuItem
                  icon="undo"
                  label={STRINGS.topBar.editActions.undo}
                  shortcut={keyFor('edit.undo')}
                  disabled={!canUndo}
                  onClick={() => runAndClose(onUndo)}
                />
                <MenuItem
                  icon="refresh"
                  label={STRINGS.topBar.editActions.redo}
                  shortcut={keyFor('edit.redo')}
                  disabled={!canRedo}
                  onClick={() => runAndClose(onRedo)}
                />
                <div className="my-1 h-px bg-[var(--border-subtle)]" />
                <MenuItem
                  icon="copy"
                  label={STRINGS.topBar.editActions.copyAdjustments}
                  shortcut={keyFor('edit.copy')}
                  disabled={!hasActivePhoto}
                  onClick={() => runAndClose(onCopyRecipe)}
                />
                <MenuItem
                  icon="paste"
                  label={STRINGS.topBar.editActions.pasteAdjustments}
                  shortcut={keyFor('edit.paste')}
                  disabled={!hasClipboardRecipe}
                  onClick={() => runAndClose(onPasteRecipe)}
                />
                <MenuItem
                  icon="restore"
                  label={STRINGS.topBar.editActions.resetAdjustments}
                  disabled={!hasActivePhoto}
                  onClick={() => runAndClose(onResetPhoto)}
                />
                <div className="my-1 h-px bg-[var(--border-subtle)]" />
                <MenuItem
                  icon="select-photos"
                  label={STRINGS.topBar.editActions.selectAll}
                  shortcut={keyFor('edit.selectAll')}
                  onClick={() => runAndClose(onSelectAll)}
                />
                <MenuItem
                  icon="close"
                  label={STRINGS.topBar.editActions.clearSelection}
                  onClick={() => runAndClose(onClearSelection)}
                />
              </div>
            )}
          </div>

          {/* View Menu */}
          <div className="relative">
            <button
              type="button"
              ref={(node) => { menuTriggers.current.view = node; }}
              aria-haspopup="menu"
              aria-expanded={openMenu === 'view'}
              onClick={() => setOpenMenu((m) => (m === 'view' ? null : 'view'))}
              className={`h-8 rounded-[var(--radius-sm)] px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                openMenu === 'view'
                  ? 'bg-[var(--bg-surface-active)] text-[var(--text-primary)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]'
              }`}
            >
              {STRINGS.topBar.viewMenu}
            </button>
            {openMenu === 'view' && (
              <div
                role="menu"
                className="absolute left-0 top-full mt-1.5 w-64 rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--bg-surface-raised)] py-1.5 shadow-[var(--shadow-popover)]"
              >
                <MenuItem
                  icon="grid"
                  label={STRINGS.topBar.viewActions.gridView}
                  checked={gridViewOpen}
                  onClick={() => runAndClose(onToggleGridView)}
                />
                <MenuItem
                  icon="panel-collapse"
                  label={STRINGS.topBar.viewActions.toggleFilmstrip}
                  checked={!filmstripCollapsed}
                  onClick={() => runAndClose(onToggleFilmstrip)}
                />
                <MenuItem
                  icon="split"
                  label={STRINGS.topBar.viewActions.compareBeforeAfter}
                  checked={compareMode}
                  onClick={() => runAndClose(onToggleCompare)}
                />
                <MenuItem
                  icon="info"
                  label={STRINGS.topBar.viewActions.showCanvasTips}
                  onClick={() => runAndClose(() => window.dispatchEvent(new Event(CANVAS_TIPS_EVENT)))}
                />
                <div className="my-1 h-px bg-[var(--border-subtle)]" />
                <MenuItem
                  icon="panel"
                  label={STRINGS.topBar.viewActions.dockLeft}
                  disabled={!activePanel}
                  onClick={() => runAndClose(() => onDockActivePanel('left'))}
                />
                <MenuItem
                  icon="panel"
                  label={STRINGS.topBar.viewActions.dockRight}
                  disabled={!activePanel}
                  onClick={() => runAndClose(() => onDockActivePanel('right'))}
                />
                <MenuItem
                  icon="float"
                  label={STRINGS.topBar.viewActions.floatPanel}
                  disabled={!activePanel}
                  onClick={() => runAndClose(() => onDockActivePanel('float'))}
                />
                <MenuItem
                  icon="restore"
                  label={STRINGS.topBar.viewActions.resetLayout}
                  onClick={() => runAndClose(onResetLayout)}
                />
                <div className="my-1 h-px bg-[var(--border-subtle)]" />
                <MenuItem
                  icon={theme === 'dark' ? 'theme-light' : 'theme-dark'}
                  label={STRINGS.topBar.viewActions.switchTheme}
                  onClick={() => runAndClose(onToggleTheme)}
                />
                {onToggleDemoUnavailable && <MenuItem
                  icon="image-off"
                  label={STRINGS.topBar.viewActions.previewUnavailable}
                  onClick={() => runAndClose(onToggleDemoUnavailable)}
                />}
              </div>
            )}
          </div>
        </nav>}
      </div>

      {/* Centre zone: Current photo name (clean single-line) */}
      <div className="hidden min-w-0 flex-1 items-center justify-center px-2 md:flex">
        <span title={photoName} className="min-w-0 truncate text-xs font-medium text-[var(--text-secondary)]">
          {photoName}
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-1 md:gap-2 lg:gap-3">
        <div role="group" aria-label={STRINGS.shellLabels.editHistory} className="flex lg:hidden">
          {([
            { icon: 'undo', label: STRINGS.topBar.editActions.undo, shortcut: shortcutMap['edit.undo'], enabled: canUndo, action: onUndo },
            { icon: 'refresh', label: STRINGS.topBar.editActions.redo, shortcut: shortcutMap['edit.redo'], enabled: canRedo, action: onRedo },
          ] as const).map(({ icon, label, shortcut, enabled, action }) => (
            <button
              key={icon}
              type="button"
              aria-label={label}
              title={`${label} (${chordLabel(shortcut, isMac)})`}
              disabled={!enabled}
              onClick={action}
              className="inline-flex h-11 min-w-11 flex-col items-center justify-center gap-0.5 rounded-[var(--radius-sm)] px-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-40"
            >
              {/* Redo is Undo mirrored: the refresh arrows already mean Export again in this bar, so the two must not match. */}
              <BrandIcon name="undo" size={17} className={icon === 'refresh' ? '-scale-x-100' : undefined} />
              {/* A visible name under the icon: an action never rests on an unlabelled symbol. */}
              <span className="text-[0.625rem] font-medium leading-none">{label}</span>
            </button>
          ))}
        </div>
        <FlightModeChip value={assistMode} onChange={onSetAssistMode} />
        {presence}
        {importInBar && (
          <button
            type="button"
            onClick={onImport}
            data-testid="topbar-import"
            className="inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-md)] border border-[var(--border-default)] px-3 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-hover)]"
          >
            <BrandIcon name="image-plus" size={15} />
            <span>{STRINGS.filmstrip.importPhotos}</span>
          </button>
        )}
        {storeInCloud && (
          <>
            {storeInCloud.limit && (storeInCloud.limit.full ? (
              // At the limit: said in words, with the way to fix it. Never a silent failure later.
              <button type="button" data-testid="cloud-limit-full" onClick={storeInCloud.onTopUp}
                className="inline-flex h-11 shrink-0 items-center whitespace-nowrap rounded-[var(--radius-md)] border border-[var(--border-default)] px-2.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]">
                {STRINGS.storeCloud.limitFull}
              </button>
            ) : (
              <span data-testid="cloud-limit-note" className="v2-phone-hide inline-flex shrink-0 flex-col justify-center gap-0.5 whitespace-nowrap text-[0.6875rem] text-[var(--text-secondary)]">
                <span>{storeInCloud.limit.kind === 'storage'
                  ? STRINGS.storeCloud.limitStorage(formatBytes(storeInCloud.limit.used), formatBytes(storeInCloud.limit.included))
                  : STRINGS.storeCloud.limitEdits(storeInCloud.limit.used, storeInCloud.limit.included)}</span>
                <meter min={0} max={100} value={storeInCloud.limit.percent} aria-label={STRINGS.storeCloud.limitMeter} className="h-1.5 w-full" />
              </span>
            ))}
            <button type="button" onClick={storeInCloud.onOpen} data-testid="store-cloud-button"
              className="inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-md)] border border-[var(--border-default)] px-2.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]">
              <BrandIcon name="cloud-assist" size={15} />
              <span className="v2-phone-label">{STRINGS.storeCloud.button}</span>
            </button>
          </>
        )}
        {onShare && (
          <button
            type="button"
            onClick={onShare}
            data-testid="share-button"
            className="inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-md)] border border-[var(--border-default)] px-2.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-hover)] md:h-9 md:px-3.5"
          >
            <BrandIcon name="link" size={15} />
            <span className="v2-phone-label">{STRINGS.share.button}</span>
          </button>
        )}
        {instagramReady && (
          // Busy is said in words to assistive technology (aria-busy) and the button cannot be pressed twice. On a phone
          // it is its icon, like Share beside it, and keeps its name for a screen reader (v2-phone-label).
          <button
            type="button"
            onClick={instagramReady.onRun}
            disabled={instagramBusy}
            aria-busy={instagramBusy}
            title={instagramReadyText.hint}
            data-testid="instagram-ready-button"
            className="inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-md)] border border-[var(--border-default)] px-2.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-hover)] disabled:opacity-70 md:h-9 md:px-3.5"
          >
            <SocialLogo platform="instagram" size={15} />
            <span className="v2-phone-label">{instagramReadyText.button}</span>
          </button>
        )}
        <button
          type="button"
          onClick={onExport}
          className="inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-md)] bg-[var(--brand-accent)] px-2.5 text-xs font-semibold text-[var(--text-on-accent)] transition-colors hover:bg-[var(--brand-accent-hover)] md:h-9 md:px-3.5"
        >
          <BrandIcon name="export" size={15} />
          <span>{STRINGS.topBar.exportButton}</span>
        </button>
        {onQuickExport && (
          // Phone and tablet have no File menu, so Export again sits just after Export there: the same action everywhere.
          <button
            type="button"
            onClick={onQuickExport}
            aria-label={STRINGS.exportDialog.quickExport}
            title={STRINGS.exportDialog.quickExport}
            className="inline-flex h-11 shrink-0 items-center justify-center whitespace-nowrap rounded-[var(--radius-md)] border border-[var(--border-default)] px-2.5 text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-hover)] max-md:hidden md:h-9 lg:hidden"
          >
            <BrandIcon name="export" size={15} />
            <span className="ml-1 text-xs font-semibold">{STRINGS.topBar.exportAgainShort}</span>
          </button>
        )}
      </div>
    </header>
  );
}

interface MenuItemProps {
  icon: Parameters<typeof BrandIcon>[0]['name'];
  label: string;
  shortcut?: string;
  disabled?: boolean;
  checked?: boolean;
  onClick: () => void;
}

function MenuItem({ icon, label, shortcut, disabled, checked, onClick }: MenuItemProps) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-xs transition-colors ${
        disabled
          ? 'cursor-not-allowed text-[var(--text-muted)] opacity-50'
          : 'text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]'
      }`}
    >
      <span className="flex items-center gap-2.5 min-w-0">
        <BrandIcon name={icon} size={14} className="text-[var(--text-secondary)]" />
        <span className="truncate">{label}</span>
      </span>
      <span className="flex items-center gap-1.5 shrink-0 text-[0.6875rem] text-[var(--text-muted)]">
        {checked && <BrandIcon name="check" size={12} className="text-[var(--brand-accent)]" />}
        {shortcut && <span className="font-mono">{shortcut}</span>}
      </span>
    </button>
  );
}
