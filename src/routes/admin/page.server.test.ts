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

const ev = (actor: Account, fields: Record<string, string>) => {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  return { locals: { account: { id: actor.id, username: actor.username, displayName: null, role: actor.role } },
    request: new Request('https://beans.test/admin', { method: 'POST', body }), url: new URL('https://beans.test/admin') } as never;
};
const status = (r: unknown) => (isActionFailure(r) ? r.status : null);
const rows = () => listAudit(getSharedDb(), {});
const call = async (name: string, actor: Account, fields: Record<string, string> = {}) => {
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

describe('revokeInvite', () => {
  it('ends the invite and logs it', async () => {
    await call('invite', owner, { role: 'user' });
    const [inv] = listPendingInvites(getSharedDb());
    await call('revokeInvite', admin, { id: String(inv.id) });
    expect(listPendingInvites(getSharedDb())).toHaveLength(0);
    expect(rows().map((r) => r.action)).toEqual(['invite_revoke', 'invite']);
  });
});

describe('revokeInvite rank', () => {
  it('an admin cannot revoke an admin invite (403, still live); the owner can', async () => {
    await call('invite', owner, { role: 'admin' });
    const [inv] = listPendingInvites(getSharedDb());
    expect(await call('revokeInvite', admin, { id: String(inv.id) })).toMatchObject({ status: 403 });
    expect(listPendingInvites(getSharedDb())).toHaveLength(1);
    await call('revokeInvite', owner, { id: String(inv.id) });
    expect(listPendingInvites(getSharedDb())).toHaveLength(0);
  });
});

describe('signupMode', () => {
  it('saves the mode and guild, logs one row', async () => {
    await call('signupMode', admin, { mode: 'discord_server', guild: '123' });
    expect(getSetting(getSharedDb(), 'signup_mode')).toBe('discord_server');
    expect(getSetting(getSharedDb(), 'discord_guild_id')).toBe('123');
    expect(rows()).toMatchObject([{ action: 'signup_mode', detail: { mode: 'discord_server' } }]);
  });
  it('rejects a bad mode and discord_server without a guild', async () => {
    expect(status(await call('signupMode', admin, { mode: 'wild' }))).toBe(400);
    expect(status(await call('signupMode', admin, { mode: 'discord_server', guild: '' }))).toBe(400);
    expect(rows()).toHaveLength(0);
  });
});

describe('releaseName', () => {
  it('releases a purged tombstone name and logs one row (no name in detail)', async () => {
    const t = createAccount(getSharedDb(), { username: 'gone', role: 'user' });
    deleteAccount(getSharedDb(), owner, t);
    updateAccount(getSharedDb(), t.id, { purgedAt: Date.now() });
    expect((await call('releaseName', admin, { name: 'gone' }))).toMatchObject({ released: true });
    const r = rows().filter((x) => x.action === 'name_release');
    expect(r).toHaveLength(1);
    expect(JSON.stringify(r[0].detail)).not.toContain('gone');
  });
  it('403s for a name held by an admin account, and releases it for the owner', async () => {
    getSharedDb().prepare(`INSERT INTO held_usernames (name, account_id, held_at) VALUES ('old-otto', ?, ?)`).run(other.id, Date.now());
    expect(await call('releaseName', admin, { name: 'old-otto' })).toMatchObject({ status: 403 });
    expect(getSharedDb().prepare(`SELECT COUNT(*) AS n FROM held_usernames`).get()).toEqual({ n: 1 });
    expect(await call('releaseName', owner, { name: 'old-otto' })).toMatchObject({ released: true });
  });
  it('an unpurged deleted account cannot be released', async () => {
    const t = createAccount(getSharedDb(), { username: 'soon', role: 'user' });
    deleteAccount(getSharedDb(), owner, t);
    expect(status(await call('releaseName', admin, { name: 'soon' }))).toBe(400);
  });
});

describe('addHost and removeHost', () => {
  it('adds the bare host, logs it, then removes it', async () => {
    await call('addHost', admin, { host: 'https://www.Example.com/x' });
    expect(listTrustedHosts(getSharedDb()).map((h) => h.host)).toContain('example.com');
    await call('removeHost', admin, { host: 'example.com' });
    expect(listTrustedHosts(getSharedDb()).map((h) => h.host)).not.toContain('example.com');
    expect(rows().map((r) => [r.action, r.detail])).toEqual([['trusted_host_remove', { host: 'example.com' }], ['trusted_host_add', { host: 'example.com' }]]);
  });
  it('a bad host is a 400 and logs nothing', async () => {
    expect(status(await call('addHost', admin, { host: 'nope' }))).toBe(400);
    expect(rows()).toHaveLength(0);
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
