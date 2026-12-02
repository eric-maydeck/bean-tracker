import { describe, it, expect, beforeEach } from 'vitest';
import { getSetting, getSharedDb, resetSharedDbForTests } from './sharedDb.ts';
import { createAccount, getAccount, heldBy, renameAccount } from './accounts.ts';

beforeEach(() => {
  delete process.env.ADMIN_PASSWORD_HASH;
  delete process.env.OWNER_USERNAME;
  resetSharedDbForTests();
});

describe('renameAccount', () => {
  const db = () => getSharedDb();
  const mk = (n: string) => createAccount(db(), { username: n, role: 'user' });

  it('moves the old name into held and sets the new one', () => {
    const a = mk('ren-a');
    expect(renameAccount(db(), a.id, ' Ren-B ')).toBeNull();
    expect(getAccount(db(), a.id)!.username).toBe('ren-b');
    expect(heldBy(db(), 'ren-a')).toBe(a.id);
  });

  it('hold false: no cooldown and no held row', () => {
    const a = mk('ren-a');
    expect(renameAccount(db(), a.id, 'ren-b', { hold: false })).toBeNull();
    expect(heldBy(db(), 'ren-a')).toBeNull();
    expect(renameAccount(db(), a.id, 'ren-c', { hold: false })).toBeNull(); // no 30-day wait
    expect(getAccount(db(), a.id)!.username).toBe('ren-c');
    mk('ren-x');
    expect(renameAccount(db(), a.id, 'ren-x', { hold: false })).toBe('That name is taken');
  });

  it('refuses reserved, malformed and taken names', () => {
    const a = mk('ren-a');
    mk('ren-x');
    expect(renameAccount(db(), a.id, 'coffees')).toBe('That name is reserved');
    expect(renameAccount(db(), a.id, 'no')).toMatch(/3 to 30/);
    expect(renameAccount(db(), a.id, 'ren-x')).toBe('That name is taken');
    expect(getAccount(db(), a.id)!.username).toBe('ren-a');
  });

  it('another account cannot take a held name; the holder can, releasing the hold', () => {
    const a = mk('ren-a');
    const b = mk('ren-c');
    renameAccount(db(), a.id, 'ren-b');
    expect(renameAccount(db(), b.id, 'ren-a')).toBe('That name is taken');
    expect(renameAccount(db(), a.id, 'ren-a')).toBeNull();
    expect(heldBy(db(), 'ren-a')).toBeNull();
    expect(heldBy(db(), 'ren-b')).toBe(a.id);
  });

  it('once per 30 days; taking your own held name back is always allowed', () => {
    const a = mk('ren-a');
    renameAccount(db(), a.id, 'ren-b');
    expect(renameAccount(db(), a.id, 'ren-c')).toBe('You can change your username once every 30 days');
    expect(renameAccount(db(), a.id, 'ren-a')).toBeNull();
  });

  it('the owner rename updates the owner_username setting', () => {
    const o = createAccount(db(), { username: 'ren-own', role: 'owner' });
    renameAccount(db(), o.id, 'ren-own2');
    expect(getSetting(db(), 'owner_username')).toBe('ren-own2');
  });

  it('after two renames both old names point at the account', () => {
    const a = mk('ren-a');
    renameAccount(db(), a.id, 'ren-b');
    expect(renameAccount(db(), a.id, 'ren-c')).toBe('You can change your username once every 30 days');
    db().prepare(`UPDATE held_usernames SET held_at = 0`).run();
    renameAccount(db(), a.id, 'ren-c');
    expect([heldBy(db(), 'ren-a'), heldBy(db(), 'ren-b')]).toEqual([a.id, a.id]);
  });
});
