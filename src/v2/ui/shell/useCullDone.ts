import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Photo, WorkspaceActions } from '../contract';
import { cullDoneCounts, cullDoneVisible, toReviewChanged, type CullDoneCounts } from '../../../core/cullMoments';
import { previewOn, previewsVersion, subscribePreviews } from '../../../core/previewFeatures';

export interface CullDoneState {
  counts: CullDoneCounts;
  /** Hides the card for this project until the end of the session (kept in memory only). */
  dismiss: () => void;
}

/**
 * The end-of-cull card (preview 'shootMoments', off by default). App calls this once, with the workspace's actions,
 * and hands the returned actions to every child: flag and decision changes made through them are the person's own,
 * whichever control they came from (keys, pad, gamepad, menus, the filmstrip, the grid, PairCompare). Auto cull and
 * other changes made inside the workspace do not pass through them, so they never show the card.
 *
 * `projectId` is null when no project's photos are being culled (the projects list, a collage).
 */
export function useCullDone(workspaceActions: WorkspaceActions, photos: readonly Photo[], projectId: string | null) {
  useSyncExternalStore(subscribePreviews, previewsVersion, previewsVersion);
  const on = previewOn('shootMoments');
  const decidedByPerson = useRef(new Set<string>());
  // With the preview off (the default) the wrapped actions only pass the call on: nothing is recorded.
  const onRef = useRef(on);
  onRef.current = on;
  const actions = useMemo<WorkspaceActions>(() => ({
    ...workspaceActions,
    toggleFlag: (photoIds) => {
      if (onRef.current) photoIds.forEach((id) => decidedByPerson.current.add(id));
      workspaceActions.toggleFlag(photoIds);
    },
    setDecision: (photoIds, decision) => {
      if (onRef.current) photoIds.forEach((id) => decidedByPerson.current.add(id));
      workspaceActions.setDecision(photoIds, decision);
    },
  }), [workspaceActions]);

  const dismissed = useRef(new Set<string>());
  // The card shows at most once per project in a session: reworking a decision afterwards does not bring it back.
  const shownOnce = useRef(new Set<string>());
  const last = useRef<{ projectId: string | null; photos: readonly Photo[] } | null>(null);
  const [shownFor, setShownFor] = useState<string | null>(null);
  useEffect(() => {
    if (!on) {
      // Off (the default): no work beyond remembering where things stand.
      last.current = { projectId, photos };
      decidedByPerson.current.clear();
      if (shownFor !== null) setShownFor(null);
      return;
    }
    const before = last.current && last.current.projectId === projectId ? last.current.photos : null;
    if (before === photos) return;
    last.current = { projectId, photos };
    const shown = shownFor !== null && shownFor === projectId;
    const next = projectId !== null && cullDoneVisible(shown, {
      before, after: photos, decidedByPerson: decidedByPerson.current,
      dismissed: dismissed.current.has(projectId), alreadyShown: shownOnce.current.has(projectId),
    });
    if (toReviewChanged(before, photos)) decidedByPerson.current.clear();
    if (next && projectId !== null) shownOnce.current.add(projectId);
    const target = next ? projectId : null;
    if (target !== shownFor) setShownFor(target);
  }, [photos, projectId, on, shownFor]);

  const dismiss = useCallback(() => {
    if (projectId) dismissed.current.add(projectId);
    setShownFor(null);
  }, [projectId]);
  const visible = on && projectId !== null && shownFor === projectId;
  const counts = useMemo(() => (visible ? cullDoneCounts(photos) : null), [visible, photos]);
  const cullDone: CullDoneState | null = visible && counts ? { counts, dismiss } : null;
  return { actions, cullDone, on };
}
