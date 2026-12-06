import type { RequestEvent } from '@sveltejs/kit';
import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { R } from '#lib/paths.ts';
import { basicUsername, legacyTarget, parseAccountPath, sectionOf } from '#lib/server/accountRoute.ts';
import { findByUsername, findByUsernameOrHeld, getAccount, heldBy, ownerUsername } from '#lib/server/accounts.ts';
import { bodyTooLarge, crossSiteBlocked, SECURITY_HEADERS } from '#lib/server/csrf.ts';
import { SESSION_COOKIE_NAME } from '#lib/server/auth.ts';
import { resolveClientIp } from '#lib/server/loginRateLimit.ts';
import { locationFrom, resolveSession } from '#lib/server/sessions.ts';
import { offLimits, VIEW_AS_REFUSAL } from '#lib/server/viewAsLimits.ts';
import { resolveViewAs } from '#lib/server/viewAs.ts';
import { checkBootConfig, dataDir, getSharedDb } from '#lib/server/sharedDb.ts';
import { curationDb, getDb, recordDeploy, withAccount } from '#lib/server/db.ts';
import { migrateToPerAccount } from '#lib/server/migratePerAccount.ts';
import { signPreviewUrls } from '#lib/server/previewCard.ts';
import { queueFillMissing } from '#lib/server/imageFills.ts';
import { queueReadings } from '#lib/server/pourReadings.ts';
import { rewriteStoredPathsAtBoot } from '#lib/server/legacyPaths.ts';
import { startPurgeTimer } from '#lib/server/accountLifecycle.ts';
import { logAudit } from '#lib/server/audit.ts';
import { visibleSections } from '#lib/server/visibility.ts';
import { backfillRoasterWebsites } from '#lib/server/roasterWebsites.ts';

