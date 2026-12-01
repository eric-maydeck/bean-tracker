import { describe, it, expect, beforeEach } from 'vitest';
import { getSharedDb, resetSharedDbForTests, bootstrapOwner, checkBootConfig, signupMode, getSetting, setSetting } from './sharedDb.ts';

beforeEach(() => {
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

  it('checkBootConfig refuses a bad TOTP_KEY and a missing owner config', () => {
    const db = getSharedDb();
    const key = 'a'.repeat(64);
    expect(() => checkBootConfig(db, { TOTP_KEY: 'short', OWNER_USERNAME: 'o', ADMIN_PASSWORD_HASH: 'h' })).toThrow(/TOTP_KEY/);
    expect(() => checkBootConfig(db, { OWNER_USERNAME: 'o', ADMIN_PASSWORD_HASH: 'h' })).toThrow(/TOTP_KEY/);
    expect(() => checkBootConfig(db, { TOTP_KEY: key, OWNER_USERNAME: 'o' })).toThrow(/ADMIN_PASSWORD_HASH/);
    expect(() => checkBootConfig(db, { TOTP_KEY: key, ADMIN_PASSWORD_HASH: 'h' })).toThrow(/OWNER_USERNAME/);
    expect(() => checkBootConfig(db, { TOTP_KEY: key.toUpperCase(), OWNER_USERNAME: 'o', ADMIN_PASSWORD_HASH: 'h' })).not.toThrow();
    bootstrapOwner(db, { OWNER_USERNAME: 'o', ADMIN_PASSWORD_HASH: 'h' });
    expect(() => checkBootConfig(db, { TOTP_KEY: key })).not.toThrow(); // an owner row exists: the env pair is not needed
  });

  it('checkBootConfig refuses a stale DB_PATH', () => {
    expect(() => checkBootConfig(getSharedDb(), { TOTP_KEY: 'a'.repeat(64), DB_PATH: '/x/bean-tracker.db' })).toThrow(/DB_PATH is no longer used: set DATA_DIR/);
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
