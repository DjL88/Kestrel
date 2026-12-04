/**
 * Add, the home screen (owner-approved board "Add (home)", 1 Dec 2026). A two-column frame: on the left (340 px) the
 * InFlight logo and one plain line ("Pick up where you left off, or add new photos."), then the "Add your photos" card:
 * every way in, in the person's own order. Add photos, Open folder (only where the device can pick folders) and one
 * button per drive connected in Settings › Bring your own; the way used last comes first and is the main button (on a
 * phone it sits in the thumb row). Add photos is the only pill; the other buttons have 8 px corners. Under the card, "or
 * drop photos anywhere" and "Connect a drive". On the right, the open shoot's Carry on card and Projects; both are slots
 * filled by App (ProjectsHome.tsx, CarryOnCard.tsx), with today's Carry on card until a slot is passed. Under 900 px the
 * frame is one column: logo, then Projects, then the Add card at the bottom. No "How it works" and no repeated privacy
 * card (owner: "it should just be intuitive"); what InFlight opens folds into a small "Photos it can open". Drives are
 * read only: nothing there is written, moved or deleted (addSources.ts).
 */
import { useState, type ReactNode } from 'react';
import { NewProjectForm, ProjectName } from './ProjectName';
import { carryOnPhotos } from './homeRows';
import { ProviderIcon } from '../../components/ProviderIcon';
import type { V3LinkedFile } from '../contract';
import { CloudBrowser } from './CloudBrowser';
import logoOnDark from '../../assets/brand/inflight/svg/logo/inflight-logo-horizontal-dark.svg';
import logoOnLight from '../../assets/brand/inflight/svg/logo/inflight-logo-horizontal-light.svg';
import { addWays, driveIcon, DRIVES, readLastWay, saveLastWay, SOURCE_NAME, type AddWay, type DriveKind } from './addSources';
import { useDriveStates } from './DrivesSection';
import { useOnline } from './useAccount';
import { pickFromGoogleDrive } from '../../providers/cloudPhotoSources';
import { chordLabel } from '../../v2/ui/commands/keymap';
import type { V3Snapshot } from '../contract';
import { Icon } from './Icons';
import { isMacPlatform } from './input/commands';
import { PlacePrimary, useShellLayout } from './shellContext';
import { T, photoCount as photoCountWords, say } from './text';

/** Folder picking needs `webkitdirectory`; phones and tablets (iOS, iPadOS) do not offer it even where the property exists. */
export function canPickFolders(): boolean {
  if (typeof document === 'undefined' || typeof navigator === 'undefined') return true;
  const input = document.createElement('input');
  const mobileApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
  return 'webkitdirectory' in input && !mobileApple && !/Android/.test(navigator.userAgent);
}

/** What the Carry on card says about the open shoot: its name, photos, and when it was last edited (null: not known). */
export interface CarryOnInfo { name: string; count: number; edited: number; when: string | null }

/** The full horizontal InFlight logo: the light-ink version on paper, the light-text version on night (theme follows). */
export function HomeLogo() {
  return (
    <span className="v3-home-logo" role="img" aria-label="InFlight" data-testid="v3-home-logo">
      <img className="is-on-light" src={logoOnLight} alt="" draggable={false} />
      <img className="is-on-dark" src={logoOnDark} alt="" draggable={false} />
    </span>
  );
}

