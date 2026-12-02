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
const ALL = ['role', 'disable', 'enable', 'delete', 'restore', 'purge', 'resetLink', 'mfaOff', 'discordUnlink', 'visibility', 'limits', 'import'];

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
  it('404s for a peer, the owner, an unknown name and a purged account', () => {
    expect(() => run(admin, 'otto')).toThrow(expect.objectContaining({ status: 404 }));
    expect(() => run(admin, 'olive')).toThrow(expect.objectContaining({ status: 404 }));
    expect(() => run(owner, 'olive')).toThrow(expect.objectContaining({ status: 404 }));
    expect(() => run(admin, 'nobody')).toThrow(expect.objectContaining({ status: 404 }));
    updateAccount(getSharedDb(), user.id, { purgedAt: Date.now() });
    expect(() => run(owner, 'ursula')).toThrow(expect.objectContaining({ status: 404 }));
  });
  it('returns the account, help state and limits; only the owner may set roles', () => {
    updateAccount(getSharedDb(), user.id, { displayName: 'Ursula U' });
    expect(run(admin, 'ursula')).toMatchObject({ username: 'ursula', displayName: 'Ursula U', role: 'user', helpActive: false, sizeLimitMb: 250, canMakeRole: false });
    expect(run(owner, 'otto')).toMatchObject({ canMakeRole: true });
  });
});

describe('every action 404s on a target the actor cannot manage', () => {
  it.each(ALL)('%s: admin on admin and owner, owner on owner', async (name) => {
    expect(await call(name, admin, 'otto')).toMatchObject({ status: 404 });
    expect(await call(name, admin, 'olive')).toMatchObject({ status: 404 });
    expect(await call(name, owner, 'olive')).toMatchObject({ status: 404 });
    expect(await call(name, admin, 'nobody')).toMatchObject({ status: 404 });
    expect(rows()).toHaveLength(0);
  });
});

describe('role', () => {
  it('is owner-only: an admin gets 403, the owner changes it and it logs old and new', async () => {
    expect(await call('role', admin, 'ursula', { role: 'admin' })).toMatchObject({ status: 403 });
    expect(get(user.id).role).toBe('user');
    await call('role', owner, 'ursula', { role: 'admin' });
    expect(get(user.id).role).toBe('admin');
    expect(rows()).toMatchObject([{ action: 'role', detail: { old_role: 'user', new_role: 'admin' } }]);
  });
  it('rejects other values', async () => {
    expect(status(await call('role', owner, 'ursula', { role: 'owner' }))).toBe(400);
  });
});

describe('disable, enable, delete, restore, purge', () => {
  it('each logs once, with no username in detail', async () => {
    await call('disable', admin, 'ursula');
    expect(get(user.id).status).toBe('disabled');
    await call('enable', admin, 'ursula');
    await call('delete', admin, 'ursula');
    expect(get(user.id).deletedAt).not.toBeNull();
    await call('restore', admin, 'ursula');
    expect(get(user.id).deletedAt).toBeNull();
    await call('delete', admin, 'ursula');
    expect(status(await call('purge', admin, 'ursula', { confirm: 'ursula' }))).toBe(303); // redirects to /admin: the page would 404 after
    expect(get(user.id).purgedAt).not.toBeNull();
    expect(rows().map((r) => r.action)).toEqual(['purge', 'delete', 'restore', 'delete', 'enable', 'disable']);
    expect(rows().every((r) => !JSON.stringify(r.detail).includes('ursula'))).toBe(true);
  });
  it('purge needs a deleted account and the typed username', async () => {
    expect(status(await call('purge', admin, 'ursula', { confirm: 'ursula' }))).toBe(400);
    await call('delete', admin, 'ursula');
    expect(status(await call('purge', admin, 'ursula', {}))).toBe(400);
    expect(status(await call('purge', admin, 'ursula', { confirm: 'ursu' }))).toBe(400);
    expect(get(user.id).purgedAt).toBeNull();
  });
  it('restore past the window is a 400', async () => {
    await call('delete', admin, 'ursula');
    updateAccount(getSharedDb(), user.id, { deletedAt: Date.now() - 91 * 86_400_000 });
    expect(status(await call('restore', admin, 'ursula'))).toBe(400);
  });
  it('other actions refuse a deleted account', async () => {
    await call('delete', admin, 'ursula');
    expect(status(await call('enable', admin, 'ursula'))).toBe(400);
    expect(status(await call('resetLink', admin, 'ursula'))).toBe(400);
    expect(status(await call('visibility', admin, 'ursula', { visibility: 'private' }))).toBe(400);
    expect(status(await call('limits', admin, 'ursula', { sizeLimitMb: '500', searchCap: '1' }))).toBe(400);
    await call('restore', admin, 'ursula');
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
    await call('mfaOff', admin, 'ursula');
    expect(get(user.id).totpSecret).toBeNull();
    expect(rows()).toMatchObject([{ action: 'mfa_off' }]);
  });
  it('discordUnlink nulls discord_id and logs', async () => {
    updateAccount(getSharedDb(), user.id, { discordId: '99' });
    await call('discordUnlink', admin, 'ursula');
    expect(get(user.id).discordId).toBeNull();
    expect(rows()).toMatchObject([{ action: 'discord_unlink' }]);
  });
});

describe('visibility and limits', () => {
  it('visibility saves and logs the sections', async () => {
    await call('visibility', admin, 'ursula', { visibility: 'public', section: ['stats', 'gear'] });
    expect(get(user.id)).toMatchObject({ visibility: 'public', publicSections: 'stats,gear' });
    expect(rows()).toMatchObject([{ action: 'visibility', detail: { visibility: 'public', sections: ['stats', 'gear'] } }]);
    expect(status(await call('visibility', admin, 'ursula', { visibility: 'public', section: ['nope'] }))).toBe(400);
  });
  it('limits saves in range, 400s outside', async () => {
    await call('limits', admin, 'ursula', { sizeLimitMb: '500', searchCap: '300' });
    expect(get(user.id)).toMatchObject({ sizeLimitMb: 500, searchCap: 300 });
    expect(rows()).toMatchObject([{ action: 'limits', detail: { size_limit_mb: 500, search_cap: 300 } }]);
    for (const f of [{ sizeLimitMb: '49', searchCap: '1' }, { sizeLimitMb: '100001', searchCap: '1' }, { sizeLimitMb: '60', searchCap: '-1' }, { sizeLimitMb: '60', searchCap: '10001' }, { sizeLimitMb: 'x', searchCap: '1' }])
      expect(status(await call('limits', admin, 'ursula', f))).toBe(400);
    expect(rows()).toHaveLength(1);
  });
});

describe('import', () => {
  it('shows the over-limit message and logs nothing', async () => {
    updateAccount(getSharedDb(), user.id, { sizeLimitMb: 1 });
    mkdirSync(accountDir(user.id), { recursive: true });
    writeFileSync(join(accountDir(user.id), 'big'), Buffer.alloc(2 * 1048576));
    forgetSize(user.id);
    const r = await call('import', admin, 'ursula', { file: new File(['x'], 'Beanconqueror.zip') });
    expect(status(r)).toBe(400);
    expect(JSON.stringify((r as { data: unknown }).data)).toContain('over its 1 MB limit');
    expect(rows()).toHaveLength(0);
  });
  it('a missing file is a 400', async () => {
    expect(status(await call('import', admin, 'ursula'))).toBe(400);
  });
});
