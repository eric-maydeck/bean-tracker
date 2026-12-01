import { describe, it, expect } from 'vitest';
import { alertHref, at, inAccount } from './paths';

describe('at', () => {
  it('joins home and path', () => expect(at('/users/a', '/stats')).toBe('/users/a/stats'));
  it('keeps the query', () => expect(at('/users/a', '/stats?x=1')).toBe('/users/a/stats?x=1'));
  it('root is home', () => expect(at('/users/a', '/')).toBe('/users/a'));
});

describe('alertHref', () => {
  it('prefixes account-relative paths', () => expect(alertHref('/users/a', '/recaps/2025')).toBe('/users/a/recaps/2025'));
  it('leaves absolute urls alone', () => {
    expect(alertHref('/users/a', 'https://x.test/y')).toBe('https://x.test/y');
    expect(alertHref('/users/a', '//x.test/y')).toBe('//x.test/y');
  });
});

describe('inAccount', () => {
  it('strips the account prefix', () => {
    expect(inAccount('/users/a/stats')).toBe('/stats');
    expect(inAccount('/users/a')).toBe('/');
    expect(inAccount('/help')).toBe('/help');
  });
});
