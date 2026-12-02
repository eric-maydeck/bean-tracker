import { beforeEach, describe, expect, it } from 'vitest';
import { isActionFailure } from '@sveltejs/kit';
import { createAccount, updateAccount, type Account } from '#lib/server/accounts.ts';
import { getSharedDb, getSetting, resetSharedDbForTests } from '#lib/server/sharedDb.ts';
import { listAudit } from '#lib/server/audit.ts';
import { listTrustedHosts } from '#lib/server/trustedHosts.ts';
import { deleteAccount } from '#lib/server/accountLifecycle.ts';
import { listPendingInvites } from '#lib/server/adminList.ts';
import { actions, load } from './+page.server';

type Act = (e: never) => Promise<Record<string, unknown> | { status: number; data: unknown }>;
const A = actions as unknown as Record<string, Act>;
let owner: Account, admin: Account, other: Account;

const ev = (actor: Account, fields: Record<string, string | string[]>) => {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) body.append(k, x);
  return { locals: { account: { id: actor.id, username: actor.username, displayName: null, role: actor.role } },
    request: new Request('https://beans.test/admin', { method: 'POST', body }), url: new URL('https://beans.test/admin') } as never;
};
const status = (r: unknown) => (isActionFailure(r) ? r.status : null);
const rows = () => listAudit(getSharedDb(), {});
const call = async (name: string, actor: Account, fields: Record<string, string | string[]> = {}) => {
  try { return await A[name](ev(actor, fields)); } catch (e) { return { status: (e as { status: number }).status, thrown: true }; }
};

beforeEach(() => {
  resetSharedDbForTests();
  const db = getSharedDb();
  owner = createAccount(db, { username: 'olive', role: 'owner' });
  admin = createAccount(db, { username: 'adam', role: 'admin' });
  other = createAccount(db, { username: 'otto', role: 'admin' });
});

describe('invite', () => {
  it('returns the full url once, logs one row', async () => {
    const r = (await call('invite', owner, { role: 'admin' })) as { inviteUrl: string };
    expect(r.inviteUrl).toMatch(/^https?:\/\/[^/]+\/invite\/[A-Za-z0-9_-]+$/);
    expect(listPendingInvites(getSharedDb())).toMatchObject([{ role: 'admin', createdBy: 'olive' }]);
    expect(rows()).toMatchObject([{ action: 'invite', detail: { role: 'admin' }, actorName: 'olive' }]);
  });
  it('an admin may only make user invites: role admin is a 403 and no link row', async () => {
    expect(await call('invite', admin, { role: 'admin' })).toMatchObject({ status: 403 });
    expect(getSharedDb().prepare(`SELECT COUNT(*) AS n FROM links`).get()).toEqual({ n: 0 });
    expect(rows()).toHaveLength(0);
    expect(await call('invite', admin, { role: 'user' })).toHaveProperty('inviteUrl');
  });
});

