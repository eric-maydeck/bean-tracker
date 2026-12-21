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

import { drinkNote, showsUrgency } from './restState.ts';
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

describe('drinkNote', () => {
  const fmt = (s: string) => s;
  // window ends 2027-01-01 (high), drink_before is 7 days later
  const c = { drink_before: '2027-01-08' };
  it('days left before the window ends', () => expect(drinkNote(c, '2026-12-25', 'Ready', fmt)).toBe('drink by 2027-01-08 · 14 days left'));
  it('at high + 3 it counts past best from the window end, never days left', () => {
    const note = drinkNote(c, '2027-01-04', 'Past best', fmt)!;
    expect(note).toBe('3 days past best (rest ends 2027-01-01)');
    expect(note).not.toMatch(/left/);
  });
  it('no word (archived): the drink-before date', () => {
    expect(drinkNote(c, '2027-01-04', null, fmt)).toBe('drink by 2027-01-08 · 4 days left');
    expect(drinkNote(c, '2027-01-10', null, fmt)).toBe('drink by 2027-01-08 · 2 days past best');
  });
  it('null without a date', () => expect(drinkNote({ drink_before: null }, '2027-01-04', 'Ready', fmt)).toBeNull());
});
