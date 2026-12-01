import { describe, it, expect, beforeEach } from 'vitest';
import { getSharedDb, resetSharedDbForTests } from './sharedDb.ts';
import { usernameProblem, suggestUsername, createAccount, findByUsername, findByDiscordId, getAccount, updateAccount, newToken, hashToken, ownerUsername } from './accounts.ts';

const LEN = '3 to 30 characters: lowercase letters, numbers, - and _';

beforeEach(() => {
  delete process.env.ADMIN_PASSWORD_HASH;
  delete process.env.OWNER_USERNAME;
  resetSharedDbForTests();
});

describe('usernameProblem', () => {
  it.each([
    ['ab', LEN],
    ['a'.repeat(31), LEN],
    ['Bob', LEN],
    ['coffees', 'That name is reserved'],
    ['owner', 'That name is reserved'],
    ['bob_1-x', null]
  ])('%s', (name, msg) => {
    expect(usernameProblem(name)).toBe(msg);
  });

  it('taken, case-insensitive lookup', () => {
    const db = getSharedDb();
    createAccount(db, { username: 'bob', role: 'user' });
    expect(usernameProblem('bob')).toBe('That name is taken');
    expect(findByUsername(db, 'BOB')?.username).toBe('bob');
  });
});

describe('suggestUsername', () => {
  it('strips to allowed characters', () => expect(suggestUsername('Eric M.!')).toBe('ericm'));
  it('falls back when nothing is left', () => {
    const s = suggestUsername('ü');
    expect(s.length).toBeGreaterThanOrEqual(3);
    expect(s.startsWith('user')).toBe(true);
  });
});

describe('ownerUsername', () => {
  it('returns the role-owner username', () => {
    const db = getSharedDb();
    createAccount(db, { username: 'amy', role: 'user' });
    createAccount(db, { username: 'owner1', role: 'owner' });
    expect(ownerUsername(db)).toBe('owner1');
  });
  it('throws with no owner', () => expect(() => ownerUsername(getSharedDb())).toThrow());
});

describe('accounts', () => {
  it('discord_id is unique', () => {
    const db = getSharedDb();
    const a = createAccount(db, { username: 'amy', role: 'user', discordId: '42' });
    expect(findByDiscordId(db, '42')?.id).toBe(a.id);
    expect(() => createAccount(db, { username: 'bea', role: 'user', discordId: '42' })).toThrow();
  });

  it('lookups return null on a miss', () => {
    const db = getSharedDb();
    expect(findByUsername(db, 'nobody')).toBeNull();
    expect(getAccount(db, 999)).toBeNull();
    expect(findByDiscordId(db, 'none')).toBeNull();
  });

  it('updateAccount patches fields', () => {
    const db = getSharedDb();
    const a = createAccount(db, { username: 'amy', role: 'user' });
    updateAccount(db, a.id, { displayName: 'Amy', status: 'disabled', totpLastStep: 5 });
    expect(getAccount(db, a.id)).toMatchObject({ displayName: 'Amy', status: 'disabled', totpLastStep: 5, role: 'user' });
  });

  it('newToken hashes consistently', () => {
    const t = newToken();
    expect(hashToken(t.token)).toBe(t.hash);
    expect(t.token).not.toBe(newToken().token);
  });
});
