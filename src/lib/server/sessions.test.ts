import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';


vi.mock('./auth', async (orig) => {
  const mod = await orig<typeof import('./auth')>();
  return { ...mod, verifyPassword: vi.fn(mod.verifyPassword) };
});

import { getSharedDb, resetSharedDbForTests } from './sharedDb';
import { createAccount, hashToken, updateAccount } from './accounts';
import { hashPassword, verifyPassword } from './auth';
import {
  startSession, resolveSession, endSession, signOutEverywhere, listSessions, signOutSession,
  deviceLabel, locationFrom, passwordSignIn
} from './sessions';

const jar = () => {
  const m = new Map<string, string>();
  return { m, get: (k: string) => m.get(k), set: (k: string, v: string) => void m.set(k, v), delete: (k: string) => void m.delete(k) };
};
const evt = (cookies = jar(), headers: Record<string, string> = { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Gecko/20100101 Firefox/130.0' }) =>
  ({ cookies, request: new Request('http://x/login', { headers }), getClientAddress: () => '9.9.9.9' }) as never as Parameters<typeof startSession>[0];

let id: number;
beforeEach(() => {
  resetSharedDbForTests();
  id = createAccount(getSharedDb(), { username: 'sam', role: 'owner', passwordHash: hashPassword('pw') }).id;
});
afterEach(() => vi.useRealTimers());

const rows = () => getSharedDb().prepare(`SELECT * FROM sessions`).all() as Record<string, string | number | null>[];

describe('startSession', () => {
  it('stores only the token hash and sets the cookie', () => {
    const c = jar();
    startSession(evt(c, { 'user-agent': 'UA', 'cf-ipcountry': 'US' }), id, 'password', false);
    const token = c.m.get('bt_session')!;
    const [r] = rows();
    expect(r.token_hash).toBe(hashToken(token));
    expect(JSON.stringify(r)).not.toContain(token);
    expect(r).toMatchObject({ account_id: id, method: 'password', ip: '9.9.9.9', location: 'US', user_agent: 'UA' });
  });

  it('a new token at sign-in deletes the old row', () => {
    const c = jar();
    startSession(evt(c), id, 'password', false);
    const first = c.m.get('bt_session');
    startSession(evt(c), id, 'password', true);
    expect(c.m.get('bt_session')).not.toBe(first);
    expect(rows()).toHaveLength(1);
    const r = rows()[0];
    expect((r.expires_at as number) - (r.created_at as number)).toBe(30 * 24 * 3600 * 1000);
  });
});

describe('resolveSession', () => {
  const start = () => { const c = jar(); startSession(evt(c), id, 'password', false); return c.m.get('bt_session')!; };

  it('returns the account and session id', () => {
    const token = start();
    expect(resolveSession(getSharedDb(), token)).toEqual({
      account: { id, username: 'sam', displayName: null, role: 'owner' },
      sessionId: rows()[0].id,
      needsTotpSetup: true,
      needsPasswordChange: false,
      actingAs: null
    });
  });

  it('rejects unknown, disabled and expired, and deletes the rows', () => {
    expect(resolveSession(getSharedDb(), 'nope')).toBeNull();
    const token = start();
    updateAccount(getSharedDb(), id, { status: 'disabled' });
    expect(resolveSession(getSharedDb(), token)).toBeNull();
    expect(rows()).toHaveLength(0);
    updateAccount(getSharedDb(), id, { status: 'active' });
    const t2 = start();
    getSharedDb().prepare(`UPDATE sessions SET expires_at = ?`).run(Date.now() - 1);
    expect(resolveSession(getSharedDb(), t2)).toBeNull();
    expect(rows()).toHaveLength(0);
  });

  it('a failing cleanup delete returns null instead of throwing', () => {
    const token = start();
    getSharedDb().prepare(`UPDATE sessions SET expires_at = ?`).run(Date.now() - 1);
    const db = getSharedDb();
    const broken = { prepare: (q: string) => (q.startsWith('DELETE') ? { run: () => { throw new Error('readonly'); } } : db.prepare(q)) };
    expect(resolveSession(broken as never, token)).toBeNull();
  });

  it('last_seen_at updates at most once a minute', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const token = start();
    const seen = () => rows()[0].last_seen_at;
    vi.setSystemTime(1_000_000 + 30_000);
    resolveSession(getSharedDb(), token, { ip: '1.1.1.1', location: 'Paris' });
    expect(seen()).toBe(1_000_000);
    vi.setSystemTime(1_000_000 + 61_000);
    resolveSession(getSharedDb(), token, { ip: '1.1.1.1', location: 'Paris' });
    expect(seen()).toBe(1_061_000);
    expect(rows()[0]).toMatchObject({ ip: '1.1.1.1', location: 'Paris' });
    expect(getSharedDb().prepare(`SELECT last_active_at FROM accounts WHERE id = ?`).get(id)).toEqual({ last_active_at: 1_061_000 });
  });
});

describe('expired rows', () => {
  it('an expired session is not listed and is purged on the next startSession; so are trusted devices', () => {
    const db = getSharedDb();
    startSession(evt(), id, 'password', false);
    db.prepare(`UPDATE sessions SET expires_at = ?`).run(Date.now() - 1000);
    db.prepare(`INSERT INTO trusted_devices (token_hash, account_id, created_at, expires_at) VALUES ('t', ?, 1, ?)`).run(id, Date.now() - 1000);
    expect(listSessions(db, id)).toHaveLength(0);
    expect(rows()).toHaveLength(1);
    startSession(evt(), id, 'password', false);
    expect(rows()).toHaveLength(1);
    expect(listSessions(db, id)).toHaveLength(1);
    expect(db.prepare(`SELECT COUNT(*) AS n FROM trusted_devices`).get()).toMatchObject({ n: 0 });
  });
});

describe('ending sessions', () => {
  it('signOutEverywhere removes every row including the current one', () => {
    startSession(evt(), id, 'password', false);
    startSession(evt(), id, 'discord', false);
    signOutEverywhere(getSharedDb(), id);
    expect(rows()).toHaveLength(0);
  });

  it('endSession deletes the row and the cookie', () => {
    const c = jar();
    startSession(evt(c), id, 'password', false);
    endSession(evt(c));
    expect(rows()).toHaveLength(0);
    expect(c.m.has('bt_session')).toBe(false);
  });

  it('listSessions is newest activity first and signOutSession is scoped to the account', () => {
    startSession(evt(), id, 'password', false);
    startSession(evt(), id, 'discord', false);
    const [a, b] = rows();
    getSharedDb().prepare(`UPDATE sessions SET last_seen_at = last_seen_at + 5 WHERE id = ?`).run(b.id);
    const list = listSessions(getSharedDb(), id);
    expect(list.map((s) => s.id)).toEqual([b.id, a.id]);
    expect(list[0]).toMatchObject({ method: 'discord', device: 'Firefox on macOS', ip: '9.9.9.9', location: null });
    const other = createAccount(getSharedDb(), { username: 'bob', role: 'user' }).id;
    expect(signOutSession(getSharedDb(), other, a.id as number)).toBe(false);
    expect(signOutSession(getSharedDb(), id, a.id as number)).toBe(true);
    expect(rows()).toHaveLength(1);
  });
});

describe('deviceLabel', () => {
  it.each([
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7; rv:130.0) Gecko/20100101 Firefox/130.0', 'Firefox on macOS'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1', 'Safari on iOS'],
    ['Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36', 'Chrome on Android'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0', 'Edge on Windows'],
    ['Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36', 'Chrome on Linux'],
    ['curl/8.0', 'Unknown device'],
    ['', 'Unknown device']
  ])('%s', (ua, label) => expect(deviceLabel(ua)).toBe(label));
});

