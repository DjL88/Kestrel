/**
 * Add: a calm front door in one centred column. The full InFlight logo and the promise first ("Your originals stay where
 * they are"), the shoots (Projects home), then a drop
 * area with Add photos and Add a folder, Carry on (or Forget, after asking) when photos are already open in this window,
 * named with the shoot, its photo count and when it was last edited; where else photos can come from (a NAS, Dropbox,
 * OneDrive, Google Drive: read-only, and plain about what is not in this build yet); how it works in four lines (no
 * tour), what it opens, and the privacy promise. On a phone Add photos sits in the thumb
 * row in the bottom third, and Add a folder is hidden where the browser cannot pick folders, with a line that says so.
 */
import { useState, type ReactNode } from 'react';
import { NewProjectForm, ProjectName } from './ProjectName';
import { ProviderIcon } from '../../components/ProviderIcon';
import logoOnDark from '../../assets/brand/inflight/svg/logo/inflight-logo-horizontal-dark.svg';
import logoOnLight from '../../assets/brand/inflight/svg/logo/inflight-logo-horizontal-light.svg';
import { SOURCE_NAME, sourceCards } from './addSources';
import { chordLabel } from '../../v2/ui/commands/keymap';
import type { V3Snapshot } from '../contract';
import { Icon, type IconName } from './Icons';
import { isMacPlatform } from './input/commands';
import { PlacePrimary, useShellLayout } from './shellContext';
import { T, photoCount as photoCountWords, say } from './text';

const HOW: readonly { icon: IconName; step: 'placeAdd' | 'placeChoose' | 'placeEdit' | 'placeShare'; text: 'howAdd' | 'howChoose' | 'howEdit' | 'howShare' }[] = [
  { icon: 'add', step: 'placeAdd', text: 'howAdd' },
  { icon: 'choose', step: 'placeChoose', text: 'howChoose' },
  { icon: 'edit', step: 'placeEdit', text: 'howEdit' },
  { icon: 'export', step: 'placeShare', text: 'howShare' },
];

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

