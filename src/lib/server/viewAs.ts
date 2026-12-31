import type { DatabaseSync } from 'node:sqlite';
import { getAccount, type Account } from './accounts.ts';
import { canManage } from './adminRules.ts';
import { helpActive } from './adminHelp.ts';
import { createAlert } from './alerts.ts';
import { logAudit } from './audit.ts';
import { getDb, withAccount } from './db.ts';
import type { SessionAccount } from './sessions.ts';

type Actor = Pick<Account, 'id' | 'username' | 'role' | 'displayName'>;
const live = (t: Account) => t.status === 'active' && !t.deletedAt;
const allowed = (actor: Actor, t: Account, now: number) => canManage(actor, t) && live(t) && (actor.role === 'owner' || helpActive(t, now));

export function startViewAs(db: DatabaseSync, actor: Actor, target: Account, sessionId: number, now = Date.now()): 'ok' | 'forbidden' | 'help_off' {
  if (!canManage(actor, target) || !live(target)) return 'forbidden';
  const helpOff = !helpActive(target, now);
  if (helpOff && actor.role !== 'owner') return 'help_off';
  db.prepare(`UPDATE sessions SET acting_as = ? WHERE id = ?`).run(target.id, sessionId);
  logAudit(db, { actor, account: target, action: 'view_as_start', detail: { help_off: helpOff }, at: now });
  if (helpOff)
    withAccount(target.id, () => {
      alertPerson(getDb(), actor, 'viewed your account while help was off.', now);
    });
  return 'ok';
}

/**
 * Tells the person whose db this is what an admin did while viewing as them. One alert per message while it still shows:
 * a repeat marks it unread and new again (the audit log keeps every one).
 */
export function alertPerson(db: DatabaseSync, actor: Pick<Actor, 'username' | 'displayName'>, did: string, now = Date.now()): void {
  const message = `${actor.displayName ?? actor.username} ${did}`;
  const bumped = db.prepare(`UPDATE alerts SET created_at = ?, read_at = NULL WHERE source = 'view_as' AND message = ? AND dismissed_at IS NULL`).run(new Date(now).toISOString(), message);
  if (!bumped.changes) createAlert(db, { source: 'view_as', message, severity: 'warning' });
}

/** The account to act as while the target still allows it; otherwise ends the view (once) and returns null. */
export function resolveViewAs(db: DatabaseSync, real: SessionAccount, actingAs: number, sessionId: number, now = Date.now()): SessionAccount | null {
  const t = getAccount(db, actingAs);
  if (t && allowed(real, t, now)) return { id: t.id, username: t.username, displayName: t.displayName, role: t.role };
  const reason = !t || t.deletedAt ? 'deleted' : t.status !== 'active' ? 'disabled' : !canManage(real, t) ? 'not_allowed' : 'help_ended';
  const at = t?.deletedAt ?? (reason === 'help_ended' ? t?.helpUntil : null) ?? now;
  if (Number(db.prepare(`UPDATE sessions SET acting_as = NULL WHERE id = ? AND acting_as IS NOT NULL`).run(sessionId).changes))
    logAudit(db, { actor: real, account: t, action: 'view_as_stop', detail: { reason }, at });
  return null;
}

export function stopViewAs(db: DatabaseSync, actor: Actor, sessionId: number, now = Date.now()): void {
  const r = db.prepare(`SELECT acting_as a FROM sessions WHERE id = ?`).get(sessionId) as { a: number | null } | undefined;
  if (!r?.a) return;
  db.prepare(`UPDATE sessions SET acting_as = NULL WHERE id = ?`).run(sessionId);
  logAudit(db, { actor, account: getAccount(db, r.a), action: 'view_as_stop', detail: { reason: 'stopped' }, at: now });
}
