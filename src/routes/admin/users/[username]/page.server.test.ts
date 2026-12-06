import { beforeEach, describe, expect, it } from 'vitest';
import { isActionFailure } from '@sveltejs/kit';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createAccount, getAccount, updateAccount, type Account } from '#lib/server/accounts.ts';
import { getSharedDb, resetSharedDbForTests } from '#lib/server/sharedDb.ts';
import { listAudit } from '#lib/server/audit.ts';
import { accountDir } from '#lib/server/db.ts';
import { forgetSize } from '#lib/server/accountSize.ts';
import { actions, load } from './+page.server';

type Act = (e: never) => Promise<unknown>;
type Fields = Record<string, string | string[] | File>;
const A = actions as unknown as Record<string, Act>;
let owner: Account, admin: Account, other: Account, user: Account;

const ev = (actor: Account, username: string, fields: Fields = {}) => {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) body.append(k, x);
  return { locals: { account: { id: actor.id, username: actor.username, displayName: null, role: actor.role } }, params: { username },
    request: new Request('https://beans.test/admin/users/x', { method: 'POST', body }), url: new URL('https://beans.test/admin/users/x') } as never;
};
const call = async (name: string, actor: Account, username: string, fields: Fields = {}) => {
  try { return await A[name](ev(actor, username, fields)); } catch (e) { return { status: (e as { status: number }).status, thrown: true }; }
};
const status = (r: unknown) => (isActionFailure(r) ? r.status : (r as { status?: number }).status ?? null);
const rows = () => listAudit(getSharedDb(), {});
const get = (id: number) => getAccount(getSharedDb(), id)!;
// Each staged change rides in `save`; `resetLink` is the one immediate action.
const STAGED: Record<string, Record<string, string>> = {
  disable: { lifecycle: 'disable' }, enable: { lifecycle: 'enable' }, delete: { lifecycle: 'delete' }, restore: { lifecycle: 'restore' },
  purge: { lifecycle: 'purge', confirm: 'x' }, role: { role: 'user' }, mfaOff: { mfaOff: '1' }, discordUnlink: { discordUnlink: '1' },
  visibility: { visibility: 'private' }, limits: { sizeLimitMb: '500', searchCap: '1' }, import: { file: '' }
};
const SELF_OK = ['discordUnlink', 'visibility', 'limits', 'import'];

beforeEach(() => {
  resetSharedDbForTests();
  const db = getSharedDb();
  owner = createAccount(db, { username: 'olive', role: 'owner' });
  admin = createAccount(db, { username: 'adam', role: 'admin' });
  other = createAccount(db, { username: 'otto', role: 'admin' });
  user = createAccount(db, { username: 'ursula', role: 'user' });
});

describe('load', () => {
  const run = (actor: Account, username: string) => (load as (e: unknown) => unknown)(ev(actor, username));
  it('404s for an unknown name and a purged account', () => {
    expect(() => run(admin, 'nobody')).toThrow(expect.objectContaining({ status: 404 }));
    updateAccount(getSharedDb(), user.id, { purgedAt: Date.now() });
    expect(() => run(owner, 'ursula')).toThrow(expect.objectContaining({ status: 404 }));
  });
  it('returns the account, help state and limits; only the owner may set roles', () => {
    updateAccount(getSharedDb(), user.id, { displayName: 'Ursula U' });
    expect(run(admin, 'ursula')).toMatchObject({ username: 'ursula', displayName: 'Ursula U', role: 'user', helpActive: false, sizeLimitMb: 250, canMakeRole: false });
    expect(run(owner, 'otto')).toMatchObject({ mode: 'full', canMakeRole: true });
  });
  it('anyone with /admin can view any account; mode says what they may do', () => {
    expect(run(admin, 'ursula')).toMatchObject({ mode: 'full', canMakeRole: false });
    expect(run(admin, 'otto')).toMatchObject({ mode: 'view', canMakeRole: false });
    expect(run(admin, 'olive')).toMatchObject({ mode: 'view' });
    expect(run(admin, 'adam')).toMatchObject({ mode: 'self', canMakeRole: false });
    expect(run(owner, 'olive')).toMatchObject({ mode: 'self', canMakeRole: false });
  });
});

