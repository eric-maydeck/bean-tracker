import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';


import { createAccount, getAccount, updateAccount } from '#lib/server/accounts.ts';
import { createLink } from '#lib/server/links.ts';
import { getSharedDb, resetSharedDbForTests, setSetting } from '#lib/server/sharedDb.ts';
import { readSigned, signValue } from '#lib/server/signedCookie.ts';
import { GET } from './+server';

type Oauth = { back?: string; state: string; verifier: string; intent: string; redirectTo: string; accountId?: number; remember?: boolean };
const oauth = (o: Partial<Oauth> = {}): Oauth => ({ state: 'st', verifier: 'ver', intent: 'signin', redirectTo: '/stats', ...o });

let fetchMock: ReturnType<typeof vi.fn>;
const discordUser = { id: '777', username: 'bob', global_name: 'Bob' };
let guilds: { id: string }[] = [];

async function run(opts: { cookie?: Oauth | null; query?: string; locals?: object; jar?: Map<string, string> } = {}) {
  const jar = opts.jar ?? new Map<string, string>();
  if (opts.cookie !== null) jar.set('bt_oauth', signValue(opts.cookie ?? oauth(), 60_000));
  const cookies = { get: (k: string) => jar.get(k), set: (k: string, v: string) => void jar.set(k, v), delete: (k: string) => void jar.delete(k) };
  const event = { url: new URL(`https://x.test/login/discord/callback?${opts.query ?? 'code=c&state=st'}`), cookies, locals: opts.locals ?? {},
    request: new Request('https://x.test/'), getClientAddress: () => '5.5.5.5' };
  try {
    return { result: await GET(event as never), jar };
  } catch (e) {
    return { result: e as { status: number; location: string }, jar };
  }
}