describe('save (the Site tab, everything staged)', () => {
  const invites = () => listPendingInvites(getSharedDb());
  it('revokes an invite and logs it; an admin cannot revoke an admin invite (403, still live), the owner can', async () => {
    await call('invite', owner, { role: 'admin' });
    await call('invite', owner, { role: 'user' });
    const [adminInv, userInv] = [invites().find((i) => i.role === 'admin')!, invites().find((i) => i.role === 'user')!];
    expect(await call('save', admin, { revoke: String(adminInv.id) })).toMatchObject({ status: 403 });
    expect(invites()).toHaveLength(2);
    await call('save', admin, { revoke: String(userInv.id) });
    expect(invites().map((i) => i.role)).toEqual(['admin']);
    await call('save', owner, { revoke: String(adminInv.id) });
    expect(invites()).toHaveLength(0);
    expect(rows().map((r) => r.action)).toEqual(['invite_revoke', 'invite_revoke', 'invite', 'invite']);
  });
  it('a used or expired invite fails the whole save and nothing else is applied', async () => {
    expect(status(await call('save', admin, { mode: 'open', revoke: '999' }))).toBe(400);
    expect(getSetting(getSharedDb(), 'signup_mode')).not.toBe('open');
    expect(rows()).toHaveLength(0);
  });
  it('saves the mode and guild, logs one row, and none when unchanged', async () => {
    await call('save', admin, { mode: 'discord_server', guild: '123' });
    expect(getSetting(getSharedDb(), 'signup_mode')).toBe('discord_server');
    expect(getSetting(getSharedDb(), 'discord_guild_id')).toBe('123');
    expect(rows()).toMatchObject([{ action: 'signup_mode', detail: { mode: 'discord_server' } }]);
    await call('save', admin, { mode: 'discord_server', guild: '123' });
    expect(rows()).toHaveLength(1);
  });
  it('rejects a bad mode and discord_server without a guild', async () => {
    expect(status(await call('save', admin, { mode: 'wild' }))).toBe(400);
    expect(status(await call('save', admin, { mode: 'discord_server', guild: '' }))).toBe(400);
    expect(rows()).toHaveLength(0);
  });
  it('releases a purged tombstone name and logs one row (no name in detail)', async () => {
    const t = createAccount(getSharedDb(), { username: 'gone', role: 'user' });
    deleteAccount(getSharedDb(), owner, t);
    updateAccount(getSharedDb(), t.id, { purgedAt: Date.now() });
    expect(await call('save', admin, { release: 'gone' })).toMatchObject({ done: expect.any(String) });
    const r = rows().filter((x) => x.action === 'name_release');
    expect(r).toHaveLength(1);
    expect(JSON.stringify(r[0].detail)).not.toContain('gone');
  });
  it('403s for a name held by an admin account, and releases it for the owner', async () => {
    getSharedDb().prepare(`INSERT INTO held_usernames (name, account_id, held_at) VALUES ('old-otto', ?, ?)`).run(other.id, Date.now());
    expect(await call('save', admin, { release: 'old-otto' })).toMatchObject({ status: 403 });
    expect(getSharedDb().prepare(`SELECT COUNT(*) AS n FROM held_usernames`).get()).toEqual({ n: 1 });
    await call('save', owner, { release: 'old-otto' });
    expect(getSharedDb().prepare(`SELECT COUNT(*) AS n FROM held_usernames`).get()).toEqual({ n: 0 });
  });
  it('an unpurged deleted account cannot be released', async () => {
    const t = createAccount(getSharedDb(), { username: 'soon', role: 'user' });
    deleteAccount(getSharedDb(), owner, t);
    expect(status(await call('save', admin, { release: 'soon' }))).toBe(400);
  });
  it('adds the bare host, logs it, then removes it', async () => {
    await call('save', admin, { addHost: 'https://www.Example.com/x' });
    expect(listTrustedHosts(getSharedDb()).map((h) => h.host)).toContain('example.com');
    await call('save', admin, { removeHost: 'example.com' });
    expect(listTrustedHosts(getSharedDb()).map((h) => h.host)).not.toContain('example.com');
    expect(rows().map((r) => [r.action, r.detail])).toEqual([['trusted_host_remove', { host: 'example.com' }], ['trusted_host_add', { host: 'example.com' }]]);
  });
  it('duplicates in one save are one change and one audit row each; a listed host is not logged again', async () => {
    await call('invite', owner, { role: 'user' });
    const [inv] = listPendingInvites(getSharedDb());
    await call('save', admin, { revoke: [String(inv.id), String(inv.id)], addHost: ['https://www.Dup.example.com/a', 'dup.example.com'] });
    expect(rows().map((r) => r.action).sort()).toEqual(['invite', 'invite_revoke', 'trusted_host_add']);
    expect(rows().find((r) => r.action === 'trusted_host_add')!.detail).toEqual({ host: 'dup.example.com' });
    await call('save', admin, { addHost: 'dup.example.com', removeHost: ['nothere.example.com', 'dup.example.com', 'www.dup.example.com'] });
    expect(rows().filter((r) => r.action === 'trusted_host_add')).toHaveLength(1);
    expect(rows().filter((r) => r.action === 'trusted_host_remove').map((r) => r.detail)).toEqual([{ host: 'dup.example.com' }]);
  });
  it('a refused revoke or release beside a valid change applies nothing', async () => {
    await call('invite', owner, { role: 'admin' });
    const [inv] = listPendingInvites(getSharedDb());
    expect(await call('save', admin, { mode: 'open', addHost: 'ok.example.com', revoke: String(inv.id) })).toMatchObject({ status: 403 });
    getSharedDb().prepare(`INSERT INTO held_usernames (name, account_id, held_at) VALUES ('old-otto', ?, ?)`).run(other.id, Date.now());
    expect(await call('save', admin, { mode: 'open', addHost: 'ok.example.com', release: 'old-otto' })).toMatchObject({ status: 403 });
    expect(getSetting(getSharedDb(), 'signup_mode')).not.toBe('open');
    expect(listTrustedHosts(getSharedDb()).map((h) => h.host)).not.toContain('ok.example.com');
    expect(rows().map((r) => r.action)).toEqual(['invite']);
  });
  it('a bad host is a 400 and nothing else in the save is applied', async () => {
    expect(status(await call('save', admin, { mode: 'open', addHost: 'nope' }))).toBe(400);
    expect(getSetting(getSharedDb(), 'signup_mode')).not.toBe('open');
    expect(rows()).toHaveLength(0);
  });
  it('applies several staged changes in one save, one audit row each', async () => {
    await call('save', admin, { mode: 'open', addHost: ['a.example.com', 'b.example.com'] });
    expect(rows().map((r) => r.action).sort()).toEqual(['signup_mode', 'trusted_host_add', 'trusted_host_add']);
  });
});

describe('load', () => {
  const run = (tab: string, actor = owner) =>
    (load as (e: unknown) => Record<string, unknown>)({ locals: { account: { id: actor.id, role: actor.role } }, url: new URL(`https://beans.test/admin?tab=${tab}`) });
  it('accounts tab lists everyone, deleted last', () => {
    const t = createAccount(getSharedDb(), { username: 'aaa', role: 'user' });
    deleteAccount(getSharedDb(), owner, t);
    const { accounts } = run('accounts') as { accounts: { username: string; canManage: boolean }[] };
    expect(accounts.map((a) => a.username)).toEqual(['adam', 'olive', 'otto', 'aaa']);
    expect(accounts.map((a) => a.canManage)).toEqual([true, false, true, true]);
  });
  it('an admin manages no admin or owner', () => {
    const { accounts } = run('accounts', admin) as { accounts: { canManage: boolean }[] };
    expect(accounts.some((a) => a.canManage)).toBe(false);
  });
  it('log tab pages with before', () => {
    for (let i = 0; i < 60; i++) getSharedDb().prepare(`INSERT INTO audit_log (at, action) VALUES (?, 'invite')`).run(i);
    const p1 = run('log') as { audit: { id: number }[]; olderBefore: number | null };
    expect(p1.audit).toHaveLength(50);
    expect(p1.olderBefore).toBe(p1.audit[49].id);
  });
});
