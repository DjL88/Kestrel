/**
 * The preview's single sign-on against a stubbed gate (tests/v2-dev-preview-sso.spec.ts). The page moves itself to
 * /V2Proto/… (?at=), so the real provider sees the preview's path and POSTs to the stubbed hand-off endpoint with the
 * real fetch. Firebase is stood in for (this dev build has no sign-in set up): the stand-in records which credential it
 * was given. Then the real shared sign-in panel and the real "Sign out of the preview too" button are mounted.
 * Served only by the Vite dev server.
 */
import '../../src/index.css';
import '../../src/v2/ui/v2.css';
import { useRef, useState, type MutableRefObject } from 'react';
import { createRoot } from 'react-dom/client';
import type { Session } from '../../src/core/cloudInterfaces';

const params = new URLSearchParams(location.search);
history.replaceState(null, '', params.get('at') || '/V2Proto/');
const record = window as unknown as { gateResult?: unknown; usedCredential?: string | null };
record.usedCredential = null;
const session = (email: string): Session => ({ accountId: 'uid', provider: 'google', email, expiresAtMs: Date.now() + 60_000 });

const { startPreviewGateSignIn } = await import('../../src/providers/previewGateSignIn');
const { default: LaunchSignInPanel } = await import('../../src/v2/ui/screens/LaunchSignInPanel');
const { PreviewGateSignOut } = await import('../../src/components/PreviewGateSignOut');

record.gateResult = await startPreviewGateSignIn({
  configured: () => true,
  current: async () => null,
  signInWithIdToken: async (credential) => {
    record.usedCredential = credential;
    return { kind: 'signed-in', session: session(params.get('firebaseEmail') || 'owner@example.test'), licence: { outcome: 'free', linked: null, attached: null } };
  },
  signOut: async () => { record.usedCredential = 'signed-out-again'; },
});

function Harness() {
  const back = useRef<(() => void) | null>(null) as MutableRefObject<(() => void) | null>;
  const [line, setLine] = useState('');
  return (
    <main style={{ maxWidth: 420, margin: '24px auto' }}>
      <p data-testid="gate-result">{JSON.stringify(record.gateResult)}</p>
      <LaunchSignInPanel online backRef={back} onClose={() => undefined} onSignedIn={(note) => setLine(note)} />
      <p>{line}</p>
      <PreviewGateSignOut className="underline" />
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<Harness />);
