import { describe, expect, it } from 'vitest';
import { ADMIN_TABS, parseAdminBefore, parseAdminTab } from './adminTab.ts';

const q = (s: string) => new URLSearchParams(s);
describe('parseAdminTab', () => {
  it('defaults to accounts when missing or unknown', () => {
    expect(parseAdminTab(q(''))).toBe('accounts');
    expect(parseAdminTab(q('tab=nope'))).toBe('accounts');
  });
  it.each(ADMIN_TABS)('reads %s, case-insensitively', (t) => {
    expect(parseAdminTab(q(`tab=${t}`))).toBe(t);
    expect(parseAdminTab(q(`tab=${t.toUpperCase()}`))).toBe(t);
  });
});
describe('parseAdminBefore', () => {
  it('reads a positive integer only', () => {
    expect(parseAdminBefore(q('before=12'))).toBe(12);
    for (const bad of ['', 'before=x', 'before=0', 'before=-3', 'before=1.5']) expect(parseAdminBefore(q(bad))).toBeUndefined();
  });
});
