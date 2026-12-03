/**
 * Copy to (owner, 1 Dec 2026): "Do not move. Save copy to ../{projectName}", so photos stay readable after the camera
 * or card is disconnected. Settings › Copy to chooses which photos are copied (from cards and tethered cameras by
 * default), the copy folder and its folders, and an optional backup folder. Photos added from a card are copied,
 * checked and then read from the copy; Jobs shows the copying with Stop, and its receipt says what was copied, what
 * could not be (those are added from where they are, never dropped) and whether the card is safe to format.
 *
 * A preview, off by default and outside the desktop release gate: with it off, adding photos is exactly as before.
 * Desktop app on a computer only (a browser has no paths to copy). Drive destinations come with the integrations lane.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import { BACKUP_DRIVES, DEFAULT_COPY_TO, TemplateError, copyFolderFor, readCopyTo, saveCopyTo, sourceKindOfPath, type BackupDrive, type CopyToSettings } from '../../core/copyTemplate';
import { photoSourceBlock } from '../../providers/cloudPhotoSources';
import { canWriteTo } from '../../providers/driveWriter';
import { canBackUpToDrive, canCopyOriginals, copyOriginals, filesToCopy, type CopyProgress, type DriveRefusal } from '../../providers/copyOriginals';
import { SOURCE_NAME } from './addSources';
import type { V3LinkedFile } from '../contract';
import type { Receipt, ShellJob } from './jobs';
import { T, say } from './text';
import './liveShoot.css';

const deviceStorage = (): Storage | null => { try { return window.localStorage; } catch { return null; } };

/** Why a drive backup was not made, in words that say what to do. */
export function driveRefusalWords(kind: BackupDrive, code: DriveRefusal): string {
  const name = SOURCE_NAME[kind];
  if (code === 'signIn') return say('copyDriveSignIn', { name });
  if (code === 'offline') return say('copyDriveOffline', { name });
  if (code === 'quota') return say('copyDriveQuota', { name });
  if (code === 'stopped') return T.jobStoppedWord;
  return say('copyDriveFailed', { name });
}

/** A drive as a Copy to destination, for driveWriter's checks (the root is the top of the drive). */
const driveDestination = (kind: BackupDrive) => ({ kind, label: SOURCE_NAME[kind], root: kind === 'googledrive' ? 'root' : '', template: '' });

export interface CopyOriginalsJobs {
  job: ShellJob | null;
  receipts: readonly Receipt[];
  /** Does Copy to have anything to do with these photos? False when it is off (the default) or none comes from a card. */
  wants(files: readonly (File | V3LinkedFile)[]): boolean;
  /**
   * Add these photos, copying the ones Copy to says to first. False when Copy to has nothing to do with them (it is off,
   * or none of them comes from a card): the caller then adds them exactly as before.
   */
  addWithCopies(files: readonly (File | V3LinkedFile)[], projectName: string, add: (files: readonly (File | V3LinkedFile)[]) => void): boolean;
}

