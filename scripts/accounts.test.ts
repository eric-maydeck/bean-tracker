import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { getSharedDb, resetSharedDbForTests, signupMode, getSetting } from '../src/lib/server/sharedDb.ts';
import { createAccount, findByUsername } from '../src/lib/server/accounts.ts';
import { findLiveLink } from '../src/lib/server/links.ts';
import { resetSiteConfig } from '../src/lib/server/siteConfig.ts';
import { main } from './accounts.ts';

let out: string[];
let err: string[];
beforeEach(() => {
  process.env.DB_PATH = ':memory:';
  process.env.CONFIG_PATH = 'tests/ui/fixtures/config.yaml';
  delete process.env.ADMIN_PASSWORD_HASH;
  delete process.env.OWNER_USERNAME;
  resetSharedDbForTests();
  resetSiteConfig();
  out = [];
  err = [];
  vi.spyOn(console, 'log').mockImplementation((s: string) => void out.push(s));
  vi.spyOn(console, 'error').mockImplementation((s: string) => void err.push(s));
});
afterEach(() => vi.restoreAllMocks());

const run = (...argv: string[]) => main(argv, process.env);

describe('accounts cli', () => {
  it('invite prints a /invite/ URL whose token findLiveLink accepts', () => {
    expect(run('invite', '--role', 'admin')).toBe(0);
    const m = out[0].match(/^https:\/\/example\.test\/invite\/(.+)$/);
    expect(m).toBeTruthy();
    expect(findLiveLink(getSharedDb(), m![1], 'invite')).toMatchObject({ role: 'admin' });
  });

  it('rejects an unknown flag instead of ignoring it', () => {
    expect(run('invite', '--rol', 'admin')).toBe(1);
    expect(err[0]).toContain('unknown flag --rol');
    expect(out).toHaveLength(0);
    expect(run('list', '--role', 'admin')).toBe(1);
  });

  it('reset prints a /reset/ URL for the account', () => {
    const a = createAccount(getSharedDb(), { username: 'amy', role: 'user' });
    expect(run('reset', 'amy')).toBe(0);
    const t = out[0].match(/\/reset\/(.+)$/)![1];
    expect(findLiveLink(getSharedDb(), t, 'reset')).toMatchObject({ accountId: a.id });
  });

  it('role refuses the owner', () => {
    const db = getSharedDb();
    createAccount(db, { username: 'boss', role: 'owner' });
    expect(run('role', 'boss', 'user')).toBe(1);
    expect(err).toHaveLength(1);
    expect(findByUsername(db, 'boss')!.role).toBe('owner');
  });

  it('role changes a user', () => {
    const db = getSharedDb();
    createAccount(db, { username: 'amy', role: 'user' });
    expect(run('role', 'amy', 'admin')).toBe(0);
    expect(findByUsername(db, 'amy')!.role).toBe('admin');
  });

  it('role ends the account\'s sessions so a promoted admin meets the TOTP fence', () => {
    const db = getSharedDb();
    const a = createAccount(db, { username: 'amy', role: 'user' });
    db.prepare(`INSERT INTO sessions (token_hash, account_id, created_at, expires_at, last_seen_at, method) VALUES ('h', ?, 1, 2, 1, 'password')`).run(a.id);
    expect(run('role', 'amy', 'admin')).toBe(0);
    expect(db.prepare(`SELECT COUNT(*) AS n FROM sessions`).get()).toEqual({ n: 0 });
  });

  it('enable on the owner succeeds, disable refuses', () => {
    createAccount(getSharedDb(), { username: 'boss', role: 'owner' });
    expect(run('enable', 'boss')).toBe(0);
    expect(run('disable', 'boss')).toBe(1);
    expect(err[0]).toContain('cannot be disabled');
  });

  it('disable ends sessions, enable restores', () => {
    const db = getSharedDb();
    const a = createAccount(db, { username: 'amy', role: 'user' });
    db.prepare(`INSERT INTO sessions (token_hash, account_id, created_at, expires_at, last_seen_at, method) VALUES ('h', ?, 1, 2, 1, 'password')`).run(a.id);
    expect(run('disable', 'amy')).toBe(0);
    expect(findByUsername(db, 'amy')!.status).toBe('disabled');
    expect(db.prepare(`SELECT COUNT(*) AS n FROM sessions`).get()).toEqual({ n: 0 });
    expect(run('enable', 'amy')).toBe(0);
    expect(findByUsername(db, 'amy')!.status).toBe('active');
  });

  it('mode discord_server requires --guild', () => {
    expect(run('mode', 'discord_server')).toBe(1);
    expect(signupMode(getSharedDb())).toBe('invite');
    expect(run('mode', 'discord_server', '--guild', '123')).toBe(0);
    expect(signupMode(getSharedDb())).toBe('discord_server');
    expect(getSetting(getSharedDb(), 'discord_guild_id')).toBe('123');
    expect(run('mode', 'open')).toBe(0);
    expect(signupMode(getSharedDb())).toBe('open');
  });

  it('mfa-off clears TOTP', () => {
    const db = getSharedDb();
    createAccount(db, { username: 'boss', role: 'owner' });
    const a = createAccount(db, { username: 'amy', role: 'user' });
    db.prepare(`UPDATE accounts SET totp_secret = 'x' WHERE id = ?`).run(a.id);
    expect(run('mfa-off', 'amy')).toBe(0);
    expect(findByUsername(db, 'amy')!.totpSecret).toBeNull();
  });

  it('list prints one line per account', () => {
    const db = getSharedDb();
    const amy = createAccount(db, { username: 'amy', role: 'user', passwordHash: 'h' });
    db.prepare(`UPDATE accounts SET discord_id = 'd1', last_active_at = ? WHERE id = ?`).run(Date.UTC(2026, 10, 30, 12, 0), amy.id);
    createAccount(db, { username: 'bob', role: 'user' });
    expect(run('list')).toBe(0);
    expect(out).toContain('amy\tuser\tactive\tdiscord,password\t2026-11-30T12:00:00.000Z');
    expect(out).toContain('bob\tuser\tactive\t-\tnever');
  });

  it('bad input exits 1 with one line', () => {
    expect(run('nope')).toBe(1);
    expect(run('disable', 'ghost')).toBe(1);
    expect(run('invite', '--role', 'owner')).toBe(1);
    expect(err).toHaveLength(3);
  });
});
