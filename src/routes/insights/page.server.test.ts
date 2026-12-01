import { describe, it, expect, beforeEach } from 'vitest';
import { load } from './+page.server';
import { getSharedDb, resetSharedDbForTests } from '#lib/server/sharedDb.ts';
import { createAccount } from '#lib/server/accounts.ts';

beforeEach(() => {
  resetSharedDbForTests();
  createAccount(getSharedDb(), { username: 'owner1', role: 'owner' });
});

const go = (search: string) => {
  try {
    load({ url: new URL(`http://x/insights${search}`) } as never);
  } catch (e) {
    return e as { status: number; location: string };
  }
};

describe('/insights redirect', () => {
  it('keeps the query', () => expect(go('?tab=leaderboards&rank=grams')).toMatchObject({ status: 301, location: '/users/owner1/stats?tab=leaderboards&rank=grams' }));
  it('bare goes to the owner stats', () => expect(go('')).toMatchObject({ status: 301, location: '/users/owner1/stats' }));
});
