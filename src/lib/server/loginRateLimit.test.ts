import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { hashPassword, verifyPassword } from './auth';
import { isLockedOut, recordFailedAttempt, attemptLogin, guardedCheck, resolveClientIp, _resetForTests } from './loginRateLimit';

const pw = (guess: string, hash: string | undefined) => async () => !!hash && verifyPassword(guess, hash);
const no = async () => false;
const yes = async () => true;

beforeEach(() => {
  _resetForTests();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('isLockedOut / recordFailedAttempt', () => {
  it('is not locked out with no prior attempts', () => {
    expect(isLockedOut('k')).toBe(false);
  });

  it('locks after the given number of failures, not before', () => {
    for (let i = 0; i < 4; i++) recordFailedAttempt('k');
    expect(isLockedOut('k')).toBe(false);
    recordFailedAttempt('k');
    expect(isLockedOut('k')).toBe(true);
    for (let i = 0; i < 19; i++) recordFailedAttempt('ip', 20);
    expect(isLockedOut('ip')).toBe(false);
    recordFailedAttempt('ip', 20);
    expect(isLockedOut('ip')).toBe(true);
  });

  it('tracks keys independently', () => {
    for (let i = 0; i < 5; i++) recordFailedAttempt('a');
    expect(isLockedOut('b')).toBe(false);
  });

  it('lifts the lockout once the 15-minute backoff window elapses', () => {
    for (let i = 0; i < 5; i++) recordFailedAttempt('k');
    vi.advanceTimersByTime(15 * 60 * 1000 + 1);
    expect(isLockedOut('k')).toBe(false);
  });

  it('restarts the failure count once the failure window elapses without reaching lockout', () => {
    for (let i = 0; i < 3; i++) recordFailedAttempt('k');
    vi.advanceTimersByTime(15 * 60 * 1000 + 1);
    for (let i = 0; i < 4; i++) recordFailedAttempt('k'); // count restarted: 4, not 7
    expect(isLockedOut('k')).toBe(false);
    recordFailedAttempt('k');
    expect(isLockedOut('k')).toBe(true);
  });

  it('does not immediately re-lock on one failure after an expired lockout, without a prior isLockedOut check', () => {
    for (let i = 0; i < 5; i++) recordFailedAttempt('k');
    vi.advanceTimersByTime(15 * 60 * 1000 + 1);
    recordFailedAttempt('k');
    expect(isLockedOut('k')).toBe(false);
  });
});

describe('attemptLogin', () => {
  const hash = hashPassword('correct-password');
  const login = (ip: string, user: string, guess: string) => attemptLogin('password', ip, user, pw(guess, hash));

  it('succeeds with the right password, "bad" with a wrong one or a missing hash', async () => {
    expect(await login('9.9.9.9', 'sam', 'correct-password')).toEqual({ ok: true });
    expect(await login('9.9.9.9', 'sam', 'wrong')).toEqual({ ok: false, reason: 'bad' });
    expect(await attemptLogin('password', '9.9.9.9', 'sam', pw('x', undefined))).toEqual({ ok: false, reason: 'bad' });
  });

  it('5 failures lock that account (any IP, any case) but not other accounts', async () => {
    for (let i = 0; i < 5; i++) await login(`10.0.0.${i}`, 'sam', 'wrong');
    expect(await login('1.1.1.1', 'Sam', 'correct-password')).toEqual({ ok: false, reason: 'locked' });
    expect(await login('10.0.0.1', 'alex', 'correct-password')).toEqual({ ok: true });
  });

  it('a success clears that account\'s failures', async () => {
    for (let i = 0; i < 4; i++) await login('9.9.9.9', 'sam', 'wrong');
    expect(await login('9.9.9.9', 'sam', 'correct-password')).toEqual({ ok: true });
    for (let i = 0; i < 4; i++) await login('9.9.9.9', 'sam', 'wrong');
    expect(await login('9.9.9.9', 'sam', 'correct-password')).toEqual({ ok: true });
  });

  it('20 failures from one IP across accounts lock that IP for every account', async () => {
    for (let i = 0; i < 20; i++) await login('6.6.6.6', `user${i}`, 'wrong');
    expect(await login('6.6.6.6', 'sam', 'correct-password')).toEqual({ ok: false, reason: 'locked' });
    expect(await login('7.7.7.7', 'sam', 'correct-password')).toEqual({ ok: true });
  });

  it('alternating with successful sign-ins to your own account still trips the IP limit', async () => {
    for (let i = 0; i < 20; i++) {
      await login('6.6.6.6', `victim${i % 4}`, 'wrong');
      if (i < 19) expect(await login('6.6.6.6', 'me', 'correct-password')).toEqual({ ok: true });
    }
    expect(await login('6.6.6.6', 'me', 'correct-password')).toEqual({ ok: false, reason: 'locked' });
  });

  it('password and code scopes do not lock each other', async () => {
    for (let i = 0; i < 20; i++) await attemptLogin('code', '6.6.6.6', `${i}`, no);
    expect(await attemptLogin('code', '6.6.6.6', '99', yes)).toEqual({ ok: false, reason: 'locked' });
    expect(await login('6.6.6.6', 'sam', 'correct-password')).toEqual({ ok: true });
    expect(await guardedCheck('upload', '6.6.6.6', null, yes)).toEqual({ ok: true });
  });
});

describe('concurrent attempts', () => {
  it('20 parallel wrong attempts at one account: at most 4 reach scrypt, the rest are locked', async () => {
    let running = 0, peak = 0, calls = 0;
    const slow = async () => {
      calls++;
      peak = Math.max(peak, ++running);
      await new Promise((r) => setTimeout(r, 10));
      running--;
      return false;
    };
    const p = Array.from({ length: 20 }, () => guardedCheck('password', '7.7.7.7', 'sam', slow));
    await vi.advanceTimersByTimeAsync(50);
    const results = await Promise.all(p);
    expect(peak).toBeLessThanOrEqual(4);
    expect(calls).toBeLessThanOrEqual(4);
    expect(results.filter((r) => !r.ok && r.reason === 'locked').length).toBe(20 - calls);
  });

  it('a flood from many IPs queues instead of refusing: every check runs, at most 4 at once', async () => {
    let running = 0, peak = 0;
    const slow = (ok: boolean) => async () => {
      peak = Math.max(peak, ++running);
      await new Promise((r) => setTimeout(r, 10));
      running--;
      return ok;
    };
    const flood = Array.from({ length: 12 }, (_, i) => guardedCheck('password', `10.1.0.${i}`, `user${i}`, slow(false)));
    const mine = guardedCheck('password', '2.2.2.2', 'me', slow(true));
    await vi.advanceTimersByTimeAsync(100);
    expect((await Promise.all(flood)).every((r) => !r.ok && r.reason === 'invalid')).toBe(true);
    expect(await mine).toEqual({ ok: true });
    expect(peak).toBe(4);
  });

  it('an upload burst does not use up the same IP\'s sign-in queue slots', async () => {
    const slow = async () => {
      await new Promise((r) => setTimeout(r, 50));
      return true;
    };
    const uploads = Array.from({ length: 4 }, () => guardedCheck('upload', '4.4.4.4', null, slow));
    expect(await guardedCheck('upload', '4.4.4.4', null, yes)).toEqual({ ok: false, reason: 'locked' });
    const signIn = attemptLogin('password', '4.4.4.4', 'me', yes); // queues behind them, not refused
    await vi.advanceTimersByTimeAsync(100);
    expect(await signIn).toEqual({ ok: true });
    await Promise.all(uploads);
  });

  it('a check queued longer than 10s gives up as locked and is not counted as a failure', async () => {
    const hog = async () => {
      await new Promise((r) => setTimeout(r, 30_000));
      return false;
    };
    const hogs = Array.from({ length: 4 }, (_, i) => guardedCheck('password', `10.2.0.${i}`, `h${i}`, hog));
    let ran = false;
    const queued = guardedCheck('password', '3.3.3.3', 'me', async () => (ran = true));
    await vi.advanceTimersByTimeAsync(10_001);
    expect(await queued).toEqual({ ok: false, reason: 'locked' });
    expect(ran).toBe(false);
    await vi.advanceTimersByTimeAsync(30_000);
    await Promise.all(hogs);
    for (let i = 0; i < 4; i++) await guardedCheck('password', '3.3.3.3', 'me', no);
    expect(isLockedOut('password:account:me')).toBe(false); // 4, not 5: the timed-out one was rolled back
  });

  it('a success on the 20th IP attempt rolls the reservation (and its lock) back', async () => {
    for (let i = 0; i < 19; i++) await guardedCheck('upload', '8.8.8.8', null, no);
    expect(await guardedCheck('upload', '8.8.8.8', null, yes)).toEqual({ ok: true });
    expect(isLockedOut('upload:ip:8.8.8.8')).toBe(false);
  });
});

describe('resolveClientIp', () => {
  const getClientAddress = () => '10.0.0.1';

  it('uses the cf-connecting-ip header when present', () => {
    const request = new Request('http://localhost/login', { headers: { 'cf-connecting-ip': '1.2.3.4' } });
    expect(resolveClientIp(request, getClientAddress)).toBe('1.2.3.4');
  });

  it('falls back to getClientAddress() when the header is absent, empty or whitespace-only', () => {
    expect(resolveClientIp(new Request('http://localhost/login'), getClientAddress)).toBe('10.0.0.1');
    for (const v of ['', '   ']) {
      expect(resolveClientIp(new Request('http://localhost/login', { headers: { 'cf-connecting-ip': v } }), getClientAddress)).toBe('10.0.0.1');
    }
  });
});
