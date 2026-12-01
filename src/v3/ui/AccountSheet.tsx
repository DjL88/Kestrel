/**
 * Optional account for V3, brought across from V2. "Sign in or create an account" runs V2's own sign-in panel
 * (`v2/ui/screens/LaunchSignInPanel`: Apple, Google, Microsoft where offered, then email; sign in is also sign up), loaded
 * only when the sheet opens. After signing in the same sheet says "Welcome back" with V2's outcome line and offers Carry
 * on. Offline, V2's panel disables every way in and says why; if the panel's own code cannot load offline, the sheet says
 * sign-in waits for a connection. Nothing in V3 waits for an account.
 */
import { Suspense, lazy, useEffect, useRef, useState, type ComponentType, type LazyExoticComponent, type MutableRefObject, type ReactNode } from 'react';
import { Icon } from './Icons';
import { Sheet } from './Sheet';
import { T, say } from './text';
import { PreviewGateSignOut } from '../../components/PreviewGateSignOut';

type PanelProps = { online: boolean; backRef: MutableRefObject<(() => void) | null>; onClose: () => void; onSignedIn: (line: string) => void };

/**
 * V2's panel, loaded when the sheet first opens. If its code cannot load (a web page that went offline before fetching
 * it), the sheet says so in words instead of taking the screen down, and the next opening tries again.
 */
const loadPanel = (): LazyExoticComponent<ComponentType<PanelProps>> => lazy<ComponentType<PanelProps>>(() => import('../../v2/ui/screens/LaunchSignInPanel').catch(() => {
  SignInPanel = loadPanel();
  return { default: PanelMissing };
}));
let SignInPanel = loadPanel();

function PanelMissing({ online }: PanelProps) {
  return <p className="v3-muted" role="status" data-testid="v3-sign-in-unloaded">{online ? T.offlinePartFailed : T.offlineSignIn}</p>;
}

type Details = ComponentType<{ online: boolean }>;

/**
 * The signed-in account screen, loaded only when someone is signed in. Not `lazy()`: on the web a page opened offline
 * may not have that code yet, and a failed `lazy()` import would take the whole app down. Here a failed load simply
 * shows the offline line and is tried again when the connection comes back.
 */
function useAccountDetails(signedIn: boolean, online: boolean): Details | null {
  const [details, setDetails] = useState<Details | null>(null);
  useEffect(() => {
    if (!signedIn || details) return;
    let live = true;
    import('./AccountDetails').then((module) => { if (live) setDetails(() => module.default); }, () => undefined);
    return () => { live = false; };
  }, [signedIn, online, details]);
  return details;
}

export function AccountSheet({ open, online, greeting, onClose, onSignedIn, onCarryOn }: {
  open: boolean;
  online: boolean;
  /** "Welcome back, Sam" once signed in. */
  greeting: string | null;
  onClose: () => void;
  onSignedIn: () => void;
  onCarryOn: () => void;
}) {
  const [view, setView] = useState<'sign-in' | 'welcome'>('sign-in');
  const [note, setNote] = useState('');
  const back = useRef<(() => void) | null>(null) as MutableRefObject<(() => void) | null>;
  const close = () => { setView('sign-in'); setNote(''); onClose(); };
  return (
    <Sheet open={open} title={view === 'welcome' ? T.welcomeBack : T.accountSignIn} onClose={close} testId="v3-account-sheet">
      {view === 'sign-in' ? (
        <div className="v3-account-panel" data-testid="v3-sign-in">
          <p className="v3-muted">{T.accountSheetIntro}</p>
          {open && (
            <Suspense fallback={<p className="v3-muted" role="status">…</p>}>
              <SignInPanel online={online} backRef={back} onClose={close}
                onSignedIn={(line) => { setNote(line); setView('welcome'); onSignedIn(); }} />
            </Suspense>
          )}
        </div>
      ) : (
        <div className="v3-account-panel" data-testid="v3-welcome-back-sheet">
          <h3>{greeting ?? T.welcomeBack}</h3>
          {note && <p role="status">{note}</p>}
          <button type="button" className="v3-primary v3-wide" data-autofocus onClick={() => { close(); onCarryOn(); }}>
            <span>{T.projectsCarryOn}</span><Icon name="right" />
          </button>
        </div>
      )}
    </Sheet>
  );
}

/**
 * Settings › Account: optional, says so, and opens sign-in; Plans only when Pro is switched on. Signed in, it also shows
 * the account itself (`AccountDetails`: email, plan, ways to sign in, download my data, delete my account), loaded then.
 */
export function AccountSection({ greetingName, online, onSignIn, onSignOut, proOn, onPlans, plans = null }: {
  /** Signed in: the name (or '' when the account has none); signed out: null. */
  greetingName: string | null;
  online: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  proOn: boolean;
  onPlans: () => void;
  /** Plan and credits (PlanSection), only while the plans switch is on. */
  plans?: ReactNode;
}) {
  const signedIn = greetingName !== null;
  const AccountDetails = useAccountDetails(signedIn, online);
  return (
    <section className="v3-settings-section" aria-labelledby="v3-set-account" data-testid="v3-account-section">
      <h3 id="v3-set-account">{T.accountHeading}</h3>
      <p>{signedIn ? (greetingName ? say('accountSignedInAs', { name: greetingName }) : T.accountSignedInNoName) : T.accountSignedOut}</p>
      <p className="v3-muted">{T.accountOptional}</p>
      {signedIn && (AccountDetails
        ? <AccountDetails online={online} />
        : <p className="v3-muted" role="status" data-testid="v3-account-details-waiting">{online ? T.accountReading : T.accountOffline}</p>)}
      <div className="v3-row">
        {signedIn
          ? <><button type="button" className="v3-shell-button" onClick={onSignOut}>{T.accountSignOut}</button><PreviewGateSignOut className="v3-shell-button" /></>
          : <button type="button" className="v3-shell-button" onClick={onSignIn} data-testid="v3-account-sign-in" title={T.accountSheetIntro}>{T.accountSignIn}</button>}
        {proOn && <button type="button" className="v3-shell-button" onClick={onPlans} data-testid="v3-pro-plans">{T.proPlans}</button>}
      </div>
      {plans}
    </section>
  );
}
