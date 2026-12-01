/**
 * The per-save cloud confirmation for Share (cloudSave.ts decides; this asks). Cloud processing off: the save simply
 * starts on this device, as it always has. On: the service is asked what it can do, and only a save that is estimated
 * clearly faster in the cloud is offered, with the consent words, the estimate and the break-even, and two plain
 * choices: Send and save, or Save on this device. Nothing leaves the device before Send.
 */
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { cloudConsentPoints, type ProcessingServiceAbout } from '../../../core/processingTarget';
import { fetchServiceAbout } from '../../../providers/processingRunner';
import { readMeasuredUplink, readProcessingSettings, readProcessingToken, recordUplink } from '../../../providers/processingSettings';
import type { V3CloudRoute, V3ExportFormat, V3Photo } from '../../contract';
import { confirmCloudJob, decideCloudSave, routeFor, type CloudSaveDecision } from '../cloudSave';
import { Sheet } from '../Sheet';
import { T } from '../text';
import { sharedConnectivity } from '../../../providers/connectivity';
import { hybridLedger } from '../../../providers/hybridPipeline';

type Asking = Extract<CloudSaveDecision, { use: 'ask' }> & { service: ProcessingServiceAbout; endpoint: string; start: (route?: V3CloudRoute) => void };

export function useCloudSave(tell: (tone: 'info' | 'error' | 'done', text: string) => void): {
  save: (photos: readonly V3Photo[], file: V3ExportFormat, quality: number, start: (route?: V3CloudRoute) => void) => void;
  sheet: ReactNode;
} {
  const [asking, setAsking] = useState<Asking | null>(null);
  const busy = useRef(false);

  const save = useCallback((photos: readonly V3Photo[], file: V3ExportFormat, quality: number, start: (route?: V3CloudRoute) => void) => {
    const settings = readProcessingSettings();
    if (!settings.cloudEnabled || !settings.endpoint) { start(); return; }
    if (busy.current) return;
    busy.current = true;
    const link = sharedConnectivity(() => readProcessingSettings().endpoint);
    const offline = () => {
      // No connection (or no answer): the save runs here at once, and Jobs says so. Nothing is asked or sent.
      link.reportFailure(link.snapshot().online ? 'timeout' : 'offline');
      for (let i = 0; i < photos.length; i += 1) hybridLedger.record('export', 'device', link.snapshot().online ? 'timeout' : 'offline');
      tell('info', link.snapshot().online ? T.cloudTimeoutBadge : T.cloudOfflineBadge);
      start();
    };
    if (!link.snapshot().online) { busy.current = false; offline(); return; }
    void fetchServiceAbout(settings.endpoint, { signal: AbortSignal.timeout(5_000) }).then((service) => {
      busy.current = false;
      if (!service) { offline(); return; }
      link.reportSuccess();
      const decision = decideCloudSave({ photos, file, quality, settings, service, uplinkBytesPerSecond: readMeasuredUplink() });
      if (decision.use === 'device') {
        if (decision.why === 'slower') tell('info', `${T.cloudNotFaster} ${decision.estimate?.words ?? ''}`.trim());
        else if (decision.why === 'blocked' && decision.plan?.blocked) tell('info', `${decision.plan.blocked} ${T.placeDevice}.`);
        start();
        return;
      }
      setAsking({ ...decision, service: service!, endpoint: settings.endpoint!, start });
    });
  }, [tell]);

  /** Closed without choosing (Esc or ✕): nothing starts, and the person is told so. */
  const close = () => { setAsking(null); tell('info', T.cloudNothingSent); };
  const send = () => {
    if (!asking) return;
    const consent = confirmCloudJob(asking.plan, Date.now());
    const route = routeFor(asking.plan, consent, asking.service, asking.endpoint, {
      token: readProcessingToken(), stillOn: () => readProcessingSettings().cloudEnabled, onSent: (bytes, ms) => recordUplink(bytes, ms),
    });
    const { start } = asking;
    setAsking(null);
    start(route);
  };
  const here = () => { const start = asking?.start; setAsking(null); start?.(); };

  const sheet = (
    <Sheet open={!!asking} title={T.cloudConfirmHeading} onClose={close} testId="v3-cloud-confirm">
      {asking && (
        <div className="v3-cloud-confirm">
          {(() => {
            const [question, ...points] = cloudConsentPoints(asking.plan.kind, asking.plan.run.length, asking.plan.bytesToSend, asking.plan.staysOnDevice.length);
            return (
              <div data-testid="v3-cloud-consent">
                <p>{question}</p>
                <ul className="v3-plain-list">{points.map((point) => <li key={point}>{point}</li>)}</ul>
              </div>
            );
          })()}
          {asking.plan.estimate && (
            <ul className="v3-plain-list v3-muted">
              <li>{asking.plan.estimate.send}</li>
              <li>{asking.plan.estimate.back}</li>
              <li>{asking.plan.estimate.time}</li>
              <li>{asking.plan.estimate.cost}</li>
            </ul>
          )}
          <p data-testid="v3-cloud-estimate">{asking.estimate.words}</p>
          {asking.plan.staysOnDevice.length > 0 && (
            <ul className="v3-plain-list v3-muted">
              {asking.plan.staysOnDevice.map((item) => <li key={item.file.id}>{item.file.name}: {item.reason}</li>)}
            </ul>
          )}
          <div className="v3-row-buttons">
            <button type="button" className="v3-shell-button v3-primary" onClick={send} data-testid="v3-cloud-send">{T.cloudSend}</button>
            <button type="button" className="v3-shell-button" onClick={here} data-testid="v3-cloud-here">{T.cloudHere}</button>
          </div>
        </div>
      )}
    </Sheet>
  );
  return { save, sheet };
}
