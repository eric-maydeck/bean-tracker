import { describe, it, expect, beforeEach } from 'vitest';

process.env.SESSION_SECRET = 'test-secret';
process.env.TOTP_KEY = 'a'.repeat(64);

import { resetSharedDbForTests } from '#lib/server/sharedDb.ts';
import { load, actions } from './+page.server';
import { createAccount, getAccount } from '#lib/server/accounts.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { enableTotp } from '#lib/server/mfa.ts';
import { base32Decode, base32Encode, currentStep, totpAt } from '#lib/server/totp.ts';

const ev = (jar: Map<string, string>, id: number) =>
  ({
    params: { username: "x" },
    locals: { account: { id, username: `u${id}` }, canEdit: true },
    cookies: { get: (k: string) => jar.get(k), set: (k: string, v: string) => void jar.set(k, v), delete: (k: string) => void jar.delete(k) }
  }) as never;
const loadAs = (jar: Map<string, string>, id: number, next?: string) =>
  (load as (e: unknown) => Promise<{ secret: string; qr: string; next: string }>)({
    ...(ev(jar, id) as object),
    url: new URL('http://x/account/security/totp' + (next === undefined ? '' : `?next=${encodeURIComponent(next)}`))
  });
const secret = async (jar: Map<string, string>, id: number) => (await loadAs(jar, id)).secret;

beforeEach(() => resetSharedDbForTests());

describe('totp setup secret cookie', () => {
  it('mints no secret while an admin views as someone', async () => {
    const jar = new Map<string, string>();
    const e = { ...(ev(jar, 1) as object), locals: { account: { id: 1, username: 'u1' }, canEdit: true, viewAsBlocked: true }, url: new URL('http://x/users/u1/account/security/totp') };
    await expect((load as (e: unknown) => Promise<unknown>)(e)).rejects.toMatchObject({ status: 403 });
    expect(jar.size).toBe(0);
  });
  it("another account's url sends you to your own setup page", async () => {
    const e = { ...(ev(new Map(), 1) as object), locals: { account: { id: 1, username: 'u1' }, canEdit: false }, url: new URL('http://x/users/b/account/security/totp?next=%2Fx') };
    await expect((load as (e: unknown) => Promise<unknown>)(e)).rejects.toMatchObject({ status: 303, location: '/users/u1/account/security/totp?next=%2Fx' });
  });
  it('is reused by the same account', async () => {
    const jar = new Map<string, string>();
    expect(await secret(jar, 1)).toBe(await secret(jar, 1));
  });
  it('is not used by a different account', async () => {
    const jar = new Map<string, string>();
    const a = await secret(jar, 1);
    expect(await secret(jar, 2)).not.toBe(a);
  });
  it('next defaults to /coffees, keeps a same-site target, and rejects off-site', async () => {
    expect((await loadAs(new Map(), 1)).next).toBe('/users/u1/coffees');
    expect((await loadAs(new Map(), 1, '/stats?tab=gear')).next).toBe('/stats?tab=gear');
    expect((await loadAs(new Map(), 1, '//evil.com')).next).toBe('/users/u1/coffees');
    expect((await loadAs(new Map(), 1, 'https://evil.com')).next).toBe('/users/u1/coffees');
  });
  it('comes with a QR code image of the otpauth link', async () => {
    expect((await loadAs(new Map(), 1)).qr).toMatch(/^data:image\/png;base64,/);
  });
});

describe('replacing an authenticator', () => {
  const oldRaw = Buffer.from('12345678901234567890');
  async function setup() {
    const db = getSharedDb();
    const a = createAccount(db, { username: 'amy', role: 'user' });
    const recovery = enableTotp(db, a.id, base32Encode(oldRaw), totpAt(oldRaw, currentStep()))!;
    const jar = new Map<string, string>();
    const newSecret = await secret(jar, a.id);
    const run = (current: string, code = totpAt(base32Decode(newSecret), currentStep())) => {
      const body = new URLSearchParams({ code, current });
      return (actions.default as (e: unknown) => Promise<{ data?: { codes?: string[] }; status?: number }>)({
        ...(ev(jar, a.id) as object),
        request: new Request('http://x/', { method: 'POST', body }),
        getClientAddress: () => '9.9.9.9'
      });
    };
    return { db, a, recovery, run };
  }

  it('works with a valid current code and shows new recovery codes', async () => {
    const { db, a, recovery, run } = await setup();
    const before = getAccount(db, a.id)!.totpSecret;
    const r = (await run(recovery[0])) as { codes?: string[] };
    expect(r.codes).toHaveLength(10);
    expect(getAccount(db, a.id)!.totpSecret).not.toBe(before);
  });
  it('a wrong new code does not spend the current recovery code', async () => {
    const { db, a, recovery, run } = await setup();
    expect(await run(recovery[0], '000000')).toMatchObject({ status: 400 });
    expect((await run(recovery[0])) as { codes?: string[] }).toMatchObject({ codes: expect.any(Array) });
    expect(getAccount(db, a.id)!.totpSecret).toBeTruthy();
  });
  it('fails with a wrong current code and keeps the old secret', async () => {
    const { db, a, run } = await setup();
    const before = getAccount(db, a.id)!.totpSecret;
    expect(await run('000000')).toMatchObject({ status: 400 });
    expect(getAccount(db, a.id)!.totpSecret).toBe(before);
  });
});
