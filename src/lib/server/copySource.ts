import { withAccount } from './db';
import { getSharedDb, type Role } from './sharedDb';
import { findByUsername } from './accounts';
import { gearHidden, visibleSections } from './visibility';

export type CopySection = 'coffees' | 'recipes';
export type CopyTarget = { id: number; username: string };

/** The account to copy from, and whether its gear is hidden from the viewer; null when it is missing, disabled, the viewer itself, or the section is not visible to them. */
export function copySource(viewer: { id: number; role: Role }, from: string, section: CopySection): (CopyTarget & { gearHidden: boolean }) | null {
  const acct = findByUsername(getSharedDb(), from);
  if (!acct || acct.status !== 'active' || acct.id === viewer.id) return null;
  const canSeePrivate = viewer.role === 'owner' || viewer.role === 'admin';
  const target = { id: acct.id, username: acct.username, visible: visibleSections(acct, { canSeePrivate }) };
  return target.visible.has(section) ? { id: target.id, username: target.username, gearHidden: gearHidden({ target }) } : null;
}

/** The only nested account open (#231); return plain values only. */
export const readFromAccount = <T>(id: number, fn: () => T): T => withAccount(id, fn);
