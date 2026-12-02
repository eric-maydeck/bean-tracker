import { describe, it, expect } from 'vitest';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { createAccount, findByUsername } from '#lib/server/accounts.ts';
import { getDb } from '#lib/server/db.ts';
import { startSetup, markStep, dismissSetup } from '#lib/server/setup.ts';
import { load } from './+layout.server';

const acct = () => findByUsername(getSharedDb(), 'lay') ?? createAccount(getSharedDb(), { username: 'lay', role: 'owner' });
const event = (canEdit = true) =>
  ({ params: { username: 'lay' }, locals: { canEdit, account: canEdit ? acct() : null }, url: new URL('https://beans.example/users/lay/account/time') }) as never;

describe('account layout load (the Finish setting up banner)', () => {
  it('guards like the pages', () => {
    expect(() => load(event(false))).toThrow(expect.objectContaining({ status: 303 }));
  });
  it('no banner for an account that never ran setup', () => {
    expect(load(event())).toMatchObject({ setupIncomplete: false, stillOpen: [] });
  });
  it('names the open steps, and a dismissal hides the banner', () => {
    startSetup(getDb()); markStep(getDb(), 'privacy'); markStep(getDb(), 'basics');
    expect(load(event())).toMatchObject({ setupIncomplete: true, stillOpen: ['Import from BQ', 'Add a coffee'] });
    dismissSetup(getDb());
    expect(load(event())).toMatchObject({ setupIncomplete: false });
  });
});
