/**
 * Client picks on previews (owner-approved, 1 Dec 2026): a photographer sends chosen photos to a client as sized
 * previews behind an unguessable link, and the client's favourites and approvals come back. The same client galleries
 * as shared projects use (gallery.ts, the public /gallery page and /v1/gallery/open), but owned by the account itself
 * (`own:<account>`), so no shared project is needed and collaboration stays paused.
 *
 * Creating one and uploading its previews need Pro and the owner's `client-picks` switch (off in production). Listing,
 * reading the client's feedback and revoking always work for the owner, so a link can always be taken down. Previews count
 * towards the person's own storage (Pro includes 2.5 GB); expiry (30 days by default) or revoking deletes them.
 */
import type { Route } from './http.ts';
import { ApiError, parseJson } from './http.ts';
import type { AppContext } from './appContext.ts';
import { Schemas } from './appShared.ts';
import { freeStorageFor, storageAllowsUpload } from './cloudStorageBilling.ts';
import { GalleryRefusal, type GalleryStore } from './gallery.ts';

/** The gallery "project" of an account's own client galleries. */
export const ownGalleries = (accountId: string) => `own:${accountId}`;

export function meGalleryRoutes(ctx: AppContext): Route[] {
  const { options, bearer, switchOn, accountIsPro, accountStoredBytes, settleStorage, audit, now } = ctx;
  const store = (): GalleryStore => {
    if (!options.gallery) throw new ApiError(503, 'GALLERY_NOT_CONFIGURED', 'Sending photos to a client is not set up on this server yet.', true);
    return options.gallery;
  };
  const refusal = async <T>(work: () => Promise<T>): Promise<T> => {
    try { return await work(); } catch (error) {
      if (error instanceof GalleryRefusal) throw new ApiError(error.status, error.code, error.message);
      throw error;
    }
  };
  /** Signed in, Pro, and the owner's switch on: what sending new photos needs. */
  async function mayPublish(req: Parameters<Route['handler']>[0]): Promise<string> {
    const claims = await bearer(req);
    store();
    if (!(await switchOn('client-picks'))) throw new ApiError(503, 'CLIENT_PICKS_OFF', 'Sending photos to a client is switched off for now. Links already sent keep working until they expire.', true);
    if (!(await accountIsPro(claims.sub))) throw new ApiError(403, 'CLIENT_PICKS_NOT_PRO', 'Sending photos to a client for picks is part of Pro.');
    return claims.sub;
  }
  /** This account's own gallery, or 404 (never someone else's, never a shared project's). */
  async function mine(req: Parameters<Route['handler']>[0], galleryId: string) {
    const claims = await bearer(req);
    const g = await refusal(() => store().get(galleryId));
    if (g.projectId !== ownGalleries(claims.sub)) throw new ApiError(404, 'NOT_FOUND', 'That link is not one of yours.');
    return { accountId: claims.sub, g };
  }

  return [
    {
      // Whether to offer "Send to a client for picks" at all, and whether this account may (never an error for a plan).
      method: 'GET', path: '/v1/me/galleries/status', summary: 'Whether sending photos to a client is offered here, and whether this account may', auth: 'user',
      handler: async (req) => {
        const claims = await bearer(req);
        const available = !!options.gallery && (await switchOn('client-picks'));
        return { status: 200, body: { available, pro: available ? await accountIsPro(claims.sub) : false } };
      },
    },
    {
      method: 'POST', path: '/v1/me/galleries', summary: 'Pro: send chosen photos to a client as previews behind a link (previews are uploaded next)', auth: 'user', body: Schemas.GalleryCreate,
      handler: async (req) => {
        const accountId = await mayPublish(req);
        const body = parseJson(Schemas.GalleryCreate, req.rawBody);
        const created = await refusal(() => store().create({ ...body, projectId: ownGalleries(accountId), createdBy: accountId }, now()));
        await audit(accountId, 'gallery.own.create', 'allowed', created.galleryId.slice(0, 12));
        return { status: 200, body: created };
      },
    },
    {
      method: 'GET', path: '/v1/me/galleries', summary: 'Your links sent to clients (always available, so any can be taken down)', auth: 'user',
      handler: async (req) => {
        const claims = await bearer(req);
        return { status: 200, body: { galleries: await store().list(ownGalleries(claims.sub)) } };
      },
    },
    {
      method: 'POST', path: '/v1/me/galleries/:gid/photos/:photoId/upload-url', summary: 'Pro: a short-lived signed URL to upload one sized JPEG preview', auth: 'user', body: Schemas.GalleryPreview,
      handler: async (req, params) => {
        await mayPublish(req);
        const { accountId } = await mine(req, params.gid);
        const body = parseJson(Schemas.GalleryPreview, req.rawBody);
        await settleStorage(accountId);
        if (!(await storageAllowsUpload(options.cloudBalance, accountId, await accountStoredBytes(accountId), body.bytes, freeStorageFor(await accountIsPro(accountId))))) {
          throw new ApiError(402, 'STORAGE_NEEDS_CREDIT', 'Your cloud storage is full (Pro includes 2.5 GB). A top-up lets more go up; everything already sent stays.');
        }
        return { status: 200, body: { uploadUrl: await refusal(() => store().signPreviewUpload(params.gid, params.photoId, body.sha256, body.bytes, body.variant)) } };
      },
    },
    {
      method: 'POST', path: '/v1/me/galleries/:gid/photos/:photoId/commit', summary: 'Mark an uploaded preview as sent', auth: 'user',
      handler: async (req, params) => {
        const { g } = await mine(req, params.gid);
        if (!g.previews?.[params.photoId]) throw new ApiError(404, 'NOT_FOUND', 'Upload the preview first.');
        await refusal(() => store().commitPreview(params.gid, params.photoId));
        return { status: 200, body: { published: true } };
      },
    },
    {
      method: 'GET', path: '/v1/me/galleries/:gid/feedback', summary: "The client's favourites, approvals and comments", auth: 'user',
      handler: async (req, params) => { await mine(req, params.gid); return { status: 200, body: await store().feedbackFor(params.gid) }; },
    },
    {
      method: 'POST', path: '/v1/me/galleries/:gid/feedback/review', summary: "Mark one photo's client feedback done or dismissed, or back to new. Never changes a decision", auth: 'user', body: Schemas.GalleryReview,
      handler: async (req, params) => {
        const { g } = await mine(req, params.gid);
        const body = parseJson(Schemas.GalleryReview, req.rawBody);
        if (!g.photoIds.includes(body.itemId.slice('photo:'.length))) throw new ApiError(404, 'NOT_FOUND', 'That photo is not in this link.');
        await store().review(params.gid, body.itemId, body.state, 'you', now());
        return { status: 200, body: { reviewed: true } };
      },
    },
    {
      method: 'POST', path: '/v1/me/galleries/:gid/revoke', summary: 'Close the link now and delete its previews (always available)', auth: 'user',
      handler: async (req, params) => {
        const { accountId } = await mine(req, params.gid);
        await store().revoke(params.gid);
        await audit(accountId, 'gallery.own.revoke', 'allowed', params.gid.slice(0, 12));
        return { status: 200, body: { revoked: true } };
      },
    },
  ];
}
