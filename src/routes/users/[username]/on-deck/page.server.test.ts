import { describe, it, expect } from 'vitest';
import { getDb } from '#lib/server/db.ts';
import { createCoffee } from '#lib/server/coffees.ts';
import { setCostHiding } from '#lib/server/costHiding.ts';
import { load } from './+page.server';

const run = (canEdit = false) => JSON.stringify(load({ params: { username: 'x' }, url: new URL('http://x/'), locals: { canEdit } } as never));

describe('on-deck load with backlog costs hidden', () => {
  it('a visitor gets no cost or cost_per_gram anywhere; the account keeps the bag cost', () => {
    createCoffee(getDb(), { roaster: 'R', coffee_name: 'Costly', origin: null, roast_level: null, processing: null, amount_g: 250,
      cost: 25, roast_date: null, frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null, image_url: null } as never);
    setCostHiding(getDb(), { all: true, backlog: true, stats: false });
    const v = run();
    expect(v).toContain('Costly');
    expect(v).not.toMatch(/"cost":\s*\d/);
    expect(v).not.toMatch(/"cost_per_gram":\s*\d/);
    expect(run(true)).toMatch(/"cost":25/);
    setCostHiding(getDb(), { all: false, backlog: false, stats: false });
    expect(run()).toMatch(/"cost":25/);
  });
});
