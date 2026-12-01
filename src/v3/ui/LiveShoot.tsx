/**
 * Add › Shoot tethered (owner, 1 Dec 2026): shoot straight into InFlight over a USB cable, camera Wi-Fi (FTP) or a
 * folder a maker's app writes into. Each frame is written once into the shoot folder and imported from there, so it
 * lands in Choose and is measured and sorted like any import; Choose moves on to the newest frame while the person is
 * on the newest one. Jobs says what is happening and where the connection stands, in words, with Stop.
 *
 * A preview, off until switched on from this card (this device only), because it has not been verified on a camera
 * yet and says so. Works offline: nothing is uploaded, and the camera is only read from (never deleted, formatted or
 * changed). The sources are `src/providers/v3LiveShoot.ts`; the states and words are `core/liveShoot.ts` and
 * `liveShootJob.ts`.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { LiveShootState } from '../../core/liveShoot';
import { ftpCredentials, readLiveShootChoice, renewFtpPassword, saveLiveShootChoice, type FtpCredentials, type LiveShootSource } from '../../core/liveShootSettings';
import { previewOn, previewsVersion, setPreview, subscribePreviews } from '../../core/previewFeatures';
import type { FtpInbox } from '../../providers/ftpInbox';
import { liveShootSources, startLiveShoot, type LiveShootHandle } from '../../providers/v3LiveShoot';
import { tetherFolder } from '../../providers/copyOriginals';
import { cleanCameraAddress, lastCameraAddress } from '../../providers/wifiTether';
import type { V3LinkedFile } from '../contract';
import type { CameraControls } from '../../core/ptpControl';
import { CameraPanel } from './CameraControls';
import { Icon } from './Icons';
import type { Receipt, ShellJob } from './jobs';
import { liveShootConnection, liveShootJob, liveShootReceipt } from './liveShootJob';
import { T, say } from './text';
import './liveShoot.css';

const deviceStorage = (): Storage | null => { try { return window.localStorage; } catch { return null; } };

export interface LiveShoot {
  state: LiveShootState | null;
  ftp: FtpInbox | null;
  /** Names of the frames this shoot added, oldest first (Choose follows the newest). */
  names: readonly string[];
  /** Receipts of shoots that ended in this window, newest first. */
  ended: readonly Receipt[];
  job: ShellJob | null;
  canReconnect: boolean;
  /** `address`: the camera's address on the network, for the Wi-Fi link. */
  start(source: LiveShootSource, address?: string): Promise<'started' | 'cancelled' | 'noCamera' | { error: string }>;
  reconnect(): Promise<'noCamera' | boolean>;
  /** Remote control of the camera on USB or the Wi-Fi link, while it is connected; null otherwise. */
  controls(): CameraControls | null;
  stop(): void;
}

