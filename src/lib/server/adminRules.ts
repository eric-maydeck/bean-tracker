import { error } from '@sveltejs/kit';
import type { Role } from './accounts.ts';
import type { SessionAccount } from './sessions.ts';

export type Rank = Role;
const RANK: Record<Role, number> = { user: 0, admin: 1, owner: 2 };

/** An actor manages a different account of strictly lower rank. */
export const canManage = (actor: { role: Role; id: number }, target: { role: Role; id: number }): boolean =>
  actor.id !== target.id && RANK[actor.role] > RANK[target.role];

export const canChangeRole = (actor: { role: Role }): boolean => actor.role === 'owner';

/** Who an audited write names as actor: the real admin while viewing as someone, else the signed-in account. */
export const auditActor = (locals: App.Locals): SessionAccount | null => locals.actingAdmin ?? locals.account;

/** Every /admin action and endpoint calls this (form actions don't run layout loads). 404 hides /admin from everyone else. */
export function requireAdmin(locals: App.Locals): SessionAccount {
  const a = locals.account;
  if (locals.actingAdmin) error(404); // while viewing as someone, /admin is closed: the account is the target's
  if (a?.role !== 'owner' && a?.role !== 'admin') error(404);
  return a;
}
