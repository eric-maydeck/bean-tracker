import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import JSZip from 'jszip';

// Own in-memory DB for this file (getDb is a per-account connection).
import { hashPassword } from '#lib/server/auth.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { createAccount, getAccount } from '#lib/server/accounts.ts';
import { accountDir, getDb, withAccount } from '#lib/server/db.ts';
import { REAUTH_MESSAGE } from '#lib/server/accountPage.ts';
import { actions, load } from './+page.server';
import { GET } from './export/+server';

const shared = getSharedDb();
const PW = 'correct horse battery';
let n = 0;
const mk = (o: { password?: boolean } = {}) => {
  const a = createAccount(shared, { username: `data${++n}`, role: 'user', discordId: o.password ? null : `d${n}`, passwordHash: o.password ? hashPassword(PW) : null });
  withAccount(a.id, () => getDb()); // creates the folder
  return a;
};
const mkSession = (accountId: number, createdAt = Date.now() - 60_000) =>
  Number(shared.prepare(
    `INSERT INTO sessions (token_hash, account_id, created_at, expires_at, last_seen_at, method, user_agent, needs_totp_setup) VALUES (?, ?, ?, ?, 1, 'password', 'x', 0)`
  ).run(`h${Math.random()}`, accountId, createdAt, Date.now() + 1e6).lastInsertRowid);
const ev = (a: { id: number } | null, sessionId: number | null, fields: Record<string, string> = {}) => {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  const deleted: string[] = [];
  return {
    params: { username: 'x' }, locals: { canEdit: a !== null, account: a, sessionId },
    url: new URL('https://beans.example/users/x/account/data'), request: new Request('http://localhost/account', { method: 'POST', body }),
    cookies: { get: () => 'tok', delete: (k: string) => deleted.push(k) }, getClientAddress: () => '1.2.3.4', deleted
  } as never;
};
const run = (p: unknown) => Promise.resolve(p).then(() => null, (e) => e);

describe('your data guard', () => {
  it('signed out goes to sign in, another account is a 403', () => {
    expect(() => load(ev(null, null))).toThrow(expect.objectContaining({ status: 303 }));
    const other = { params: { username: 'x' }, locals: { canEdit: false, account: mk() }, url: new URL('https://beans.example/users/x/account/data') } as never;
    expect(() => load(other)).toThrow(expect.objectContaining({ status: 403 }));
  });
});

describe('load', () => {
  it('tells the page whether the account is the owner', () => {
    const o = createAccount(shared, { username: `own${++n}`, role: 'owner' });
    const ld = (a: { id: number }) => (load as (e: unknown) => unknown)(ev(a, null, {}));
    expect(ld(o)).toMatchObject({ isOwner: true });
    expect(ld(mk())).toMatchObject({ isOwner: false });
  });
});

describe('?/delete', () => {
  it('a wrong password is a 400 and changes nothing', async () => {
    const a = mk({ password: true });
    expect(await actions.delete(ev(a, mkSession(a.id), { mode: 'delete', current: 'nope' }))).toMatchObject({ status: 400, data: { del: 'Password is wrong' } });
    expect(getAccount(shared, a.id)).toMatchObject({ status: 'active', deletedAt: null });
  });

  it('a Discord-only account with an old session is asked to sign in again', async () => {
    const a = mk();
    expect(await actions.delete(ev(a, mkSession(a.id, 1), { mode: 'delete' }))).toMatchObject({ status: 400, data: { del: REAUTH_MESSAGE } });
    expect(getAccount(shared, a.id)!.deletedAt).toBeNull();
  });

  it('the owner cannot delete their account here', async () => {
    const o = createAccount(shared, { username: `boss${++n}`, role: 'owner', passwordHash: hashPassword(PW) });
    expect(await actions.delete(ev(o, mkSession(o.id), { mode: 'now', current: PW }))).toMatchObject({ status: 400, data: { del: "The owner account can't be deleted here" } });
    expect(getAccount(shared, o.id)).toMatchObject({ status: 'active', deletedAt: null });
  });

  it('an unknown mode is refused', async () => {
    const a = mk({ password: true });
    expect(await actions.delete(ev(a, mkSession(a.id), { mode: 'x', current: PW }))).toMatchObject({ status: 400 });
  });

  it('delete soft-deletes, signs out and redirects home', async () => {
    const a = mk({ password: true });
    const e = ev(a, mkSession(a.id), { mode: 'delete', current: PW });
    expect(await run(actions.delete(e))).toMatchObject({ status: 303, location: '/' });
    expect(getAccount(shared, a.id)).toMatchObject({ status: 'disabled', purgedAt: null });
    expect(getAccount(shared, a.id)!.deletedAt).not.toBeNull();
    expect((e as unknown as { deleted: string[] }).deleted.length).toBe(1);
    expect(existsSync(accountDir(a.id))).toBe(true);
  });

  it('delete now purges and removes the folder', async () => {
    const a = mk();
    expect(await run(actions.delete(ev(a, mkSession(a.id), { mode: 'now' })))).toMatchObject({ status: 303, location: '/' });
    expect(getAccount(shared, a.id)!.purgedAt).not.toBeNull();
    expect(existsSync(accountDir(a.id))).toBe(false);
    expect(shared.prepare(`SELECT action FROM audit_log WHERE account_id = ? ORDER BY id`).all(a.id)).toEqual(expect.arrayContaining([{ action: 'delete' }, { action: 'purge' }]));
  });
});

describe('export', () => {
  it('streams a zip with the account db and logs it', async () => {
    const a = mk();
    const res = await GET({ locals: { canEdit: true, account: a }, url: new URL('https://beans.example/users/x/account/data/export') } as never);
    expect(res.headers.get('content-type')).toBe('application/zip');
    expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="/);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const zip = await JSZip.loadAsync(Buffer.from(await res.arrayBuffer()));
    expect(Object.keys(zip.files)).toContain('account.db');
    expect(shared.prepare(`SELECT action FROM audit_log WHERE account_id = ?`).all(a.id)).toEqual([{ action: 'export' }]);
  });

  it('while viewing as, the real admin is the actor and the target the account', async () => {
    const a = mk();
    const admin = { id: 999, username: 'boss', displayName: null, role: 'owner' as const };
    await GET({ locals: { canEdit: true, account: a, actingAdmin: admin }, url: new URL('https://beans.example/users/x/account/data/export') } as never);
    expect(shared.prepare(`SELECT actor_id, account_id FROM audit_log WHERE action = 'export' AND account_id = ?`).all(a.id)).toEqual([{ actor_id: 999, account_id: a.id }]);
  });

  it('is a 403 for a non-owner and a sign-in redirect when signed out', async () => {
    const url = new URL('https://beans.example/users/x/account/data/export');
    expect(await run(GET({ locals: { canEdit: false, account: mk() }, url } as never))).toMatchObject({ status: 403 });
    expect(await run(GET({ locals: { canEdit: false, account: null }, url } as never))).toMatchObject({ status: 303 });
  });
});
