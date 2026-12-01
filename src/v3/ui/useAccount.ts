/**
 * Who is signed in, for V3's optional account, using V2's providers as they are: the launch profile the shared sign-in
 * writes (`providers/launchMemory`), the device's sign-in changes (`providers/firebaseAuth`) and sign out
 * (`providers/accountSignIn`). They load after the first paint, so V3 starts offline and signed out with no account code
 * in its way; a build without sign-in set up simply stays signed out.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { LaunchProfile } from '../../core/launchWelcome';

function subscribeOnline(listener: () => void) {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => { window.removeEventListener('online', listener); window.removeEventListener('offline', listener); };
}

export function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
}

export function useAccount() {
  // undefined until read, so the first-run line never flashes for someone already signed in.
  const [profile, setProfile] = useState<LaunchProfile | null | undefined>(undefined);
  const reread = useCallback(() => {
    void import('../../providers/launchMemory').then((memory) => setProfile(memory.readProfile())).catch(() => setProfile(null));
  }, []);

  useEffect(() => {
    reread();
    let stop: (() => void) | null = null;
    let stopped = false;
    void import('../../providers/firebaseAuth').then((auth) => {
      if (!stopped) stop = auth.onSignedInChange(reread);
    }).catch(() => undefined);
    // The private preview: the Google sign-in that opened it signs the account in too (providers/previewGateSignIn).
    void import('../../providers/previewGateSignIn').then((gate) => gate.startPreviewGateSignIn()).then((result) => {
      if (!stopped && result.kind === 'signed-in') reread();
    }).catch(() => undefined);
    return () => { stopped = true; stop?.(); };
  }, [reread]);

  /** Signs out here; resolves false when it could not (the screen says so and nothing local changes). */
  const signOut = useCallback(async (): Promise<boolean> => {
    try {
      const { signOutEverywhere } = await import('../../providers/accountSignIn');
      await signOutEverywhere();
      setProfile(null);
      return true;
    } catch {
      return false;
    }
  }, []);

  return { profile: profile ?? null, known: profile !== undefined, reread, signOut };
}
