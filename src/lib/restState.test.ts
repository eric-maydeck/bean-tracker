import { describe, expect, it } from 'vitest';
import { restState } from './restState.ts';

const c = (drink_after: string | null, drink_before: string | null, days_since_roast: number | null = 100) => ({ days_since_roast, drink_after, drink_before });

describe('restState', () => {
  it('Resting before Drink after', () => expect(restState(c('2026-11-02', '2027-05-06'), '2026-10-01')).toBe('Resting'));
  it('Ready from Drink after through Drink before, inclusive', () => {
    expect(restState(c('2026-11-02', '2027-05-06'), '2026-11-02')).toBe('Ready');
    expect(restState(c('2026-11-02', '2027-05-06'), '2027-05-06')).toBe('Ready');
  });
  it('Past best after Drink before', () => expect(restState(c('2026-11-02', '2027-05-06'), '2027-05-07')).toBe('Past best'));
  it('null without dates or a roast date', () => {
    expect(restState(c(null, null), '2026-11-02')).toBeNull();
    expect(restState(c('2026-11-02', '2027-05-06', null), '2026-11-02')).toBeNull();
  });
  it('one date is enough', () => {
    expect(restState(c('2026-11-02', null), '2026-10-01')).toBe('Resting');
    expect(restState(c(null, '2027-05-06'), '2027-06-01')).toBe('Past best');
  });
});
