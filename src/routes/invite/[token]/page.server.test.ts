import { describe, it, expect, beforeEach, afterEach } from 'vitest';

process.env.DB_PATH = ':memory:';

import { getSharedDb, resetSharedDbForTests } from '#lib/server/sharedDb.ts';
import { createAccount } from '#lib/server/accounts.ts';
import { createLink } from '#lib/server/links.ts';
import { load } from './+page.server';

const jar = new Map<string, string>();
const cookies = { delete: (k: string) => void jar.delete(k) };
const run = (token: string) => (load as (e: unknown) => { live: boolean; discord: boolean })({ params: { token }, cookies });

beforeEach(() => resetSharedDbForTests());
afterEach(() => { delete process.env.DISCORD_CLIENT_ID; delete process.env.DISCORD_CLIENT_SECRET; });

describe('invite page load', () => {
  it('a bad token is not live', () => expect(run('nope').live).toBe(false));
  it('a live invite is live, and Discord shows only when configured', () => {
    const t = createLink(getSharedDb(), { kind: 'invite', role: 'user', createdBy: null });
    expect(run(t)).toEqual({ live: true, discord: false });
    process.env.DISCORD_CLIENT_ID = 'x';
    process.env.DISCORD_CLIENT_SECRET = 'y';
    expect(run(t).discord).toBe(true);
  });
  it('drops a stale bt_signup cookie', () => {
    jar.set('bt_signup', 'x');
    run('nope');
    expect(jar.has('bt_signup')).toBe(false);
  });
  it('a reset token is not a live invite', () => {
    const a = createAccount(getSharedDb(), { username: 'eric', role: 'user' });
    const t = createLink(getSharedDb(), { kind: 'reset', accountId: a.id, createdBy: null });
    expect(run(t).live).toBe(false);
  });
});
