import { describe, it, expect } from 'vitest';
import { createDb } from './db';
import { createCoffee } from './coffees';
import { saveRoastLevels } from './roastLevels';
import { dismissBeanConquerorBean } from './beanconqueror';
import { bagToCoffee, getReviewBags, type Stage } from './bagCoffee';
import { wallToInstant } from '../localDate';
import { bean, brew, load } from './fixtures/beanconqueror/bags';

const NOW = '2026-12-27T12:00:00.000Z';
const make = (...args: [Parameters<typeof load>[1], Parameters<typeof load>[2]?]) => {
  const db = createDb(':memory:');
  load(db, ...args);
  return db;
};
const convert = (db: ReturnType<typeof createDb>, id: string, stage: Stage = 'backlog', over: { roaster?: string; gift?: boolean } = {}) =>
  bagToCoffee(db, id, { stage, roaster: 'Acme', gift: false, ...over }, NOW);
const portion = (id: string, over: Parameters<typeof bean>[1] = {}) =>
  bean(id, { name: 'Split', frozenGroupId: 'g', weightG: 100, cost: 8, ...over });

describe('getReviewBags', () => {
  it('guesses the stage from every part', () => {
    const db = make(
      [
        bean('done', { bcArchived: true }), bean('brewed'), bean('untouched'),
        portion('p1', { bcArchived: true }), portion('p2'),
        bean('q1', { frozenGroupId: 'h', bcArchived: true }), bean('q2', { frozenGroupId: 'h', bcArchived: true })
      ],
      [brew('brewed', '2026-03-05T08:00:00.000Z'), brew('p2', '2026-03-06T08:00:00.000Z'), brew('done', '2026-03-05T08:00:00.000Z')]
    );
    const stage = Object.fromEntries(getReviewBags(db).map((b) => [b.id, b.stage]));
    expect(stage).toEqual({ done: 'archive', brewed: 'open', untouched: 'backlog', p1: 'open', q1: 'archive' });
  });

  it('lists every waiting bag, newest first, uncapped', () => {
    const db = make(Array.from({ length: 30 }, (_, i) => bean(`b${i}`, { bcCreatedAt: `2026-03-${String(i + 1).padStart(2, '0')}T00:00:00.000Z` })));
    dismissBeanConquerorBean(db, 'b0');
    const ids = getReviewBags(db).map((b) => b.id);
    expect(ids).toHaveLength(29);
    expect(ids[0]).toBe('b29');
  });

  it('shows the weight and cost the coffee would get', () => {
    const db = make([
      portion('p1', { weightG: 100.04, cost: 8.111 }), portion('p2', { cost: 8.222 }),
      bean('m1', { frozenGroupId: 'h', cost: 8 }), bean('m2', { frozenGroupId: 'h', cost: 0 }),
      bean('zero', { weightG: 0, cost: 0 })
    ]);
    const by = Object.fromEntries(getReviewBags(db).map((b) => [b.id, [b.weightG, b.cost]]));
    expect(by).toEqual({ p1: [200, 16.33], m1: [500, null], zero: [null, null] });
    for (const [id, [weightG, cost]] of Object.entries(by)) expect(convert(db, id)).toMatchObject({ amount_g: weightG, cost });
  });

  it('noCost and reviewed look at the whole bag', () => {
    const db = make([
      bean('free', { cost: 0 }), bean('paid'),
      portion('m1'), portion('m2', { cost: 0 })
    ]);
    db.prepare(`UPDATE beanconqueror_beans SET reviewed_at = ? WHERE id = 'm2'`).run(NOW);
    const by = Object.fromEntries(getReviewBags(db).map((b) => [b.id, [b.noCost, b.reviewed]]));
    expect(by).toEqual({ free: [true, false], paid: [false, false], m1: [true, true] });
  });
});