describe('every staged change 404s on a target the actor cannot manage', () => {
  const stage = (name: string) => (name === 'import' ? { file: new File(['x'], 'b.zip') } : STAGED[name]);
  it.each(Object.keys(STAGED))('%s: admin on admin, owner and an unknown name', async (name) => {
    expect(await call('save', admin, 'otto', stage(name))).toMatchObject({ status: 404 });
    expect(await call('save', admin, 'olive', stage(name))).toMatchObject({ status: 404 });
    expect(await call('save', admin, 'nobody', stage(name))).toMatchObject({ status: 404 });
    expect(await call('resetLink', admin, 'otto')).toMatchObject({ status: 404 });
    expect(rows()).toHaveLength(0);
  });
  it.each(Object.keys(STAGED).filter((n) => !SELF_OK.includes(n)))('%s: refused for the owner and for an admin on their own page', async (name) => {
    for (const [actor, who] of [[owner, 'olive'], [admin, 'adam']] as const) {
      const r = await call('save', actor, who, stage(name));
      expect(status(r), `${name} as ${who}`).toBe(name === 'role' ? 403 : 404); // role is checked after the gate: 403; the rest never reach it
    }
    expect(await call('resetLink', owner, 'olive')).toMatchObject({ status: 404 });
    expect(await call('resetLink', admin, 'adam')).toMatchObject({ status: 404 });
    expect(rows()).toHaveLength(0);
  });
  it('a lifecycle change in a save alongside allowed self edits still refuses the whole save', async () => {
    expect(await call('save', owner, 'olive', { lifecycle: 'disable', sizeLimitMb: '500', searchCap: '5' })).toMatchObject({ status: 404 });
    expect(get(owner.id).sizeLimitMb).toBe(250);
  });
});

describe('the owner on their own page', () => {
  it('may unlink Discord, save visibility and limits, but not remove their own authenticator here; logs the owner as actor and account', async () => {
    updateAccount(getSharedDb(), owner.id, { totpSecret: 'abc', discordId: '7' });
    expect(await call('save', owner, 'olive', { mfaOff: '1' })).toMatchObject({ status: 404 }); // #157: the security page is the self-service path
    await call('save', owner, 'olive', { discordUnlink: '1' });
    await call('save', owner, 'olive', { visibility: 'public', section: ['stats'], sizeLimitMb: '500', searchCap: '5' });
    expect(get(owner.id)).toMatchObject({ totpSecret: 'abc', discordId: null, visibility: 'public', sizeLimitMb: 500, searchCap: 5, role: 'owner' });
    expect(rows().map((r) => [r.action, r.actorId, r.accountId])).toEqual([
      ['limits', owner.id, owner.id], ['visibility', owner.id, owner.id], ['discord_unlink', owner.id, owner.id]]);
  });
  it('a role change on themselves is a 403', async () => {
    expect(await call('save', owner, 'olive', { role: 'user' })).toMatchObject({ status: 403 });
    expect(get(owner.id).role).toBe('owner');
  });
  it('the export download passes the gate', async () => {
    const { GET } = await import('./export/+server');
    const res = await (GET as unknown as (e: never) => Promise<Response>)(ev(owner, 'olive'));
    expect(res.headers.get('Content-Type')).toBe('application/zip');
    await res.arrayBuffer();
  });
});

describe('an admin on their own page', () => {
  it('may save visibility and limits, never role; logs the admin as actor and account', async () => {
    await call('save', admin, 'adam', { visibility: 'public', section: ['stats'], sizeLimitMb: '400', searchCap: '5' });
    expect(get(admin.id)).toMatchObject({ visibility: 'public', sizeLimitMb: 400, role: 'admin' });
    expect(rows().map((r) => [r.action, r.actorId, r.accountId])).toEqual([['limits', admin.id, admin.id], ['visibility', admin.id, admin.id]]);
    expect(await call('save', admin, 'adam', { role: 'user' })).toMatchObject({ status: 403 });
    expect(get(admin.id).role).toBe('admin');
  });
});