export function AddScreen({ snapshot, onAddPhotos, onAddFolder, onCarryOn, onForget, carryOn, projects, project, newProjectName, onNewProject }: {
  snapshot: V3Snapshot;
  /** The open project (photos open): Add says it adds to it, and its name is renamable on the Carry on card. */
  project?: { name: string; onRename: (name: string) => void } | null;
  /** New project…: the default name, and what creating one does (keeps this one, opens the picker for the new one). */
  newProjectName?: string;
  onNewProject?: (name: string) => void;
  onAddPhotos: () => void;
  onAddFolder: () => void;
  onCarryOn?: () => void;
  onForget?: () => void;
  carryOn?: CarryOnInfo | null;
  /** Projects home, shown under the logo. */
  projects?: ReactNode;
}) {
  const layout = useShellLayout();
  const [confirming, setConfirming] = useState(false);
  const [naming, setNaming] = useState(false);
  const count = snapshot.photos.length;
  const folders = canPickFolders();
  const sources = sourceCards({ canPickFolders: folders });
  const addPhotos = (
    <button type="button" className="v3-primary v3-big" onClick={onAddPhotos} data-testid="v3-add-photos">
      <Icon name="add" size={22} />
      <span>{count > 0 && project ? say('addToProject', { name: project.name }) : count > 0 ? T.addMore : T.addPhotos}</span>
    </button>
  );
  const newProjectButton = onNewProject && (
    <button type="button" className="v3-button v3-tall" onClick={() => setNaming(true)} title={T.newProjectTip} aria-expanded={naming} data-testid="v3-new-project">
      <Icon name="add" size={20} />
      <span>{T.newProjectMore}</span>
    </button>
  );
  return (
    <section className="v3-add" aria-labelledby="v3-add-title">
      <header className="v3-add-head">
        <HomeLogo />
        <h2 id="v3-add-title" className="v3-add-title">{T.addPromise}</h2>
        <p className="v3-muted">{T.tagline}</p>
      </header>
      {projects}

      <div className="v3-dropzone">
        <span className="v3-dropzone-icon" aria-hidden="true"><Icon name="drop" size={28} /></span>
        <div className="v3-add-actions">
          {layout === 'phone' ? <PlacePrimary>{addPhotos}</PlacePrimary> : addPhotos}
          {folders && (
            <button type="button" className="v3-button v3-tall" onClick={onAddFolder}>
              <Icon name="folder" size={20} />
              <span>{T.addFolder}</span>
            </button>
          )}
          {newProjectButton}
        </div>
        {naming && onNewProject && (
          <NewProjectForm defaultName={newProjectName ?? ''} onCancel={() => setNaming(false)}
            onCreate={(name) => { setNaming(false); onNewProject(name); }} />
        )}
        {!folders && <p className="v3-muted">{T.folderUnsupported}</p>}
        <p className="v3-muted">{T.addOrDrop} · {say('openKeyHint', { keys: chordLabel('Mod+KeyO', isMacPlatform()) })}</p>
      </div>

      {count > 0 && onCarryOn && (
        <div className="v3-card v3-carry-on" data-testid="v3-carry-on">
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
            <div className="v3-row">
              <button type="button" className="v3-button" onClick={onCarryOn} title={T.carryOnTip}><span>{T.carryOn}</span><Icon name="right" /></button>
              {onForget && <button type="button" className="v3-button v3-quiet" onClick={() => setConfirming(true)} title={T.forgetTip}><Icon name="restart" /><span>{T.forget}</span></button>}
            </div>
          )}
        </div>
      )}

      <section className="v3-sources" aria-labelledby="v3-sources-title" data-testid="v3-sources">
        <h3 id="v3-sources-title" className="v3-section-heading">{T.srcHeading}</h3>
        <p className="v3-muted v3-sources-note">{T.srcReadOnly}</p>
        <ul className="v3-source-list">
          {sources.map((card) => {
            const name = SOURCE_NAME[card.kind];
            return (
              <li key={card.kind} className="v3-source" data-testid="v3-source" data-source={card.kind}>
                <span className="v3-source-icon" aria-hidden="true"><ProviderIcon kind={card.kind === 'nas' ? 'webdav' : card.kind} className="v3-source-mark" /></span>
                <span className="v3-source-text">
                  <strong>{name}</strong>
                  <span className="v3-muted">{say(card.how, { name })}</span>
                  <span className="v3-muted v3-source-not-yet">{say(card.notYet, { name })}</span>
                </span>
                <button type="button" className="v3-button v3-small" title={say(card.tip, { name })}
                  aria-label={`${T[card.button]}: ${name}`} onClick={card.action === 'folder' ? onAddFolder : onAddPhotos}>
                  <Icon name={card.action === 'folder' ? 'folder' : 'add'} /><span>{T[card.button]}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="v3-how" aria-labelledby="v3-how-title">
        <h3 id="v3-how-title" className="v3-section-heading">{T.howHeading}</h3>
        <ol className="v3-how-list">
          {HOW.map((item) => (
            <li key={item.step}>
              <span className="v3-how-icon" aria-hidden="true"><Icon name={item.icon} size={20} /></span>
              <span className="v3-how-text">
                <strong>{T[item.step]}</strong>
                <span className="v3-muted">{T[item.text]}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>

      <div className="v3-add-facts">
        <div className="v3-card">
          <h3 className="v3-section-heading">{T.acceptedHeading}</h3>
          <ul className="v3-plain-list">
            <li>{T.acceptedRaw}</li>
            <li>{T.acceptedJpeg}</li>
            <li>{snapshot.canDecodeHeic === false ? T.acceptedHeicNo : T.acceptedHeic}</li>
            <li>{T.acceptedOther}</li>
          </ul>
          {!snapshot.canDevelopRaw && (
            <p className="v3-note"><Icon name="warning" /> <span>{T.rawUnavailable}</span></p>
          )}
        </div>
        <p className="v3-card v3-privacy"><Icon name="shield" size={22} /> <span>{T.privacy}</span></p>
      </div>
    </section>
  );
}
