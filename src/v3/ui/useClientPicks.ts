/**
 * The client's picks for the open shoot, for Choose. Asks only while Choose is open, online, and only when this shoot
 * sent a link from this device (Export › Send to a client): a shoot that sent none makes no request at all. Asks again
 * when the window comes back to the front. Links the server no longer knows (closed, expired) are forgotten.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { clientFeedback } from '../../providers/clientPicksClient';
import type { V3Photo } from '../contract';
import { clientPicked, forgetLink, linksFor, type ClientPicked, type LinkFeedback } from './clientPicksChoose';

export function useClientPicks({ projectId, photos, online, active }: { projectId: string | null; photos: readonly V3Photo[]; online: boolean; active: boolean }): ClientPicked | null {
  const [feedback, setFeedback] = useState<LinkFeedback[]>([]);
  const ask = useCallback(async () => {
    const links = linksFor(projectId);
    if (!active || !online || !links.length) { setFeedback([]); return; }
    const answer = await clientFeedback(links);
    if (!answer) return;
    for (const gone of answer.gone) forgetLink(gone);
    setFeedback(answer.links);
  }, [projectId, online, active]);
  useEffect(() => { void ask(); }, [ask]);
  useEffect(() => {
    const front = () => { if (document.visibilityState === 'visible') void ask(); };
    document.addEventListener('visibilitychange', front);
    return () => document.removeEventListener('visibilitychange', front);
  }, [ask]);
  return useMemo(() => (feedback.length ? clientPicked(photos, feedback) : null), [photos, feedback]);
}
