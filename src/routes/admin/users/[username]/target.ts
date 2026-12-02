import { error } from '@sveltejs/kit';
import { findByUsername } from '#lib/server/accounts.ts';
import { canManage, requireAdmin } from '#lib/server/adminRules.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';

/** Every action, the load and the export call this first: admin only, and 404 unless the target exists, isn't purged and is below the actor. */
export function adminTarget(locals: App.Locals, username: string) {
  const actor = requireAdmin(locals);
  const target = findByUsername(getSharedDb(), username.toLowerCase());
  if (!target || target.purgedAt || !canManage(actor, target)) error(404);
  return { actor, target };
}
