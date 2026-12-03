/**
 * Before V3 starts: this device's web engine is too old to read photos (src/core/webEngine.ts; Safari before 16.4 on an
 * un-updated Mac, or an old browser). Said plainly, with what to do; nothing else starts and nothing is changed.
 */
import { isDesktopApp } from '../../providers/desktopShell';
import { T } from './text';

export function EngineTooOld() {
  return (
    <div className="inflight-v2 v3-root" data-v2-theme="dark">
      <section className="v3-empty-screen" role="alert" data-testid="v3-engine-too-old">
        <h1>{T.engineTooOldTitle}</h1>
        <p>{isDesktopApp() ? T.engineTooOldApp : T.engineTooOldBrowser}</p>
        <p>{T.engineTooOldSafe}</p>
      </section>
    </div>
  );
}
