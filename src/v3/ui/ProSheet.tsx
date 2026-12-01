/**
 * Pro, kept from V2 and switched off in V3 ("Pro TBC"). The shell mounts this sheet only when `proScreensOn()` is true,
 * which needs the existing Pro flag turned on by a verified admin flag; V3 loads none, so today it is never mounted and
 * its code is never fetched. When it is on it shows V2's own screens unchanged: "Choose a plan" and "Check and pay"
 * (`BuyProPanel`, Paddle checkout on the website, prices from the pricing matrix) and "Cloud credit" (`CloudUsagePanel`
 * with V2's top-up). No price, key or payment setting lives here. The plans switch (plans.ts, off by default) also mounts
 * it, for Settings › Plan and credits' Upgrade to Pro and Top up.
 */
import { Suspense, lazy } from 'react';
import { Sheet } from './Sheet';
import { T } from './text';

const ProPanels = lazy(() => import('./ProPanels'));

export function ProSheet({ open, online, signedIn, onClose, onSignIn }: {
  open: boolean;
  online: boolean;
  signedIn: boolean;
  onClose: () => void;
  onSignIn: () => void;
}) {
  return (
    <Sheet open={open} title={T.proHeading} onClose={onClose} testId="v3-pro-sheet" wide>
      {!signedIn ? (
        <div className="v3-account-panel">
          <p>{T.proNeedsAccount}</p>
          <button type="button" className="v3-primary" onClick={onSignIn}>{T.accountSignIn}</button>
        </div>
      ) : open && (
        <Suspense fallback={<p className="v3-muted" role="status">…</p>}>
          <ProPanels online={online} />
        </Suspense>
      )}
    </Sheet>
  );
}
