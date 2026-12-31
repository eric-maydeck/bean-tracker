import { describe, expect, it } from 'vitest';
import { daysUntil, freshness, restWord } from './restState.ts';
import { REST_STATE } from './server/urgency.ts';

describe('restWord (from the server rest_state)', () => {
  const today = '2026-12-21';
  it('maps the server labels, pinned to urgency.ts', () => {
    expect(restWord({ rest_state: REST_STATE.before }, today)).toBe('Not ready yet');
    expect(restWord({ rest_state: REST_STATE.in }, today)).toBe('Ready to drink now');
    expect(restWord({ rest_state: REST_STATE.past, drink_before: '2026-12-25' }, today)).toBe('Past peak');
  });
  it('Far past peak is after drink_before; on the day it is still Past peak', () => {
    expect(restWord({ rest_state: REST_STATE.past, drink_before: '2026-12-21' }, today)).toBe('Past peak');
    expect(restWord({ rest_state: REST_STATE.past, drink_before: '2026-12-20' }, today)).toBe('Far past peak');
    expect(restWord({ rest_state: REST_STATE.in, drink_before: '2026-12-20' }, today)).toBe('Ready to drink now');
  });
  it('no word for no window or an archived coffee', () => {
    expect(restWord({ rest_state: REST_STATE.none }, today)).toBeNull();
    expect(restWord({ rest_state: null }, today)).toBeNull();
    expect(restWord({}, today)).toBeNull();
  });
});

describe('freshness', () => {
  const f = (days_since_roast: number | null, lo: number | null = 14, hi: number | null = 60) => freshness({ days_since_roast, rest_days_low: lo, rest_days_high: hi });
  it('segments in order, summing to 100%', () => {
    const r = f(30)!;
    expect(r.segments.map((s) => s.state)).toEqual(['Not ready yet', 'Ready to drink now', 'Past peak', 'Far past peak']);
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
    // the window's end (high) is where Past peak starts; the grace week later, Far past peak
    const startOf = (k: number) => r.segments.slice(0, k).reduce((n, x) => n + x.pct, 0);
    expect(f(60)!.marker).toBeCloseTo(startOf(2), 5);
    expect(f(61)!.marker).toBeGreaterThan(startOf(2));
    expect(f(67)!.marker).toBeCloseTo(startOf(3), 5);
    expect(f(68)!.marker).toBeGreaterThan(startOf(3));
  });
  it('no Not ready yet segment when there is no rest', () => expect(f(3, 0, 30)!.segments[0].state).toBe('Ready to drink now'));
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

import { drinkNote, roastStep, showsUrgency } from './restState.ts';
describe('showsUrgency', () => {
  const c = (over = {}) => ({ days_since_roast: 10, rest_days_low: 7, rest_days_high: 21, urgency_rating: 14 as number | 'Done', ...over });
  it('needs both rest values', () => {
    expect(showsUrgency(c())).toBe(true);
    expect(showsUrgency(c({ rest_days_low: null, rest_days_high: null, urgency_rating: -100 }))).toBe(false);
    expect(showsUrgency(c({ rest_days_high: null }))).toBe(false);
    expect(showsUrgency(c({ days_since_roast: null }))).toBe(false);
  });
  it('Done always shows', () => expect(showsUrgency(c({ rest_days_low: null, rest_days_high: null, urgency_rating: 'Done' }))).toBe(true));
});

describe('drinkNote (peak window 14 to 60 days)', () => {
  const n = (d: number | null, lo: number | null = 14, hi: number | null = 60) => drinkNote({ days_since_roast: d, rest_days_low: lo, rest_days_high: hi });
  it('counts to the window, within it, and past it', () => {
    expect(n(10)).toBe('4 days until peak window');
    expect(n(13)).toBe('1 day until peak window');
    expect(n(14)).toBe('46 days remaining of peak window');
    expect(n(59)).toBe('1 day remaining of peak window');
    expect(n(60)).toBe('Last day of peak window');
    expect(n(61)).toBe('1 day past peak window');
    expect(n(70)).toBe('10 days past peak window');
  });
  it('null without a roast date or a window', () => {
    expect(n(null)).toBeNull();
    expect(n(5, null, 60)).toBeNull();
  });
});

describe('roastStep', () => {
  it('maps the 11 site levels (schema.ts degrees 0..5) onto five steps: Light is 2, Dark is 5', () => {
    // Green, Hyperlight, Ultralight, Nordic Light, Nordic, Light, Light/Medium, Medium/Light, Medium, Medium/Dark, Dark
    expect([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5].map(roastStep)).toEqual([1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5]);
    expect(roastStep(null)).toBeNull();
  });
});