describe('bagToCoffee', () => {
  it('takes opened from the first brew and moved from the last, over every part', () => {
    const db = make([portion('p1'), portion('p2')], [
      brew('p2', '2026-03-05T08:00:00.000Z'), brew('p1', '2026-03-09T08:00:00.000Z'), brew('p1', '2026-04-20T23:30:00.000Z')
    ]);
    const first = wallToInstant('2026-03-05T08:00:00');
    expect(convert(db, 'p1', 'open')).toMatchObject({ status: 'open', opened_date: first, moved_date: null });
    expect(convert(db, 'p1', 'archive')).toMatchObject({ opened_date: first, moved_date: wallToInstant('2026-04-20T23:30:00') });
    expect(convert(db, 'p1', 'backlog')).toMatchObject({ opened_date: null, moved_date: null });
  });

  it('with no brews, archive uses the BQ created date and open uses now', () => {
    const db = make([bean('a')]);
    expect(convert(db, 'a', 'archive')).toMatchObject({ opened_date: null, moved_date: wallToInstant('2026-03-02T09:00:00') });
    expect(convert(db, 'a', 'open')).toMatchObject({ opened_date: NOW });
  });

  it('weight and cost are the bag totals; 0 is blank, or free when a gift', () => {
    const db = make([
      bean('zero', { weightG: 0, cost: 0 }),
      portion('p1', { cost: 8.111 }), portion('p2', { cost: 8.222 }),
      bean('m1', { frozenGroupId: 'h', cost: 8 }), bean('m2', { frozenGroupId: 'h', cost: 0 })
    ]);
    expect(convert(db, 'zero')).toMatchObject({ amount_g: null, cost: null });
    expect(convert(db, 'zero', 'backlog', { gift: true }).cost).toBe(0);
    expect(convert(db, 'p1')).toMatchObject({ amount_g: 200, cost: 16.33 });
    expect(convert(db, 'p1', 'backlog', { gift: true }).cost).toBe(16.33);
    expect(convert(db, 'm1')).toMatchObject({ amount_g: 500, cost: null });
    expect(convert(db, 'm1', 'backlog', { gift: true }).cost).toBe(0);
  });

  it('copies freeze dates only when the whole bag says the same', () => {
    const frozen = (d: string) => ({ frozenDate: d, unfrozenDate: null });
    const db = make([
      portion('p1', frozen('2026-03-09')), portion('p2', frozen('2026-03-04')),
      bean('h1', { frozenGroupId: 'h', ...frozen('2026-03-04') }), bean('h2', { frozenGroupId: 'h' }),
      bean('i1', { frozenGroupId: 'i', ...frozen('2026-03-04') }), bean('i2', { frozenGroupId: 'i', frozenDate: '2026-03-04', unfrozenDate: '2026-03-20' }),
      bean('thawed', { frozenDate: '2026-03-04', unfrozenDate: '2026-03-20' }),
      bean('icy', frozen('2026-03-04'))
    ]);
    const dates = (id: string, stage: Stage = 'backlog') => {
      const c = convert(db, id, stage);
      return [c.frozen_start_date, c.frozen_end_date];
    };
    expect(dates('p1')).toEqual(['2026-03-04', null]);
    expect(dates('p1', 'open')).toEqual([null, null]);
    expect(dates('h1')).toEqual([null, null]);
    expect(dates('i1')).toEqual([null, null]);
    expect(dates('thawed', 'archive')).toEqual(['2026-03-04', '2026-03-20']);
    expect(dates('icy', 'open')).toEqual([null, null]);
  });

  it('a folded original (no weight) does not decide stage or freeze', () => {
    const db = make([portion('p1', { frozenDate: '2026-03-09', bcArchived: true }), portion('o', { weightG: 0, cost: 0 })]);
    expect(getReviewBags(db)[0].stage).toBe('archive');
    expect(convert(db, 'o').frozen_start_date).toBe('2026-03-09');
  });

  it('takes roast level, tasting notes, decaf, blend and the usual rest window', () => {
    const db = createDb(':memory:');
    createCoffee(db, {
      roaster: 'Acme', coffee_name: 'Old', origin: null, roast_level: 'Light', processing: null, amount_g: null, cost: null,
      roast_date: null, frozen_start_date: null, frozen_end_date: null, rest_days_low: 21, rest_days_high: 40, image_url: null
    });
    load(db, [bean('a', { customDegreeOfRoast: 'light', aromatics: 'peach; black tea', decaffeinated: true, blend: 'Blend' }), bean('b', { customDegreeOfRoast: 'Nordic' })]);
    expect(convert(db, 'a')).toMatchObject({
      roast_level: 'Light', tasting_notes: 'Peach, Black Tea', decaf: true, blend: true, rest_days_low: 21, rest_days_high: 40,
      coffee_name: 'a', roaster: 'Acme', roast_date: '2026-03-01'
    });
    // No history for Nordic: the level's default.
    expect(convert(db, 'b')).toMatchObject({ roast_level: 'Nordic', decaf: false, blend: false, rest_days_low: 28, rest_days_high: 90 });
  });
});

describe('bagToCoffee roast number (#349)', () => {
  const level = (degreeOfRoast: number | null, customDegreeOfRoast: string | null = null, setup?: (db: ReturnType<typeof createDb>) => void) => {
    const db = createDb(':memory:');
    setup?.(db);
    load(db, [bean('a', { degreeOfRoast, customDegreeOfRoast })]);
    const c = convert(db, 'a');
    return [c.roast_degrees, c.roast_level];
  };

  it.each([
    [2.5, 2.5, 'Light'], [2.3, 2.5, 'Light'], [5, 5, 'Dark'], [0.5, 0.5, 'Hyperlight'],
    [0, null, null], [0.2, null, null], [null, null, null], [9, null, null], [-1, null, null]
  ])('BQ %s becomes %s', (bq, degrees, name) => {
    expect(level(bq)).toEqual([degrees, name]);
  });

  it("custom text that is one of the account's names wins over the number, ignoring case", () => {
    expect(level(1, ' my filter ', (db) => saveRoastLevels(db, new Map([[3, 'My Filter']]), 'on'))).toEqual([3, 'My Filter']);
  });

  it.each([[1.5, 1.5], [4, 2], [0, 2], [null, 2]])(
    'while rounding up, text "Nordic" with BQ %s stores %s: the exact number only when it shows as that level',
    (bq, degrees) => {
      expect(level(bq, 'Nordic', (db) => saveRoastLevels(db, new Map(), 'up'))).toEqual([degrees, 'Nordic']);
    }
  );

  it('other custom text falls to the number, a renamed default included', () => {
    expect(level(1, 'Light', (db) => saveRoastLevels(db, new Map([[2.5, 'Filter']]), 'on'))).toEqual([1, 'Ultralight']);
    expect(level(null, 'Charred')).toEqual([null, null]);
  });

  it('keeps the exact number while rounding, and shows the rounded name', () => {
    const up = (db: ReturnType<typeof createDb>) => saveRoastLevels(db, new Map(), 'up');
    expect(level(1.5, null, up)).toEqual([1.5, 'Nordic']);
  });

  it("suggests rest from the exact number", () => {
    const db = createDb(':memory:');
    saveRoastLevels(db, new Map(), 'up');
    load(db, [bean('a', { degreeOfRoast: 1.5 })]);
    expect(convert(db, 'a')).toMatchObject({ rest_days_low: 28, rest_days_high: 120 });
  });
});
