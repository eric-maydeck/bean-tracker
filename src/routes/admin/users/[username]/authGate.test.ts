import { beforeEach, describe, expect, it } from 'vitest';
import { createAccount } from '#lib/server/accounts.ts';
import { getSharedDb, resetSharedDbForTests } from '#lib/server/sharedDb.ts';
import { actions, load } from './+page.server';
import { GET } from './export/+server';

type Role = 'owner' | 'admin' | 'user';
const ev = (role: Role | null, id: number, username: string) =>
  ({ locals: { account: role ? { id, username: `${role}${id}`, displayName: null, role } : null }, params: { username },
    request: new Request('http://x/admin/users/x', { method: 'POST', body: new FormData() }), url: new URL('http://x/admin/users/x') }) as never;
const loadOf = (e: never) => (load as (e: never) => unknown)(e);
const exportOf = (e: never) => (GET as (e: never) => Promise<Response>)(e);

describe('/admin/users/[username] gate', () => {
  beforeEach(() => {
    resetSharedDbForTests();
    createAccount(getSharedDb(), { username: 'target', role: 'user' });
  });
  it.each([null, 'user'] as const)('404s for %s on load, export and every action', async (role) => {
    expect(() => loadOf(ev(role, 99, 'target'))).toThrow(expect.objectContaining({ status: 404 }));
    await expect(exportOf(ev(role, 99, 'target'))).rejects.toMatchObject({ status: 404 });
    for (const name of Object.keys(actions))
      await expect((actions as Record<string, (e: never) => unknown>)[name](ev(role, 99, 'target'))).rejects.toMatchObject({ status: 404 });
  });
  it('an admin gets 404 on an admin and the owner, and the owner on the owner, for load and export', async () => {
    const db = getSharedDb();
    createAccount(db, { username: 'peer', role: 'admin' });
    const boss = createAccount(db, { username: 'boss', role: 'owner' });
    const adm = createAccount(db, { username: 'adm', role: 'admin' });
    for (const [role, id, who] of [['admin', adm.id, 'peer'], ['admin', adm.id, 'boss'], ['owner', boss.id, 'boss']] as const) {
      expect(() => loadOf(ev(role, id, who))).toThrow(expect.objectContaining({ status: 404 }));
      await expect(exportOf(ev(role, id, who))).rejects.toMatchObject({ status: 404 });
    }
  });
  it('an admin passes for a user, and the export is a zip', async () => {
    const adm = createAccount(getSharedDb(), { username: 'adm', role: 'admin' });
    expect(() => loadOf(ev('admin', adm.id, 'target'))).not.toThrow();
    const res = await exportOf(ev('admin', adm.id, 'target'));
    expect(res.headers.get('Content-Type')).toBe('application/zip');
    await res.arrayBuffer();
  });
});
