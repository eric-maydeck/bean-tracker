import { describe, it, expect, beforeEach } from 'vitest';
import { getSharedDb, resetSharedDbForTests } from './sharedDb.ts';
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

  it('after two renames both old names point at the account', () => {
    const a = mk('ren-a');
    renameAccount(db(), a.id, 'ren-b');
    renameAccount(db(), a.id, 'ren-c');
    expect([heldBy(db(), 'ren-a'), heldBy(db(), 'ren-b')]).toEqual([a.id, a.id]);
  });
});
