import { describe, it, expect } from 'vitest';
import { basicUsername, legacyTarget, parseAccountPath, sectionOf } from './accountRoute';

describe('accountRoute', () => {
  it('parseAccountPath', () => {
    expect(parseAccountPath('/users/tester/stats')).toEqual({ username: 'tester', rest: '/stats' });
    expect(parseAccountPath('/users/tester')).toEqual({ username: 'tester', rest: '/' });
    expect(parseAccountPath('/userstester')).toBeNull();
    expect(parseAccountPath('/users/')).toBeNull();
  });
  it('legacyTarget moves only the moved paths, query kept', () => {
    expect(legacyTarget('/stats', '?tab=gear', 'owner1')).toBe('/users/owner1/stats?tab=gear');
    expect(legacyTarget('/api/coffees/commit-batch', '', 'owner1')).toBe('/users/owner1/api/coffees/commit-batch');
    for (const p of ['/api/me', '/api/shots/upload', '/help', '/s/x', '/statsx', '/', '/users/a/stats', '/api']) expect(legacyTarget(p, '', 'owner1')).toBeNull();
  });
  it('sectionOf', () => {
    expect(sectionOf('/on-deck')).toBe('coffees');
    expect(sectionOf('/api/subscriptions/x')).toBe('coffees');
    expect(sectionOf('/api/alerts/dismiss')).toBe('owner-only');
    expect(sectionOf('/api/nope')).toBe('owner-only');
    expect(sectionOf('/account/security/totp')).toBe('owner-only');
    expect(sectionOf('/img/coffees/a.webp')).toBe('public');
    expect(sectionOf('/')).toBe('public');
    expect(sectionOf('/water')).toBe('water');
    expect(sectionOf('/setup')).toBe('owner-only');
    expect(sectionOf('/mystery')).toBe('owner-only');
  });
  it('basicUsername', () => {
    const h = (s: string) => 'Basic ' + Buffer.from(s).toString('base64');
    expect(basicUsername(h('sam:key'))).toBe('sam');
    expect(basicUsername(h('nocolon'))).toBeNull();
    expect(basicUsername(null)).toBeNull();
  });
});
