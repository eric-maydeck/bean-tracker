import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createDb } from '#lib/server/db.ts';
import { getSharedDb, resetSharedDbForTests } from '#lib/server/sharedDb.ts';
import { createAccount, hashToken } from '#lib/server/accounts.ts';
import { _resetForTests } from '#lib/server/loginRateLimit.ts';

const h = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('#lib/server/db.ts', async (orig) => ({ ...(await orig<object>()), getDb: () => h.db }));
const { POST } = await import('./+server');

const basic = (pw: string) => 'Basic ' + Buffer.from(`eric:${pw}`).toString('base64');
// The csrf exemption for this path relies on these refusals happening before the body is read.
const call = (authorization?: string) => {
  const request = new Request('http://localhost/api/shots/upload', {
    method: 'POST',
    headers: authorization ? { authorization } : {},
    body: 'not multipart'
  });
  const formData = vi.spyOn(request, 'formData');
  return Promise.resolve(POST({ request, getClientAddress: () => '1.2.3.4' } as Parameters<typeof POST>[0])).then((res) => ({
    res,
    read: formData.mock.calls.length > 0 || request.bodyUsed
  }));
};

describe('POST /api/shots/upload', () => {
  beforeEach(() => {
    process.env.DB_PATH = ':memory:';
    resetSharedDbForTests();
    const acct = createAccount(getSharedDb(), { username: 'eric', role: 'owner' });
    getSharedDb().prepare(`UPDATE accounts SET upload_key_hash = ? WHERE id = ?`).run(hashToken('upload-key'), acct.id);
    h.db = createDb(':memory:');
    _resetForTests();
  });

  it('401s with no header, a wrong key, or an owner with no key set, without reading the body', async () => {
    for (const auth of [undefined, basic('nope')]) {
      const { res, read } = await call(auth);
      expect(res.status).toBe(401);
      expect(read).toBe(false);
    }
    getSharedDb().prepare(`UPDATE accounts SET upload_key_hash = NULL`).run();
    const { res, read } = await call(basic('upload-key'));
    expect(res.status).toBe(401);
    expect(read).toBe(false);
  });
});
