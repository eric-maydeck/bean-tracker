import { beforeEach, describe, expect, it } from 'vitest';
import { createAccount } from '#lib/server/accounts.ts';
import { getSharedDb, resetSharedDbForTests } from '#lib/server/sharedDb.ts';
import { actions } from './+page.server';
import { load as layoutLoad } from './+layout.server';

const role = (r: 'owner' | 'admin' | 'user' | null, id = 1) => (r ? { id, username: `${r}${id}`, displayName: null, role: r } : null);
const gate = (r: Parameters<typeof role>[0]) => () => (layoutLoad as (e: unknown) => unknown)({ locals: { account: role(r) } });

describe('/admin layout gate', () => {
  it('404s signed out and for a user, passes an admin and the owner', () => {
    expect(gate(null)).toThrow(expect.objectContaining({ status: 404 }));
    expect(gate('user')).toThrow(expect.objectContaining({ status: 404 }));
    expect(gate('admin')).not.toThrow();
    expect(gate('owner')).not.toThrow();
  });
});

describe('/admin actions need admin too (form actions skip the layout load)', () => {
  beforeEach(resetSharedDbForTests);
  it.each(Object.keys(actions))('%s 404s for a user and when signed out', async (name) => {
    const ev = (r: Parameters<typeof role>[0]) =>
      ({ locals: { account: role(r) }, request: new Request('http://x/admin', { method: 'POST', body: new FormData() }), url: new URL('http://x/admin') }) as never;
    await expect((actions as Record<string, (e: never) => unknown>)[name](ev(null))).rejects.toMatchObject({ status: 404 });
    await expect((actions as Record<string, (e: never) => unknown>)[name](ev('user'))).rejects.toMatchObject({ status: 404 });
    createAccount(getSharedDb(), { username: 'x', role: 'owner' });
  });
});
