import { describe, it, expect, beforeEach } from 'vitest';

process.env.DB_PATH = ':memory:';
process.env.SESSION_SECRET = 'test-secret';

import { resetSharedDbForTests } from '#lib/server/sharedDb.ts';
import { load } from './+page.server';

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