export function useCopyOriginals(): CopyOriginalsJobs {
  const [progress, setProgress] = useState<CopyProgress | null>(null);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const stop = useRef<AbortController | null>(null);
  // One copy at a time (a card reader is slow at several); a second add waits its turn.
  const queue = useRef<Promise<void>>(Promise.resolve());

  const addWithCopies = useCallback((files: readonly (File | V3LinkedFile)[], projectName: string, add: (files: readonly (File | V3LinkedFile)[]) => void) => {
    const settings = readCopyTo(deviceStorage());
    const toCopy = filesToCopy(files, settings);
    if (!toCopy.length) return false;
    const rest = files.filter((file) => !toCopy.includes(file as V3LinkedFile));
    if (rest.length) add(rest);
    const relative = settings.template.trim().startsWith('..');
    if (!settings.root && !relative) {
      add(toCopy);
      setReceipts((prev) => [{ id: `copy-${Date.now()}`, title: T.copyReceiptTitle, summary: T.copyNeedsFolder, notes: [], items: [], failed: true }, ...prev]);
      return true;
    }
    queue.current = queue.current.then(async () => {
      const controller = new AbortController();
      stop.current = controller;
      setProgress({ done: 0, total: toCopy.length, current: toCopy[0]?.name ?? null });
      try {
        const result = await copyOriginals(toCopy, { projectName }, { settings, onProgress: setProgress, signal: controller.signal });
        add(result.files);
        const fromCard = toCopy.some((file) => sourceKindOfPath(file.path) === 'removable');
        setReceipts((prev) => [{
          id: `copy-${Date.now()}`,
          title: T.copyReceiptTitle,
          summary: say('copyReceiptSummary', { copied: result.copied, same: result.alreadyThere, failed: result.failed.length }),
          notes: [
            ...(result.folder ? [say('copyReceiptWhere', { folder: result.folder })] : []),
            ...(fromCard ? [result.safeToFormat ? T.copySafeToFormat : T.copyNotSafe] : []),
            ...(controller.signal.aborted ? [T.jobStoppedWord] : []),
          ],
          items: result.failed.map((item) => ({ name: item.name, reason: item.drive ? driveRefusalWords(item.drive.kind, item.drive.code) : say('copyFailedReason', { reason: item.reason }) })),
          failed: result.failed.length > 0,
          ...(result.folder ? { reveal: result.folder } : {}),
        }, ...prev]);
      } catch (error) {
        // Nothing is dropped: the photos are added from where they are, and the receipt says why.
        add(toCopy);
        const reason = error instanceof Error ? error.message : String(error);
        setReceipts((prev) => [{ id: `copy-${Date.now()}`, title: T.copyReceiptTitle, summary: say('copyFailedReason', { reason }), notes: [], items: [], failed: true }, ...prev]);
      } finally {
        if (stop.current === controller) stop.current = null;
        setProgress(null);
      }
    });
    return true;
  }, []);

  const job = useMemo<ShellJob | null>(() => (progress ? {
    id: 'copy-to',
    title: T.copyJob,
    state: 'running',
    done: progress.done,
    total: progress.total,
    status: say('copyJobStatus', { done: progress.done, total: progress.total, name: progress.current ?? '' }),
    onStop: () => stop.current?.abort(),
    stopLabel: T.jobStop,
  } : null), [progress]);

  const wants = useCallback((files: readonly (File | V3LinkedFile)[]) => filesToCopy(files, readCopyTo(deviceStorage())).length > 0, []);
  return { job, receipts, wants, addWithCopies };
}

