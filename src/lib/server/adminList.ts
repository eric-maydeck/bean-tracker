import type { DatabaseSync } from 'node:sqlite';
import type { Role } from './accounts.ts';
import { RESTORE_MS } from './accountLifecycle.ts';
import { accountSizeBytes } from './accountSize.ts';
import { auditName } from './audit.ts';

export type AdminRow = {
  id: number; username: string; role: Role; status: 'active' | 'disabled' | 'deleted';
  signIn: ('password' | 'authenticator' | 'discord')[]; sizeBytes: number; sizeLimitMb: number;
  lastActiveAt: number | null; deletedAt: number | null; eraseAt: number | null;
};

/** Every account but purged tombstones; the deleted group sorts last. */
export function listAccounts(db: DatabaseSync, _now = Date.now()): AdminRow[] {
  const rows = db.prepare(
    `SELECT id, username, role, status, password_hash, totp_secret, discord_id, size_limit_mb, last_active_at, deleted_at
     FROM accounts WHERE purged_at IS NULL ORDER BY deleted_at IS NOT NULL, username`
  ).all() as Record<string, string | number | null>[];
  return rows.map((r) => ({
    id: r.id as number, username: r.username as string, role: r.role as Role,
    status: r.deleted_at !== null ? 'deleted' : (r.status as 'active' | 'disabled'),
    signIn: [r.password_hash && 'password', r.totp_secret && 'authenticator', r.discord_id && 'discord'].filter(Boolean) as AdminRow['signIn'],
    sizeBytes: accountSizeBytes(r.id as number), sizeLimitMb: r.size_limit_mb as number,
    lastActiveAt: r.last_active_at as number | null, deletedAt: r.deleted_at as number | null,
    eraseAt: r.deleted_at === null ? null : (r.deleted_at as number) + RESTORE_MS
  }));
}

export type HeldName = {
  name: string; since: number; until: number | null; deleted: boolean;
  /** Release works on a renamed-away hold or a purged tombstone; an unpurged deleted account is purged first. */
  releasable: boolean;
};

/** Renamed-away holds plus deleted accounts (held until deleted_at + 90 days). */
export function listHeldNames(db: DatabaseSync, _now = Date.now()): HeldName[] {
  const held = db.prepare(`SELECT name, held_at FROM held_usernames`).all() as { name: string; held_at: number }[];
  const gone = db.prepare(`SELECT username, deleted_at, purged_at FROM accounts WHERE deleted_at IS NOT NULL`).all() as
    { username: string; deleted_at: number; purged_at: number | null }[];
  return [
    ...held.map((h) => ({ name: h.name, since: h.held_at, until: null, deleted: false, releasable: true })),
    ...gone.map((g) => ({ name: g.username, since: g.deleted_at, until: g.deleted_at + RESTORE_MS, deleted: true, releasable: g.purged_at !== null }))
  ].sort((a, b) => a.name.localeCompare(b.name));
}

export type PendingInvite = { id: number; role: Role; createdBy: string; createdAt: number; expiresAt: number };

export function listPendingInvites(db: DatabaseSync, now = Date.now()): PendingInvite[] {
  const rows = db.prepare(
    `SELECT l.rowid AS id, l.role, l.created_by, a.username, l.created_at, l.expires_at FROM links l LEFT JOIN accounts a ON a.id = l.created_by
     WHERE l.kind = 'invite' AND l.used_at IS NULL AND l.expires_at > ? ORDER BY l.created_at DESC`
  ).all(now) as { id: number; role: Role; created_by: number | null; username: string | null; created_at: number; expires_at: number }[];
  return rows.map((r) => ({ id: r.id, role: r.role, createdBy: auditName(r.created_by, r.username), createdAt: r.created_at, expiresAt: r.expires_at }));
}
