import { describe, it, expect, beforeEach } from 'vitest';

process.env.DB_PATH = ':memory:';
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
    locals: { account: { id, username: `u${id}` } },
    cookies: { get: (k: string) => jar.get(k), set: (k: string, v: string) => void jar.set(k, v), delete: (k: string) => void jar.delete(k) }
  }) as never;
const secret = (jar: Map<string, string>, id: number) => (load as (e: unknown) => { secret: string })(ev(jar, id)).secret;

beforeEach(() => resetSharedDbForTests());

describe('totp setup secret cookie', () => {
  it('is reused by the same account', () => {
    const jar = new Map<string, string>();
    expect(secret(jar, 1)).toBe(secret(jar, 1));
  });
  it('is not used by a different account', () => {
    const jar = new Map<string, string>();
    const a = secret(jar, 1);
    expect(secret(jar, 2)).not.toBe(a);
  });
});

describe('replacing an authenticator', () => {
  const oldRaw = Buffer.from('12345678901234567890');
  function setup() {
    const db = getSharedDb();
    const a = createAccount(db, { username: 'amy', role: 'user' });
    const recovery = enableTotp(db, a.id, base32Encode(oldRaw), totpAt(oldRaw, currentStep()))!;
    const jar = new Map<string, string>();
    const newSecret = secret(jar, a.id);
    const run = (current: string) => {
      const body = new URLSearchParams({ code: totpAt(base32Decode(newSecret), currentStep()), current });
      return (actions.default as (e: unknown) => Promise<{ data?: { codes?: string[] }; status?: number }>)({
        ...(ev(jar, a.id) as object),
        request: new Request('http://x/', { method: 'POST', body }),
        getClientAddress: () => '9.9.9.9'
      });
    };
    return { db, a, recovery, run };
  }

  it('works with a valid current code and shows new recovery codes', async () => {
    const { db, a, recovery, run } = setup();
    const before = getAccount(db, a.id)!.totpSecret;
    const r = (await run(recovery[0])) as { codes?: string[] };
    expect(r.codes).toHaveLength(10);
    expect(getAccount(db, a.id)!.totpSecret).not.toBe(before);
  });
  it('fails with a wrong current code and keeps the old secret', async () => {
    const { db, a, run } = setup();
    const before = getAccount(db, a.id)!.totpSecret;
    expect(await run('000000')).toMatchObject({ status: 400 });
    expect(getAccount(db, a.id)!.totpSecret).toBe(before);
  });
});
