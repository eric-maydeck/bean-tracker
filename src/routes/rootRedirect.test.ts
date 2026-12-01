import { describe, it, expect, beforeEach } from 'vitest';
import { load } from './+page.server';
import { getSharedDb, resetSharedDbForTests } from '#lib/server/sharedDb.ts';
import { createAccount } from '#lib/server/accounts.ts';

beforeEach(() => {
  resetSharedDbForTests();
  createAccount(getSharedDb(), { username: 'owner1', role: 'owner' });
});

describe('/ redirect', () => {
  it('goes to the owner coffees, query kept', () => {
    expect.assertions(1);
    try {
      load({ url: new URL('http://x/?q=a') } as never);
    } catch (e) {
      expect(e).toMatchObject({ status: 301, location: '/users/owner1/coffees?q=a' });
    }
  });
});
