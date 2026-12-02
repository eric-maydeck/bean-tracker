import { describe, it, expect, beforeEach } from 'vitest';
import { load } from './+page.server';
import { getSharedDb, resetSharedDbForTests, setSetting } from '#lib/server/sharedDb.ts';
import { createAccount } from '#lib/server/accounts.ts';

beforeEach(() => {
  resetSharedDbForTests();
  createAccount(getSharedDb(), { username: 'owner1', role: 'owner' });
});

const call = (search: string, account?: { username: string }) =>
  load({ url: new URL(`http://x/${search}`), locals: { account } } as never) as { signupMode: string; discordError: string | null; discordEnabled: boolean };

describe('/ home', () => {
  it('sends a signed-in account to its own coffees, query kept', () => {
    expect.assertions(1);
    try {
      call('?x=1', { username: 'alice' });
    } catch (e) {
      expect(e).toMatchObject({ status: 303, location: '/users/alice/coffees?x=1' });
    }
  });

  it('signed out: signup mode, invite by default', () => {
    expect(call('').signupMode).toBe('invite');
    setSetting(getSharedDb(), 'signup_mode', 'open');
    expect(call('').signupMode).toBe('open');
  });

  it('maps ?discord=none to the invite-only wording', () => {
    expect(call('?discord=none').discordError).toMatch(/invite-only/);
    expect(call('').discordError).toBeNull();
  });
});
