import { describe, expect, it } from 'vitest';
import { daysUntil, freshness, restWord } from './restState.ts';
import { REST_STATE } from './server/urgency.ts';

describe('restWord (from the server rest_state)', () => {
  it('maps the server labels, pinned to urgency.ts', () => {
    expect(restWord({ rest_state: REST_STATE.before })).toBe('Resting');
    expect(restWord({ rest_state: REST_STATE.in, urgency_rating: 10 })).toBe('Ready');
    expect(restWord({ rest_state: REST_STATE.past })).toBe('Past best');
  });
  it('Drink soon is in-window from urgency 50', () => {
    expect(restWord({ rest_state: REST_STATE.in, urgency_rating: 49 })).toBe('Ready');
    expect(restWord({ rest_state: REST_STATE.in, urgency_rating: 50 })).toBe('Drink soon');
    expect(restWord({ rest_state: REST_STATE.in, urgency_rating: 'Done' })).toBe('Ready');
  });
  it('no word for no window or an archived coffee', () => {
    expect(restWord({ rest_state: REST_STATE.none })).toBeNull();
    expect(restWord({ rest_state: null })).toBeNull();
    expect(restWord({})).toBeNull();
  });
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
  it('the marker falls in the segment the server window names', () => {
    const r = f(20)!;
    expect(r.marker).toBeGreaterThan(r.segments[0].pct);
    expect(r.marker).toBeLessThan(r.segments[0].pct + r.segments[1].pct);
    // the window's end (high) is where Past best starts
    const past = f(61)!;
    const before = past.segments.slice(0, -1).reduce((n, s) => n + s.pct, 0);
    expect(past.marker).toBeGreaterThan(before);
    expect(f(60)!.marker).toBeCloseTo(before, 5);
  });
  it('no Resting segment when there is no rest', () => expect(f(3, 0, 30)!.segments[0].state).toBe('Ready'));
  it('a long window runs Drink soon from the ramp midpoint (130 days max)', () => {
    const r = f(0, 0, 400)!;
    expect(r.segments[0].pct / (r.segments[0].pct + r.segments[1].pct)).toBeCloseTo(65 / 400, 3);
  });
  it('null without a roast date or either rest value: one end gives no window, so no bar', () => {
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
