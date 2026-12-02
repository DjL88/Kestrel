/**
 * V3 Settings › Account once signed in, brought across from V2's Account settings: the email and whether it is verified
 * (with "Send the link again"), the plan on this device, V2's "Ways to sign in" (Google, Apple, Microsoft, email and
 * password, with Add) and V2's "Your data and your account" (Download my data, Delete my account with its 30 days to
 * change your mind). Loaded only when someone is signed in, so a signed-out V3 never loads account code.
 *
 * Nothing on this device is read or changed here. Offline it says so and waits; the plan still shows (it is read from
 * this device). Rules are in `accountFacts.ts`.
 */
import { useEffect, useState } from 'react';
import type { Session } from '../../core/cloudInterfaces';
import { licencePlan } from '../../core/licencePlan';
import { SignInMethodsPanel } from '../../components/SignInMethodsPanel';
import { AccountDataPanel } from '../../components/AccountDataPanel';
import { accountDataClient } from '../../providers/accountDataClient';
import { downloadExport } from '../../providers/browserExport';
import { firebaseAuth, resendAccountVerification } from '../../providers/firebaseAuth';
import { loadLicence, useLicence, useLicenceKnown } from '../../providers/licenceStore';
import { projectsText } from '../../i18n/areas/projects';
import { dataPanelState, emailCheck, planName, planOfflineUntil } from './accountFacts';
import { T, say } from './text';
import { appDateFormat } from './displayFormat';

let licenceRead = false;

export default function AccountDetails({ online }: { online: boolean }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [dataClient] = useState(() => accountDataClient(import.meta.env.VITE_KESTREL_CONTROL_PLANE_URL, () => firebaseAuth.idToken()));
  const licence = useLicence();
  const licenceKnown = useLicenceKnown();

  useEffect(() => {
    let live = true;
    void firebaseAuth.current().then((current) => { if (live) setSession(current); }, () => { if (live) setSession(null); });
    // V3 does not read the licence at launch (nothing local waits for it); read it once, here, from this device.
    if (!licenceRead) { licenceRead = true; void loadLicence().catch(() => undefined); }
    return () => { live = false; };
  }, []);

  const plan = licenceKnown ? planName(licencePlan(licence)) : 'checking';
  const until = licenceKnown ? planOfflineUntil(licencePlan(licence)) : null;
  const check = emailCheck(session ?? null);
  const data = dataPanelState(online, dataClient.configured);
  const day = (ms: number) => appDateFormat({ dateStyle: 'long' }).format(ms);

  async function resend() {
    if (busy || !online) return;
    setBusy(true);
    try {
      const result = await resendAccountVerification();
      if (result === 'already_verified') {
        setNote(T.accountAlreadyVerified);
        setSession(await firebaseAuth.current().catch(() => session ?? null));
      } else setNote(T.accountVerificationSent);
    } catch {
      setNote(T.accountVerificationFailed);
    } finally { setBusy(false); }
  }

  return (
    <div className="v3-account-details" data-testid="v3-account-details">
      {session === undefined && <p className="v3-muted" role="status">{T.accountReading}</p>}
      {session && (
        <div className="v3-account-facts">
          <p data-testid="v3-account-way">{say('accountSignedInWith', { way: projectsText.accountLinks[session.provider] })}</p>
          {session.email && <p data-testid="v3-account-email">{say('accountEmailLine', { email: session.email })}</p>}
          {check === 'verified' && <p data-testid="v3-account-verified">{T.accountEmailVerified}</p>}
          {check === 'unverified' && (
            <div className="v3-row" data-testid="v3-account-unverified">
              <p>{T.accountEmailUnverified}</p>
              <button type="button" className="v3-shell-button" disabled={!online || busy} onClick={() => void resend()}>{T.accountResendVerification}</button>
            </div>
          )}
        </div>
      )}
      <div data-testid="v3-account-plan" data-plan={plan}>
        <p><strong>{plan === 'pro' ? T.accountPlanPro : plan === 'basic' ? T.accountPlanBasic : T.accountPlanChecking}</strong></p>
        {until !== null && <p className="v3-muted">{say('accountPlanOfflineUntil', { date: day(until) })}</p>}
      </div>
      {!online && <p className="v3-muted" role="status" data-testid="v3-account-offline">{T.accountOffline}</p>}
      {session && (
        <SignInMethodsPanel key={session.accountId} disabled={!online || busy} hasEmail={Boolean(session.email)} className="v3-shell-button" onNote={setNote} />
      )}
      {session && data === 'ready' && (
        <AccountDataPanel key={'data-' + session.accountId} client={dataClient} disabled={!online || busy} className="v3-shell-button" onNote={setNote} save={downloadExport} />
      )}
      {data === 'unavailable' && <p className="v3-muted" data-testid="v3-account-data-unavailable">{T.accountDataUnavailable}</p>}
      <p className="v3-muted">{projectsText.accountLinks.localStay}</p>
      {note && <p role="status" aria-live="polite" data-testid="v3-account-note">{note}</p>}
    </div>
  );
}
