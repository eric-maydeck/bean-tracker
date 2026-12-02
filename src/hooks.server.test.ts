import { describe, it, expect, vi, beforeAll } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';


import { handle } from './hooks.server';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { setVisibility } from '#lib/server/visibility.ts';
import { createAccount, renameAccount } from '#lib/server/accounts.ts';
import { startSession } from '#lib/server/sessions.ts';
import { currentAccountId, setTestAccount } from '#lib/server/db.ts';

// svelte.config.js turns SvelteKit's own form-origin check off (trustedOrigins), so this pins the hook that replaces it.
const run = (path: string, headers: Record<string, string> = {}) => {
  const resolve = vi.fn(async () => new Response('ok'));
  const url = new URL(path, 'http://localhost');
  const request = new Request(url, { method: 'POST', body: new FormData(), headers });
  const event = { request, url, cookies: { get: () => undefined }, locals: {} };
  return { resolve, res: handle({ event, resolve } as never) };
};

// Every request runs as the owner account, so one must exist.
beforeAll(() => setVisibility(getSharedDb(), createAccount(getSharedDb(), { username: 'u-owner', role: 'owner' }).id, 'public', ['coffees', 'stats', 'recaps', 'recipes', 'water', 'gear', 'pick']));

describe('handle: origin check', () => {
  it('403s a multipart POST with no Origin', async () => {
    const { res, resolve } = run('/stats');
    expect((await res).status).toBe(403);
    expect(resolve).not.toHaveBeenCalled();
  });

  it('answers use:enhance forms with an action error, so the page shows it instead of doing nothing', async () => {
    const { res } = run('/login?/login', { 'x-sveltekit-action': 'true' });
    const r = await res;
    expect(r.status).toBe(403);
    expect(await r.json()).toEqual({ type: 'error', error: { message: 'Cross-site POST requests are forbidden' } });
  });

  it('403s a JSON POST with no Origin, 413s an oversized anonymous body', async () => {
    const url = new URL('http://localhost/s');
    const json = (headers: Record<string, string>) => handle({ event: { request: new Request(url, { method: 'POST', body: '{}', headers }), url, cookies: { get: () => undefined }, locals: {} }, resolve: async () => new Response('ok') } as never);
    expect((await json({ 'content-type': 'application/json' })).status).toBe(403);
    expect((await json({ origin: 'http://localhost', 'content-length': '70000' })).status).toBe(413);
    expect((await json({ origin: 'http://localhost', 'content-length': '2' })).status).toBe(200);
  });

  it('answers an oversized anonymous form action with an ActionResult', async () => {
    const url = new URL('http://localhost/login?/upload');
    const request = new Request(url, { method: 'POST', body: 'x', headers: { origin: 'http://localhost', 'content-length': '70000', 'x-sveltekit-action': 'true' } });
    const r = await handle({ event: { request, url, cookies: { get: () => undefined }, locals: {} }, resolve: async () => new Response('ok') } as never);
    expect(r.status).toBe(413);
    expect(await r.json()).toEqual({ type: 'error', error: { message: 'Sign in again to upload' } });
  });

  it('reports app time in Server-Timing', async () => {
    const url = new URL('http://localhost/help');
    const res = await handle({ event: { request: new Request(url), url, cookies: { get: () => undefined }, locals: {} }, resolve: async () => new Response('ok') } as never);
    expect(res.headers.get('server-timing')).toMatch(/^app;dur=\d+\.\d$/);
  });

  it('sets the security headers on resolved and refused responses', async () => {
    for (const r of [await run('/stats').res, await run('/api/shots/upload').res]) {
      expect(r.headers.get('strict-transport-security')).toBe('max-age=31536000');
      expect(r.headers.get('x-content-type-options')).toBe('nosniff');
      expect(r.headers.get('x-frame-options')).toBe('DENY');
      expect(r.headers.get('content-security-policy')).toBe("frame-ancestors 'none'");
      expect(r.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    }
  });

  it('lets a CSP report through without an Origin', async () => {
    const url = new URL('http://localhost/csp-report');
    const send = (headers: Record<string, string>) => handle({ event: { request: new Request(url, { method: 'POST', body: '{}', headers: { 'content-type': 'application/csp-report', ...headers } }), url, cookies: { get: () => undefined }, locals: {} }, resolve: async () => new Response(null, { status: 204 }) } as never);
    expect((await send({ 'content-length': '2' })).status).toBe(204);
    expect((await send({ origin: 'null', 'content-length': '2' })).status).toBe(204);
    expect((await send({ 'content-length': '70000' })).status).toBe(413); // body cap still applies
  });

  it('keeps a page\'s own CSP over the fallback', async () => {
    const url = new URL('http://localhost/help');
    const res = await handle({ event: { request: new Request(url), url, cookies: { get: () => undefined }, locals: {} }, resolve: async () => new Response('ok', { headers: { 'content-security-policy': "default-src 'self'" } }) } as never);
    expect(res.headers.get('content-security-policy')).toBe("default-src 'self'");
  });

  it('configures an enforced CSP and a nonce slot for the inline script', async () => {
    const { readFileSync } = await import('node:fs');
    expect(readFileSync('src/app.html', 'utf8')).toContain('<script nonce="%sveltekit.nonce%">');
    const cfg = readFileSync('vite.config.ts', 'utf8');
    expect(cfg).toMatch(/mode: 'auto',\s*directives: \{/);
    expect(cfg).toContain("'report-uri': ['/csp-report']");
  });

  it('lets the Bean Conqueror upload through without an Origin', async () => {
    const { res, resolve } = run('/api/shots/upload');
    expect((await res).status).toBe(200);
    expect(resolve).toHaveBeenCalledOnce();
  });
});

describe('handle: sessions', () => {
  const asCookie = async (role: 'owner' | 'admin' | 'user') => {
    const m = new Map<string, string>();
    const jar = { get: (k: string) => m.get(k), set: (k: string, v: string) => void m.set(k, v), delete: () => {} };
    const a = getSharedDb().prepare(`SELECT id FROM accounts WHERE username = ?`).get(`u-${role}`) as { id: number } | undefined ?? createAccount(getSharedDb(), { username: `u-${role}`, role });
    getSharedDb().prepare(`UPDATE accounts SET totp_secret = 'x' WHERE id = ?`).run(a.id); // owner/admin without TOTP are fenced
    startSession({ cookies: jar, request: new Request('http://localhost/'), getClientAddress: () => '1.1.1.1' } as never, a.id, 'password', false);
    return jar;
  };
  const none = { get: () => undefined as string | undefined };
  const go = async (path: string, o: { method?: string; cookies?: { get: (k: string) => string | undefined }; headers?: Record<string, string> } = {}) => {
    const url = new URL(path, 'http://localhost');
    const method = o.method ?? 'GET';
    const headers = method === 'GET' ? o.headers : { origin: 'http://localhost', ...o.headers };
    const request = new Request(url, method === 'GET' ? { headers } : { method, body: new FormData(), headers });
    const event = { request, url, cookies: o.cookies ?? none, locals: {} as Record<string, unknown>, getClientAddress: () => '1.1.1.1' };
    const resolve = vi.fn(async () => (seen.push(currentAccountIdOrNull()), new Response('ok')));
    const res = await handle({ event, resolve } as never);
    return { res, resolve, locals: event.locals };
  };
  const seen: (number | null)[] = [];
  const currentAccountIdOrNull = () => { try { return currentAccountId(); } catch { return null; } };
  const idOf = (name: string) => (getSharedDb().prepare(`SELECT id FROM accounts WHERE username = ?`).get(name) as { id: number }).id;

  it('unknown and disabled accounts are 404, no redirect', async () => {
    expect((await go('/users/nobody/coffees', { headers: { accept: 'text/html' } })).locals.noAccount).toBe('Not found');
    createAccount(getSharedDb(), { username: 'u-gone', role: 'user' });
    getSharedDb().prepare(`UPDATE accounts SET status = 'disabled' WHERE username = 'u-gone'`).run();
    const r = await go('/users/u-gone/coffees', { headers: { accept: 'text/html' } });
    expect(r.locals.noAccount).toBeTruthy();
    expect(r.res.headers.get('location')).toBeNull();
    expect((await go('/users/U-Gone/coffees', { headers: { accept: 'text/html' } })).locals.noAccount).toBeTruthy(); // no redirect chain to a disabled name
  });

  it("disabled, deleted and purged accounts answer 404 \"This account isn't available\"; unknown names stay 'Not found'", async () => {
    expect((await go('/users/nobody2/coffees', { headers: { accept: 'text/html' } })).locals.noAccount).toBe('Not found');
    expect(await (await go('/users/nobody2/coffees', { method: 'POST' })).res.text()).toBe('Not found'); // writes keep the plain answer
    expect(await (await go('/users/nobody2/api/x')).res.text()).toBe('Not found');
    for (const [name, set] of [['u-dis', `status = 'disabled'`], ['u-del', `status = 'disabled', deleted_at = 5`], ['u-purged', `status = 'disabled', deleted_at = 5, purged_at = 6`]]) {
      createAccount(getSharedDb(), { username: name, role: 'user' });
      getSharedDb().prepare(`UPDATE accounts SET ${set} WHERE username = ?`).run(name);
      const r = await go(`/users/${name}/coffees`, { headers: { accept: 'text/html' } });
      expect([r.locals.noAccount, r.res.status]).toEqual(["This account isn't available", 200]); // resolved: the layout load answers 404 with the message
      expect(r.resolve).toHaveBeenCalled();
    }
  });

  it('an unavailable account answers only page requests with the rendered 404; images and file endpoints get a plain 404', async () => {
    createAccount(getSharedDb(), { username: 'u-del2', role: 'user' });
    getSharedDb().prepare(`UPDATE accounts SET status = 'disabled', deleted_at = 5 WHERE username = 'u-del2'`).run();
    for (const path of ['/users/u-del2/shots/1', '/users/u-del2/img/a.png', '/users/u-del2/coffees/x/go']) {
      const r = await go(path, { headers: { accept: 'image/avif,image/webp,*/*' } });
      expect([r.res.status, await r.res.text(), r.resolve.mock.calls.length]).toEqual([404, "This account isn't available", 0]);
    }
    const html = await go('/users/u-del2/shots/1', { headers: { accept: 'text/html' } });
    expect([html.locals.noAccount, html.resolve.mock.calls.length]).toEqual(["This account isn't available", 1]);
  });

  it('a held name whose holder is not active does not redirect and says unavailable', async () => {
    const id = createAccount(getSharedDb(), { username: 'u-h1', role: 'user' }).id;
    expect(renameAccount(getSharedDb(), id, 'u-h2')).toBeNull();
    getSharedDb().prepare(`UPDATE accounts SET status = 'disabled', deleted_at = 5 WHERE id = ?`).run(id);
    const r = await go('/users/u-h1/stats', { headers: { accept: 'text/html' } });
    expect([r.locals.noAccount, r.res.headers.get('location')]).toEqual(["This account isn't available", null]);
  });

  it('a held (renamed-away) name redirects (302, never cacheable) to the current name, query kept; 307 for writes; disabled holder is 404', async () => {
    const id = createAccount(getSharedDb(), { username: 'u-old1', role: 'user' }).id;
    expect(renameAccount(getSharedDb(), id, 'u-old2')).toBeNull();
    getSharedDb().prepare(`UPDATE held_usernames SET held_at = 0`).run();
    expect(renameAccount(getSharedDb(), id, 'u-old3')).toBeNull();
    const r = await go('/users/u-old1/stats?x=1');
    expect([r.res.status, r.res.headers.get('location')]).toEqual([302, '/users/u-old3/stats?x=1']);
    expect((await go('/users/U-Old2', { method: 'POST' })).res.status).toBe(307);
    getSharedDb().prepare(`UPDATE accounts SET status = 'disabled' WHERE id = ?`).run(id);
    const d = await go('/users/u-old1/stats', { headers: { accept: 'text/html' } });
    expect([d.locals.noAccount, d.res.headers.get('location')]).toEqual([expect.any(String), null]);
  });

  it('a mixed-case name 301s to the lowercase path, query kept; 308 for writes', async () => {
    const r = await go('/users/U-Owner/stats?tab=gear');
    expect([r.res.status, r.res.headers.get('location')]).toEqual([301, '/users/u-owner/stats?tab=gear']);
    expect((await go('/users/U-Owner', { method: 'POST' })).res.status).toBe(308);
  });

  it('old paths redirect to the owner, even for another signed-in account', async () => {
    for (const cookies of [none, await asCookie('user')]) {
      const r = await go('/stats?tab=gear', { cookies });
      expect([r.res.status, r.res.headers.get('location')]).toEqual([301, '/users/u-owner/stats?tab=gear']);
      expect(r.resolve).not.toHaveBeenCalled();
    }
  });

  it('old /account goes to the signed-in account\'s own page (never a cached 301); signed out it goes to login', async () => {
    const mine = await go('/account/security?x=1', { cookies: await asCookie('user') });
    expect([mine.res.status, mine.res.headers.get('location')]).toEqual([302, '/users/u-user/account/security?x=1']);
    const out = (await go('/account?x=1')).res;
    expect([out.status, out.headers.get('location')]).toEqual([303, '/login?redirectTo=%2Faccount%3Fx%3D1']);
  });

  it('a POST to an old path is 308, then hits the write gate, never writing as the owner', async () => {
    const r = await go('/coffees', { method: 'POST' });
    expect([r.res.status, r.res.headers.get('location')]).toEqual([308, '/users/u-owner/coffees']);
    const follow = await go(r.res.headers.get('location')!, { method: 'POST', cookies: await asCookie('user') });
    expect(follow.res.status).toBe(403);
    expect(follow.resolve).not.toHaveBeenCalled();
  });

  it('write gate: visitor 403 with the action-result shape, other account 403, owner resolves', async () => {
    const path = '/users/u-owner/coffees?/save';
    const v = await go(path, { method: 'POST', headers: { 'x-sveltekit-action': 'true' } });
    expect(v.res.status).toBe(403);
    expect((await v.res.json()).type).toBe('error');
    expect(v.resolve).not.toHaveBeenCalled();
    expect((await go(path, { method: 'POST', cookies: await asCookie('user') })).res.status).toBe(403);
    expect((await go(path, { method: 'POST', cookies: await asCookie('admin') })).res.status).toBe(403);
    const o = await go(path, { method: 'POST', cookies: await asCookie('owner') });
    expect(o.res.status).toBe(200);
    expect(o.resolve).toHaveBeenCalledOnce();
  });

  it('viewer flags', async () => {
    const v = await go('/users/u-owner/coffees');
    expect(v.locals).toMatchObject({ canEdit: false, canSeePrivate: false, target: { username: 'u-owner' } });
    expect(v.resolve).toHaveBeenCalledOnce();
    expect((await go('/users/u-owner/coffees', { cookies: await asCookie('admin') })).locals).toMatchObject({ canEdit: false, canSeePrivate: true });
    expect((await go('/users/u-owner/coffees', { cookies: await asCookie('user') })).locals).toMatchObject({ canEdit: false, canSeePrivate: false });
    expect((await go('/users/u-owner/coffees', { cookies: await asCookie('owner') })).locals).toMatchObject({ canEdit: true, canSeePrivate: true });
    expect((await go('/users/u-user/coffees', { cookies: await asCookie('user') })).locals).toMatchObject({ canEdit: true });
  });

  it('read gate: Private shows a visitor nothing, a hidden section is 403 (JSON for api and __data.json), img stays public', async () => {
    const db = getSharedDb();
    createAccount(db, { username: 'u-priv', role: 'user' });
    const id = idOf('u-priv');
    const refused = async (path: string, o: Parameters<typeof go>[1] = {}) => { const r = await go(path, o); return r.locals.sectionBlocked ? 403 : r.resolve.mock.calls.length === 0 ? r.res.status : 200; };
    for (const p of ['/users/u-priv/coffees', '/users/u-priv/stats/__data.json', '/users/u-priv/api/coffees/validate-batch', '/users/u-priv', '/users/u-priv/nope'])
      expect(await refused(p), p).toBe(p === '/users/u-priv' ? 200 : 403);
    expect(await refused('/users/u-priv/img/x.png'), 'img is public even when Private').toBe(200);
    const api = await go('/users/u-priv/api/coffees/x', { headers: { accept: 'application/json' } });
    expect([api.res.status, await api.res.json()]).toEqual([403, { message: 'This section is private' }]);
    expect(await refused('/users/u-priv/coffees', { cookies: await asCookie('admin') }), 'admin sees hidden sections').toBe(200);
    expect(await refused('/users/u-priv/account', { cookies: await asCookie('admin') }), 'but not another account page').toBe(403);
    expect(await refused('/users/u-priv/api/alerts/x', { cookies: await asCookie('admin') })).toBe(403);
    for (const who of [undefined, 'admin', 'user'] as const) expect(await refused('/users/u-priv/setup', who ? { cookies: await asCookie(who) } : {}), `setup is owner-only (${who ?? 'visitor'})`).toBe(403);
    expect(await refused('/users/u-priv/coffees', { cookies: await asCookie('user') })).toBe(403);
    setVisibility(db, id, 'public', ['coffees', 'gear']);
    expect(await refused('/users/u-priv/coffees')).toBe(200);
    expect(await refused('/users/u-priv/stats/__data.json')).toBe(403);
    const out = (await go('/users/u-priv/account?x=1')).res;
    expect([out.status, out.headers.get('location')], 'signed out, the account page sends you to sign in').toEqual([303, '/login?redirectTo=%2Fusers%2Fu-priv%2Faccount%3Fx%3D1']);
  });

  it('endpoints that skip the layout load refuse a blocked section themselves', async () => {
    const routes = 'src/routes/users/[username]';
    for (const [file, params] of [['recaps/[year]/card/[slide].png', { year: '2020', slide: 'x' }], ['coffees/[slug]/go', { slug: 'x' }], ['shots/[id]', { id: 'x' }]] as const) {
      const { GET } = await import(/* @vite-ignore */ `./routes/users/[username]/${file}/+server.ts`);
      await expect(Promise.resolve().then(() => GET({ params, url: new URL('http://localhost/'), locals: { sectionBlocked: true } })), `${routes}/${file}`).rejects.toMatchObject({ status: 403 });
    }
  });

  it('view as: account is the target, actingAdmin the admin; when help ends the view stops', async () => {
    const jar = await asCookie('admin');
    const sam = getSharedDb().prepare(`SELECT id FROM accounts WHERE username = 'u-user'`).get() as { id: number };
    getSharedDb().prepare(`UPDATE accounts SET help_until = ? WHERE id = ?`).run(Date.now() + 60_000, sam.id);
    getSharedDb().prepare(`UPDATE sessions SET acting_as = ?`).run(sam.id);
    const on = (await go('/help', { cookies: jar })).locals;
    expect([(on.account as { username: string }).username, (on.actingAdmin as { username: string }).username]).toEqual(['u-user', 'u-admin']);
    getSharedDb().prepare(`UPDATE accounts SET help_until = ? WHERE id = ?`).run(Date.now() - 1, sam.id);
    const off = (await go('/help', { cookies: jar })).locals;
    expect([(off.account as { username: string }).username, off.actingAdmin]).toEqual(['u-admin', null]);
  });

  it('view as: refuses a security POST and /admin with the friendly message, allows a coffee save', async () => {
    const jar = await asCookie('admin');
    const sam = getSharedDb().prepare(`SELECT id FROM accounts WHERE username = 'u-user'`).get() as { id: number };
    getSharedDb().prepare(`UPDATE accounts SET help_until = ? WHERE id = ?`).run(Date.now() + 60_000, sam.id);
    getSharedDb().prepare(`UPDATE sessions SET acting_as = ?`).run(sam.id);
    const sec = await go('/users/u-user/account/security?/setPassword', { method: 'POST', cookies: jar });
    expect(sec.res.status).toBe(403);
    expect(await sec.res.text()).toBe('Not available while viewing as someone');
    expect((await go('/admin', { cookies: jar })).res.status).toBe(403);
    // An HTML page GET goes on to the site's error page (flag for the users layout load); a data request keeps the plain refusal.
    const html = await go('/users/u-user/account/security', { cookies: jar, headers: { accept: 'text/html' } });
    expect(html.res.status).toBe(200);
    expect(html.locals.viewAsBlocked).toBe(true);
    expect((await go('/users/u-user/account/security/__data.json', { cookies: jar, headers: { accept: 'text/html' } })).res.status).toBe(403);
    expect((await go('/users/u-user/account/security', { cookies: jar })).res.status).toBe(403);
    const ok = await go('/users/u-user/coffees?/save', { method: 'POST', cookies: jar });
    expect(ok.res.status).toBe(200);
  });

  it('runs inside the url account; account-less pages run with none; uploads use the Basic username', async () => {
    seen.length = 0;
    setTestAccount(null);
    setVisibility(getSharedDb(), idOf('u-user'), 'public', ['coffees']);
    await go('/users/u-user/coffees');
    await go('/help');
    const basic = 'Basic ' + Buffer.from('U-Admin:k').toString('base64');
    await go('/api/me', { headers: { authorization: basic } });
    await go('/api/me');
    expect(seen).toEqual([idOf('u-user'), null, idOf('u-admin'), null]);
    setTestAccount(1);
  });

  it('percent-encoded letters do not dodge the gate or the redirects', async () => {
    const w = await go('/%75sers/u-owner/coffees?/save', { method: 'POST' });
    expect(w.res.status).toBe(403);
    expect(w.resolve).not.toHaveBeenCalled();
    const r = await go('/%75sers/u-owner/coffees');
    expect(r.locals).toMatchObject({ target: { username: 'u-owner' } });
    const old = await go('/%63offees?x=1');
    expect([old.res.status, old.res.headers.get('location')]).toEqual([301, '/users/u-owner/coffees?x=1']);
    seen.length = 0;
    setTestAccount(null);
    await go('/%61pi/me', { headers: { authorization: 'Basic ' + Buffer.from('u-admin:k').toString('base64') } });
    setTestAccount(1);
    expect(seen).toEqual([idOf('u-admin')]);
    expect((await go('/users/%E0%A4%A')).res.status).toBe(400);
  });

  it('a session flagged for a password change is fenced to the security page', async () => {
    const m = new Map<string, string>();
    const jar = { get: (k: string) => m.get(k), set: (k: string, v: string) => void m.set(k, v), delete: () => {} };
    const a = createAccount(getSharedDb(), { username: 'u-weak', role: 'user' });
    startSession({ cookies: jar, request: new Request('http://localhost/'), getClientAddress: () => '1.1.1.1' } as never, a.id, 'password', false, true);
    const sec = '/users/u-weak/account/security';
    const r = await go('/users/u-weak/coffees', { cookies: jar });
    expect([r.res.status, r.res.headers.get('location')]).toEqual([303, sec]);
    expect((await go(sec, { cookies: jar })).res.status).toBe(200);
    expect((await go(`${sec}/__data.json`, { cookies: jar })).res.status).toBe(200);
    expect((await go(`${sec}?/setPassword`, { method: 'POST', cookies: jar })).res.status).toBe(200);
    expect((await go(`${sec}?/removePassword`, { method: 'POST', cookies: jar })).res.status).toBe(403);
    expect((await go('/api/me', { cookies: jar })).res.status).toBe(403);
    expect((await go('/_app/x.js', { cookies: jar })).res.status).toBe(200);
    expect((await go('/login?/logout', { method: 'POST', cookies: jar })).res.status).toBe(200);
  });

  it('an old-format signed cookie is signed out', async () => {
    const r = await go('/help', { cookies: { get: () => '2026-12-01T00:00:00.000Z.' + 'ab'.repeat(32) } });
    expect(r.locals).toEqual({ account: null, actingAdmin: null, sessionId: null, needsTotpSetup: false, needsPasswordChange: false, canEdit: false, canSeePrivate: false, target: null });
  });
});

// A new route is covered by listing the disk, not by editing this test.
describe('write gate coverage', () => {
  const root = 'src/routes/users/[username]';
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
  const urlOf = (f: string) =>
    '/' + relative('src/routes', dirname(f)).replace('[username]', 'u-owner').replace(/\[(\.\.\.)?\w+\]/g, 'x').replace(/\([^)]*\)\//g, '');
  const writers = files(root).filter((f) => {
    const src = readFileSync(f, 'utf8');
    if (f.endsWith('+server.ts')) return /export (const|async function|function) (POST|PUT|PATCH|DELETE)\b/.test(src);
    return f.endsWith('+page.server.ts') && /export const actions\b/.test(src);
  });
  it('finds writers', () => expect(writers.length).toBeGreaterThan(10));
  it.each(writers)('a visitor POST to %s is 403 before resolve', async (f) => {
    const url = new URL(urlOf(f), 'http://localhost');
    const request = new Request(url, { method: 'POST', body: new FormData(), headers: { origin: 'http://localhost' } });
    const resolve = vi.fn(async () => new Response('ok'));
    const res = await handle({ event: { request, url, cookies: { get: () => undefined }, locals: {}, getClientAddress: () => '1.1.1.1' }, resolve } as never);
    expect(res.status).toBe(403);
    expect(resolve).not.toHaveBeenCalled();
  });
});
