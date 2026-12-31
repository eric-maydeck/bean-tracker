import { describe, it, expect } from 'vitest';
import { aboveMaxNotes, bqOwnScales, bqScaleOverrides, getBqScales, readScale, setBqScale } from './bqScales';
import { parseBeanConquerorJson } from './beanConquerorJson';
import { importBeanConquerorData } from './beanconqueror';
import { createDb } from './db';

type Db = ReturnType<typeof createDb>;

describe('readScale', () => {
  it('takes the scale from the export', () => {
    expect(readScale(5, 0.25, [3])).toEqual({ max: 5, step: 0.25, from: 'export', suggestFive: false, highest: 3 });
  });

  it.each([
    [[7, 8.5], 10, 0.5], [[12, 18], 20, 1], [[60], 100, 1], [[8.3], 10, 0.1], [[7.33], 10, 0.1], [[], 10, 1]
  ])('works %j out as %d by %d', (ratings, max, step) => {
    expect(readScale(undefined, undefined, ratings)).toMatchObject({ max, step, from: 'ratings' });
  });

  it('works out only the step when the export has a maximum alone', () => {
    expect(readScale(5, undefined, [3.5, 5])).toMatchObject({ max: 5, step: 0.5, from: 'export' });
  });

  it.each([0, -5, '5', null])('counts a maximum of %j as missing', (max) => {
    expect(readScale(max, 0.25, [7])).toMatchObject({ max: 10, step: 0.25, from: 'ratings' });
  });

  it('suggests 5 only without a scale, from ten ratings none above 5', () => {
    const ten = Array(10).fill(4);
    const suggests = (max: unknown, ratings: number[]) => readScale(max, undefined, ratings).suggestFive;
    expect(suggests(undefined, ten)).toBe(true);
    expect(suggests(undefined, [...Array(9).fill(5), 0, 0])).toBe(false);
    expect(suggests(undefined, [...ten, 6])).toBe(false);
    expect(suggests(10, ten)).toBe(false);
  });
});

const entry = (id: string, rating: number) => ({ config: { uuid: id, unix_timestamp: 1_700_000_000 }, name: id, rating });
// One bean and one brew, both rated `rating` on a `max` scale.
const run = (db: Db, rating: number, max = 10, beforeCommit?: () => void) =>
  importBeanConquerorData(db, parseBeanConquerorJson({
    main: { SETTINGS: [{ bean_rating: max, brew_rating: max }], BEANS: [entry('b', rating)], BREWS: [entry('r', rating)] },
    brewFiles: [], beanFiles: []
  }, bqScaleOverrides(db)), { beforeCommit });
const stored = (db: Db) => ({
  bean: (db.prepare(`SELECT rating FROM beanconqueror_beans`).get() as { rating: number }).rating,
  brew: (db.prepare(`SELECT rating FROM beanconqueror_brews`).get() as { rating: number }).rating
});
const unread = { inUse: { max: 10, step: 0.5 }, source: 'unread', suggestFive: false, aboveMax: null };

