import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getSharedDb, resetSharedDbForTests } from './sharedDb.ts';
import { createAccount, getAccount, updateAccount, type Account, type Role } from './accounts.ts';
import { base32Encode, totpAt, currentStep } from './totp.ts';
import {
  needsCode, mustSetUpTotp, verifyCode, enableTotp, disableTotp, canTurnOffTotp, trustDevice, isTrusted,
  clearTrustedDevices, adminTurnOffMfa
} from './mfa.ts';

beforeEach(() => {
  vi.stubEnv('TOTP_KEY', 'a'.repeat(64));
  resetSharedDbForTests();
});

const raw = Buffer.from('12345678901234567890');
const b32 = base32Encode(raw);
const mk = (username: string, role: Role = 'user') => createAccount(getSharedDb(), { username, role });
const fake = (role: Role, o: Partial<Account> = {}) => ({ role, totpSecret: null, passwordHash: 'h', ...o }) as Account;

function enabled() {
  const db = getSharedDb();
  const a = mk('bob');
  const codes = enableTotp(db, a.id, b32, totpAt(raw, currentStep()))!;
  return { db, a: getAccount(db, a.id)!, codes };
}

describe('mfa', () => {
  it('enableTotp rejects a wrong code, stores encrypted, returns 10 formatted codes', () => {
    expect(enableTotp(getSharedDb(), mk('zed').id, b32, '000000')).toBeNull();
    const { a: acc, codes } = enabled();
    expect(acc.totpSecret).not.toContain(b32);
    expect(needsCode(acc)).toBe(true);
    expect(codes).toHaveLength(10);
    expect(codes[0]).toMatch(/^[a-z2-7]{4}-[a-z2-7]{4}-[a-z2-7]{4}$/);
  });

  it('enableTotp is all or nothing', () => {
    const db = getSharedDb();
    const a = mk('rollback');
    db.exec(`DROP TABLE trusted_devices`); // the last step fails
    expect(() => enableTotp(db, a.id, b32, totpAt(raw, currentStep()))).toThrow();
    expect(getAccount(db, a.id)!.totpSecret).toBeNull();
    expect(db.prepare(`SELECT COUNT(*) AS n FROM recovery_codes WHERE account_id = ?`).get(a.id)).toEqual({ n: 0 });
  });

  it('a replayed code fails even with a stale account row (atomic step)', () => {
    const { db, a } = enabled();
    const next = totpAt(raw, currentStep() + 1);
    expect(verifyCode(db, a, next)).toBe(true);
    expect(verifyCode(db, a, next)).toBe(false);
    expect(verifyCode(db, a, totpAt(raw, currentStep() - 1))).toBe(false);
  });

  it('totp code verifies once per step', () => {
    const { db, a } = enabled();
    const next = totpAt(raw, currentStep() + 1);
    expect(verifyCode(db, a, next)).toBe(true);
    expect(verifyCode(db, getAccount(db, a.id)!, next)).toBe(false);
  });

  it('recovery code works once', () => {
    const { db, a, codes } = enabled();
    expect(verifyCode(db, a, codes[0].toUpperCase().replaceAll('-', ' '))).toBe(true);
    expect(verifyCode(db, a, codes[0])).toBe(false);
    expect(verifyCode(db, a, codes[1])).toBe(true);
    expect(verifyCode(db, a, 'zzzz-zzzz-zzzz')).toBe(false);
  });

  it('enableTotp clears trusted devices; disableTotp clears everything', () => {
    const { db, a } = enabled();
    const t = trustDevice(db, a.id);
    expect(isTrusted(db, a.id, t)).toBe(true);
    enableTotp(db, a.id, b32, totpAt(raw, currentStep() + 1));
    expect(isTrusted(db, a.id, t)).toBe(false);
    const t2 = trustDevice(db, a.id);
    disableTotp(db, a.id);
    expect(getAccount(db, a.id)!.totpSecret).toBeNull();
    expect(isTrusted(db, a.id, t2)).toBe(false);
    expect(db.prepare('SELECT COUNT(*) n FROM recovery_codes').get()).toEqual({ n: 0 });
  });

  it('isTrusted false for another account, no token and after expiry', () => {
    const db = getSharedDb();
    const a = mk('a1'), b = mk('b1');
    const t = trustDevice(db, a.id);
    expect(isTrusted(db, a.id, t)).toBe(true);
    expect(isTrusted(db, b.id, t)).toBe(false);
    expect(isTrusted(db, a.id, undefined)).toBe(false);
    db.prepare('UPDATE trusted_devices SET expires_at = ?').run(Date.now() - 1);
    expect(isTrusted(db, a.id, t)).toBe(false);
    clearTrustedDevices(db, a.id);
  });

  it.each([
    ['owner', 'password', true], ['owner', 'discord', false], ['owner', 'reset', true], ['owner', 'invite', true],
    ['admin', 'password', true], ['admin', 'discord', false], ['admin', 'reset', true],
    ['user', 'password', false], ['user', 'discord', false], ['user', 'reset', false]
  ] as const)('mustSetUpTotp %s via %s = %s', (role, method, want) => {
    expect(mustSetUpTotp(fake(role), method)).toBe(want);
    expect(mustSetUpTotp(fake(role, { totpSecret: 'x' }), method)).toBe(false);
  });

  it.each([
    ['user', 'h', true], ['user', null, true], ['admin', 'h', false], ['admin', null, true], ['owner', 'h', false], ['owner', null, true]
  ] as const)('canTurnOffTotp %s password=%s = %s', (role, hash, want) => {
    expect(canTurnOffTotp(fake(role, { passwordHash: hash }))).toBe(want);
  });

  it('adminTurnOffMfa role table', () => {
    const db = getSharedDb();
    const owner = mk('own', 'owner'), admin = mk('adm', 'admin'), admin2 = mk('adm2', 'admin'), user = mk('usr');
    for (const x of [owner, admin2, user]) updateAccount(db, x.id, { totpSecret: 'x' });
    const g = (id: number) => getAccount(db, id)!;
    expect(adminTurnOffMfa(db, admin, g(admin2.id))).toBe('forbidden');
    expect(adminTurnOffMfa(db, admin, g(owner.id))).toBe('forbidden');
    expect(adminTurnOffMfa(db, admin, g(user.id))).toBe('ok');
    expect(g(user.id).totpSecret).toBeNull();
    expect(adminTurnOffMfa(db, owner, g(admin2.id))).toBe('ok');
    expect(g(admin2.id).totpSecret).toBeNull();
  });
});

describe('PREVIEW_SKIP_MFA', () => {
  it('skips the code and the forced setup for the named account only', () => {
    vi.stubEnv('PREVIEW_SKIP_MFA', 'tester');
    const tester = fake('owner', { username: 'tester', totpSecret: 'x' });
    const other = fake('owner', { username: 'other', totpSecret: 'x' });
    expect(needsCode(tester)).toBe(false);
    expect(mustSetUpTotp({ ...tester, totpSecret: null }, 'password')).toBe(false);
    expect(needsCode(other)).toBe(true);
    expect(mustSetUpTotp({ ...other, totpSecret: null }, 'password')).toBe(true);
  });
  it('is off when unset', () => {
    vi.stubEnv('PREVIEW_SKIP_MFA', '');
    expect(needsCode(fake('owner', { username: 'tester', totpSecret: 'x' }))).toBe(true);
  });
});
