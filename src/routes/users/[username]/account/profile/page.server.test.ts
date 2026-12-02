import { describe, it, expect, vi } from 'vitest';
import { isActionFailure } from '@sveltejs/kit';

// Own in-memory DB for this file (getDb is a per-account connection).
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { createAccount, findByUsername, getAccount } from '#lib/server/accounts.ts';
import { actions, load } from './+page.server';

const user2 = () => findByUsername(getSharedDb(), 'user2') ?? createAccount(getSharedDb(), { username: 'user2', role: 'owner' });
const event = (canEdit: boolean) =>
  ({ params: { username: "x" }, locals: { canEdit, account: canEdit ? user2() : null }, url: new URL('https://beans.example/users/x/account/profile'), request: new Request('http://localhost/account', { method: 'POST', body: new FormData() }) }) as never;

describe('profile guard', () => {
  it('redirects a signed-out visitor to sign in, and gives another account a 403', () => {
    expect(() => load(event(false))).toThrow(expect.objectContaining({ status: 303, location: '/login?redirectTo=%2Fusers%2Fx%2Faccount%2Fprofile' }));
    const other = { params: { username: 'x' }, locals: { canEdit: false, account: user2() }, url: new URL('https://beans.example/users/x/account/profile') } as never;
    expect(() => load(other)).toThrow(expect.objectContaining({ status: 403 }));
  });
});

function failure(result: unknown) {
  expect(isActionFailure(result)).toBe(true);
  return isActionFailure(result) ? { status: result.status, data: result.data } : null;
}

describe('?/rename', () => {
  const session = (acct: { id: number }, createdAt = Date.now()) =>
    Number(getSharedDb().prepare(
      `INSERT INTO sessions (token_hash, account_id, created_at, expires_at, last_seen_at, method, user_agent, needs_totp_setup) VALUES (?, ?, ?, ?, 1, 'password', 'x', 0)`
    ).run(`h${Math.random()}`, acct.id, createdAt, Date.now() + 1e6).lastInsertRowid);
  const rn = (name: string, acct = user2(), sessionId = session(acct)) => {
    const body = new FormData();
    body.append('username', name);
    return { locals: { canEdit: true, account: acct, sessionId }, request: new Request('http://localhost/account', { method: 'POST', body }) } as never;
  };

  it('renames, redirects to the new account page, keeps the account id (sessions key on it)', async () => {
    const acct = user2();
    await expect(actions.rename(rn('Renamed-One'))).rejects.toMatchObject({ status: 303, location: '/users/renamed-one/account/profile' });
    expect(getAccount(getSharedDb(), acct.id)!.username).toBe('renamed-one');
    await expect(actions.rename(rn('user2', acct))).rejects.toMatchObject({ status: 303 }); // taking the old name back
    expect(getAccount(getSharedDb(), acct.id)!.username).toBe('user2');
  });

  it('needs a recent sign-in', async () => {
    const acct = user2();
    expect(failure(await actions.rename(rn('fresh-name', acct, session(acct, 1))))).toMatchObject({ status: 400, data: { renameError: 'For your security, sign in again to do this.' } });
    expect(getAccount(getSharedDb(), acct.id)!.username).toBe('user2');
  });

  it('fails with the problem for a reserved name, and is 401 signed out', async () => {
    expect(failure(await actions.rename(rn('stats')))).toMatchObject({ status: 400, data: { renameError: 'That name is reserved' } });
    await expect(actions.rename({ locals: { account: null } } as never)).rejects.toMatchObject({ status: 401 });
  });
});
