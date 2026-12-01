import { describe, it, expect, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

process.env.TOTP_KEY = 'ab'.repeat(32);
const calls: string[] = [];
let accountFileAtMigrate: boolean | null = null;
let migrate: () => 'migrated' | 'none' = () => 'none';
vi.mock('#lib/server/imageFills.ts', async () => {
  const { currentAccountId } = await import('#lib/server/db.ts');
  return { queueFillMissing: vi.fn(() => void calls.push(`fill:${currentAccountId()}`)) };
});
vi.mock('#lib/server/pourReadings.ts', () => ({ queueReadings: vi.fn(async () => {}) }));
vi.mock('#lib/server/migratePerAccount.ts', async () => {
  const { accountDir, ownerId } = await import('#lib/server/db.ts');
  return {
    migrateToPerAccount: vi.fn(() => {
      accountFileAtMigrate = existsSync(join(accountDir(ownerId()), 'account.db'));
      return migrate();
    })
  };
});

import { init } from './hooks.server';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { createAccount } from '#lib/server/accounts.ts';

const run = () => (init as () => void)();

describe('init', () => {
  it('migrates before any account file is opened, then runs boot jobs for active accounts only', () => {
    const shared = getSharedDb();
    const owner = createAccount(shared, { username: 'o', role: 'owner' });
    const a = createAccount(shared, { username: 'a', role: 'user' });
    const d = createAccount(shared, { username: 'd', role: 'user' });
    shared.prepare(`UPDATE accounts SET status = 'disabled' WHERE id = ?`).run(d.id);
    run();
    expect(accountFileAtMigrate).toBe(false);
    expect(calls).toEqual([`fill:${owner.id}`, `fill:${a.id}`]);
  });

  it('a throwing migration makes init throw before any boot job', () => {
    calls.length = 0;
    migrate = () => { throw new Error('legacy markers missing'); };
    expect(run).toThrow('legacy markers missing');
    expect(calls).toEqual([]);
  });
});
