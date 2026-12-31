import { describe, it, expect, vi } from 'vitest';
import { load } from './+layout.server';
import { saveRatingSettings, getRatingSettings } from '#lib/server/coffeeRating.ts';
import { createDb } from '#lib/server/db.ts';
import * as dbModule from '#lib/server/db.ts';

describe('users layout load', () => {
  it("answers 404 with the hook's message for a missing or unavailable account", () => {
    expect(() => load({ locals: { noAccount: "This account isn't available" }, params: { username: 'x' } } as never)).toThrow(expect.objectContaining({ status: 404, body: expect.objectContaining({ message: "This account isn't available" }) }));
  });
  it('gives the scales ratings show on, and no settings', () => {
    const db = createDb(':memory:');
    saveRatingSettings(db, { ...getRatingSettings(db), siteOn: true, scale: '100' });
    vi.spyOn(dbModule, 'getDb').mockReturnValue(db);
    const data = load({ locals: { target: { visible: new Set() } }, params: { username: 'x' } } as never) as Record<string, unknown>;
    const own = { max: 100, step: 1 };
    expect(data.ratingShown).toEqual({ site: { min: 1, max: 100, step: 1 }, bean: own, brew: own });
    expect(Object.keys(data).sort()).toEqual(['canEdit', 'canSeePrivate', 'ratingShown', 'visible']);
  });
  it('answers 403 with the view-as message on an off-limits page', () => {
    expect(() => load({ locals: { viewAsBlocked: true }, params: { username: 'x' } } as never)).toThrow(expect.objectContaining({ status: 403, body: expect.objectContaining({ message: 'Not available while viewing as someone' }) }));
  });
});
