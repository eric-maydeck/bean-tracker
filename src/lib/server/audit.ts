import type { DatabaseSync } from 'node:sqlite';
import { auditDetailText } from '../adminLabels.ts';

export type AuditAction =
  | 'view_as_start' | 'view_as_stop' | 'view_as_write' | 'role' | 'disable' | 'enable' | 'delete' | 'restore' | 'purge' | 'export' | 'import' | 'import_undo'
  | 'reset_link' | 'mfa_off' | 'discord_unlink' | 'visibility' | 'limits' | 'invite' | 'invite_revoke' | 'signup_mode'
  | 'name_release' | 'trusted_host_add' | 'trusted_host_remove' | 'audit_export' | 'bq_export';
type Detail = Record<string, string | number | boolean | null | string[]>;
export type AuditEntry = {
  id: number; at: number; actorId: number | null; actorName: string | null; accountId: number | null;
  accountName: string | null; action: AuditAction; detail: Detail;
};
type Who = { id: number; username: string } | null | undefined;

export function logAudit(db: DatabaseSync, e: { actor: Who; account?: Who; action: AuditAction; detail?: Detail; at?: number }): void {
  db.prepare(
    `INSERT INTO audit_log (at, actor_id, actor_name, account_id, account_name, action, detail) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(e.at ?? Date.now(), e.actor?.id ?? null, e.actor?.username ?? null, e.account?.id ?? null, e.account?.username ?? null,
    e.action, JSON.stringify(e.detail ?? {}));
}

/** Newest first; `before` is an entry id (pass the last id of the previous page). */
export function listAudit(db: DatabaseSync, opts: { accountId?: number; before?: number; limit?: number }): AuditEntry[] {
  const where: string[] = [];
  const args: number[] = [];
  if (opts.accountId !== undefined) { where.push('account_id = ?'); args.push(opts.accountId); }
  if (opts.before !== undefined) { where.push('id < ?'); args.push(opts.before); }
  const rows = db.prepare(
    `SELECT * FROM audit_log ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`
  ).all(...args, opts.limit ?? 50) as Record<string, string | number | null>[];
  return rows.map((r) => ({
    id: r.id as number, at: r.at as number, actorId: r.actor_id as number | null, actorName: r.actor_name as string | null,
    accountId: r.account_id as number | null, accountName: r.account_name as string | null,
    action: r.action as AuditAction, detail: JSON.parse(r.detail as string) as Detail
  }));
}

/** Account purge: drop that account's names only; ids and detail stay. */
export function redactAudit(db: DatabaseSync, accountId: number): void {
  db.prepare(`UPDATE audit_log SET actor_name = NULL WHERE actor_id = ?`).run(accountId);
  db.prepare(`UPDATE audit_log SET account_name = NULL WHERE account_id = ?`).run(accountId);
}

export const auditName = (id: number | null, name: string | null): string =>
  name ?? (id === null ? 'the system' : `deleted account #${id}`);

/** One CSV cell: quoted when needed, formulas defused. */
export const csvCell = (v: string | number | null): string => {
  let t = v === null ? '' : String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(t)) t = `'${t}`; // a spreadsheet would run it as a formula
  return /[",\n\r]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t;
};

/** The Log tab's and an account's Export: one row per entry, `when` as ISO 8601 UTC, `detail` as the page's readable text. */
export function auditCsv(entries: AuditEntry[]): string {
  const rows = entries.map((e) => [new Date(e.at).toISOString(), e.actorId, e.actorName, e.accountId, e.accountName, e.action, auditDetailText(e.detail)]);
  return [['when', 'actor_id', 'actor_name', 'account_id', 'account_name', 'action', 'detail'], ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