describe('saved BQ scales', () => {
  it('saves what an import read, and keeps the earlier one when the import rolls back', () => {
    const db = createDb(':memory:');
    run(db, 4, 5);
    const read = { inUse: { max: 5, step: 1 }, source: 'export', suggestFive: false, aboveMax: null };
    expect(getBqScales(db)).toEqual({ bean: read, brew: read });
    expect(() => run(db, 4, 10, () => { throw new Error('no'); })).toThrow('no');
    expect(getBqScales(db).bean).toEqual(read);
  });

  it('flags an export rating above the maximum in use', () => {
    const db = createDb(':memory:');
    run(db, 4, 10);
    setBqScale(db, 'bean', { max: 5, step: 1 });
    expect(getBqScales(db).bean.aboveMax).toBeNull();
    run(db, 7, 10);
    expect(getBqScales(db).bean.aboveMax).toBe(7);
    expect(getBqScales(db).brew.aboveMax).toBeNull();
    setBqScale(db, 'bean', null);
    expect(getBqScales(db).bean.aboveMax).toBeNull();
  });

  it('has no highest rating to compare on a scale saved before it was kept', () => {
    const db = createDb(':memory:');
    db.prepare(`INSERT INTO app_meta (key, value) VALUES ('bq_rating_scales', ?)`)
      .run(JSON.stringify({ bean: { read: { max: 5, step: 1, from: 'export' } } }));
    expect(getBqScales(db).bean.aboveMax).toBeNull();
  });

  it('refuses an override before any import', () => {
    const db = createDb(':memory:');
    expect(getBqScales(db)).toEqual({ bean: unread, brew: unread });
    expect(setBqScale(db, 'bean', { max: 5, step: 0.5 })).toEqual(expect.any(String));
    expect(bqScaleOverrides(db)).toEqual({});
  });

  it('rescales only the kind set, and puts it back', () => {
    const db = createDb(':memory:');
    run(db, 4);
    expect(setBqScale(db, 'bean', { max: 5, step: 0.25 })).toBeNull();
    expect(stored(db)).toEqual({ bean: 8, brew: 4 });
    expect(getBqScales(db).bean).toEqual({ inUse: { max: 5, step: 0.25 }, source: 'you', suggestFive: false, aboveMax: null });
    expect(setBqScale(db, 'bean', { max: 5, step: 1 })).toBeNull();
    expect(stored(db)).toEqual({ bean: 8, brew: 4 });
    expect(setBqScale(db, 'bean', null)).toBeNull();
    expect(stored(db)).toEqual({ bean: 4, brew: 4 });
    expect(getBqScales(db).bean).toMatchObject({ inUse: { max: 10 }, source: 'export' });
  });

  it.each([
    { max: 5, step: 0.5 }, { max: 4, step: 1 }, { max: 101, step: 1 }, { max: 20.5, step: 1 }, { max: 20, step: 0.2 }
  ])('refuses %j and changes nothing', (scale) => {
    const db = createDb(':memory:');
    run(db, 8);
    expect(setBqScale(db, 'bean', scale)).toEqual(expect.any(String));
    expect(stored(db)).toEqual({ bean: 8, brew: 8 });
    expect(bqScaleOverrides(db)).toEqual({});
  });

  it('holds an override across imports until it is removed', () => {
    const db = createDb(':memory:');
    run(db, 4);
    setBqScale(db, 'bean', { max: 5, step: 0.5 });
    run(db, 4);
    expect(stored(db)).toEqual({ bean: 8, brew: 4 });
    expect(getBqScales(db).bean).toMatchObject({ inUse: { max: 5 }, source: 'you' });
    setBqScale(db, 'bean', null);
    expect(stored(db)).toEqual({ bean: 4, brew: 4 });
  });

  it('leaves the transaction to the caller, who rolls back a refusal', () => {
    const db = createDb(':memory:');
    run(db, 8);
    const before = getBqScales(db);
    db.exec('BEGIN');
    expect(setBqScale(db, 'bean', { max: 10, step: 0.25 })).toBeNull();
    expect(setBqScale(db, 'bean', { max: 20, step: 1 })).toBeNull();
    expect(setBqScale(db, 'brew', { max: 5, step: 1 })).toEqual(expect.any(String));
    db.exec('ROLLBACK');
    expect(stored(db)).toEqual({ bean: 8, brew: 8 });
    expect(getBqScales(db)).toEqual(before);
  });

  it('reads malformed saved JSON as nothing read', () => {
    const db = createDb(':memory:');
    db.prepare(`INSERT INTO app_meta (key, value) VALUES ('bq_rating_scales', '{nope')`).run();
    expect(getBqScales(db)).toEqual({ bean: unread, brew: unread });
    expect(bqScaleOverrides(db)).toEqual({});
  });

  const seeded = (value: string) => {
    const db = createDb(':memory:');
    db.prepare(`INSERT INTO app_meta (key, value) VALUES ('bq_rating_scales', ?)`).run(value);
    return db;
  };
  const read = { max: 5, step: 0.25, from: 'export', suggestFive: false };

  it.each(['null', '{"bean":{}}', '{"bean":null}'])('reads %s as nothing read', (value) => {
    const db = seeded(value);
    expect(getBqScales(db)).toEqual({ bean: unread, brew: unread });
    expect(bqScaleOverrides(db)).toEqual({});
    expect(setBqScale(db, 'bean', null)).toEqual(expect.any(String));
  });

  it('ignores a saved override that is not a scale', () => {
    const db = seeded(JSON.stringify({ bean: { read, set: { max: 0, step: 1 } } }));
    expect(bqScaleOverrides(db)).toEqual({});
    expect(getBqScales(db).bean).toMatchObject({ inUse: { max: 5, step: 0.25 }, source: 'export' });
  });

  it('keeps the good kind beside a bad one', () => {
    const db = seeded(JSON.stringify({ bean: { read: { max: 'x', step: 1 } }, brew: { read, set: { max: 20, step: 1 } } }));
    expect(getBqScales(db).bean).toEqual(unread);
    expect(getBqScales(db).brew).toMatchObject({ inUse: { max: 20, step: 1 }, source: 'you' });
  });

  it('caps at 10 when removing an override leaves a rating above the read maximum', () => {
    const db = createDb(':memory:');
    run(db, 4, 5);
    setBqScale(db, 'bean', { max: 10, step: 0.5 });
    run(db, 8, 5);
    expect(stored(db).bean).toBe(8);
    expect(setBqScale(db, 'bean', null)).toBeNull();
    expect(stored(db).bean).toBe(10);
  });
});

describe('for the settings page and import result', () => {
  it("keeps BQ's own scale readable beside an override, and notes a rating above the maximum once", () => {
    const db = createDb(':memory:');
    expect(bqOwnScales(db)).toEqual({ bean: undefined, brew: undefined });
    expect(aboveMaxNotes(db)).toEqual([]);
    run(db, 4, 10);
    setBqScale(db, 'bean', { max: 5, step: 0.5 });
    setBqScale(db, 'brew', { max: 5, step: 0.5 });
    expect(bqOwnScales(db).bean).toMatchObject({ max: 10, step: 1 });
    run(db, 7, 10);
    expect(aboveMaxNotes(db)).toEqual([expect.stringContaining('a rating of 7, above the maximum you set (5)')]);
  });
});
