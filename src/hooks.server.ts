import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { bodyTooLarge, crossSiteBlocked, SECURITY_HEADERS } from '#lib/server/csrf.ts';
import { SESSION_COOKIE_NAME } from '#lib/server/auth.ts';
import { resolveClientIp } from '#lib/server/loginRateLimit.ts';
import { locationFrom, resolveSession } from '#lib/server/sessions.ts';
import { checkBootConfig, dataDir, getSharedDb } from '#lib/server/sharedDb.ts';
import { curationDb, getDb, ownerId, recordDeploy, withAccount } from '#lib/server/db.ts';
import { migrateToPerAccount } from '#lib/server/migratePerAccount.ts';
import { signPreviewUrls } from '#lib/server/previewCard.ts';
import { queueFillMissing } from '#lib/server/imageFills.ts';
import { queueReadings } from '#lib/server/pourReadings.ts';
import { backfillRoasterWebsites } from '#lib/server/roasterWebsites.ts';

// Backdrop fills for images that have none yet (saved before fills existed,
// or failed on the last run). Not awaited: boot never waits on the network.
export const init: ServerInit = () => {
  const shared = getSharedDb();
  checkBootConfig(shared);
  // Before anything opens an account file; a throw (missing legacy markers, half-moved layout) fails the boot.
  migrateToPerAccount(dataDir());
  recordDeploy();
  const ids = shared.prepare(`SELECT id FROM accounts WHERE status = 'active' ORDER BY id`).all() as { id: number }[];
  // ponytail: sequential at boot; stagger when p215 says boot time matters
  for (const { id } of ids)
    try {
      withAccount(id, () => {
        const db = getDb();
        // Sync and local: roaster sites from known product URLs (image Suggest). The owner's results are the shared default.
        backfillRoasterWebsites(db, curationDb());
        void queueFillMissing(db);
        queueReadings(db).catch((e) => console.error('pour readings failed', e));
      });
    } catch (e) {
      console.error(`boot job failed for account ${id}`, e); // one bad account must not stop the others
    }
};

const secured = (res: Response) => {
  // Pages already carry SvelteKit's full CSP (vite.config.ts); keep it, the fallback covers everything else.
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (!res.headers.has(k)) res.headers.set(k, v);
  return res;
};

export const handle: Handle = async ({ event, resolve }) => {
  if (crossSiteBlocked(event.request, event.url)) {
    const message = `Cross-site ${event.request.method} requests are forbidden`;
    // use:enhance only shows an ActionResult; a bare 403 left the form silently doing nothing.
    if (event.request.headers.get('x-sveltekit-action') === 'true')
      return secured(Response.json({ type: 'error', error: { message } }, { status: 403 }));
    return secured(event.request.headers.get('accept') === 'application/json'
      ? Response.json({ message }, { status: 403 })
      : new Response(message, { status: 403 }));
  }
  const cookie = event.cookies.get(SESSION_COOKIE_NAME);
  const session = cookie
    ? resolveSession(getSharedDb(), cookie, { ip: resolveClientIp(event.request, event.getClientAddress), location: locationFrom(event.request.headers) })
    : null;
  event.locals.account = session?.account ?? null;
  event.locals.sessionId = session?.sessionId ?? null;
  event.locals.needsTotpSetup = session?.needsTotpSetup ?? false;
  // isAdmin = role owner until #153 (requireOwner).
  event.locals.isAdmin = session?.account.role === 'owner';
  if (event.locals.needsTotpSetup) {
    const { pathname, search } = event.url;
    // The repo has no static/ files; /_app/ is the only asset path. Sign-out is the ?/logout action on /login.
    const allowed =
      pathname === '/account/security/totp' || pathname === '/account/security/totp/__data.json' || pathname.startsWith('/_app/') ||
      (pathname === '/login' && event.request.method === 'POST' && search === '?/logout');
    if (!allowed) {
      if (pathname.startsWith('/api/')) return secured(Response.json({ message: 'Set up two-step sign-in first' }, { status: 403 }));
      if (event.request.method === 'GET') return secured(new Response(null, { status: 303, headers: { location: '/account/security/totp' } }));
      return secured(new Response('Set up two-step sign-in first', { status: 403 }));
    }
  }
  if (bodyTooLarge(event.request, event.url, event.locals.isAdmin)) {
    if (event.request.headers.get('x-sveltekit-action') === 'true')
      return secured(Response.json({ type: 'error', error: { message: 'Sign in again to upload' } }, { status: 413 }));
    return secured(new Response('Request body too large', { status: 413 }));
  }
  const t0 = performance.now();
  // Every request runs as the owner's account until #153 swaps in the URL's account.
  const res = secured(await withAccount(ownerId(), () => resolve(event, { transformPageChunk: ({ html }) => signPreviewUrls(html) })));
  res.headers.set('Server-Timing', `app;dur=${(performance.now() - t0).toFixed(1)}`);
  return res;
};
