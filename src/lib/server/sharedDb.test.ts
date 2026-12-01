import { describe, it, expect, beforeEach } from 'vitest';
import { getSharedDb, resetSharedDbForTests, bootstrapOwner, signupMode, getSetting, setSetting } from './sharedDb.ts';

beforeEach(() => {
  process.env.DB_PATH = ':memory:';
  delete process.env.ADMIN_PASSWORD_HASH;
  delete process.env.OWNER_USERNAME;
  resetSharedDbForTests();
});

describe('sharedDb', () => {
  it('bootstraps the owner once from ADMIN_PASSWORD_HASH and OWNER_USERNAME', () => {
    const db = getSharedDb();
    bootstrapOwner(db, { ADMIN_PASSWORD_HASH: 'h1', OWNER_USERNAME: 'fuhnoo' });
    bootstrapOwner(db, { ADMIN_PASSWORD_HASH: 'h2', OWNER_USERNAME: 'other' });
    const rows = db.prepare(`SELECT username, role, password_hash FROM accounts`).all();
    expect(rows.map((r) => ({ ...r }))).toEqual([{ username: 'fuhnoo', role: 'owner', password_hash: 'h1' }]);
    expect(getSetting(db, 'owner_username')).toBe('fuhnoo');
  });

  it('no owner without both env vars', () => {
    const db = getSharedDb();
    bootstrapOwner(db, { ADMIN_PASSWORD_HASH: 'h' });
    bootstrapOwner(db, { OWNER_USERNAME: 'fuhnoo' });
    expect(db.prepare(`SELECT COUNT(*) AS n FROM accounts`).get()).toMatchObject({ n: 0 });
  });

  it('getSharedDb bootstraps from process.env', () => {
    process.env.ADMIN_PASSWORD_HASH = 'h';
    process.env.OWNER_USERNAME = 'fuhnoo';
    expect(getSetting(getSharedDb(), 'owner_username')).toBe('fuhnoo');
  });

  it('signupMode defaults to invite', () => {
    const db = getSharedDb();
    expect(signupMode(db)).toBe('invite');
    setSetting(db, 'signup_mode', 'open');
    expect(signupMode(db)).toBe('open');
  });
});
