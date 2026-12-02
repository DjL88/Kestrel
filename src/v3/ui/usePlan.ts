/**
 * Keeps V3's one plan state (plans.ts) up to date: asks the control plane for the account's credits when signed in and
 * online, keeps the answer for offline use, and forgets it on sign-out. Only App calls this. With the plans switch off
 * it does nothing at all: no import, no call, no storage.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { creditsFromServer } from '../../core/credits';
import { forgetCachedCredits, planState, plansOn, readCachedCredits, setPlanState, writeCachedCredits, type KnownCredits } from './plans';

/** `signedIn` is null until the account has been read, so a kept answer is never thrown away on the first paint. */
export function usePlanSync(signedIn: boolean | null, online: boolean): { refresh: () => void } {
  const on = useMemo(() => plansOn(), []);
  const [known, setKnown] = useState<KnownCredits | null>(() => (on ? readCachedCredits(Date.now()) : null));
  const [fresh, setFresh] = useState(false);
  const [paidHere, setPaidHere] = useState(false);

  const refresh = useCallback(() => {
    if (!on || signedIn !== true || !online) return;
    void Promise.all([import('../../providers/collabClient'), import('../../providers/firebaseAuth')]).then(async ([collab, auth]) => {
      const client = collab.collabClient(import.meta.env.VITE_KESTREL_CONTROL_PLANE_URL, () => auth.firebaseAuth.idToken());
      const body = await client.credits();
      const answer = creditsFromServer(body);
      if (!answer) return;
      const checkedAtMs = Date.now();
      writeCachedCredits(body, checkedAtMs);
      setKnown({ answer, checkedAtMs });
      setFresh(true);
    }).catch(() => undefined); // Not set up, offline or refused: the last answer (if any) stays, and the screens say when it was checked.
  }, [on, signedIn, online]);

  useEffect(() => { refresh(); }, [refresh]);

  useEffect(() => {
    if (!on) return;
    if (signedIn === null) return;
    if (signedIn === false) { forgetCachedCredits(); setKnown(null); setFresh(false); }
    // A Pro key or account grant on this device (signed and checked by licenceStore) counts as Pro, offline and signed out too.
    void import('../../providers/licenceStore').then((licence) => setPaidHere(licence.hasPaidPlan())).catch(() => undefined);
  }, [on, signedIn]);

  useEffect(() => {
    setPlanState(planState(on, signedIn === true, online, paidHere, known, fresh));
  }, [on, signedIn, online, paidHere, known, fresh]);

  // Cloud runs pay for cloud work while the plans switch is on and someone is signed in (src/providers/runTickets.ts).
  // Otherwise there is no source, and a service is reached with the shared token exactly as before. Hiding the page
  // settles what is held, so unused runs come back at once rather than when the ticket expires.
  useEffect(() => {
    if (!on || signedIn !== true) return;
    let gone = false;
    let release: (() => void) | null = null;
    void Promise.all([import('../../providers/collabClient'), import('../../providers/firebaseAuth'), import('../../providers/runTickets')]).then(([collab, auth, runs]) => {
      if (gone) return;
      const client = collab.collabClient(import.meta.env.VITE_KESTREL_CONTROL_PLANE_URL, () => auth.firebaseAuth.idToken());
      if (!client.configured || !client.reserveRuns || !client.settleRuns) return;
      const source = runs.createRunTickets({ reserve: client.reserveRuns, settle: client.settleRuns });
      runs.setRunTicketSource(source);
      const hidden = () => { if (document.visibilityState === 'hidden') void source.settleAll(); };
      document.addEventListener('visibilitychange', hidden);
      release = () => { document.removeEventListener('visibilitychange', hidden); runs.setRunTicketSource(null); };
    }).catch(() => undefined);
    return () => { gone = true; release?.(); };
  }, [on, signedIn]);

  return { refresh };
}
