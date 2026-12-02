import { describe, it, expect, beforeEach } from 'vitest';
import { existsSync } from 'node:fs';
import { getSharedDb, resetSharedDbForTests } from './sharedDb.ts';
import { createAccount, getAccount, usernameProblem } from './accounts.ts';
import { hashPassword } from './auth.ts';
import { passwordSignIn } from './sessions.ts';
import { accountDir, openAccount, withAccount } from './db.ts';
import { listAudit } from './audit.ts';
import {
  RESTORE_MS, deleteAccount, disableAccount, enableAccount, purgeAccount, purgeExpired, releaseName, restoreAccount
} from './accountLifecycle.ts';

const DAY = 86_400_000;
const admin = { id: 1, username: 'boss', role: 'owner' };
let db: ReturnType<typeof getSharedDb>;
let t: { id: number; username: string };
const count = (table: string) => (db.prepare(`SELECT COUNT(*) n FROM ${table}`).get() as { n: number }).n;

beforeEach(() => {
  resetSharedDbForTests();
  db = getSharedDb();
  db.prepare(`INSERT INTO accounts (id, username, role, created_at) VALUES (1, 'boss', 'owner', 0)`).run();
  t = createAccount(db, { username: 'sam', role: 'user', discordId: 'd1', passwordHash: hashPassword('pw') });
  db.prepare(`UPDATE accounts SET totp_secret = 'sec', totp_last_step = 4, upload_key_hash = 'k', display_name = 'Sam' WHERE id = ?`).run(t.id);
  db.prepare(`INSERT INTO sessions (token_hash, account_id, created_at, expires_at, last_seen_at, method) VALUES ('h', ?, 0, 9, 0, 'password')`).run(t.id);
  db.prepare(`INSERT INTO links (token_hash, kind, account_id, created_at, expires_at) VALUES ('l', 'reset', ?, 0, 9)`).run(t.id);
  db.prepare(`INSERT INTO recovery_codes (account_id, code_hash) VALUES (?, 'c')`).run(t.id);
  db.prepare(`INSERT INTO trusted_devices (token_hash, account_id, created_at, expires_at) VALUES ('d', ?, 0, 9)`).run(t.id);
  db.prepare(`INSERT INTO held_usernames (name, account_id, held_at) VALUES ('old-sam', ?, 0)`).run(t.id);
});

describe('disable and enable', () => {
  it('disable ends sessions and logs; enable flips back; self logs the person as actor', () => {
    disableAccount(db, 'self', t, 5);
    expect(getAccount(db, t.id)!.status).toBe('disabled');
    expect(count('sessions')).toBe(0);
    enableAccount(db, admin, t, 6);
    expect(getAccount(db, t.id)!.status).toBe('active');
    expect(listAudit(db, {}).map((e) => [e.action, e.actorName])).toEqual([['enable', 'boss'], ['disable', 'sam']]);
  });
});

describe('delete and restore', () => {
  it('delete keeps every credential, ends sessions, uses up reset links', () => {
    deleteAccount(db, admin, t, 100);
    const a = getAccount(db, t.id)!;
    expect([a.status, a.deletedAt, a.discordId !== null, a.passwordHash !== null, a.totpSecret, a.uploadKeyHash]).toEqual(['disabled', 100, true, true, 'sec', 'k']);
    expect(count('sessions')).toBe(0);
    expect(db.prepare(`SELECT used_at FROM links`).get()).toEqual({ used_at: 100 });
    expect([count('recovery_codes'), count('trusted_devices'), count('held_usernames')]).toEqual([1, 1, 1]);
  });

  it('delete uses up the account\'s pending invites and leaves other invites alone', () => {
    const ins = db.prepare(`INSERT INTO links (token_hash, kind, account_id, created_by, created_at, expires_at, used_at) VALUES (?, 'invite', NULL, ?, 0, ?, ?)`);
    ins.run('i-open', t.id, 9999, null);
    ins.run('i-expired', t.id, 50, null);
    ins.run('i-other', 1, 9999, null);
    deleteAccount(db, admin, t, 100);
    const used = (h: string) => (db.prepare(`SELECT used_at FROM links WHERE token_hash = ?`).get(h) as { used_at: number | null }).used_at;
    expect([used('i-open'), used('i-expired'), used('i-other')]).toEqual([100, null, null]);
  });

  it('restore within the window brings sign-in back; day 91 is too late; not deleted is refused', async () => {
    expect(restoreAccount(db, admin, t)).toBe('not_deleted');
    deleteAccount(db, admin, t, 1000);
    expect(await passwordSignIn('sam', 'pw')).toBeNull();
    expect(restoreAccount(db, admin, t, 1000 + 89 * DAY)).toBe('ok');
    expect((await passwordSignIn('sam', 'pw'))?.id).toBe(t.id);
    expect(getAccount(db, t.id)!.deletedAt).toBeNull();
    deleteAccount(db, admin, t, 2000);
    expect(restoreAccount(db, admin, t, 2000 + 91 * DAY)).toBe('too_late');
    expect(getAccount(db, t.id)!.status).toBe('disabled');
  });
});

