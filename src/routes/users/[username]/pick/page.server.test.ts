import { describe, it, expect } from 'vitest';
import { getDb } from '#lib/server/db.ts';
import { createCoffee } from '#lib/server/coffees.ts';
import { setCostHiding } from '#lib/server/costHiding.ts';
import { load } from './+page.server';

const run = () => load({ params: { username: 'x' }, locals: { canEdit: false }, url: new URL('http://x/') } as never) as unknown as
  { pick: { coffees: { info: { costPerGram: number | null } }[] }; hideCosts: boolean };

describe('pick load with backlog costs hidden', () => {
  it('cards carry no cost/g while hidden, and off brings it back', () => {
    createCoffee(getDb(), { roaster: 'R', coffee_name: 'Costly', origin: null, roast_level: null, processing: null, amount_g: 250,
      cost: 25, roast_date: null, frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null, image_url: null } as never);
    setCostHiding(getDb(), { all: true, backlog: true, stats: false });
    const hidden = run();
    expect(hidden.hideCosts).toBe(true);
    expect(hidden.pick.coffees.length).toBeGreaterThan(0);
    expect(hidden.pick.coffees.every((c) => c.info.costPerGram === null)).toBe(true);
    setCostHiding(getDb(), { all: false, backlog: true, stats: false });
    expect(run().pick.coffees.some((c) => c.info.costPerGram === 0.1)).toBe(true);
  });
});
