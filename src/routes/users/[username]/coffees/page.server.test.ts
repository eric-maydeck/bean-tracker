import { describe, it, expect } from 'vitest';
import { getDb } from '#lib/server/db.ts';
import { createCoffee } from '#lib/server/coffees.ts';
import { setCostHiding } from '#lib/server/costHiding.ts';
import { load } from './+page.server';

type Row = { cost: number | null; cost_per_gram: number | null };
const run = (canEdit = false) => load({ params: { username: 'x' }, locals: { canEdit } } as never) as unknown as { backlog: Row[]; hideCosts: boolean };

describe('coffees list with backlog costs hidden', () => {
  it('a visitor gets no cost or cost/g, the account keeps cost for its edit form, and off brings it back', () => {
    createCoffee(getDb(), { roaster: 'R', coffee_name: 'Costly', origin: null, roast_level: null, processing: null, amount_g: 250,
      cost: 25, roast_date: null, frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null, image_url: null } as never);
    setCostHiding(getDb(), { all: true, backlog: true, stats: false });
    const v = run();
    expect(v.hideCosts).toBe(true);
    expect(v.backlog.every((c) => c.cost === null && c.cost_per_gram === null)).toBe(true);
    const own = run(true);
    expect(own.backlog.some((c) => c.cost === 25)).toBe(true);
    expect(own.backlog.every((c) => c.cost_per_gram === null)).toBe(true);
    setCostHiding(getDb(), { all: false, backlog: true, stats: false });
    expect(run().backlog.some((c) => c.cost === 25 && c.cost_per_gram === 0.1)).toBe(true);
  });
});
