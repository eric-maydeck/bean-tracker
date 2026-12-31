import { beforeEach, describe, expect, it } from 'vitest';
import { createAccount } from '#lib/server/accounts.ts';
import { getSharedDb, resetSharedDbForTests } from '#lib/server/sharedDb.ts';
import { actions, load } from './+page.server';
import { GET } from './export/+server';
import { GET as bqGet } from './bq-export/+server';
import { GET as activityCsv } from './activity.csv/+server';
import { GET as logCsv } from '../../log.csv/+server';
import { listAudit } from '#lib/server/audit.ts';

type Role = 'owner' | 'admin' | 'user';
const ev = (role: Role | null, id: number, username: string, fields: Record<string, string> = {}) =>
  ({ locals: { account: role ? { id, username: `${role}${id}`, displayName: null, role } : null }, params: { username },
    request: new Request('http://x/admin/users/x', { method: 'POST', body: Object.entries(fields).reduce((b, [k, v]) => (b.set(k, v), b), new FormData()) }), url: new URL('http://x/admin/users/x') }) as never;
const loadOf = (e: never) => (load as (e: never) => unknown)(e);
const exportOf = (e: never) => (GET as (e: never) => Promise<Response>)(e);
const bqOf = (e: never) => (bqGet as (e: never) => Promise<Response>)(e);

describe('/admin/users/[username] gate', () => {
  beforeEach(() => {
    resetSharedDbForTests();
    createAccount(getSharedDb(), { username: 'target', role: 'user' });
  });
  it.each([null, 'user'] as const)('404s for %s on load, export and every action', async (role) => {
    expect(() => loadOf(ev(role, 99, 'target'))).toThrow(expect.objectContaining({ status: 404 }));
    await expect(exportOf(ev(role, 99, 'target'))).rejects.toMatchObject({ status: 404 });
    await expect(bqOf(ev(role, 99, 'target'))).rejects.toMatchObject({ status: 404 });
    for (const name of Object.keys(actions))
      await expect((actions as Record<string, (e: never) => unknown>)[name](ev(role, 99, 'target'))).rejects.toMatchObject({ status: 404 });
  });
  it('an admin or the owner can view a peer or the owner, but every action and the export 404', async () => {
    const db = getSharedDb();
    createAccount(db, { username: 'peer', role: 'admin' });
    const boss = createAccount(db, { username: 'boss', role: 'owner' });
    const adm = createAccount(db, { username: 'adm', role: 'admin' });
    for (const [role, id, who] of [['admin', adm.id, 'peer'], ['admin', adm.id, 'boss']] as const) {
      expect(loadOf(ev(role, id, who))).toMatchObject({ mode: 'view' });
      await expect(exportOf(ev(role, id, who))).rejects.toMatchObject({ status: 404 });
      await expect(bqOf(ev(role, id, who))).rejects.toMatchObject({ status: 404 });
      for (const fields of <Record<string, string>[]>[{ lifecycle: 'disable' }, { lifecycle: 'delete' }, { role: 'user' }, { mfaOff: '1' }, { sizeLimitMb: '500', searchCap: '1' }, {}])
        await expect(actions.save(ev(role, id, who, fields))).rejects.toMatchObject({ status: 404 });
      await expect(actions.resetLink(ev(role, id, who))).rejects.toMatchObject({ status: 404 });
    }
    expect(loadOf(ev('owner', boss.id, 'boss'))).toMatchObject({ mode: 'self' });
    // An admin on their own page gets the same self-service as the owner: the export passes, role/disable/delete/purge/reset do not.
    expect(loadOf(ev('admin', adm.id, 'adm'))).toMatchObject({ mode: 'self', canMakeRole: false });
    const res = await exportOf(ev('admin', adm.id, 'adm'));
    await res.arrayBuffer();
    // Past the gate: nothing is kept, so the BQ export says why.
    await expect(bqOf(ev('admin', adm.id, 'adm'))).rejects.toMatchObject({ status: 400 });
    for (const lifecycle of ['disable', 'enable', 'delete', 'restore', 'purge'])
      await expect(actions.save(ev('admin', adm.id, 'adm', { lifecycle }))).rejects.toMatchObject({ status: 404 });
    await expect(actions.resetLink(ev('admin', adm.id, 'adm'))).rejects.toMatchObject({ status: 404 });
  });
  it('the activity csv: 404 for a user, a header and one row for an admin, logs audit_export with no names', async () => {
    const adm = createAccount(getSharedDb(), { username: 'adm', role: 'admin' });
    await expect(Promise.resolve().then(() => (activityCsv as (e: never) => unknown)(ev('user', 99, 'target')))).rejects.toMatchObject({ status: 404 });
    const res = (activityCsv as (e: never) => Response)(ev('admin', adm.id, 'adm')); // an admin may view their own page
    expect(res.headers.get('Content-Disposition')).toMatch(/^attachment; filename="bean-tracker-adm-activity-\d{4}-\d{2}-\d{2}\.csv"$/);
    const all = await (logCsv as (e: never) => Response)(ev('admin', adm.id, 'adm')).text();
    const [head, row] = all.split('\r\n');
    expect(head).toBe('when,actor_id,actor_name,account_id,account_name,action,detail');
    expect(row).toMatch(new RegExp(`^\\d{4}-\\d{2}-\\d{2}T[\\d:.]+Z,${adm.id},admin${adm.id},,,audit_export,Scope: Account$`));
    expect(listAudit(getSharedDb(), {}).map((r) => [r.action, r.detail])).toEqual([['audit_export', { scope: 'all' }], ['audit_export', { scope: 'account' }]]);
    await expect(Promise.resolve().then(() => (logCsv as (e: never) => unknown)(ev(null, 99, 'x')))).rejects.toMatchObject({ status: 404 });
  });
  it('an owner viewing an admin gets 404 from the load, an action and the csv exports', async () => {
    const db = getSharedDb();
    const boss = createAccount(db, { username: 'boss', role: 'owner' });
    const adm = createAccount(db, { username: 'adm', role: 'admin' });
    const viewing = () => {
      const e = ev('admin', adm.id, 'target') as { locals: Record<string, unknown> };
      e.locals.actingAdmin = { id: boss.id, username: 'boss', displayName: null, role: 'owner' };
      return e as never;
    };
    expect(() => loadOf(viewing())).toThrow(expect.objectContaining({ status: 404 }));
    await expect(actions.save(viewing())).rejects.toMatchObject({ status: 404 });
    await expect(bqOf(viewing())).rejects.toMatchObject({ status: 404 });
    expect(() => (activityCsv as (e: never) => unknown)(viewing())).toThrow(expect.objectContaining({ status: 404 }));
    expect(() => (logCsv as (e: never) => unknown)(viewing())).toThrow(expect.objectContaining({ status: 404 }));
  });
  it('an admin passes for a user, and the export is a zip', async () => {
    const adm = createAccount(getSharedDb(), { username: 'adm', role: 'admin' });
    expect(() => loadOf(ev('admin', adm.id, 'target'))).not.toThrow();
    const res = await exportOf(ev('admin', adm.id, 'target'));
    expect(res.headers.get('Content-Type')).toBe('application/zip');
    await res.arrayBuffer();
    await expect(bqOf(ev('admin', adm.id, 'target'))).rejects.toMatchObject({ status: 400 });
  });
});