describe('locationFrom', () => {
  it('joins city, region and country, skipping missing parts', () => {
    expect(locationFrom(new Headers({ 'cf-ipcity': 'Austin', 'cf-region': 'Texas', 'cf-ipcountry': 'US' }))).toBe('Austin, Texas, US');
    expect(locationFrom(new Headers({ 'cf-ipcountry': 'US' }))).toBe('US');
    expect(locationFrom(new Headers())).toBeNull();
  });
});

describe('passwordSignIn', () => {
  beforeEach(() => { vi.mocked(verifyPassword).mockClear(); });

  it('returns the account for the right password, null for the wrong one', async () => {
    expect((await passwordSignIn('Sam', 'pw'))?.id).toBe(id);
    expect(await passwordSignIn('sam', 'bad')).toBeNull();
  });

  it('an unknown user still runs scrypt once', async () => {
    expect(await passwordSignIn('ghost', 'pw')).toBeNull();
    expect(verifyPassword).toHaveBeenCalledTimes(1);
  });

  it('a disabled account or one without a password is null', async () => {
    updateAccount(getSharedDb(), id, { status: 'disabled' });
    expect(await passwordSignIn('sam', 'pw')).toBeNull();
    createAccount(getSharedDb(), { username: 'nopw', role: 'user' });
    expect(await passwordSignIn('nopw', 'pw')).toBeNull();
  });
});
