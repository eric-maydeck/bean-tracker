import { describe, it, expect, beforeAll } from 'vitest';
import { getDb, withAccount } from '#lib/server/db.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { createAccount } from '#lib/server/accounts.ts';
import { createCoffee } from '#lib/server/coffees.ts';

const { GET } = await import('./+server');

let A: { id: number };
beforeAll(() => {
  A = { id: createAccount(getSharedDb(), { username: 'srch-owner', role: 'user' }).id };
  withAccount(A.id, () => {
    const base = { origin: 'Kenya', roast_level: 'Light', processing: 'Washed', amount_g: 250, cost: 18, roast_date: '2026-01-01', frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null, image_url: null };
    for (const [coffee_name, status] of [['Gich', 'backlog'], ['Kiriti', 'open'], ['Old', 'archive']] as const)
      createCoffee(getDb(), { ...base, roaster: 'Sey', coffee_name, status });
  });
});

describe('GET /api/coffees/search', () => {
  it('returns every coffee with slug, status and image, and no cost or date columns', async () => {
    const res = await withAccount(A.id, () => GET());
    expect(res.headers.get('cache-control')).toBe('no-store');
    const { coffees } = await res.json();
    expect(coffees.map((c: { status: string }) => c.status).sort()).toEqual(['archive', 'backlog', 'open']);
    for (const c of coffees) {
      expect(c.slug).toBeTruthy();
      expect(c.image).toBeNull();
      expect(c.coffee_name).toBeTruthy();
      for (const k of ['cost', 'cost_per_gram', 'roast_date', 'amount_g']) expect(c).not.toHaveProperty(k);
    }
  });
});
