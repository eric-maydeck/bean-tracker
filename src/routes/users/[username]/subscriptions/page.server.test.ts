import { describe, it, expect, vi } from 'vitest';

// Own in-memory DB for this file (getDb is a per-account connection).

import { setBrewingZone } from '#lib/localDate.ts';
import { getDb } from '#lib/server/db.ts';
import { createSubscription } from '#lib/server/subscriptions.ts';
import { setCostHiding } from '#lib/server/costHiding.ts';
import { load } from './+page.server';

describe("subscriptions load: next renewal counts from the local date", () => {
  it('at 21:00 local (UTC already the 14th) a renewal on the 13th is still today', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-14T03:00:00Z')); // 2026-10-13 21:00 MDT
    getDb();
    setBrewingZone('America/Denver'); // getDb makes the db (UTC when empty) on first use
    try {
      createSubscription(getDb(), { roaster_service: 'R', subscription_name: null, price: 20, bag_count: 1,
        amount_per_bag_g: 250, renewal_day: 13 });
      const data = (await load({ params: { username: "x" } } as never)) as { subscriptions: { next_renewal_date: string | null }[] };
      expect(data.subscriptions[0].next_renewal_date).toBe('2026-10-13');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('subscriptions load with backlog costs hidden', () => {
  it('drops each price, and off it is back', async () => {
    createSubscription(getDb(), { roaster_service: 'Hidden', subscription_name: null, price: 30, bag_count: 1, amount_per_bag_g: 250, renewal_day: 1 });
    const run = () => load({ params: { username: 'x' } } as never) as Promise<{ subscriptions: { price: number | null }[]; hideCosts: boolean }>;
    setCostHiding(getDb(), { all: true, backlog: true, stats: false });
    const hidden = await run();
    expect(hidden.hideCosts).toBe(true);
    expect(hidden.subscriptions.every((s) => s.price === null)).toBe(true);
    setCostHiding(getDb(), { all: false, backlog: true, stats: false });
    const shown = await run();
    expect(shown.hideCosts).toBe(false);
    expect(shown.subscriptions.some((s) => s.price === 30)).toBe(true);
  });
});