describe('save', () => {
  it('role is owner-only: an admin gets 403, the owner changes it and it logs old and new', async () => {
    expect(await call('save', admin, 'ursula', { role: 'admin' })).toMatchObject({ status: 403 });
    expect(get(user.id).role).toBe('user');
    await call('save', owner, 'ursula', { role: 'admin' });
    expect(get(user.id).role).toBe('admin');
    expect(rows()).toMatchObject([{ action: 'role', detail: { old_role: 'user', new_role: 'admin' } }]);
  });
  it('rejects other role values', async () => {
    expect(status(await call('save', owner, 'ursula', { role: 'owner' }))).toBe(400);
  });
  it('an admin sending the unchanged role is fine', async () => {
    await call('save', admin, 'ursula', { role: 'user' });
    expect(rows()).toHaveLength(0);
  });
  it('applies all fields at once, one audit row each, none for unchanged', async () => {
    await call('save', owner, 'ursula', { role: 'admin', visibility: 'public', section: ['stats', 'gear'], sizeLimitMb: '500', searchCap: '300' });
    expect(get(user.id)).toMatchObject({ role: 'admin', visibility: 'public', publicSections: 'stats,gear', sizeLimitMb: 500, searchCap: 300 });
    expect(rows().map((r) => r.action).sort()).toEqual(['limits', 'role', 'visibility']);
    expect(rows().find((r) => r.action === 'visibility')!.detail).toEqual({ visibility: 'public', sections: ['stats', 'gear'] });
    expect(rows().find((r) => r.action === 'limits')!.detail).toEqual({ size_limit_mb: 500, search_cap: 300 });
    await call('save', owner, 'ursula', { role: 'admin', visibility: 'public', section: ['stats', 'gear'], sizeLimitMb: '500', searchCap: '300' });
    expect(rows()).toHaveLength(3);
    await call('save', owner, 'ursula', { visibility: 'public', section: ['stats', 'gear'], sizeLimitMb: '600', searchCap: '300' });
    expect(rows()[0].action).toBe('limits');
    expect(rows()).toHaveLength(4);
  });
  it('public with no sections is a 400 and writes nothing', async () => {
    expect(status(await call('save', admin, 'ursula', { visibility: 'public' }))).toBe(400);
    expect(get(user.id).visibility).toBe('private');
    expect(rows()).toHaveLength(0);
  });
  it('bad visibility or limits is a 400 and writes nothing, even beside a valid role', async () => {
    expect(status(await call('save', owner, 'ursula', { role: 'admin', visibility: 'public', section: ['nope'] }))).toBe(400);
    for (const f of [{ sizeLimitMb: '49', searchCap: '1' }, { sizeLimitMb: '100001', searchCap: '1' }, { sizeLimitMb: '60', searchCap: '-1' }, { sizeLimitMb: '60', searchCap: '10001' }, { sizeLimitMb: 'x', searchCap: '1' }])
      expect(status(await call('save', owner, 'ursula', { role: 'admin', ...f }))).toBe(400);
    expect(get(user.id).role).toBe('user');
    expect(rows()).toHaveLength(0);
  });
});

describe('disable, enable, delete, restore, purge', () => {
  it('each logs once, with no username in detail', async () => {
    await call('save', admin, 'ursula', { lifecycle: 'disable' });
    expect(get(user.id).status).toBe('disabled');
    await call('save', admin, 'ursula', { lifecycle: 'enable' });
    await call('save', admin, 'ursula', { lifecycle: 'delete' });
    expect(get(user.id).deletedAt).not.toBeNull();
    await call('save', admin, 'ursula', { lifecycle: 'restore' });
    expect(get(user.id).deletedAt).toBeNull();
    await call('save', admin, 'ursula', { lifecycle: 'delete' });
    expect(status(await call('save', admin, 'ursula', { lifecycle: 'purge', confirm: 'ursula' }))).toBe(303); // redirects to /admin: the page would 404 after
    expect(get(user.id).purgedAt).not.toBeNull();
    expect(rows().map((r) => r.action)).toEqual(['purge', 'delete', 'restore', 'delete', 'enable', 'disable']);
    expect(rows().every((r) => !JSON.stringify(r.detail).includes('ursula'))).toBe(true);
  });
  it('purge needs a deleted account and the typed username', async () => {
    expect(status(await call('save', admin, 'ursula', { lifecycle: 'purge', confirm: 'ursula' }))).toBe(400);
    await call('save', admin, 'ursula', { lifecycle: 'delete' });
    // Deleted, so only the typed name can be what is wrong.
    for (const fields of [{ lifecycle: 'purge' }, { lifecycle: 'purge', confirm: 'ursu' }] as Record<string, string>[]) {
      const r = (await call('save', admin, 'ursula', fields)) as { status: number; data: { error: string } };
      expect([r.status, r.data.error]).toEqual([400, 'Type the username to erase everything']);
    }
    expect(get(user.id).purgedAt).toBeNull();
  });
  it('restore past the window is a 400', async () => {
    await call('save', admin, 'ursula', { lifecycle: 'delete' });
    updateAccount(getSharedDb(), user.id, { deletedAt: Date.now() - 91 * 86_400_000 });
    expect(status(await call('save', admin, 'ursula', { lifecycle: 'restore' }))).toBe(400);
  });
  it('other actions refuse a deleted account', async () => {
    await call('save', admin, 'ursula', { lifecycle: 'delete' });
    expect(status(await call('save', admin, 'ursula', { lifecycle: 'enable' }))).toBe(400);
    expect(status(await call('resetLink', admin, 'ursula'))).toBe(400);
    expect(status(await call('save', admin, 'ursula', { visibility: 'private' }))).toBe(400);
    expect(status(await call('save', admin, 'ursula', { sizeLimitMb: '500', searchCap: '1' }))).toBe(400);
    await call('save', admin, 'ursula', { lifecycle: 'restore' });
    expect(get(user.id)).toMatchObject({ sizeLimitMb: 250, visibility: 'private', status: 'active' });
  });
});

