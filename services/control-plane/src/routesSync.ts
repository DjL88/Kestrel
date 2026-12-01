/**
 * /v1/sync: "Your drives and projects on your other devices" (owner, 1 Dec 2026). Signed in, Pro, and only while the
 * owner's `account-sync` switch is on (off in production until plans go live). Reading and writing need both; "Stop
 * syncing and delete" (DELETE /v1/sync) always works, whatever the plan or switch, so a person can always take it back.
 * What may be kept, and how two devices merge, is decided in src/core/accountSync.ts (accountSync.ts here stores it).
 */
import { z } from 'zod';
import type { Route } from './http.ts';
import { ApiError, parseJson } from './http.ts';
import type { AppContext } from './appContext.ts';
import { SyncRefusal, type AccountSyncStore } from './accountSync.ts';

const Body = z.unknown();
const PhotosBody = z.object({ photos: z.array(z.unknown()).max(400) }).strict();

export function syncRoutes(ctx: AppContext): Route[] {
  const { options, bearer, switchOn, accountIsPro, audit } = ctx;
  const store = (): AccountSyncStore => {
    if (!options.accountSync) throw new ApiError(503, 'SYNC_NOT_CONFIGURED', 'Keeping your drives and projects with your account is not set up on this server.', true);
    return options.accountSync;
  };
  /** Signed in, the switch on, and Pro. Returns the account. */
  async function allowed(req: Parameters<Route['handler']>[0]): Promise<string> {
    const claims = await bearer(req);
    store();
    if (!(await switchOn('account-sync'))) throw new ApiError(503, 'SYNC_OFF', 'Keeping your drives and projects on your other devices is switched off for now. Everything on this device is unaffected.', true);
    if (!(await accountIsPro(claims.sub))) throw new ApiError(403, 'SYNC_NOT_PRO', 'Your drives and projects on your other devices is part of Pro. On the free plan they stay on this device.');
    return claims.sub;
  }
  const refusal = async <T>(work: () => Promise<T>): Promise<T> => {
    try { return await work(); } catch (error) {
      if (error instanceof SyncRefusal) throw new ApiError(error.status, error.code, error.message);
      throw error;
    }
  };

  return [
    {
      method: 'GET', path: '/v1/sync', summary: 'Pro: the drives, Copy to destinations and projects kept with this account (no photos, no passwords)', auth: 'user',
      handler: async (req) => {
        const accountId = await allowed(req);
        return { status: 200, body: { setup: await store().setup(accountId), projects: await store().projects(accountId) } };
      },
    },
    {
      method: 'POST', path: '/v1/sync/setup', summary: 'Pro: keep the connected drives and Copy to destinations (never a password or sign-in)', auth: 'user', body: Body,
      handler: async (req) => {
        const accountId = await allowed(req);
        return { status: 200, body: { setup: await store().putSetup(accountId, parseJson(Body, req.rawBody)) } };
      },
    },
    {
      method: 'POST', path: '/v1/sync/projects/:id', summary: 'Pro: keep one project (title, counts and where its photos are; never a cover or photo)', auth: 'user', body: Body,
      handler: async (req, params) => {
        const accountId = await allowed(req);
        const body = parseJson(Body, req.rawBody) as Record<string, unknown> | null;
        const project = await refusal(() => store().putProject(accountId, { ...(body ?? {}), id: params.id }));
        return { status: 200, body: { project } };
      },
    },
    {
      method: 'GET', path: '/v1/sync/projects/:id/photos', summary: 'Pro: one project\'s photo choices and recipes changed since a time', auth: 'user',
      handler: async (req, params) => {
        const accountId = await allowed(req);
        const since = Number(req.query.get('since') ?? 0);
        return { status: 200, body: { photos: await store().photos(accountId, params.id, Number.isFinite(since) ? since : 0) } };
      },
    },
    {
      method: 'POST', path: '/v1/sync/projects/:id/photos', summary: 'Pro: merge this device\'s photo choices and recipes (later change wins, field by field)', auth: 'user', body: PhotosBody,
      handler: async (req, params) => {
        const accountId = await allowed(req);
        const { photos } = parseJson(PhotosBody, req.rawBody);
        return { status: 200, body: { photos: await refusal(() => store().mergePhotos(accountId, params.id, photos)) } };
      },
    },
    {
      method: 'POST', path: '/v1/sync/projects/:id/delete', summary: 'Pro: stop keeping one project with this account', auth: 'user',
      handler: async (req, params) => {
        const accountId = await allowed(req);
        return { status: 200, body: { removedPhotos: await store().deleteProject(accountId, params.id) } };
      },
    },
    {
      // Always available to the signed-in person, whatever the plan or switch: what is kept can always be taken back.
      method: 'POST', path: '/v1/sync/delete', summary: 'Stop syncing and delete everything kept with this account (this device is untouched)', auth: 'user',
      handler: async (req) => {
        const claims = await bearer(req);
        const removed = options.accountSync ? await options.accountSync.forget(claims.sub) : 0;
        await audit(claims.sub, 'sync.delete', 'allowed', `${removed} records`);
        return { status: 200, body: { removed } };
      },
    },
  ];
}
