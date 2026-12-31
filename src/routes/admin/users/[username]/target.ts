import { error } from '@sveltejs/kit';
import { findByUsername } from '#lib/server/accounts.ts';
import { canManage } from '#lib/server/adminRules.ts';
import { requireAdmin } from '#lib/server/auth.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';

/** Anyone with /admin may VIEW any account that isn't purged. `mode` says what they may do on it. */
export function viewTarget(locals: App.Locals, username: string) {
  const actor = requireAdmin(locals);
  const target = findByUsername(getSharedDb(), username.toLowerCase());
  if (!target || target.purgedAt) error(404);
  const manage = canManage(actor, target);
  // Anyone with /admin on their own page: only the data and sign-in actions below, never role, disable, delete, purge or a reset link.
  const self = actor.id === target.id;
  return { actor, target, mode: manage ? ('full' as const) : self ? ('self' as const) : ('view' as const) };
}

/** Every action and the export call this first. 404 unless the actor manages the target, or (`selfOk`) is on their own page. */
export function adminTarget(locals: App.Locals, username: string, selfOk = false) {
  const t = viewTarget(locals, username);
  if (t.mode === 'view' || (t.mode === 'self' && !selfOk)) error(404);
  return t;
}
