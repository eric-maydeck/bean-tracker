import { describe, it, expect, vi, beforeAll } from 'vitest';


import { handle } from './hooks.server';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { createAccount } from '#lib/server/accounts.ts';
import { startSession } from '#lib/server/sessions.ts';
import { currentAccountId, ownerId } from '#lib/server/db.ts';

// svelte.config.js turns SvelteKit's own form-origin check off (trustedOrigins), so this pins the hook that replaces it.
const run = (path: string, headers: Record<string, string> = {}) => {
  const resolve = vi.fn(async () => new Response('ok'));
  const url = new URL(path, 'http://localhost');
  const request = new Request(url, { method: 'POST', body: new FormData(), headers });
  const event = { request, url, cookies: { get: () => undefined }, locals: {} };
  return { resolve, res: handle({ event, resolve } as never) };
};

// Every request runs as the owner account, so one must exist.
beforeAll(() => void createAccount(getSharedDb(), { username: 'u-owner', role: 'owner' }));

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
    const url = new URL('http://localhost/account?/upload');
    const request = new Request(url, { method: 'POST', body: 'x', headers: { origin: 'http://localhost', 'content-length': '70000', 'x-sveltekit-action': 'true' } });
    const r = await handle({ event: { request, url, cookies: { get: () => undefined }, locals: {} }, resolve: async () => new Response('ok') } as never);
    expect(r.status).toBe(413);
    expect(await r.json()).toEqual({ type: 'error', error: { message: 'Sign in again to upload' } });
  });

  it('reports app time in Server-Timing', async () => {
    const url = new URL('http://localhost/stats');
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
    const url = new URL('http://localhost/stats');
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
    startSession({ cookies: jar, request: new Request('http://localhost/'), getClientAddress: () => '1.1.1.1' } as never, a.id, 'password', false);
    return jar;
  };
  const locals = async (cookies: { get: (k: string) => string | undefined }) => {
    const url = new URL('http://localhost/stats');
    const event = { request: new Request(url), url, cookies, locals: {} as Record<string, unknown>, getClientAddress: () => '1.1.1.1' };
    await handle({ event, resolve: async () => new Response('ok') } as never);
    return event.locals;
  };

  it('isAdmin is true only for the owner role', async () => {
    expect(await locals(await asCookie('owner'))).toMatchObject({ isAdmin: true, account: { username: 'u-owner' } });
    expect(await locals(await asCookie('admin'))).toMatchObject({ isAdmin: false, account: { username: 'u-admin' } });
    expect(await locals(await asCookie('user'))).toMatchObject({ isAdmin: false });
  });

  it('runs every request as the owner account, signed in or not', async () => {
    const seen: number[] = [];
    const resolve = async () => (seen.push(currentAccountId()), new Response('ok'));
    const go = async (cookies: { get: (k: string) => string | undefined }) => {
      const url = new URL('http://localhost/stats');
      await handle({ event: { request: new Request(url), url, cookies, locals: {}, getClientAddress: () => '1.1.1.1' }, resolve } as never);
    };
    await go({ get: () => undefined });
    await go(await asCookie('user'));
    expect(seen).toEqual([ownerId(), ownerId()]);
  });

  it('an old-format signed cookie is signed out', async () => {
    const l = await locals({ get: () => '2026-12-01T00:00:00.000Z.' + 'ab'.repeat(32) });
    expect(l).toEqual({ account: null, sessionId: null, needsTotpSetup: false, isAdmin: false });
  });
});
