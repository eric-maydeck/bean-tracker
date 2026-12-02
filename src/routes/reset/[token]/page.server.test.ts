import { describe, it, expect, beforeEach } from 'vitest';

process.env.SESSION_SECRET = 'test-secret';

import { getSharedDb, resetSharedDbForTests } from '#lib/server/sharedDb.ts';
import { createAccount, getAccount, updateAccount } from '#lib/server/accounts.ts';
import { hashPassword, verifyPassword } from '#lib/server/auth.ts';
import { consumeLink, createLink } from '#lib/server/links.ts';
import { actions, load } from './+page.server';

const GOOD = 'Quiet-Heron-Pours-7';
const live = (token: string) => (load as (e: unknown) => unknown)({ params: { token } });
const post = async (token: string, fields: Record<string, string>) => {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  const jar = new Map<string, string>();
  const event = {
    params: { token },
    request: new Request('http://x/reset/' + token, { method: 'POST', body }),
    cookies: { get: (k: string) => jar.get(k), set: (k: string, v: string) => void jar.set(k, v), delete: (k: string) => void jar.delete(k) },
    getClientAddress: () => '5.5.5.5'
  };
  try {
    return { result: await (actions.default as (e: unknown) => unknown)(event), jar };
  } catch (e) {
    return { result: e, jar };
  }
};
const setup = (role: 'user' | 'owner' = 'user') => {
  const db = getSharedDb();
  const a = createAccount(db, { username: 'sam', role, passwordHash: hashPassword('old') });
  return { db, a, token: createLink(db, { kind: 'reset', accountId: a.id, createdBy: null }) };
};

beforeEach(() => resetSharedDbForTests());

describe('reset page', () => {
  it('a bad token is not live and cannot be submitted', async () => {
    expect(live('bad')).toEqual({ live: false });
    expect((await post('bad', { password: GOOD, password2: GOOD })).result).toMatchObject({
      status: 400,
      data: { error: 'This link has expired or been used' }
    });
  });
  it('refuses a short or mismatched password and keeps the link live', async () => {
    const { token } = setup();
    expect((await post(token, { password: 'short', password2: 'short' })).result).toMatchObject({ status: 400, data: { pwError: 'Use at least 12 characters' } });
    expect((await post(token, { password: GOOD, password2: GOOD + 'x' })).result).toMatchObject({ status: 400 });
    expect(live(token)).toEqual({ live: true });
  });
  it('sets the password, keeps MFA, signs out everywhere, consumes the link and sends the account to the code step', async () => {
    const { db, a, token } = setup();
    updateAccount(db, a.id, { totpSecret: 'SECRET' });
    db.prepare(`INSERT INTO recovery_codes (account_id, code_hash) VALUES (?, 'h')`).run(a.id);
    db.prepare(`INSERT INTO sessions (token_hash, account_id, created_at, expires_at, last_seen_at, method) VALUES ('old', ?, 1, ?, 1, 'password')`).run(
      a.id,
      Date.now() + 1e6
    );
    const { result, jar } = await post(token, { password: GOOD, password2: GOOD });
    expect(result).toMatchObject({ status: 303, location: '/login/mfa' });
    const after = getAccount(db, a.id)!;
    expect(await verifyPassword(GOOD, after.passwordHash!)).toBe(true);
    expect(after.totpSecret).toBe('SECRET');
    expect(db.prepare(`SELECT COUNT(*) AS n FROM recovery_codes`).get()).toEqual({ n: 1 });
    expect(db.prepare(`SELECT COUNT(*) AS n FROM sessions WHERE token_hash = 'old'`).get()).toEqual({ n: 0 });
    expect(jar.get('bt_session')).toBeUndefined();
    expect(jar.get('bt_mfa')).toBeTruthy();
    expect(consumeLink(db, token, 'reset')).toBe(false);
  });
  it('an owner lands on TOTP setup', async () => {
    const { token } = setup('owner');
    expect((await post(token, { password: GOOD, password2: GOOD })).result).toMatchObject({ location: '/users/sam/account/security/totp?next=%2Fusers%2Fsam%2Fcoffees' });
  });
  it('a disabled account is refused', async () => {
    const { db, a, token } = setup();
    updateAccount(db, a.id, { status: 'disabled' });
    expect((await post(token, { password: GOOD, password2: GOOD })).result).toMatchObject({ status: 400 });
  });
});
