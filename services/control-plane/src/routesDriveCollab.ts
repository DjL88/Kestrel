/**
 * Collaboration on the person's own drive (owner decision, 1 Dec 2026). The project lives on their Google Drive or
 * OneDrive; this server keeps nothing of it. The one route here tells the app whether to offer "Share this project" at
 * all (the `collaboration` switch, off in production) and whether this account may start a share (Pro).
 */
import type { Route } from './http.ts';
import type { AppContext } from './appContext.ts';
import { RELAY_PATH } from '../../../src/core/driveCollab.ts';

export function driveCollabRoutes(ctx: AppContext): Route[] {
  const { bearer, switchOn, accountIsPro } = ctx;
  return [{
    method: 'GET', path: '/v1/me/drive-collab/status', summary: 'Whether sharing a project on your own drive is offered here, and whether this account may start one', auth: 'user',
    handler: async (req) => {
      const claims = await bearer(req);
      const available = await switchOn('collaboration');
      return { status: 200, body: { available, pro: available ? await accountIsPro(claims.sub) : false, relayPath: available ? RELAY_PATH : null } };
    },
  }];
}
