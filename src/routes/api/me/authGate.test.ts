import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createDb } from '#lib/server/db.ts';
import { getSharedDb, resetSharedDbForTests } from '#lib/server/sharedDb.ts';
import { createAccount, hashToken } from '#lib/server/accounts.ts';
import { _resetForTests } from '#lib/server/loginRateLimit.ts';

const h = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('#lib/server/db.ts', async (orig) => ({ ...(await orig<object>()), getDb: () => h.db }));
const { GET } = await import('./+server');

const basic = (pw: string) => 'Basic ' + Buffer.from(`eric:${pw}`).toString('base64');
const call = (authorization?: string) =>
  GET({
    request: new Request('http://localhost/api/me', { headers: authorization ? { authorization } : {} }),
    getClientAddress: () => '1.2.3.4'
  } as Parameters<typeof GET>[0]);

const PW = 'upload-key';
describe('GET /api/me', () => {
  beforeEach(() => {
    process.env.DB_PATH = ':memory:';
    resetSharedDbForTests();
    const acct = createAccount(getSharedDb(), { username: 'eric', role: 'owner' });
    getSharedDb().prepare(`UPDATE accounts SET upload_key_hash = ? WHERE id = ?`).run(hashToken(PW), acct.id);
    h.db = createDb(':memory:');
    _resetForTests();
  });

  it('401s with no header, a wrong key, or an owner with no key set', async () => {
    expect((await call()).status).toBe(401);
    expect((await call(basic('nope'))).status).toBe(401);
    getSharedDb().prepare(`UPDATE accounts SET upload_key_hash = NULL`).run();
    expect((await call(basic(PW))).status).toBe(401);
  });

  it('answers the identity for the right key', async () => {
    const res = await call(basic(PW));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: 'bean-tracker', name: 'Bean Tracker' });
  });
});