/** Settings › Copy to (desktop app on a computer only). */
export function CopyToSection() {
  const [settings, setSettings] = useState<CopyToSettings>(() => readCopyTo(deviceStorage()));
  const [driveProblem, setDriveProblem] = useState<string | null>(null);
  const [, redraw] = useState(0);
  if (!canCopyOriginals()) return null;
  const update = (patch: Partial<CopyToSettings>) => { const next = { ...settings, ...patch }; setSettings(next); saveCopyTo(deviceStorage(), next); };
  const choose = async (key: 'root' | 'backupRoot') => {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const folder = await open({ directory: true, multiple: false, recursive: true, title: T.copyChooseFolder });
    if (typeof folder === 'string') update(key === 'backupRoot' ? { backupRoot: folder, backupDrive: null } : { root: folder });
  };
  // A drive for the backup copy: write access is asked for here, from the click, and only for the drive picked.
  // OneDrive is not offered yet: a personal OneDrive gives only SHA-1, so its copy is checked by reading every byte back
  // through the desktop bridge, which the desktop memory budget does not allow for now (integrations lane, 1 Dec).
  // No drive in the desktop app until uploads go natively, not through the web view (canBackUpToDrive).
  const offeredDrives = canBackUpToDrive() ? BACKUP_DRIVES.filter((kind) => kind !== 'onedrive' && photoSourceBlock(kind) === null) : [];
  const pickDrive = async (kind: BackupDrive) => {
    setDriveProblem(null);
    try {
      if (!canWriteTo(driveDestination(kind))) {
        const { connectCopyWrites } = await import('../../providers/driveWriter');
        await connectCopyWrites(kind);
      }
      update({ backupDrive: kind, backupRoot: null });
    } catch (error) {
      setDriveProblem(say('copyConnectFailed', { name: SOURCE_NAME[kind], reason: error instanceof Error ? error.message : String(error) }));
    } finally {
      redraw((n) => n + 1);
    }
  };
  const drive = canBackUpToDrive() ? settings.backupDrive : null;
  const driveReady = drive ? canWriteTo(driveDestination(drive)) : false;
  let example: string | undefined;
  let templateProblem: string | undefined;
  try {
    example = copyFolderFor(settings, settings.root ?? (settings.template.trim().startsWith('..') ? null : 'D:\\Photos'), 'E:\\DCIM\\100NIKON\\DSC_0001.NEF',
      { projectName: 'Puffins', taken: new Date(), camera: 'Nikon Z5_2', cardLabel: 'NIKON Z5' });
  } catch (error) {
    if (error instanceof TemplateError) {
      templateProblem = error.unknownPart ? say('copyTemplateUnknown', { part: error.unknownPart }) : T.copyTemplateInvalid;
    }
  }
  return (
    <section className="v3-settings-section" aria-labelledby="v3-set-copy-to" data-testid="v3-copy-to">
      <h3 id="v3-set-copy-to">{T.copyHeading}</h3>
      <label className="v3-switch-row">
        <input type="checkbox" role="switch" checked={settings.on} onChange={(event) => update({ on: event.currentTarget.checked })} data-testid="v3-copy-to-switch" />
        <span className="v3-switch-text"><span>{T.copyPreviewName}</span><span className="v3-muted">{T.copyPreviewHint}</span></span>
      </label>
      {settings.on && (
        <>
          <fieldset className="v3-choice">
            <legend>{T.copyWhenLegend}</legend>
            {([['auto', T.copyAuto], ['always', T.copyAlways], ['leave', T.copyLeave]] as const).map(([value, label]) => (
              <label key={value} className="v3-choice-option">
                <input type="radio" name="v3-copy-to-when" checked={settings.originals === value} onChange={() => update({ originals: value })} />
                <span>{label}</span>
              </label>
            ))}
          </fieldset>
          <div className="v3-copy-to-folder">
            <span className="v3-copy-to-label">{T.copyFolder}</span>
            <span className="v3-copy-to-path" data-testid="v3-copy-to-root">{settings.root ?? T.copyFolderNone}</span>
            <button type="button" className="v3-button v3-small" onClick={() => { void choose('root'); }}>{T.copyChooseFolder}</button>
          </div>
          <label className="v3-copy-to-template">
            <span id="v3-copy-to-template-label" className="v3-copy-to-label">{T.copyTemplate}</span>
            <input type="text" spellCheck={false} value={settings.template} aria-labelledby="v3-copy-to-template-label"
              aria-invalid={templateProblem ? true : undefined}
              aria-describedby={templateProblem ? 'v3-copy-to-template-hint v3-copy-to-template-problem' : 'v3-copy-to-template-hint'}
              onChange={(event) => update({ template: event.currentTarget.value || DEFAULT_COPY_TO.template })} />
            <span id="v3-copy-to-template-hint" className="v3-muted">{T.copyTemplateHint}</span>
            <span id="v3-copy-to-template-problem" role="status" className={templateProblem ? undefined : 'v3-sr-only'}>{templateProblem}</span>
            {example && <span className="v3-muted">{say('copyExample', { path: example })}</span>}
          </label>
          <div className="v3-copy-to-folder">
            <span className="v3-copy-to-label">{T.copyBackup}</span>
            <span className="v3-copy-to-path" data-testid="v3-copy-to-backup">{drive ? SOURCE_NAME[drive] : settings.backupRoot ?? T.copyBackupRemove}</span>
            <button type="button" className="v3-button v3-small" onClick={() => { void choose('backupRoot'); }}>{T.copyChooseFolder}</button>
            {offeredDrives.map((kind) => (
              <button key={kind} type="button" className="v3-button v3-small" aria-pressed={drive === kind} title={say('copyConnectTip', { name: SOURCE_NAME[kind] })}
                onClick={() => { void pickDrive(kind); }} data-testid={`v3-copy-to-drive-${kind}`}>
                {say('copyBackupToDrive', { name: SOURCE_NAME[kind] })}
              </button>
            ))}
            {(settings.backupRoot || drive) && <button type="button" className="v3-button v3-small v3-quiet" onClick={() => update({ backupRoot: null, backupDrive: null })}>{T.copyBackupRemove}</button>}
          </div>
          {drive && (driveReady
            ? <p className="v3-muted" data-testid="v3-copy-to-drive-on">{say('copyBackupDriveOn', { name: SOURCE_NAME[drive] })}</p>
            : (
              <p className="v3-note" data-testid="v3-copy-to-drive-connect">
                <span>{say('copyNeedsConnect', { name: SOURCE_NAME[drive] })}</span>{' '}
                <button type="button" className="v3-button v3-small" onClick={() => { void pickDrive(drive); }}>{say('copyConnect', { name: SOURCE_NAME[drive] })}</button>
              </p>
            ))}
          {driveProblem && <p className="v3-note" role="alert">{driveProblem}</p>}
          {offeredDrives.length > 0 && <p className="v3-muted">{T.copyDrivesNote}</p>}
        </>
      )}
    </section>
  );
}
