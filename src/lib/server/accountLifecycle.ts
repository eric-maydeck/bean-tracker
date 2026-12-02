import { rmSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { getAccount, updateAccount, type Account } from './accounts.ts';
import { logAudit, redactAudit } from './audit.ts';
import { accountDir, closeAccount } from './db.ts';
import { deleteSessions } from './sessions.ts';

export const RESTORE_MS = 90 * 86_400_000;
type Target = Pick<Account, 'id' | 'username'>;
type Person = { id: number; username: string; role: string };
export type Actor = Person | 'self';
const who = (actor: Actor, target: Target) => (actor === 'self' ? target : { id: actor.id, username: actor.username });
const endSessions = (db: DatabaseSync, id: number) => deleteSessions(db, 'account_id = ?', [id], 'disabled');

export function disableAccount(db: DatabaseSync, actor: Actor, target: Target, now = Date.now()): void {
  updateAccount(db, target.id, { status: 'disabled' });
  endSessions(db, target.id);
  logAudit(db, { actor: who(actor, target), account: target, action: 'disable', at: now });
}

export function enableAccount(db: DatabaseSync, actor: Actor, target: Target, now = Date.now()): void {
  updateAccount(db, target.id, { status: 'active' });
  logAudit(db, { actor: who(actor, target), account: target, action: 'enable', at: now });
}

/** Soft delete: only status and deleted_at change, sessions end and pending reset links are used up. Credentials stay. */
export function deleteAccount(db: DatabaseSync, actor: Actor, target: Target, now = Date.now()): void {
  updateAccount(db, target.id, { status: 'disabled', deletedAt: now });
  endSessions(db, target.id);
  db.prepare(`UPDATE links SET used_at = ? WHERE account_id = ? AND kind = 'reset' AND used_at IS NULL`).run(now, target.id);
  db.prepare(`UPDATE links SET used_at = ? WHERE created_by = ? AND kind = 'invite' AND used_at IS NULL AND expires_at > ?`).run(now, target.id, now);
  logAudit(db, { actor: who(actor, target), account: target, action: 'delete', at: now });
}

export function restoreAccount(db: DatabaseSync, actor: Actor, target: Target, now = Date.now()): 'ok' | 'too_late' | 'not_deleted' {
  const a = getAccount(db, target.id);
  if (!a?.deletedAt) return 'not_deleted';
  if (a.purgedAt || now - a.deletedAt >= RESTORE_MS) return 'too_late';
  updateAccount(db, target.id, { status: 'active', deletedAt: null });
  logAudit(db, { actor: who(actor, target), account: target, action: 'restore', at: now });
  return 'ok';
}

/** `actor` null = the daily job. */
export function purgeAccount(db: DatabaseSync, actor: Actor | null, target: Target, now = Date.now()): void {
  if (!getAccount(db, target.id)?.deletedAt) throw new Error('Delete the account before purging it');
  closeAccount(target.id);
  db.exec('BEGIN');
  try {
    updateAccount(db, target.id, {
      displayName: null, discordId: null, passwordHash: null, totpSecret: null, totpLastStep: null, uploadKeyHash: null,
      helpUntil: null, lastActiveAt: null, status: 'disabled', purgedAt: now
    });
    for (const t of ['sessions', 'links', 'recovery_codes', 'trusted_devices', 'held_usernames'])
      db.prepare(`DELETE FROM ${t} WHERE account_id = ?`).run(target.id);
    logAudit(db, { actor: actor === null ? null : who(actor, target), account: target, action: 'purge', at: now });
    redactAudit(db, target.id);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  // After commit: a rollback must never leave a restorable account without its data.
  try { rmSync(accountDir(target.id), { recursive: true, force: true }); } catch (e) { console.error(`folder removal failed for account ${target.id}`, e); }
}

/** Daily: purge accounts deleted 90+ days ago, then drop tombstones that old (the name is free again). */
export function purgeExpired(db: DatabaseSync, now = Date.now()): void {
  const cutoff = now - RESTORE_MS;
  const due = db.prepare(`SELECT id, username FROM accounts WHERE deleted_at IS NOT NULL AND purged_at IS NULL AND deleted_at <= ?`).all(cutoff) as Target[];
  for (const t of due)
    try { purgeAccount(db, null, t, now); } catch (e) { console.error(`purge failed for account ${t.id}`, e); }
  const gone = db.prepare(`SELECT id FROM accounts WHERE purged_at IS NOT NULL AND deleted_at <= ?`).all(cutoff) as { id: number }[];
  for (const { id } of gone) {
    db.prepare(`DELETE FROM accounts WHERE id = ?`).run(id);
    logAudit(db, { actor: null, action: 'name_release', detail: { released_account_id: id }, at: now });
  }
}

/** Frees a held name, or a purged account's tombstone name early. Returns whether anything was released. */
export function releaseName(db: DatabaseSync, actor: Person, name: string, now = Date.now()): boolean {
  const n = name.toLowerCase();
  const held = db.prepare(`SELECT account_id FROM held_usernames WHERE name = ?`).get(n) as { account_id: number } | undefined;
  const tomb = held ? undefined : db.prepare(`SELECT id FROM accounts WHERE username = ? AND purged_at IS NOT NULL`).get(n) as { id: number } | undefined;
  const id = held?.account_id ?? tomb?.id;
  if (id === undefined) return false;
  db.prepare(held ? `DELETE FROM held_usernames WHERE name = ?` : `DELETE FROM accounts WHERE username = ?`).run(n);
  // The released name stays out of detail; only the id it belonged to is recorded.
  logAudit(db, { actor: { id: actor.id, username: actor.username }, action: 'name_release', detail: { released_account_id: id }, at: now });
  return true;
}

export function startPurgeTimer(db: DatabaseSync): void {
  const run = () => { try { purgeExpired(db); } catch (e) { console.error('purge job failed', e); } };
  run();
  setInterval(run, 86_400_000).unref();
}
