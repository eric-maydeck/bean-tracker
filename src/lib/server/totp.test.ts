import { describe, it, expect, vi, beforeEach } from 'vitest';
import { base32Encode, base32Decode, totpAt, currentStep, matchStep, otpauthUri, encryptSecret, decryptSecret } from './totp.ts';

beforeEach(() => vi.stubEnv('TOTP_KEY', 'a'.repeat(64)));

describe('totp', () => {
  const secret = Buffer.from('12345678901234567890');
  it.each([[59, '287082'], [1111111109, '081804'], [1234567890, '005924']])('RFC 6238 T=%i', (t, code) => {
    expect(totpAt(secret, Math.floor(t / 30))).toBe(code);
  });

  it('matchStep accepts ±1 and rejects replay', () => {
    const now = 1_000_000_000_000;
    const step = currentStep(now);
    expect(matchStep(secret, totpAt(secret, step - 1), null, now)).toBe(step - 1);
    expect(matchStep(secret, totpAt(secret, step + 1), null, now)).toBe(step + 1);
    expect(matchStep(secret, totpAt(secret, step + 2), null, now)).toBeNull();
    const s = matchStep(secret, totpAt(secret, step), null, now);
    expect(s).toBe(step);
    expect(matchStep(secret, totpAt(secret, step), s, now)).toBeNull();
  });

  it('base32 round trip', () => {
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(base32Decode('MZXW6YTBOI').toString()).toBe('foobar');
    const r = Buffer.from(Array.from({ length: 20 }, (_, i) => i * 13));
    expect(base32Decode(base32Encode(r)).equals(r)).toBe(true);
  });

  it('otpauth uri', () => {
    expect(otpauthUri('bob', 'ABC')).toBe('otpauth://totp/Bean%20Tracker:bob?secret=ABC&issuer=Bean%20Tracker');
  });

  it('encryptSecret round trip, random, wrong key throws', () => {
    const a = encryptSecret('ABCDEFG');
    expect(a).not.toBe(encryptSecret('ABCDEFG'));
    expect(decryptSecret(a)).toBe('ABCDEFG');
    vi.stubEnv('TOTP_KEY', 'b'.repeat(64));
    expect(() => decryptSecret(a)).toThrow();
    vi.stubEnv('TOTP_KEY', '');
    expect(() => encryptSecret('x')).toThrow('TOTP_KEY is not set');
  });
});