export function AddScreen({ snapshot, onAddPhotos, onAddFolder, onAddLinked, onConnectDrive, onCarryOn, onCarryOnEdit, onForget, onSaveXmp, shoot, carryOn, projects, carryOnSlot, insightsSlot, projectCount = 0, project, newProjectName, onNewProject }: {
  snapshot: V3Snapshot;
  /** The open project (photos open): Add says it adds to it, and its name is renamable on the Carry on card. */
  project?: { name: string; onRename: (name: string) => void } | null;
  /** New project…: the default name, and what creating one does (keeps this one, opens the picker for the new one). */
  newProjectName?: string;
  onNewProject?: (name: string) => void;
  onAddPhotos: () => void;
  onAddFolder: () => void;
  /** Photos chosen in Dropbox or OneDrive, linked (read from the service when needed). */
  onAddLinked?: (files: V3LinkedFile[]) => void;
  /** Connect a drive: opens Settings › Bring your own. */
  onConnectDrive?: () => void;
  onCarryOn?: () => void;
  /** Carry on in Edit (the card's main button when the shoot has picks); Choose stays beside it. */
  onCarryOnEdit?: () => void;
  onForget?: () => void;
  /** Save the open shoot's stars and picks as XMP sidecars (from V2's File › XMP). */
  onSaveXmp?: () => void;
  carryOn?: CarryOnInfo | null;
  /** How many shoots this device knows: none shows "Add photos to start your first shoot." */
  projectCount?: number;
  /** Projects home (ProjectsHome.tsx), on the right. */
  projects?: ReactNode;
  /** The open shoot's Carry on card (CarryOnCard.tsx), on the right above Projects; today's card when not given. */
  carryOnSlot?: ReactNode;
  shoot?: ReactNode;
  /** Short lists under the Add card on the left ("Your subjects", "Places"); nothing when not given. */
  insightsSlot?: ReactNode;
}) {
  const layout = useShellLayout();
  const [confirming, setConfirming] = useState(false);
  const [naming, setNaming] = useState(false);
  const count = snapshot.photos.length;
  const folders = canPickFolders();
  const states = useDriveStates();
  const connected = onAddLinked ? DRIVES.filter((kind) => states[kind] === 'signedIn') : [];
  const [lastUsed, setLastUsed] = useState(readLastWay);
  const online = useOnline();
  const ways = addWays({ canPickFolders: folders, connected, lastUsed, online });
  const [browsing, setBrowsing] = useState<DriveKind | null>(null);
  /** Google Drive: Google's own Picker in its window; what it says while that is open, or why it did not open. */
  const [picking, setPicking] = useState<{ kind: DriveKind; text: 'addWayPicking' | 'addWayPickFailed' } | null>(null);
  const pick = async (kind: DriveKind) => {
    setPicking({ kind, text: 'addWayPicking' });
    try {
      const files = await pickFromGoogleDrive();
      setPicking(null);
      if (files.length > 0) onAddLinked?.(files);
    } catch {
      setPicking({ kind, text: 'addWayPickFailed' });
    }
  };
  const use = (way: AddWay) => {
    saveLastWay(way);
    setLastUsed(way);
    if (way === 'photos') onAddPhotos();
    else if (way === 'folder') onAddFolder();
    else if (way === 'googledrive') void pick(way);
    else setBrowsing(way);
  };
  const wayButton = (way: AddWay, main: boolean) => {
    // The way used last is the main (filled) button; only Add photos is a pill, the rest have 8 px corners.
    const className = `${main ? 'v3-primary v3-big' : 'v3-button v3-tall'} v3-add-way${way === 'photos' ? ' is-pill' : ''}`;
    const size = main ? 22 : 20;
    if (way === 'photos') {
      return (
        <button key={way} type="button" className={className} onClick={() => use(way)} title={T.addWayTipPhotos} data-testid="v3-add-photos" data-way={way}>
          <Icon name="add" size={size} />
          <span>{count > 0 && project ? say('addToProject', { name: project.name }) : count > 0 ? T.addMore : T.addPhotos}</span>
        </button>
      );
    }
    if (way === 'folder') {
      return (
        <button key={way} type="button" className={className} onClick={() => use(way)} title={T.addWayTipFolder} data-testid="v3-add-folder" data-way={way}>
          <Icon name="folder" size={size} />
          <span>{T.addWayFolder}</span>
          {main && <span className="v3-add-way-last">{T.addWayLastUsed}</span>}
        </button>
      );
    }
    const name = SOURCE_NAME[way];
    return (
      <button key={way} type="button" className={className} onClick={() => use(way)} title={say('addWayTipDrive', { name })} data-testid="v3-add-drive" data-way={way}
        disabled={picking?.kind === way && picking.text === 'addWayPicking'}>
        <ProviderIcon kind={driveIcon(way)} className="v3-add-way-mark" />
        <span>{say('addWayDrive', { name })}</span>
        {main && <span className="v3-add-way-last">{T.addWayLastUsed}</span>}
      </button>
    );
  };
  const [main, ...others] = ways;
  const mainButton = wayButton(main, true);
  const newProjectButton = onNewProject && (
    <button type="button" className="v3-button v3-tall v3-add-way" onClick={() => setNaming(true)} title={count > 0 ? T.newProjectTip : T.projectsNewHint} aria-expanded={naming} data-testid="v3-new-project">
      <Icon name="add" size={20} />
      <span>{T.newProjectMore}</span>
    </button>
  );
  const [cover, ...thumbs] = carryOnPhotos(snapshot.photos, 7);
  const toEdit = snapshot.counts.picks > 0 && onCarryOnEdit;
  const legacyCarryOn = count > 0 && onCarryOn && (
        <div className={`v3-card v3-carry-on${cover ? ' has-cover' : ''}`} data-testid="v3-carry-on">
          {cover?.thumbUrl && (
            <button type="button" className="v3-carry-on-cover" onClick={toEdit || onCarryOn} tabIndex={-1} aria-hidden="true">
              <img src={cover.thumbUrl} alt="" />
            </button>
          )}
          <div className="v3-carry-on-body">
          <p className="v3-carry-on-eyebrow" aria-hidden="true">{T.carryOn}</p>
          {carryOn ? (
            <p className="v3-carry-on-text">
              <strong data-testid="v3-carry-on-name">{say('carryOnNamed', { name: carryOn.name })}</strong>
              {project && <ProjectName name={project.name} onRename={project.onRename} testId="v3-carry-on-rename" label={T.projectRename} />}
              <span className="v3-muted">
                {[photoCountWords(carryOn.count), carryOn.edited > 0 ? say('carryOnEditedCount', { count: carryOn.edited }) : '',
                  carryOn.when ? say('projectEdited', { when: carryOn.when }) : ''].filter(Boolean).join(' · ')}
              </span>
            </p>
          ) : <p><strong>{say('carryOnTitle', { count, edited: snapshot.counts.edited })}</strong></p>}
          {confirming ? (
            <div role="group" aria-label={T.forget} className="v3-confirm">
              <p>{T.forgetConfirm}</p>
              <button type="button" className="v3-button" onClick={() => { setConfirming(false); onForget?.(); }}>{T.forgetYes}</button>
              <button type="button" className="v3-button v3-quiet" onClick={() => setConfirming(false)} autoFocus>{T.cancel}</button>
            </div>
          ) : (
            <>
            {thumbs.length > 0 && (
              <ul className="v3-carry-on-thumbs" aria-hidden="true">
                {thumbs.slice(0, 6).map((photo) => <li key={photo.id}><img src={photo.thumbUrl!} alt="" /></li>)}
              </ul>
            )}
            <div className="v3-row v3-carry-on-actions">
              {toEdit && (
                <button type="button" className="v3-primary" onClick={onCarryOnEdit} data-testid="v3-carry-on-edit"><span>{T.homeCarryOnEdit}</span><Icon name="right" /></button>
              )}
              <button type="button" className="v3-button" onClick={onCarryOn} title={T.carryOnTip}>
                <span>{toEdit ? T.placeChoose : T.carryOn}</span>{!toEdit && <Icon name="right" />}
              </button>
              {onSaveXmp && (
                <button type="button" className="v3-button v3-quiet" onClick={onSaveXmp} title={T.xmpSaveHint} data-testid="v3-save-xmp">
                  <Icon name="export" /><span>{T.xmpSave}</span>
                </button>
              )}
              {onForget && <button type="button" className="v3-button v3-quiet" onClick={() => setConfirming(true)} title={T.forgetTip}><Icon name="restart" /><span>{T.forget}</span></button>}
            </div>
            </>
          )}
          </div>
        </div>
      );
  return (
    <section className="v3-add v3-add-frame" aria-labelledby="v3-add-title" data-testid="v3-add-frame">
      <header className="v3-add-head">
        <HomeLogo />
        <h2 id="v3-add-title" className="v3-add-title" data-testid="v3-add-strapline">{projectCount > 0 || count > 0 ? T.addStrapline : T.addStraplineFirst}</h2>
      </header>

      <div className="v3-add-left">
        <div className="v3-card v3-dropzone" role="group" aria-labelledby="v3-add-ways-title" data-testid="v3-add-ways" data-first={main}>
          <h3 id="v3-add-ways-title" className="v3-section-heading">{T.addYourPhotos}</h3>
          <div className="v3-add-actions">
            {layout === 'phone' ? <PlacePrimary>{mainButton}</PlacePrimary> : mainButton}
            {others.map((way) => wayButton(way, false))}
            {newProjectButton}
          </div>
          {naming && onNewProject && (
            <NewProjectForm defaultName={newProjectName ?? ''} onCancel={() => setNaming(false)}
              onCreate={(name) => { setNaming(false); onNewProject(name); }} />
          )}
          {!folders && <p className="v3-muted">{T.folderUnsupported}</p>}
          {picking && <p className="v3-muted" role="status" data-testid="v3-add-picking">{say(picking.text, { name: SOURCE_NAME[picking.kind] })}</p>}
          {browsing && onAddLinked && (
            <CloudBrowser kind={browsing} name={SOURCE_NAME[browsing]} open onClose={() => setBrowsing(null)} onAdd={onAddLinked} />
          )}
        </div>
        <p className="v3-muted v3-add-drop">{T.addOrDrop} · {say('openKeyHint', { keys: chordLabel('Mod+KeyO', isMacPlatform()) })}</p>
        {onConnectDrive && onAddLinked && (
          <button type="button" className="v3-link-button v3-add-connect" onClick={onConnectDrive} title={T.addWayConnectTip} data-testid="v3-add-connect">
            <Icon name="add" /> <span>{connected.length > 0 ? T.addWayConnectAnother : T.addWayConnect}</span>
          </button>
        )}
        {shoot}
          {insightsSlot}
        <details className="v3-add-opens" data-testid="v3-add-opens">
          <summary>{T.acceptedHeading}</summary>
          <ul className="v3-plain-list">
            <li>{T.acceptedRaw}</li>
            <li>{T.acceptedJpeg}</li>
            <li>{snapshot.canDecodeHeic === false ? T.acceptedHeicNo : T.acceptedHeic}</li>
            <li>{T.acceptedOther}</li>
          </ul>
        </details>
        {!snapshot.canDevelopRaw && <p className="v3-note"><Icon name="warning" /> <span>{T.rawUnavailable}</span></p>}
      </div>

      <div className="v3-add-right">
        {carryOnSlot ?? legacyCarryOn}
        {projects}
      </div>
    </section>
  );
}
