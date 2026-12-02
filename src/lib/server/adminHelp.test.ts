import { describe, it, expect, beforeEach } from 'vitest';
import { getSharedDb, resetSharedDbForTests } from './sharedDb.ts';
import { createAccount, getAccount } from './accounts.ts';
import { setHelpWindow, helpActive, setDisplayName, currentHelpLength } from './adminHelp.ts';

let id: number;
beforeEach(() => {
  resetSharedDbForTests();
  id = createAccount(getSharedDb(), { username: 'helper-test', role: 'user' }).id;
});
const until = () => getAccount(getSharedDb(), id)!.helpUntil;

describe('setHelpWindow', () => {
  it('24h runs a day from now', () => {
    const t = 1_000_000;
    setHelpWindow(getSharedDb(), id, '24h', t);
    expect(until()).toBe(t + 86_400_000);
    const a = getAccount(getSharedDb(), id)!;
    expect(helpActive(a, t + 1)).toBe(true);
    expect(helpActive(a, t + 86_400_001)).toBe(false);
  });
  it('1h and 7d lengths', () => {
    setHelpWindow(getSharedDb(), id, '1h', 0);
    expect(until()).toBe(3_600_000);
    setHelpWindow(getSharedDb(), id, '7d', 0);
    expect(until()).toBe(7 * 86_400_000);
  });
  it('always has no practical end', () => {
    setHelpWindow(getSharedDb(), id, 'always', 5);
    expect(until()).toBe(8_640_000_000_000_000);
    expect(helpActive(getAccount(getSharedDb(), id)!, 9_000_000_000_000)).toBe(true);
  });
  it('null clears; re-setting restarts from the new now', () => {
    setHelpWindow(getSharedDb(), id, '1h', 0);
    setHelpWindow(getSharedDb(), id, '1h', 1000);
    expect(until()).toBe(1000 + 3_600_000);
    setHelpWindow(getSharedDb(), id, null);
    expect(until()).toBeNull();
    expect(helpActive({ helpUntil: null })).toBe(false);
  });
});

describe('setDisplayName', () => {
  const name = () => getAccount(getSharedDb(), id)!.displayName;
  it('trims, empty clears, over 40 throws', () => {
    setDisplayName(getSharedDb(), id, '  Sam ');
    expect(name()).toBe('Sam');
    setDisplayName(getSharedDb(), id, '');
    expect(name()).toBeNull();
    expect(() => setDisplayName(getSharedDb(), id, 'x'.repeat(41))).toThrow();
    setDisplayName(getSharedDb(), id, 'x'.repeat(40));
    expect(name()).toHaveLength(40);
  });
});

describe('currentHelpLength', () => {
  it('picks the smallest length covering the time left', () => {
    expect(currentHelpLength(50 * 60_000, 0)).toBe('1h');
    expect(currentHelpLength(20 * 3_600_000, 0)).toBe('24h');
    expect(currentHelpLength(5 * 86_400_000, 0)).toBe('7d');
    expect(currentHelpLength(8_640_000_000_000_000, 0)).toBe('always');
  });
});