/** The live shoot, owned by the shell so it keeps going whichever place is on screen. */
/** `projectName`: the open project, for Copy to's folder (frames from a camera land straight in it when it is set). */
export function useLiveShoot(addFiles: (files: readonly (File | V3LinkedFile)[]) => void, projectName: () => string = () => ''): LiveShoot {
  const [state, setState] = useState<LiveShootState | null>(null);
  const [ftp, setFtp] = useState<FtpInbox | null>(null);
  const [names, setNames] = useState<string[]>([]);
  const [ended, setEnded] = useState<Receipt[]>([]);
  const handle = useRef<LiveShootHandle | null>(null);
  const stateRef = useRef<LiveShootState | null>(null);
  // A stop while a start still waits on a folder picker or the camera makes that start stale: whatever it started is
  // switched off again, so the card never leaves an inbox, tether or watch running behind it.
  const token = useRef(0);
  const add = useRef(addFiles);
  add.current = addFiles;
  const name = useRef(projectName);
  name.current = projectName;

  const stop = useCallback(() => {
    token.current += 1;
    handle.current?.stop();
    handle.current = null;
    const last = stateRef.current;
    stateRef.current = null;
    setState(null);
    setFtp(null);
    if (last) setEnded((prev) => [liveShootReceipt(last), ...prev]);
  }, []);

  const start = useCallback(async (source: LiveShootSource, address?: string) => {
    if (handle.current) stop();
    const mine = ++token.current;
    setNames([]);
    try {
      const started = await startLiveShoot(source, {
        onFrames: (files) => {
          if (token.current !== mine) return false;
          add.current(files);
          setNames((prev) => [...prev, ...files.map((file) => file.name)]);
          return true;
        },
        onState: (next) => { if (token.current === mine) { stateRef.current = next; setState(next); } },
      }, { address, folder: source === 'folder' ? null : tetherFolder({ projectName: name.current() }) });
      if (started === null) return 'cancelled';
      if (started === 'noCamera') return 'noCamera';
      if (token.current !== mine) { started.stop(); return 'cancelled'; }
      handle.current = started;
      setFtp(started.ftp);
      return 'started';
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }, [stop]);

  const reconnect = useCallback(async () => (handle.current?.reconnect ? handle.current.reconnect() : false), []);
  const controls = useCallback(() => handle.current?.controls() ?? null, []);

  // Leaving InFlight (or this window) ends the shoot: the inbox and the camera link are switched off.
  useEffect(() => () => { handle.current?.stop(); handle.current = null; }, []);

  const job = useMemo(() => (state ? liveShootJob(state, stop) : null), [state, stop]);
  return { state, ftp, names, ended, job, canReconnect: (state?.source === 'usb' || state?.source === 'wifi') && state.connection === 'lost', start, reconnect, controls, stop };
}

function FtpDetails({ credentials, inbox, onNewPassword }: { credentials: FtpCredentials; inbox: FtpInbox | null; onNewPassword?: () => void }) {
  return (
    <div className="v3-tether-ftp" data-testid="v3-tether-ftp">
      <dl className="v3-tether-settings">
        <dt>{T.tetherServer}</dt>
        <dd className="v3-tether-value" data-testid="v3-tether-address">{inbox ? (inbox.addresses.join(', ') || T.tetherNoAddress) : T.tetherServerLater}</dd>
        <dt>{T.tetherPort}</dt><dd className="v3-tether-value">{inbox?.port ?? credentials.port}</dd>
        <dt>{T.tetherUser}</dt><dd className="v3-tether-value">{inbox?.user ?? credentials.user}</dd>
        <dt>{T.tetherPassword}</dt><dd className="v3-tether-value" data-testid="v3-tether-password">{inbox?.password ?? credentials.password}</dd>
        <dt>{T.tetherMode}</dt><dd>{T.tetherPassive}</dd>
      </dl>
      {inbox?.portChanged && <p className="v3-note" role="alert"><Icon name="warning" /> <span>{say('tetherPortChanged', { port: inbox.port })}</span></p>}
      <p className="v3-note"><Icon name="shield" /> <span>{T.tetherPlainFtp}</span></p>
      {onNewPassword && (
        <button type="button" className="v3-button v3-small" title={T.tetherNewPasswordTip} onClick={onNewPassword} data-testid="v3-tether-new-password">
          <span>{T.tetherNewPassword}</span>
        </button>
      )}
    </div>
  );
}

const SOURCE_WORDS: Record<LiveShootSource, { label: 'tetherUsb' | 'tetherWifi' | 'tetherFtp' | 'tetherFolder'; hint: 'tetherUsbHint' | 'tetherWifiHint' | 'tetherFtpHint' | 'tetherFolderHint' }> = {
  usb: { label: 'tetherUsb', hint: 'tetherUsbHint' },
  wifi: { label: 'tetherWifi', hint: 'tetherWifiHint' },
  ftp: { label: 'tetherFtp', hint: 'tetherFtpHint' },
  folder: { label: 'tetherFolder', hint: 'tetherFolderHint' },
};

/** This device's Shoot tethered switch (off by default, outside the desktop release gate until verified on a camera). */
function useShootTetheredOn(): boolean {
  return useSyncExternalStore(subscribePreviews, () => `${previewsVersion()}:${previewOn('liveShoot')}`, () => 'off').endsWith('true');
}

/**
 * Settings › Shoot tethered (preview): the one place the switch lives, so with it off Add is exactly as before. Shown
 * only where a source can work on this device.
 */
export function LiveShootSetting() {
  const on = useShootTetheredOn();
  const available = useMemo(liveShootSources, []);
  if (!Object.values(available).some(Boolean)) return null;
  return (
    <section className="v3-settings-section" aria-labelledby="v3-set-tether">
      <h3 id="v3-set-tether">{T.tetherHeading}</h3>
      <label className="v3-switch-row">
        <input type="checkbox" role="switch" checked={on} onChange={(event) => setPreview('liveShoot', event.currentTarget.checked)} data-testid="v3-tether-setting" />
        <span className="v3-switch-text"><span>{T.tetherSettingName}</span><span className="v3-muted">{T.tetherSettingHint}</span></span>
      </label>
    </section>
  );
}

/** The card on Add: only while this device's switch is on (or a shoot is running), and where a source can work. */
export function LiveShootCard({ live, onShowChoose }: { live: LiveShoot; onShowChoose: () => void }) {
  const on = useShootTetheredOn();
  const available = useMemo(liveShootSources, []);
  const offered = (['usb', 'wifi', 'ftp', 'folder'] as const).filter((source) => available[source]);
  const [source, setSource] = useState<LiveShootSource>(() => {
    const saved = readLiveShootChoice(deviceStorage()).source;
    return available[saved] ? saved : offered[0] ?? 'folder';
  });
  const [credentials, setCredentials] = useState<FtpCredentials>(() => ftpCredentials(deviceStorage()));
  const [address, setAddress] = useState(lastCameraAddress);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (offered.length === 0) return null;
  const running = live.state;

  if (!on && !running) return null;
  const camera = running && (running.source === 'usb' || running.source === 'wifi') ? live.controls() : null;

  const begin = async () => {
    if (source === 'wifi' && !cleanCameraAddress(address)) { setProblem(T.tetherAddressInvalid); return; }
    setBusy(true);
    setProblem(null);
    saveLiveShootChoice(deviceStorage(), { ...readLiveShootChoice(deviceStorage()), source });
    try {
      const result = await live.start(source, source === 'wifi' ? address : undefined);
      if (result === 'noCamera') setProblem(T.tetherNoCamera);
      else if (typeof result === 'object') setProblem(say('tetherCouldNotStart', { reason: result.error }));
    } finally {
      setBusy(false);
    }
  };
  const reconnect = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const result = await live.reconnect();
      if (result === 'noCamera') setProblem(T.tetherNoCamera);
    } catch (error) {
      setProblem(say('tetherCouldNotStart', { reason: error instanceof Error ? error.message : String(error) }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="v3-card v3-tether" aria-labelledby="v3-tether-title" data-testid="v3-tether" data-running={running ? 'yes' : 'no'}>
      <h3 id="v3-tether-title" className="v3-section-heading">{T.tetherHeading}</h3>
      <p className="v3-muted">{T.tetherIntro}</p>
      <p className="v3-note"><Icon name="warning" /> <span>{T.tetherNotVerified}</span></p>

      {running ? (
        <>
          <p className="v3-tether-state" data-testid="v3-tether-state" data-connection={running.connection}>
            <strong>{say('tetherFrames', { count: running.frames })}</strong> · {liveShootConnection(running)}
          </p>
          <p className="v3-muted">{say('tetherSavingTo', { folder: running.folderPath ?? running.folder })}</p>
          {running.source === 'ftp' && <FtpDetails credentials={credentials} inbox={live.ftp} />}
          {camera && running.connection !== 'lost' && <CameraPanel key={running.camera ?? 'camera'} controls={camera} />}
          <div className="v3-row">
            {live.canReconnect && (
              <button type="button" className="v3-button" disabled={busy} onClick={() => { void reconnect(); }} data-testid="v3-tether-reconnect">
                <Icon name="restart" /><span>{T.tetherReconnect}</span>
              </button>
            )}
            <button type="button" className="v3-button" onClick={onShowChoose} data-testid="v3-tether-choose">
              <Icon name="choose" /><span>{T.tetherShowChoose}</span>
            </button>
            <button type="button" className="v3-button" title={T.tetherStopTip} onClick={live.stop} data-testid="v3-tether-stop">
              <span>{T.tetherStop}</span>
            </button>
          </div>
        </>
      ) : (
        <>
          <fieldset className="v3-choice" disabled={busy}>
            <legend>{T.tetherSourceLegend}</legend>
            {offered.map((id) => (
              <label key={id} className="v3-tether-source">
                <input type="radio" name="v3-tether-source" checked={source === id} onChange={() => setSource(id)} data-testid={`v3-tether-source-${id}`} />
                <span><strong>{T[SOURCE_WORDS[id].label]}</strong><span className="v3-muted">{T[SOURCE_WORDS[id].hint]}</span></span>
              </label>
            ))}
          </fieldset>
          {source === 'wifi' && (
            <label className="v3-tether-address">
              <span>{T.tetherAddress}</span>
              <input type="text" inputMode="decimal" autoComplete="off" spellCheck={false} value={address} placeholder="192.168.1.1"
                aria-describedby="v3-tether-address-hint" onChange={(event) => setAddress(event.currentTarget.value)} data-testid="v3-tether-address-input" />
              <span id="v3-tether-address-hint" className="v3-muted">{T.tetherAddressHint}</span>
            </label>
          )}
          {source === 'ftp' && (
            <FtpDetails credentials={credentials} inbox={null} onNewPassword={() => setCredentials(renewFtpPassword(deviceStorage()))} />
          )}
          <div className="v3-row">
            <button type="button" className="v3-primary" disabled={busy} onClick={() => { void begin(); }} data-testid="v3-tether-start">
              <Icon name="sensor" /><span>{busy ? T.tetherStarting : T.tetherStart}</span>
            </button>
            <button type="button" className="v3-button v3-quiet" disabled={busy} onClick={() => setPreview('liveShoot', false)} data-testid="v3-tether-off">
              <span>{T.tetherTurnOff}</span>
            </button>
          </div>
        </>
      )}
      {problem && <p className="v3-note" role="alert" data-testid="v3-tether-problem"><Icon name="warning" /> <span>{problem}</span></p>}
    </section>
  );
}
