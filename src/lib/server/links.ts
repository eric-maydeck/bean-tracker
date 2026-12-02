import type { DatabaseSync } from 'node:sqlite';
import { newToken, hashToken, type Role } from './accounts.ts';

type Kind = 'invite' | 'reset';
const TTL_MS = { invite: 14 * 86_400_000, reset: 86_400_000 };

export function createLink(
  db: DatabaseSync,
  l: { kind: 'invite'; role: Role; createdBy: number | null } | { kind: 'reset'; accountId: number; createdBy: number | null }
): string {
  const { token, hash } = newToken();
  const now = Date.now();
  db.prepare(`INSERT INTO links (token_hash, kind, account_id, role, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
    hash, l.kind, l.kind === 'reset' ? l.accountId : null, l.kind === 'invite' ? l.role : 'user', l.createdBy, now, now + TTL_MS[l.kind]
  );
  return token;
}

export function findLiveLink(db: DatabaseSync, token: string, kind: Kind) {
  const r = db
    .prepare(`SELECT rowid AS id, kind, account_id, role FROM links WHERE token_hash = ? AND kind = ? AND used_at IS NULL AND expires_at > ?`)
    .get(hashToken(token), kind, Date.now()) as { id: number; kind: Kind; account_id: number | null; role: Role } | undefined;
  return r ? { id: r.id, kind: r.kind, accountId: r.account_id, role: r.role } : null;
}

/** Ends an unused invite now (the Site tab's Revoke). `rowid` is the id listPendingInvites gives. */
export function revokeLink(db: DatabaseSync, rowid: number): boolean {
  const now = Date.now();
  return db.prepare(`UPDATE links SET expires_at = ? WHERE rowid = ? AND kind = 'invite' AND used_at IS NULL AND expires_at > ?`).run(now, rowid, now).changes === 1;
}

export function consumeLink(db: DatabaseSync, token: string, kind: Kind): boolean {
  const now = Date.now();
  const r = db
    .prepare(`UPDATE links SET used_at = ? WHERE token_hash = ? AND kind = ? AND used_at IS NULL AND expires_at > ?`)
    .run(now, hashToken(token), kind, now);
  return r.changes === 1;
}
