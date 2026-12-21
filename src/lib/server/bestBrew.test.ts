import { describe, it, expect } from 'vitest';
import { pickBest } from './bestBrew.ts';
import type { BrewFact } from './insights/facts.ts';

const b = (id: number, rating: number | null, localTime: string) => ({ id, rating, localTime }) as BrewFact;

describe('pickBest', () => {
  it('takes the highest rating, the latest on a tie, and ignores unrated brews', () => {
    expect(pickBest([b(1, 7, '2026-01-01T08:00'), b(2, 9, '2026-01-02T08:00'), b(3, 9, '2026-01-03T08:00'), b(4, 10, '2026-01-04T08:00'), b(5, null, '2026-01-05T08:00')])!.id).toBe(4);
    expect(pickBest([b(1, 9, '2026-01-01T08:00'), b(2, 9, '2026-01-03T08:00'), b(3, 9, '2026-01-02T08:00')])!.id).toBe(2);
    expect(pickBest([b(1, null, 'a'), b(2, 0, 'b')])).toBeNull();
    expect(pickBest([])).toBeNull();
  });
});
