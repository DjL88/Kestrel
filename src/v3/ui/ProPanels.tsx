/**
 * V2's Pro screens, imported as they are, under V3 headings: "Choose a plan" and "Check and pay" (BuyProPanel) and
 * "Cloud credit" (CloudUsagePanel with useCloudTopUp). Loaded only from ProSheet, which is mounted only when Pro is on.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { BuyProPanel } from '../../components/BuyProPanel';
import { usageFromServer, type CloudUsage } from '../../core/cloudPlan';
import { collabClient } from '../../providers/collabClient';
import { firebaseAuth } from '../../providers/firebaseAuth';
import { linkLicenceOutcome } from '../../providers/accountSignIn';
import CloudUsagePanel from '../../v2/ui/panels/CloudUsagePanel';
import { useCloudTopUp } from '../../v2/ui/useCloudTopUp';
import { T } from './text';

export default function ProPanels({ online }: { online: boolean }) {
  const sharing = useMemo(() => collabClient(import.meta.env.VITE_KESTREL_CONTROL_PLANE_URL, () => firebaseAuth.idToken()), []);
  const [usage, setUsage] = useState<CloudUsage | null>(null);
  const reread = useCallback(() => {
    sharing.usage().then((body) => setUsage(usageFromServer(body, Date.now()))).catch(() => setUsage(null));
  }, [sharing]);
  useEffect(() => { if (online) reread(); }, [online, reread]);
  const topUp = useCloudTopUp(reread);
  const paid = useCallback(async () => { await linkLicenceOutcome().catch(() => undefined); }, []);
  return (
    <div className="v3-pro-panels inflight-account">
      <section aria-label={`${T.proChoosePlan} · ${T.proCheckPay}`} data-testid="v3-pro-plan">
        <h3 className="v3-section-heading">{T.proChoosePlan}</h3>
        <BuyProPanel offline={!online} onPaid={paid} />
      </section>
      <section aria-labelledby="v3-pro-credit" data-testid="v3-pro-credit">
        <h3 id="v3-pro-credit" className="v3-section-heading">{T.proCloudCredit}</h3>
        {usage && <CloudUsagePanel usage={usage} onTopUp={topUp.topUp} topUpBusy={topUp.busy} topUpNote={topUp.note} />}
      </section>
    </div>
  );
}
