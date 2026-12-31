import { describe, it, expect } from 'vitest';
import { canManage, canChangeRole } from './adminRules.ts';
import { requireAdmin } from './auth.ts';
import type { Role } from './accounts.ts';

const roles: Role[] = ['owner', 'admin', 'user'];
const allowed = new Set(['owner>admin', 'owner>user', 'admin>user']);

describe('adminRules', () => {
  for (const a of roles)
    for (const t of roles)
      it(`canManage ${a} -> ${t}`, () => {
        expect(canManage({ role: a, id: 1 }, { role: t, id: 2 })).toBe(allowed.has(`${a}>${t}`));
      });
  it('never manages yourself', () => {
    expect(canManage({ role: 'owner', id: 1 }, { role: 'user', id: 1 })).toBe(false);
  });
  it('only the owner changes roles', () => {
    expect(canChangeRole({ role: 'owner' })).toBe(true);
    expect(canChangeRole({ role: 'admin' })).toBe(false);
    expect(canChangeRole({ role: 'user' })).toBe(false);
  });
  it('requireAdmin 404s while viewing as someone, even if the viewed account is an admin', () => {
    const acc = (role: Role) => ({ id: 1, username: 'a', displayName: null, role });
    expect(() => requireAdmin({ account: acc('admin'), actingAdmin: acc('owner') } as App.Locals)).toThrow(expect.objectContaining({ status: 404 }));
  });
  it('requireAdmin returns owner/admin and 404s anyone else', () => {
    const acc = (role: Role) => ({ id: 1, username: 'a', displayName: null, role });
    expect(requireAdmin({ account: acc('admin') } as App.Locals).role).toBe('admin');
    expect(requireAdmin({ account: acc('owner') } as App.Locals).role).toBe('owner');
    for (const l of [{ account: acc('user') }, { account: null }])
      expect(() => requireAdmin(l as App.Locals)).toThrow(expect.objectContaining({ status: 404 }));
  });
});
