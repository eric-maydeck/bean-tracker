import { describe, expect, it } from 'vitest';
import { daysUntil, freshness, restState } from './restState.ts';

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

describe('Drink soon', () => {
  const r = (urgency_rating: number | 'Done') => ({ ...c('2026-11-02', '2027-05-06'), urgency_rating });
  it('starts at urgency 50 and ends at Drink before', () => {
    expect(restState(r(49), '2027-03-01')).toBe('Ready');
    expect(restState(r(50), '2027-03-01')).toBe('Drink soon');
    expect(restState(r(100), '2027-05-06')).toBe('Drink soon');
    expect(restState(r(100), '2027-05-07')).toBe('Past best');
  });
  it('a drank coffee (Done) stays Ready', () => expect(restState(r('Done'), '2027-03-01')).toBe('Ready'));
});

describe('freshness', () => {
  const f = (days_since_roast: number | null, lo: number | null = 14, hi: number | null = 60) => freshness({ days_since_roast, rest_days_low: lo, rest_days_high: hi });
  it('segments in order, summing to 100%', () => {
    const r = f(30)!;
    expect(r.segments.map((s) => s.state)).toEqual(['Resting', 'Ready', 'Drink soon', 'Past best']);
    expect(r.segments.reduce((n, s) => n + s.pct, 0)).toBeCloseTo(100);
  });
  it('the marker sits at today and caps at the end', () => {
    expect(f(0)!.marker).toBe(0);
    expect(f(30)!.marker).toBeGreaterThan(f(14)!.marker);
    expect(f(5000)!.marker).toBe(100);
  });
  it('the marker falls in the segment the state word names', () => {
    const r = f(20)!; // 14..40.5 is Ready
    const resting = r.segments[0].pct, ready = r.segments[1].pct;
    expect(r.marker).toBeGreaterThan(resting);
    expect(r.marker).toBeLessThan(resting + ready);
  });
  it('no Resting segment when there is no rest', () => expect(f(3, 0, 30)!.segments[0].state).toBe('Ready'));
  it('a long window runs Drink soon from the ramp midpoint (130 days max)', () => {
    const r = f(0, 0, 400)!;
    expect(r.segments[0].pct / (r.segments[0].pct + r.segments[1].pct)).toBeCloseTo(65 / 407, 3);
  });
  it('null without a roast date or either rest value', () => {
    expect(f(null)).toBeNull();
    expect(f(5, null, 60)).toBeNull();
    expect(f(5, 14, null)).toBeNull();
  });
});

describe('daysUntil', () => {
  it('counts whole days, negative when past', () => {
    expect(daysUntil('2026-12-25', '2026-12-21')).toBe(4);
    expect(daysUntil('2026-12-20', '2026-12-21')).toBe(-1);
  });
});
