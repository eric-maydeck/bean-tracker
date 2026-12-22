import { describe, it, expect } from 'vitest';
import { sectionOf } from '#lib/server/accountRoute.ts';

// Read-only: the hook's read gate (by section) is the only guard.
describe('/api/coffees/search', () => {
  it('sits in the coffees section, so visitors who cannot see coffees are refused', () => {
    expect(sectionOf('/api/coffees/search')).toBe('coffees');
  });
  it('exports GET only', async () => {
    expect(Object.keys(await import('./+server'))).toEqual(['GET']);
  });
});