describe('purge', () => {
  it('keeps the folder when the transaction rolls back', () => {
    withAccount(t.id, () => undefined);
    deleteAccount(db, admin, t, 10);
    db.exec(`CREATE TRIGGER boom BEFORE INSERT ON audit_log WHEN NEW.action = 'purge' BEGIN SELECT RAISE(ABORT, 'boom'); END`);
    expect(() => purgeAccount(db, admin, t, 20)).toThrow('boom');
    db.exec('DROP TRIGGER boom');
    expect(existsSync(accountDir(t.id))).toBe(true);
    expect(getAccount(db, t.id)!.purgedAt).toBeNull();
  });

  it('needs a prior delete', () => {
    expect(() => purgeAccount(db, admin, t)).toThrow();
  });

  it('removes the folder, nulls credentials, drops side rows, keeps the name blocked and the row as a tombstone', () => {
    withAccount(t.id, () => undefined); // cache the connection first
    expect(existsSync(accountDir(t.id))).toBe(true);
    db.prepare(`UPDATE accounts SET last_active_at = 5 WHERE id = ?`).run(t.id);
    deleteAccount(db, admin, t, 10);
    purgeAccount(db, admin, t, 20);
    expect(existsSync(accountDir(t.id))).toBe(false);
    expect(db.prepare(`SELECT username, status, display_name, discord_id, password_hash, totp_secret, totp_last_step, upload_key_hash, help_until, last_active_at, deleted_at, purged_at FROM accounts WHERE id = ?`).get(t.id))
      .toEqual({ username: 'sam', status: 'disabled', display_name: null, discord_id: null, password_hash: null, totp_secret: null, totp_last_step: null, upload_key_hash: null, help_until: null, last_active_at: null, deleted_at: 10, purged_at: 20 });
    expect(['sessions', 'links', 'recovery_codes', 'trusted_devices', 'held_usernames'].map(count)).toEqual([0, 0, 0, 0, 0]);
    expect(usernameProblem('sam')).toBe('That name is taken');
    expect(restoreAccount(db, admin, t, 30)).toBe('too_late');
  });

  it('openAccount throws after purge even when the connection was cached before', () => {
    openAccount(t.id);
    deleteAccount(db, admin, t, 10);
    purgeAccount(db, admin, t, 20);
    expect(() => openAccount(t.id)).toThrow('Account purged');
  });

  it('redacts audit names for that id but keeps the entries, purge included', () => {
    deleteAccount(db, admin, t, 10);
    purgeAccount(db, admin, t, 20);
    const log = listAudit(db, {});
    expect(log.map((e) => [e.action, e.actorName, e.accountName, e.accountId])).toEqual([['purge', 'boss', null, t.id], ['delete', 'boss', null, t.id]]);
  });
});

describe('account ids', () => {
  it('a new account never reuses a purged account\'s id or its audit history', () => {
    deleteAccount(db, admin, t, 10);
    purgeAccount(db, admin, t, 20);
    releaseName(db, admin, 'sam', 30);
    expect(getAccount(db, t.id)).toBeNull();
    const n = createAccount(db, { username: 'sam', role: 'user' });
    expect(n.id).toBeGreaterThan(t.id);
    expect(listAudit(db, { accountId: n.id })).toEqual([]);
  });
});

describe('purgeExpired', () => {
  it('purges at day 90 and then frees the name; day 89 changes nothing', () => {
    deleteAccount(db, admin, t, 1000);
    purgeExpired(db, 1000 + 89 * DAY);
    expect(getAccount(db, t.id)!.purgedAt).toBeNull();
    purgeExpired(db, 1000 + RESTORE_MS);
    expect(getAccount(db, t.id)).toBeNull(); // purged, then the tombstone is gone
    expect(usernameProblem('sam')).toBeNull();
    expect(listAudit(db, {}).map((e) => [e.action, e.actorId])).toEqual([['name_release', null], ['purge', null], ['delete', 1]]);
  });

  it('a purged tombstone older than 90 days is deleted on a later run', () => {
    deleteAccount(db, admin, t, 1000);
    purgeAccount(db, admin, t, 2000);
    purgeExpired(db, 1000 + 80 * DAY);
    expect(getAccount(db, t.id)).not.toBeNull();
    purgeExpired(db, 1000 + 91 * DAY);
    expect(getAccount(db, t.id)).toBeNull();
  });
});

describe('releaseName', () => {
  it('frees a held name, or a purged tombstone, never an unpurged deleted account', () => {
    expect(releaseName(db, admin, 'old-sam', 1)).toBe(true);
    expect(releaseName(db, admin, 'old-sam', 1)).toBe(false);
    deleteAccount(db, admin, t, 10);
    expect(releaseName(db, admin, 'sam', 11)).toBe(false);
    purgeAccount(db, admin, t, 12);
    expect(releaseName(db, admin, 'SAM', 13)).toBe(true);
    expect(usernameProblem('sam')).toBeNull();
    const rel = listAudit(db, {}).filter((e) => e.action === 'name_release');
    expect(rel.map((e) => e.detail)).toEqual([{ released_account_id: t.id }, { released_account_id: t.id }]);
  });
});