// Backdrop fills for images that have none yet (saved before fills existed,
// or failed on the last run). Not awaited: boot never waits on the network.
export const init: ServerInit = () => {
  const shared = getSharedDb();
  checkBootConfig(shared);
  // Before anything opens an account file; a throw (missing legacy markers, half-moved layout) fails the boot.
  migrateToPerAccount(dataDir());
  rewriteStoredPathsAtBoot(shared);
  recordDeploy();
  startPurgeTimer(shared);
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

// One refusal shape for every 403 the hook issues; use:enhance only shows an ActionResult, a bare 403 left the form silently doing nothing.
const refuse = (event: RequestEvent, message: string, status = 403) => {
  if (event.request.headers.get('x-sveltekit-action') === 'true')
    return secured(Response.json({ type: 'error', error: { message } }, { status }));
  return secured(event.request.headers.get('accept') === 'application/json'
    ? Response.json({ message }, { status })
    : new Response(message, { status }));
};

const READ = ['GET', 'HEAD'];
const moved = (event: RequestEvent, location: string) =>
  secured(new Response(null, { status: READ.includes(event.request.method) ? 301 : 308, headers: { location } }));
const UPLOAD_PATHS = ['/api/me', '/api/shots/upload'];

export const handle: Handle = async ({ event, resolve }) => {
  if (crossSiteBlocked(event.request, event.url)) return refuse(event, `Cross-site ${event.request.method} requests are forbidden`);
  // Route on the path as Kit decodes it (respond.js decode_pathname), so %75sers/%61pi can't dodge the matches below.
  let pathname: string;
  try {
    pathname = event.url.pathname.split('%25').map(decodeURI).join('%25');
  } catch {
    return refuse(event, 'Bad request', 400);
  }
  const encode = (p: string) => p.split('%25').map(encodeURI).join('%25');
  const cookie = event.cookies.get(SESSION_COOKIE_NAME);
  const session = cookie
    ? resolveSession(getSharedDb(), cookie, { ip: resolveClientIp(event.request, event.getClientAddress), location: locationFrom(event.request.headers) })
    : null;
  const viewed = session?.actingAs ? resolveViewAs(getSharedDb(), session.account, session.actingAs, session.sessionId) : null;
  event.locals.account = viewed ?? session?.account ?? null;
  event.locals.actingAdmin = viewed ? session!.account : null;
  event.locals.sessionId = session?.sessionId ?? null;
  event.locals.needsTotpSetup = session?.needsTotpSetup ?? false;
  event.locals.needsPasswordChange = session?.needsPasswordChange ?? false;
  event.locals.target = null;
  event.locals.canEdit = false;
  event.locals.canSeePrivate = false;
  // Viewing as someone: sign-in details, privacy, the upload key, account deletion and /admin stay closed (viewAsLimits.ts).
  if (event.locals.actingAdmin && offLimits(pathname, event.request.method, event.url.search)) {
    // A page under /users/<name> opened in the browser gets the site's error page (the users layout load answers 403, bar visible).
    const page = event.request.method === 'GET' && (event.request.headers.get('accept') ?? '').includes('text/html') && /^\/users\/[^/]+\/(?!.*__data\.json$)/.test(pathname);
    if (!page) return refuse(event, VIEW_AS_REFUSAL);
    event.locals.viewAsBlocked = true;
  }
  if (event.locals.needsTotpSetup) {
    const { search } = event.url;
    const totp = `/users/${session!.account.username}/account/security/totp`;
    // The repo has no static/ files; /_app/ is the only asset path. Sign-out is the ?/logout action on /login.
    const allowed =
      pathname === totp || pathname === `${totp}/__data.json` || pathname.startsWith('/_app/') ||
      (pathname === '/login' && event.request.method === 'POST' && search === '?/logout');
    if (!allowed) {
      if (pathname.startsWith('/api/') || pathname.includes('/api/')) return secured(Response.json({ message: 'Set up two-step sign-in first' }, { status: 403 }));
      if (event.request.method === 'GET') return secured(new Response(null, { status: 303, headers: { location: pathname === `${R.account}/security/totp` ? totp + search : totp } })); // the old path keeps ?next=
      return secured(new Response('Set up two-step sign-in first', { status: 403 }));
    }
  }
  if (event.locals.needsPasswordChange && !event.locals.needsTotpSetup) {
    const { search } = event.url;
    const sec = `/users/${session!.account.username}/account/security`;
    const method = event.request.method;
    const allowed =
      ((pathname === sec || pathname === `${sec}/__data.json`) && (READ.includes(method) || (method === 'POST' && search === '?/setPassword'))) ||
      pathname.startsWith('/_app/') ||
      (pathname === '/login' && method === 'POST' && search === '?/logout');
    if (!allowed) {
      if (pathname.startsWith('/api/') || pathname.includes('/api/')) return secured(Response.json({ message: 'Change your password first' }, { status: 403 }));
      if (method === 'GET') return secured(new Response(null, { status: 303, headers: { location: sec } }));
      return secured(new Response('Change your password first', { status: 403 }));
    }
  }
  const shared = getSharedDb();
  let accountId: number | null = null;
  const parsed = parseAccountPath(pathname);
  if (parsed) {
    const found = findByUsername(shared, parsed.username);
    let unavailable = found !== null && found.status !== 'active';
    if (!found) {
      // A renamed-away name: the hold points at the account id, so any old name lands on the current one.
      const holder = heldBy(shared, parsed.username);
      const current = holder === null ? null : getAccount(shared, holder);
      // Temporary (never a cacheable 301): the hold can end and the name go to someone else.
      if (current?.status === 'active')
        return secured(new Response(null, { status: READ.includes(event.request.method) ? 302 : 307, headers: { location: `/users/${current.username}${parsed.rest === '/' ? '' : encode(parsed.rest)}${event.url.search}` } }));
      unavailable = current !== null; // the holder is disabled, deleted or purged
    }
    if (!found || found.status !== 'active') {
      const message = unavailable ? "This account isn't available" : 'Not found';
      // Only page (HTML) requests get the site's error page; API, data, images, files and non-GET requests keep a plain answer.
      if (READ.includes(event.request.method) && (event.request.headers.get('accept') ?? '').includes('text/html') && !/\/__data\.json$|^\/api\//.test(parsed.rest)) {
        event.locals.noAccount = message;
        return secured(await resolve(event));
      }
      return secured(new Response(message, { status: 404 }));
    }
    if (found.username !== parsed.username)
      return moved(event, `/users/${found.username}${parsed.rest === '/' ? '' : encode(parsed.rest)}${event.url.search}`);
    const mine = event.locals.account?.id === found.id;
    const role = event.locals.account?.role;
    event.locals.canEdit = mine;
    event.locals.canSeePrivate = mine || role === 'owner' || role === 'admin';
    const visible = visibleSections(found, event.locals);
    event.locals.target = { id: found.id, username: found.username, visible };
    // Write gate: every non-read method under /users/<x>/ needs the target's own session, before anything resolves.
    if (!READ.includes(event.request.method) && !event.locals.canEdit) return refuse(event, 'Sign in as this account to make changes');
    // Read gate: the one place a section's visibility is enforced. __data.json is gated by its page's path; anything unknown fails closed.
    if (READ.includes(event.request.method)) {
      const section = sectionOf(parsed.rest.replace(/\/__data\.json$/, ''));
      if (section === 'owner-only' ? !event.locals.canEdit : section !== 'public' && !visible.has(section)) {
        // A client-side nav to a hidden section gets a refused __data.json, so the browser does a full reload to the 403 page: intentional (fail closed).
        // A page document is refused by the layout load (error(403)) so the site's error page renders; data and API requests are refused here.
        if (/\/__data\.json$|^\/api\//.test(parsed.rest)) return refuse(event, 'This section is private');
        // Signed out on an owner-only page (account): sign in first, then come back.
        if (/^\/account(\/|$)/.test(parsed.rest) && !event.locals.account)
          return secured(new Response(null, { status: 303, headers: { location: `/login?redirectTo=${encodeURIComponent(pathname + event.url.search)}` } }));
        event.locals.sectionBlocked = true;
      }
    }
    accountId = found.id;
  } else {
    // Old /account(/...) depends on who is signed in, so it never gets a cacheable 301: signed in → your own (302/307),
    // signed out → login, which comes back here after sign-in.
    if (/^\/account(\/|$)/.test(pathname)) {
      const me = event.locals.account;
      if (!me) return secured(new Response(null, { status: 303, headers: { location: `/login?redirectTo=${encodeURIComponent(pathname + event.url.search)}` } }));
      const to = legacyTarget(pathname, event.url.search, me.username)!;
      const location = encode(to.slice(0, to.length - event.url.search.length)) + event.url.search;
      return secured(new Response(null, { status: READ.includes(event.request.method) ? 302 : 307, headers: { location } }));
    }
    const to = legacyTarget(pathname, event.url.search, ownerUsername(shared));
    if (to) return moved(event, encode(to.slice(0, to.length - event.url.search.length)) + event.url.search);
    // Bean Conqueror's calls name their account in the Basic username; the route still checks the key.
    if (UPLOAD_PATHS.includes(pathname)) {
      const name = basicUsername(event.request.headers.get('authorization'));
      const acct = name ? findByUsernameOrHeld(shared, name) : null;
      if (acct?.status === 'active') accountId = acct.id;
    }
  }
  if (bodyTooLarge(event.request, event.url, !!event.locals.account)) {
    if (event.request.headers.get('x-sveltekit-action') === 'true')
      return secured(Response.json({ type: 'error', error: { message: 'Sign in again to upload' } }, { status: 413 }));
    return secured(new Response('Request body too large', { status: 413 }));
  }
  const t0 = performance.now();
  const go = () => resolve(event, { transformPageChunk: ({ html }) => signPreviewUrls(html) });
  const res = secured(await (accountId === null ? go() : withAccount(accountId, go)));
  // A write an admin made while viewing as someone leaves a row (refused or failed writes do not).
  // An enhanced form action answers 200 even when it fails, with the outcome in the JSON body.
  const failedAction = async () =>
    !!res.headers.get('content-type')?.includes('application/json') &&
    ['failure', 'error'].includes(((await res.clone().json().catch(() => null)) as { type?: string } | null)?.type ?? '');
  if (parsed && event.locals.actingAdmin && !READ.includes(event.request.method) && res.status < 400 && !(await failedAction()))
    logAudit(shared, {
      actor: event.locals.actingAdmin, account: event.locals.account!, action: 'view_as_write',
      detail: { path: pathname, action: [...event.url.searchParams.keys()].find((k) => k.startsWith('/'))?.slice(1) ?? null }
    });
  res.headers.set('Server-Timing', `app;dur=${(performance.now() - t0).toFixed(1)}`);
  return res;
};
