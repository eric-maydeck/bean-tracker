import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';


import { getSharedDb, resetSharedDbForTests, setSetting } from '#lib/server/sharedDb.ts';
import { readSigned } from '#lib/server/signedCookie.ts';
import { GET } from './+server';

const recent = (age = 0) => {
  getSharedDb().prepare(`INSERT OR IGNORE INTO accounts (id, username, role, status, created_at) VALUES (1, 'a', 'user', 'active', 1)`).run();
  return Number(getSharedDb().prepare(`INSERT INTO sessions (token_hash, account_id, created_at, expires_at, last_seen_at, method) VALUES (?, 1, ?, ?, 1, 'password')`)
    .run(`h${Math.random()}`, Date.now() - age, Date.now() + 1e6).lastInsertRowid);
};
const run = async (query: string, locals: object = {}) => {
  const jar = new Map<string, string>();
  const cookies = { get: (k: string) => jar.get(k), set: (k: string, v: string) => void jar.set(k, v), delete: (k: string) => void jar.delete(k) };
  const event = { url: new URL(`https://x.test/login/discord?${query}`), cookies, locals };
  try {
    return { result: await GET(event as never), jar };
  } catch (e) {
    return { result: e as { status: number; location: string }, jar };
  }
};

beforeEach(() => {
  resetSharedDbForTests();
  vi.stubEnv('DISCORD_CLIENT_ID', 'cid');
  vi.stubEnv('DISCORD_CLIENT_SECRET', 'sec');
  vi.stubEnv('SESSION_SECRET', 's'.repeat(32));
});
afterEach(() => vi.unstubAllEnvs());

const scope = (r: { result: unknown }) => new URL((r.result as { location: string }).location).searchParams.get('scope');

describe('GET /login/discord', () => {
  it('404s when not configured', async () => {
    vi.stubEnv('DISCORD_CLIENT_ID', '');
    expect((await run('')).result).toMatchObject({ status: 404 });
  });

  it('redirects to Discord and stores state, verifier, intent and a safe redirectTo in bt_oauth', async () => {
    const r = await run('intent=invite:abc&redirectTo=//evil.com');
    const url = new URL((r.result as { location: string }).location);
    expect(url.origin).toBe('https://discord.com');
    const c = readSigned<{ state: string; verifier: string; intent: string; redirectTo: string }>(r.jar.get('bt_oauth'));
    expect(c).toMatchObject({ state: url.searchParams.get('state'), intent: 'invite:abc', redirectTo: '' });
    expect(c!.verifier).toBeTruthy();
  });

  it('stores the remember choice in bt_oauth', async () => {
    expect(readSigned<{ remember: boolean }>((await run('remember=1')).jar.get('bt_oauth'))!.remember).toBe(true);
    expect(readSigned<{ remember: boolean }>((await run('')).jar.get('bt_oauth'))!.remember).toBe(false);
  });

  it('scope includes guilds only for discord_server sign-up intents', async () => {
    expect(scope(await run('intent=signin'))).toBe('identify');
    setSetting(getSharedDb(), 'signup_mode', 'discord_server');
    expect(scope(await run('intent=signin'))).toBe('identify guilds');
    expect(scope(await run('intent=invite:abc'))).toBe('identify guilds');
    expect(scope(await run('intent=link', { account: { id: 1, username: 'amy' }, sessionId: recent() }))).toBe('identify');
  });

  it('return=setup is kept for a link, so a reauth goes back to the wizard; any other return is ignored', async () => {
    const amy = { account: { id: 1, username: 'amy' }, sessionId: recent(11 * 60_000) };
    expect((await run('intent=link&return=setup', amy)).result).toMatchObject({ location: '/users/amy/setup?step=signin&discord=reauth' });
    expect((await run('intent=link&return=//evil.com', amy)).result).toMatchObject({ location: '/users/amy/account/security?discord=reauth' });
    const fresh = { account: { id: 1, username: 'amy' }, sessionId: recent(60_000) };
    expect(readSigned<{ back?: string }>((await run('intent=link&return=setup', fresh)).jar.get('bt_oauth'))!.back).toBe('setup');
    expect(readSigned<{ back?: string }>((await run('intent=link&return=x', fresh)).jar.get('bt_oauth'))!.back).toBeUndefined();
    expect(readSigned<{ back?: string }>((await run('intent=signin&return=setup')).jar.get('bt_oauth'))!.back).toBeUndefined();
  });

  it('a link intent without a session goes to /login', async () => {
    expect((await run('intent=link')).result).toMatchObject({ status: 303, location: '/login' });
  });

  it('a link intent needs a recent sign-in', async () => {
    const old = await run('intent=link', { account: { id: 1, username: 'amy' }, sessionId: recent(11 * 60_000) });
    expect(old.result).toMatchObject({ status: 303, location: '/users/amy/account/security?discord=reauth' });
    expect(old.jar.has('bt_oauth')).toBe(false);
    const fresh = await run('intent=link', { account: { id: 1, username: 'amy' }, sessionId: recent(60_000) });
    expect((fresh.result as { location: string }).location).toContain('discord.com');
    expect(readSigned<{ accountId: number }>(fresh.jar.get('bt_oauth'))!.accountId).toBe(1);
  });
});
