/**
 * The Styles Library routes (styleLibrary.ts). Public list of approved styles (no account, cacheable); share, list and
 * withdraw your own (signed in, explicit consent in the request); and the administrator's review queue. Every route
 * answers 503 STYLE_LIBRARY_NOT_CONFIGURED until this server was given a store, so nothing is collected by default.
 */
import crypto from 'node:crypto';
import type { AppContext } from './appContext.ts';
import { RateLimiter } from './appShared.ts';
import { ApiError, parseJson, type Route } from './http.ts';
import {
  LIBRARY_LIST_MAX, LIBRARY_PER_PERSON, ReviewStyleRequest, ShareStyleRequest, WithdrawStyleRequest, publicEntry, styleLibrarySubjectFor,
  type LibraryEntry,
} from './styleLibrary.ts';

export function styleLibraryRoutes(ctx: AppContext): Route[] {
  const { options, now, audit, bearer, admin, adminDone } = ctx;
  const shareLimiter = new RateLimiter(10, 60 * 60_000);
  const today = () => new Date(now()).toISOString().slice(0, 10);
  const store = () => {
    if (!options.styleLibrary) throw new ApiError(503, 'STYLE_LIBRARY_NOT_CONFIGURED', 'The Styles Library is not available on this server.');
    return options.styleLibrary;
  };
  const mine = (e: LibraryEntry) => ({ id: e.id, status: e.status, sharedDay: e.sharedDay, name: e.style.name });
  return [
    {
      method: 'GET', path: '/v1/styles/library', summary: 'Shared styles that passed review: names, genre words and slider numbers only (no account needed)', auth: 'none',
      handler: async () => {
        if (!options.styleLibrary) return { status: 200, body: { available: false, styles: [] }, headers: { 'cache-control': 'public, max-age=300' } };
        const approved = await options.styleLibrary.byStatus('approved', LIBRARY_LIST_MAX);
        return { status: 200, body: { available: true, day: today(), styles: approved.map(publicEntry) }, headers: { 'cache-control': 'public, max-age=300' } };
      },
    },
    {
      method: 'POST', path: '/v1/styles/library', summary: 'Share one of your styles (consent in the request; listed only after review)', auth: 'user', body: ShareStyleRequest,
      handler: async (req) => {
        const claims = await bearer(req);
        const body = parseJson(ShareStyleRequest, req.rawBody);
        const library = store();
        if (!shareLimiter.take(claims.sub, now())) throw new ApiError(429, 'RATE_LIMITED', 'Sharing too often. Try again later.', true);
        const subject = styleLibrarySubjectFor(claims.sub);
        const own = await library.bySubject(subject);
        if (own.filter((e) => e.status !== 'declined').length >= LIBRARY_PER_PERSON) throw new ApiError(409, 'STYLE_LIBRARY_FULL', 'You have shared the most styles allowed. Withdraw one first.');
        const entry: LibraryEntry = { id: crypto.randomBytes(12).toString('hex'), subject, status: 'pending', sharedDay: today(), style: body.style };
        await library.add(entry);
        await audit(claims.sub, 'styles.library.share', 'allowed', entry.id);
        return { status: 200, body: { id: entry.id, status: entry.status } };
      },
    },
    {
      method: 'GET', path: '/v1/me/styles/library', summary: 'The styles you shared, with whether each is waiting, listed or declined', auth: 'user',
      handler: async (req) => {
        const claims = await bearer(req);
        const own = await store().bySubject(styleLibrarySubjectFor(claims.sub));
        return { status: 200, body: { styles: own.map(mine) } };
      },
    },
    {
      method: 'POST', path: '/v1/me/styles/library/withdraw', summary: 'Withdraw one of your shared styles (deleted, not hidden)', auth: 'user', body: WithdrawStyleRequest,
      handler: async (req) => {
        const claims = await bearer(req);
        const body = parseJson(WithdrawStyleRequest, req.rawBody);
        const removed = await store().remove(styleLibrarySubjectFor(claims.sub), body.id);
        if (!removed) throw new ApiError(404, 'NOT_FOUND', 'That shared style is not one of yours, or it has gone already.');
        await audit(claims.sub, 'styles.library.withdraw', 'allowed', body.id);
        return { status: 200, body: { removed: true } };
      },
    },
    {
      method: 'GET', path: '/v1/admin/styles/library', summary: 'Shared styles waiting for review', auth: 'admin',
      handler: async (req) => {
        const claims = await admin(req, 'styles.library.read');
        if (!options.styleLibrary) return adminDone(claims, 'styles.library.read', 'not configured', { configured: false, reason: 'The Styles Library is not set up on this server.' });
        const pending = await options.styleLibrary.byStatus('pending', LIBRARY_LIST_MAX);
        return adminDone(claims, 'styles.library.read', '', { configured: true, pending: pending.map((e) => ({ id: e.id, sharedDay: e.sharedDay, ...e.style })) });
      },
    },
    {
      method: 'POST', path: '/v1/admin/styles/library/review', summary: 'Approve a shared style for the Library, or decline it (audited)', auth: 'admin', body: ReviewStyleRequest,
      handler: async (req) => {
        const claims = await admin(req, 'styles.library.review');
        const body = parseJson(ReviewStyleRequest, req.rawBody);
        const done = await store().review(body.id, body.approve ? 'approved' : 'declined', today());
        if (!done) throw new ApiError(404, 'NOT_FOUND', 'No shared style with that id.');
        return adminDone(claims, 'styles.library.review', `${body.id} ${body.approve ? 'approved' : 'declined'}`, { id: body.id, status: body.approve ? 'approved' : 'declined' });
      },
    },
  ];
}
