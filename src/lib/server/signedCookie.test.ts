import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { signValue, readSigned } from './signedCookie';

beforeEach(() => { vi.stubEnv('SESSION_SECRET', 'test-secret'); vi.useFakeTimers(); });
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe('signValue / readSigned', () => {
  it('round-trips a payload', () => {
    expect(readSigned<{ a: number }>(signValue({ a: 1 }, 60_000))).toEqual({ a: 1 });
  });
  it('rejects a tampered payload or signature', () => {
    const [body, sig] = signValue({ a: 1 }, 60_000).split('.');
    const forged = Buffer.from('{"p":{"a":2},"e":9999999999999}').toString('base64url');
    expect(readSigned(`${forged}.${sig}`)).toBeNull();
    expect(readSigned(`${body}.${'0'.repeat(64)}`)).toBeNull();
  });
  it('rejects an expired value and a different secret', () => {
    const v = signValue({ a: 1 }, 1000);
    vi.advanceTimersByTime(1001);
    expect(readSigned(v)).toBeNull();
    const w = signValue({ a: 1 }, 60_000);
    vi.stubEnv('SESSION_SECRET', 'other');
    expect(readSigned(w)).toBeNull();
  });
  it('rejects garbage and undefined', () => {
    expect(readSigned('nope')).toBeNull();
    expect(readSigned(undefined)).toBeNull();
  });
});