describe('sign-in actions', () => {
  it('resetLink returns the url once and logs one row', async () => {
    const r = (await call('resetLink', admin, 'ursula')) as { resetUrl: string };
    expect(r.resetUrl).toMatch(/^https?:\/\/[^/]+\/reset\/[A-Za-z0-9_-]+$/);
    expect(rows()).toMatchObject([{ action: 'reset_link' }]);
  });
  it('mfaOff clears the secret and logs', async () => {
    updateAccount(getSharedDb(), user.id, { totpSecret: 'abc' });
    await call('save', admin, 'ursula', { mfaOff: '1' });
    expect(get(user.id).totpSecret).toBeNull();
    expect(rows()).toMatchObject([{ action: 'mfa_off' }]);
  });
  it('discordUnlink nulls discord_id and logs', async () => {
    updateAccount(getSharedDb(), user.id, { discordId: '99' });
    await call('save', admin, 'ursula', { discordUnlink: '1' });
    expect(get(user.id).discordId).toBeNull();
    expect(rows()).toMatchObject([{ action: 'discord_unlink' }]);
  });
});

describe('blank limits', () => {
  it('absent fields are unchanged; a blank one is a 400, never a silent 0', async () => {
    const { sizeLimitMb, searchCap } = get(user.id);
    await call('save', admin, 'ursula', { visibility: 'private' });
    expect(get(user.id)).toMatchObject({ sizeLimitMb, searchCap });
    expect(status(await call('save', admin, 'ursula', { sizeLimitMb: '', searchCap: '5' }))).toBe(400);
    expect(status(await call('save', admin, 'ursula', { sizeLimitMb: '300', searchCap: ' ' }))).toBe(400);
    expect(get(user.id)).toMatchObject({ sizeLimitMb, searchCap });
  });
});

describe('import', () => {
  it('shows the over-limit message and logs nothing', async () => {
    updateAccount(getSharedDb(), user.id, { sizeLimitMb: 1 });
    mkdirSync(accountDir(user.id), { recursive: true });
    writeFileSync(join(accountDir(user.id), 'big'), Buffer.alloc(2 * 1048576));
    forgetSize(user.id);
    const r = await call('save', admin, 'ursula', { file: new File(['x'], 'Beanconqueror.zip') });
    expect(status(r)).toBe(400);
    expect(JSON.stringify((r as { data: unknown }).data)).toContain('over its 1 MB limit');
    expect(rows()).toHaveLength(0);
  });
  it('a save with no file chosen imports nothing and logs nothing', async () => {
    expect(await call('save', admin, 'ursula', { file: new File([], '') })).toMatchObject({ done: expect.any(String) });
    expect(rows()).toHaveLength(0);
  });
  it('an import that is refused stops the rest of the save', async () => {
    updateAccount(getSharedDb(), user.id, { sizeLimitMb: 1 });
    mkdirSync(accountDir(user.id), { recursive: true });
    writeFileSync(join(accountDir(user.id), 'big'), Buffer.alloc(2 * 1048576));
    forgetSize(user.id);
    expect(status(await call('save', admin, 'ursula', { lifecycle: 'disable', file: new File(['x'], 'Beanconqueror.zip') }))).toBe(400);
    expect(get(user.id).status).toBe('active');
  });
});

describe('viewAs', () => {
  const go = (actor: Account, username: string) =>
    A.viewAs({ ...(ev(actor, username) as object), cookies: { set: () => {} }, locals: { sessionId: 1, account: { id: actor.id, username: actor.username, displayName: null, role: actor.role } } } as never).catch((e) => e);
  const info = (actor: Account, username: string) => (load as (e: unknown) => unknown)(ev(actor, username));
  beforeEach(() => {
    getSharedDb().prepare(`INSERT INTO sessions (id, token_hash, account_id, created_at, expires_at, last_seen_at, method) VALUES (1, 'h', ?, 0, 9e15, 0, 'password')`).run(admin.id);
  });
  it('help off: fails and changes nothing; help on: 303 to the account and logs the start', async () => {
    expect(status(await go(admin, 'ursula'))).toBe(400);
    updateAccount(getSharedDb(), user.id, { helpUntil: Date.now() + 60_000 });
    expect(await go(admin, 'ursula')).toMatchObject({ status: 303, location: '/users/ursula' });
    expect(rows().map((r) => r.action)).toEqual(['view_as_start']);
  });
  it('never on yourself or a peer; load says why it is off', async () => {
    expect(await go(admin, 'adam')).toMatchObject({ status: 404 });
    expect(await go(admin, 'otto')).toMatchObject({ status: 404 });
    expect(info(admin, 'ursula')).toMatchObject({ viewAsBlocked: 'Help is off for this account.' });
    expect(info(owner, 'ursula')).toMatchObject({ viewAsBlocked: null, viewAsAlerts: true });
    expect(info(admin, 'ursula')).toMatchObject({ viewAsAlerts: false });
    expect(info(admin, 'otto')).toMatchObject({ viewAsBlocked: expect.any(String) });
  });
});
