import { describe, it, expect, vi, beforeEach } from 'vitest';


import { getSharedDb, resetSharedDbForTests } from '#lib/server/sharedDb.ts';
import { createAccount } from '#lib/server/accounts.ts';
import { hashPassword } from '#lib/server/auth.ts';
import { _resetForTests } from '#lib/server/loginRateLimit.ts';
import { actions, load } from './+page.server';

const login = async (fields: Record<string, string>, jar = new Map<string, string>()) => {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  const cookies = { get: (k: string) => jar.get(k), set: (k: string, v: string) => void jar.set(k, v), delete: (k: string) => void jar.delete(k) };
  const event = { request: new Request('http://x/login', { method: 'POST', body }), cookies, getClientAddress: () => '5.5.5.5' };
  try {
    return { result: await actions.login(event as never), jar };
  } catch (e) {
    return { result: e, jar };
  }
};

beforeEach(() => {
  resetSharedDbForTests();
  _resetForTests();
  createAccount(getSharedDb(), { username: 'sam', role: 'user', passwordHash: hashPassword('velvet-ostrich-quarry-tundra-9') });
});

describe('login load', () => {
  it('shows the Discord button only when configured, and maps ?discord= to a message', () => {
    vi.stubEnv('DISCORD_CLIENT_ID', 'c');
    vi.stubEnv('DISCORD_CLIENT_SECRET', '');
    const call = (q: string) => load({ url: new URL(`http://x/login${q}`) } as never) as { discordEnabled: boolean; discordError: string | null; signupMode: string; passwordOpen: boolean };
    expect(call('').discordEnabled).toBe(false);
    vi.stubEnv('DISCORD_CLIENT_SECRET', 's');
    expect(call('').discordEnabled).toBe(true);
    expect(call('?discord=none').discordError).toMatch(/invite-only/);
    expect(call('?discord=denied').discordError).toMatch(/can't sign in here/);
    expect(call('?discord=failed').discordError).toMatch(/failed/);
    expect(call('').discordError).toBeNull();
    expect(call('').signupMode).toBe('invite');
    expect(call('?method=password').passwordOpen).toBe(true);
    expect(call('?method=PASSWORD').passwordOpen).toBe(true);
    expect(call('?method=x').passwordOpen).toBe(false);
    expect(call('').passwordOpen).toBe(false);
    vi.unstubAllEnvs();
  });
});

describe('logout action', () => {
  it('logging out lands on the home page', async () => {
    const cookies = { get: () => undefined, delete: () => {} };
    let loc = '';
    try { await actions.logout({ locals: {}, cookies } as never); } catch (e) { loc = (e as { location: string }).location; }
    expect(loc).toBe('/');
  });
});

describe('login action', () => {
  it('a wrong password is a 400 with a message that does not say which part was wrong', async () => {
    const { result } = await login({ username: 'sam', password: 'bad' });
    expect(result).toMatchObject({ status: 400, data: { error: 'Incorrect username or password' } });
    expect((await login({ username: 'nobody', password: 'velvet-ostrich-quarry-tundra-9' })).result).toMatchObject({ status: 400, data: { error: 'Incorrect username or password' } });
  });

  it('the 6th attempt from one IP is a 429', async () => {
    for (let i = 0; i < 5; i++) await login({ username: 'sam', password: 'bad' });
    expect((await login({ username: 'sam', password: 'velvet-ostrich-quarry-tundra-9' })).result).toMatchObject({ status: 429 });
  });

  it('a password that misses the rules signs in flagged and lands on the security page', async () => {
    createAccount(getSharedDb(), { username: 'weak', role: 'user', passwordHash: hashPassword('password1234') });
    const { result } = await login({ username: 'weak', password: 'password1234' });
    expect(result).toMatchObject({ location: '/users/weak/account/security' });
    expect(getSharedDb().prepare(`SELECT needs_password_change n FROM sessions`).get()).toEqual({ n: 1 });
  });

  it('success sets the bt_session cookie and redirects to a safe target', async () => {
    const { result, jar } = await login({ username: 'Sam', password: 'velvet-ostrich-quarry-tundra-9', redirectTo: '/stats?tab=gear' });
    expect(result).toMatchObject({ status: 303, location: '/stats?tab=gear' });
    expect(jar.get('bt_session')).toBeTruthy();
    expect((await login({ username: 'sam', password: 'velvet-ostrich-quarry-tundra-9', redirectTo: '//evil.com' })).result).toMatchObject({ location: '/users/sam/coffees' });
  });
});