beforeEach(() => {
  resetSharedDbForTests();
  guilds = [];
  vi.stubEnv('DISCORD_CLIENT_ID', 'cid');
  vi.stubEnv('DISCORD_CLIENT_SECRET', 'sec');
  vi.stubEnv('SESSION_SECRET', 's'.repeat(32));
  vi.stubEnv('TOTP_KEY', 'a'.repeat(64));
  fetchMock = vi.fn(async (url: string) =>
    Response.json(url.endsWith('/token') ? { access_token: 'tok' } : url.endsWith('/guilds') ? guilds : discordUser)
  );
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const mk = (username: string, discordId: string | null = null) => createAccount(getSharedDb(), { username, role: 'user', discordId });

describe('GET /login/discord/callback', () => {
  it('404s when not configured', async () => {
    vi.stubEnv('DISCORD_CLIENT_SECRET', '');
    expect((await run()).result).toMatchObject({ status: 404 });
  });

  it('refuses bad or replayed state before any fetch, and always clears bt_oauth', async () => {
    mk('bob', '777');
    const bad = await run({ query: 'code=c&state=nope' });
    expect(bad.result).toMatchObject({ status: 303, location: '/login?discord=failed' });
    expect(bad.jar.has('bt_oauth')).toBe(false);
    expect((await run({ cookie: null })).result).toMatchObject({ location: '/login?discord=failed' });
    expect((await run({ query: 'state=st' })).result).toMatchObject({ location: '/login?discord=failed' });
    expect((await run({ query: 'error=access_denied&state=st' })).result).toMatchObject({ location: '/login?discord=failed' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a Discord API failure is logged and shown as failed', async () => {
    fetchMock.mockImplementation(async () => new Response('no', { status: 500 }));
    const r = await run();
    expect(r.result).toMatchObject({ location: '/login?discord=failed' });
    expect(console.error).toHaveBeenCalled();
  });

  it('a known user signs in and lands on redirectTo', async () => {
    const a = mk('bob', '777');
    const { result, jar } = await run();
    expect(result).toMatchObject({ status: 303, location: '/stats' });
    expect(jar.get('bt_session')).toBeTruthy();
    expect(a.id).toBeTruthy();
  });

  it('the remember choice carried in bt_oauth makes a long session', async () => {
    mk('bob', '777');
    await run({ cookie: oauth({ remember: true }) });
    const r = getSharedDb().prepare(`SELECT expires_at - created_at AS ttl FROM sessions`).get() as { ttl: number };
    expect(r.ttl).toBe(30 * 24 * 3600 * 1000);
  });

  it('a known user with TOTP on goes to /login/mfa', async () => {
    const a = mk('bob', '777');
    updateAccount(getSharedDb(), a.id, { totpSecret: 'enc' });
    const { result, jar } = await run();
    expect(result).toMatchObject({ location: '/login/mfa' });
    expect(jar.has('bt_mfa')).toBe(true);
    expect(jar.has('bt_session')).toBe(false);
  });

  it('deleting bt_oauth passes the secure flag the cookie was set with', async () => {
    const del = vi.fn();
    const jar = new Map<string, string>([['bt_oauth', signValue(oauth(), 60_000)]]);
    const cookies = { get: (k: string) => jar.get(k), set: () => {}, delete: del };
    try {
      await GET({ url: new URL('https://x.test/cb?code=c&state=bad'), cookies, locals: {}, request: new Request('https://x.test/'), getClientAddress: () => '1.1.1.1' } as never);
    } catch {
      // the redirect
    }
    expect(del).toHaveBeenCalledWith('bt_oauth', expect.objectContaining({ path: '/', secure: expect.any(Boolean) }));
  });

  it('every Discord call has a timeout, and a timeout ends as ?discord=failed', async () => {
    mk('bob', '777');
    await run();
    for (const [, init] of fetchMock.mock.calls) expect((init as RequestInit).signal).toBeInstanceOf(AbortSignal);
    fetchMock.mockRejectedValue(new DOMException('timed out', 'TimeoutError'));
    expect((await run()).result).toMatchObject({ location: '/login?discord=failed' });
  });

  it('a disabled account is refused', async () => {
    const a = mk('bob', '777');
    updateAccount(getSharedDb(), a.id, { status: 'disabled' });
    const { result, jar } = await run();
    expect(result).toMatchObject({ location: '/login?discord=denied' });
    expect(jar.has('bt_session')).toBe(false);
  });

  it('link sets discordId on the signed-in account', async () => {
    const a = mk('amy');
    const { result } = await run({ cookie: oauth({ intent: 'link', accountId: a.id }), locals: { account: a } });
    expect(result).toMatchObject({ location: '/users/amy/account/security?discord=linked' });
    expect(getAccount(getSharedDb(), a.id)!.discordId).toBe('777');
  });

  it('link conflict: the id belongs to another account', async () => {
    mk('bob', '777');
    const a = mk('amy');
    const { result } = await run({ cookie: oauth({ intent: 'link', accountId: a.id }), locals: { account: a } });
    expect(result).toMatchObject({ location: '/users/amy/account/security?discord=taken' });
    expect(getAccount(getSharedDb(), a.id)!.discordId).toBeNull();
  });

  it('a link started by one account is not completed by another', async () => {
    const a = mk('amy');
    const b = mk('ben');
    const { result } = await run({ cookie: oauth({ intent: 'link', accountId: a.id }), locals: { account: b } });
    expect(result).toMatchObject({ location: '/users/ben/account/security?discord=failed' });
    expect(getAccount(getSharedDb(), a.id)!.discordId).toBeNull();
    expect(getAccount(getSharedDb(), b.id)!.discordId).toBeNull();
  });

  it('a link that started in the wizard ends there; a failure too', async () => {
    mk('bob', '777');
    const a = mk('amy');
    const taken = await run({ cookie: oauth({ intent: 'link', accountId: a.id, back: 'setup' }), locals: { account: a } });
    expect(taken.result).toMatchObject({ location: '/users/amy/setup?step=signin&discord=taken' });
    const c = mk('cat');
    const bad = await run({ cookie: oauth({ intent: 'link', accountId: a.id, back: 'setup' }), locals: { account: c } });
    expect(bad.result).toMatchObject({ location: '/users/cat/setup?step=signin&discord=failed' });
  });

  it('a link that started in the wizard lands on its sign-in step when linked; a bogus back is ignored', async () => {
    const a = mk('amy');
    expect((await run({ cookie: oauth({ intent: 'link', accountId: a.id, back: 'setup' }), locals: { account: a } })).result)
      .toMatchObject({ location: '/users/amy/setup?step=signin&discord=linked' });
    updateAccount(getSharedDb(), a.id, { discordId: null }); // 777 is free again
    const b = mk('ben');
    expect((await run({ cookie: oauth({ intent: 'link', accountId: b.id, back: '//evil.com' as never }), locals: { account: b } })).result)
      .toMatchObject({ location: '/users/ben/account/security?discord=linked' });
  });

  it('link without a session goes to /login', async () => {
    expect((await run({ cookie: oauth({ intent: 'link' }) })).result).toMatchObject({ location: '/login' });
  });

  it('an unknown user in invite mode without an invite is refused', async () => {
    expect((await run()).result).toMatchObject({ location: '/login?discord=none' });
  });

  it('a live invite hands off to /signup via bt_signup', async () => {
    const token = createLink(getSharedDb(), { kind: 'invite', role: 'user', createdBy: null });
    const { result, jar } = await run({ cookie: oauth({ intent: `invite:${token}` }) });
    expect(result).toMatchObject({ location: '/signup' });
    expect(readSigned(jar.get('bt_signup'))).toEqual({ discordId: '777', discordName: 'Bob', inviteToken: token });
  });

  it('a dead invite is refused', async () => {
    expect((await run({ cookie: oauth({ intent: 'invite:bogus' }) })).result).toMatchObject({ location: '/login?discord=none' });
  });

  it('open mode goes to signup with no invite token', async () => {
    setSetting(getSharedDb(), 'signup_mode', 'open');
    const { result, jar } = await run();
    expect(result).toMatchObject({ location: '/signup' });
    expect(readSigned(jar.get('bt_signup'))).toEqual({ discordId: '777', discordName: 'Bob', inviteToken: null });
  });

  it('guild check: in the server goes to signup, outside is refused', async () => {
    setSetting(getSharedDb(), 'signup_mode', 'discord_server');
    setSetting(getSharedDb(), 'discord_guild_id', 'g1');
    guilds = [{ id: 'g2' }];
    expect((await run()).result).toMatchObject({ location: '/login?discord=denied' });
    guilds = [{ id: 'g1' }];
    expect((await run()).result).toMatchObject({ location: '/signup' });
  });

  it('falls back to the username when there is no display name', async () => {
    setSetting(getSharedDb(), 'signup_mode', 'open');
    discordUser.global_name = null as never;
    const { jar } = await run();
    discordUser.global_name = 'Bob';
    expect(readSigned<{ discordName: string }>(jar.get('bt_signup'))!.discordName).toBe('bob');
  });
});
