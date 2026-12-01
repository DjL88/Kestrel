/**
 * Shoot tethered › Camera (owner, 1 Dec 2026: remote control; V2 was read-only): live view, Take a picture, and the main
 * settings (aperture, shutter speed, ISO, focus mode, drive mode) read from the camera and changed from InFlight. Every
 * change is listed and the last one can be undone (the camera is set back to the value it had). Only these settings
 * are ever changed; nothing is deleted or formatted (core/ptpControl.ts). A setting the camera will not let a computer
 * change just now (its mode dial decides it) is shown, not offered. Not verified on a camera yet.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { settingWords, type CameraControls, type SettingChange, type SettingId, type SettingState } from '../../core/ptpControl';
import { Icon } from './Icons';
import { T, say } from './text';

const NAME: Record<SettingId, 'camAperture' | 'camShutter' | 'camIso' | 'camFocus' | 'camDrive'> = {
  aperture: 'camAperture', shutter: 'camShutter', iso: 'camIso', focusMode: 'camFocus', driveMode: 'camDrive',
};

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Live view: one picture at a time, the next asked for only once the last has been shown (never a queue). */
function LiveView({ controls }: { controls: CameraControls }) {
  const [url, setUrl] = useState<string | null>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!on) return undefined;
    let stopped = false;
    let last: string | null = null;
    const next = async () => {
      while (!stopped) {
        const jpeg = await controls.liveView().catch(() => null);
        if (stopped) break;
        if (jpeg) {
          const made = URL.createObjectURL(new Blob([jpeg.slice()], { type: 'image/jpeg' }));
          setUrl(made);
          if (last) URL.revokeObjectURL(last);
          last = made;
        }
        await new Promise((resolve) => setTimeout(resolve, jpeg ? 120 : 500));
      }
    };
    void next();
    return () => {
      stopped = true;
      void controls.endLiveView();
      if (last) URL.revokeObjectURL(last);
      setUrl(null);
    };
  }, [on, controls]);
  if (!controls.canLiveView) return null;
  return (
    <div className="v3-camera-live">
      <button type="button" className="v3-button" aria-pressed={on} onClick={() => setOn((v) => !v)} data-testid="v3-camera-live">
        <Icon name="eye" /><span>{on ? T.camLiveViewOff : T.camLiveView}</span>
      </button>
      {on && url && <img className="v3-camera-live-picture" src={url} alt={T.camLiveViewAlt} data-testid="v3-camera-live-picture" />}
    </div>
  );
}

export function CameraPanel({ controls }: { controls: CameraControls }) {
  const [settings, setSettings] = useState<SettingState[] | null>(null);
  const [history, setHistory] = useState<readonly SettingChange[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const reread = useCallback(async () => {
    const next = await controls.settings().catch(() => []);
    if (alive.current) { setSettings(next); setHistory([...controls.history()]); }
  }, [controls]);
  useEffect(() => { void reread(); }, [reread]);

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setProblem(null);
    try { await work(); } catch (error) { if (alive.current) setProblem(say('camCouldNot', { reason: reason(error) })); }
    finally { if (alive.current) setBusy(false); await reread(); }
  };

  return (
    <section className="v3-camera" aria-labelledby="v3-camera-title" data-testid="v3-camera">
      <h4 id="v3-camera-title" className="v3-small-heading">{T.camHeading}</h4>
      <div className="v3-row">
        <button type="button" className="v3-primary" disabled={busy} title={T.camTakePictureTip} onClick={() => { void run(() => controls.capture()); }} data-testid="v3-camera-shutter">
          <Icon name="sensor" /><span>{T.camTakePicture}</span>
        </button>
      </div>
      <LiveView controls={controls} />
      {settings && settings.length === 0 && <p className="v3-muted">{T.camNoControls}</p>}
      {settings && settings.length > 0 && (
        <dl className="v3-camera-settings">
          {settings.map((setting) => (
            <div key={setting.id} className="v3-camera-setting" data-testid={`v3-camera-${setting.id}`}>
              <dt><label htmlFor={`v3-camera-${setting.id}-choice`}>{T[NAME[setting.id]]}</label></dt>
              <dd>
                {setting.desc.writable && setting.desc.choices.length > 1 ? (
                  <select id={`v3-camera-${setting.id}-choice`} value={setting.desc.current} disabled={busy}
                    onChange={(event) => { const value = Number(event.currentTarget.value); void run(() => controls.change(setting.id, value)); }}>
                    {setting.desc.choices.map((value) => <option key={value} value={value}>{settingWords(setting.id, value)}</option>)}
                  </select>
                ) : (
                  <span id={`v3-camera-${setting.id}-choice`}>{setting.words} <span className="v3-muted">· {T.camLocked}</span></span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {history.length > 0 && (
        <div className="v3-camera-history" data-testid="v3-camera-history">
          <p className="v3-small-heading">{T.camChangesHeading}</p>
          <ul>
            {history.map((change, index) => (
              <li key={`${change.id}-${index}`}>{say('camChanged', { setting: T[NAME[change.id]], before: settingWords(change.id, change.before), after: settingWords(change.id, change.after) })}</li>
            ))}
          </ul>
          <button type="button" className="v3-button" disabled={busy} onClick={() => { void run(() => controls.undo()); }} data-testid="v3-camera-undo">
            <Icon name="undo" /><span>{T.camUndo}</span>
          </button>
        </div>
      )}
      <p className="v3-muted">{T.camOnlyThese}</p>
      {problem && <p className="v3-note" role="alert" data-testid="v3-camera-problem"><Icon name="warning" /> <span>{problem}</span></p>}
    </section>
  );
}
