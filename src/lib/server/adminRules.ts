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
