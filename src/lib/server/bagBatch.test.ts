import { describe, it, expect } from 'vitest';
import { createDb } from './db';
import { createCoffee, deleteCoffee, getMatchCoffees } from './coffees';
import { classifyBags } from '../bagMatch';
import { countUnmatchedBeanConquerorBeans, dismissBeanConquerorBean, importBeanConquerorData } from './beanconqueror';
import { getReviewBags } from './bagCoffee';
import { autoCreate, BagBatchError, commitBags, parseBagRows, type BagRow } from './bagBatch';
import { lastCoffeeBatch } from './importBatches';
import { linkBeanConquerorBean, unlinkBeanConquerorBean } from './beanConquerorLinks';
import { standardizeField } from './standards';
import { parseBeanConquerorJson, readBeanConquerorZip } from './beanConquerorJson';
import { mockEspressoExport } from './fixtures/beanconqueror/mockEspresso';
import { zipOf } from './fixtures/beanconqueror/fixture';
import { bean, brew, load, origin } from './fixtures/beanconqueror/bags';

type Db = ReturnType<typeof createDb>;
const make = (...args: [Parameters<typeof load>[1], Parameters<typeof load>[2]?, Parameters<typeof load>[3]?]) => {
  const db = createDb(':memory:');
  load(db, ...args);
  return db;
};
const coffee = (db: Db, over: Partial<Parameters<typeof createCoffee>[1]> = {}) =>
  createCoffee(db, {
    roaster: 'Acme', coffee_name: 'Halo', origin: null, roast_level: null, processing: null, amount_g: null, cost: null,
    roast_date: null, frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null, image_url: null,
    ...over
  }).id;
const rows = (db: Db, sql: string) => db.prepare(sql).all() as Record<string, unknown>[];
const count = (db: Db, table: string) => (rows(db, `SELECT COUNT(*) c FROM ${table}`)[0].c as number);
const create = (...ids: string[]): BagRow[] => ids.map((bagId) => ({ bagId, stage: 'backlog' }));

describe('parseBagRows', () => {
  it('keeps the known fields', () => {
    expect(parseBagRows([{ bagId: 'a', stage: 'open', gift: true, extra: 1 }, { bagId: 'b', coffeeId: 3, roaster: 'R' }]))
      .toEqual([{ bagId: 'a', stage: 'open', gift: true }, { bagId: 'b', coffeeId: 3, roaster: 'R' }]);
  });

  it.each([
    null, {}, [null], [{ stage: 'open' }], [{ bagId: 'a' }], [{ bagId: 'a', stage: 'open', coffeeId: 1 }], [{ bagId: 'a', stage: 'gone' }],
    [{ bagId: 'a', coffeeId: 0 }], [{ bagId: 'a', coffeeId: '1' }], [{ bagId: 'a', stage: 'open', roaster: 1 }], [{ bagId: 'a', stage: 'open', gift: 'on' }]
  ])('refuses %j', (raw) => {
    expect(() => parseBagRows(raw)).toThrow(BagBatchError);
  });
});

describe('commitBags', () => {
  it('creates and links, records the batch and stamps it once', () => {
    const db = make([bean('a'), bean('b', { name: 'Halo' })], [brew('a', '2026-03-05T08:00:00.000Z')], [origin('a', { country: 'Kenya', processing: 'Washed' })]);
    const halo = coffee(db);
    const out = commitBags(db, [{ bagId: 'a', stage: 'open' }, { bagId: 'b', coffeeId: halo }]);
    expect(out).toMatchObject({ created: 1, linked: 1 });
    const [made] = rows(db, `SELECT * FROM coffees WHERE id <> ${halo}`);
    expect(made).toMatchObject({ coffee_name: 'a', status: 'open', origin: 'Kenya', processing: 'Washed' });
    expect(made.updated_at).toBe(made.created_at);
    const [batch] = rows(db, `SELECT * FROM bq_batches`);
    expect(batch).toMatchObject({ id: out.batchId, kind: 'coffees', import_id: null, at: Date.parse(made.created_at as string) });
    expect(JSON.parse(batch.data as string)).toEqual({ created: [{ coffeeId: made.id, bagId: 'a' }], linked: [{ coffeeId: halo, bagId: 'b' }] });
    expect(lastCoffeeBatch(db)).toMatchObject({ created: 1, linked: 1 });
  });

  it('a later import does not touch updated_at', () => {
    const db = make([bean('a')]);
    commitBags(db, create('a'));
    load(db, [bean('a')], [], [origin('a', { country: 'Kenya', region: 'Nyeri' })]);
    const [made] = rows(db, `SELECT * FROM coffees`);
    expect(made).toMatchObject({ region: 'Nyeri' });
    expect(made.updated_at).toBe(made.created_at);
  });

  it('fills origin details on created coffees only', () => {
    const db = make([bean('a'), bean('b', { name: 'Halo' })], [], [origin('a', { country: '🇰🇪 Kenya' }), origin('b', { country: 'Peru' })]);
    const halo = coffee(db);
    commitBags(db, [{ bagId: 'a', stage: 'backlog' }, { bagId: 'b', coffeeId: halo }]);
    expect(rows(db, `SELECT origin FROM coffees ORDER BY id`)).toEqual([{ origin: null }, { origin: 'Kenya' }]);
  });

  it('split bag is one coffee with every part linked', () => {
    const split = (id: string) => bean(id, { name: 'Split', frozenGroupId: 'g' });
    const db = make([split('p1'), split('p2'), split('p3')]);
    commitBags(db, create('p2'));
    expect(count(db, 'coffees')).toBe(1);
    expect(rows(db, `SELECT DISTINCT coffee_id FROM beanconqueror_beans`)).toHaveLength(1);
    expect(countUnmatchedBeanConquerorBeans(db)).toBe(0);
  });

  it('a spelling already in the account or earlier in the batch wins', () => {
    const db = make([
      bean('a', { roaster: 'ACME coffee' }), bean('b', { roaster: 'Fennel Roasters' }), bean('c', { roaster: 'fennel' }),
      bean('d', { roaster: null }), bean('e', { roaster: 'Кофе' }), bean('f', { roaster: 'Чай' }), bean('g', { roaster: ' кофе ' })
    ]);
    coffee(db);
    commitBags(db, [...create('a', 'b', 'c'), { bagId: 'd', stage: 'backlog', roaster: ' acme ' }, ...create('e', 'f', 'g')]);
    expect(rows(db, `SELECT coffee_name n, roaster FROM coffees WHERE coffee_name <> 'Halo' ORDER BY id`).map((r) => r.roaster))
      .toEqual(['Acme', 'Fennel Roasters', 'Fennel Roasters', 'Acme', 'Кофе', 'Чай', 'Кофе']);
  });

  it('accents alone do not make another roaster; other letters are compared as typed', () => {
    const db = make([
      bean('a', { roaster: 'Cafe X' }), bean('b', { roaster: 'Żółw' }), bean('c', { roaster: 'W' }),
      bean('d', { roaster: 'Кофе 1' }), bean('e', { roaster: 'Чай 1' }), bean('f', { roaster: 'Bønne' }), bean('g', { roaster: 'Bnne' })
    ]);
    coffee(db, { roaster: 'Café X' });
    commitBags(db, create('a', 'b', 'c', 'd', 'e', 'f', 'g'));
    expect(rows(db, `SELECT roaster FROM coffees WHERE coffee_name <> 'Halo' ORDER BY id`).map((r) => r.roaster))
      .toEqual(['Café X', 'Żółw', 'W', 'Кофе 1', 'Чай 1', 'Bønne', 'Bnne']);
  });

  it('stores the spelling the list shows, whatever order the rows come in', () => {
    const db = make([
      bean('a', { roaster: 'Fennel Roasters', bcCreatedAt: '2026-01-01' }), bean('b', { roaster: 'fennel', bcCreatedAt: '2026-02-01' })
    ]);
    expect(getReviewBags(db).map((r) => r.roaster)).toEqual(['Fennel Roasters', 'Fennel Roasters']);
    commitBags(db, create('b', 'a'));
    expect(rows(db, `SELECT DISTINCT roaster FROM coffees`)).toEqual([{ roaster: 'Fennel Roasters' }]);
  });

  it.each<[string, (db: Db) => BagRow[], RegExp]>([
    ['an empty list', () => [], /No bags/],
    ['a bag twice', () => [{ bagId: 'p1', stage: 'open' }, { bagId: 'p2', stage: 'open' }], /^Split: /],
    ['a coffee twice', (db) => { const id = coffee(db); return [{ bagId: 'a', coffeeId: id }, { bagId: 'b', coffeeId: id }]; }, /^b: /],
    ['a missing roaster', () => create('noRoaster'), /^noRoaster: /],
    ['a linked bag', (db) => { linkBeanConquerorBean(db, 'b', coffee(db)); return create('a', 'b'); }, /^b: .*linked/],
    ['a dismissed bag', (db) => { dismissBeanConquerorBean(db, 'b'); return create('a', 'b'); }, /^b: .*dismissed/],
    ['a bag that is gone', () => create('a', 'nope'), /no longer exists/],
    ['a coffee that is gone', () => [{ bagId: 'a', stage: 'open' }, { bagId: 'b', coffeeId: 999 }], /^b: That coffee no longer exists/],
    ['a coffee that is taken', (db) => { const id = coffee(db); linkBeanConquerorBean(db, 'a', id); return [{ bagId: 'b', coffeeId: id }]; }, /^b: .*already linked/]
  ])('refuses %s', (_, setup, message) => {
    const db = make([bean('a'), bean('b'), bean('noRoaster', { roaster: null }), bean('p1', { name: 'Split', frozenGroupId: 'g' }), bean('p2', { name: 'Split', frozenGroupId: 'g' })]);
    const list = setup(db);
    const before = count(db, 'coffees');
    expect(() => commitBags(db, list)).toThrow(BagBatchError);
    expect(() => commitBags(db, list)).toThrow(message);
    expect(count(db, 'coffees')).toBe(before);
    expect(count(db, 'bq_batches')).toBe(0);
    expect(rows(db, `SELECT * FROM beanconqueror_beans WHERE reviewed_at IS NOT NULL`)).toEqual([]);
  });

  it('all or nothing', () => {
    const db = make([bean('a'), bean('b'), bean('c')]);
    dismissBeanConquerorBean(db, 'b');
    expect(() => commitBags(db, create('a', 'b', 'c'))).toThrow(/^b: /);
    expect(count(db, 'coffees')).toBe(0);
    expect(countUnmatchedBeanConquerorBeans(db)).toBe(2);
  });

  it('a second submit of the same rows writes nothing', () => {
    const db = make([bean('a'), bean('b')]);
    commitBags(db, create('a', 'b'));
    expect(() => commitBags(db, create('a', 'b'))).toThrow(/^a: /);
    expect(count(db, 'coffees')).toBe(2);
    expect(count(db, 'bq_batches')).toBe(1);
  });

  it('nests in the caller\'s transaction', () => {
    const db = make([bean('a')]);
    db.exec('BEGIN');
    commitBags(db, create('a'));
    expect(() => commitBags(db, create('a'))).toThrow(BagBatchError);
    expect(count(db, 'coffees')).toBe(1);
    db.exec('ROLLBACK');
    expect(count(db, 'coffees')).toBe(0);
  });

  it('deleting a coffee brings its bag back already looked at, so it starts unticked', () => {
    const db = make([bean('a')]);
    commitBags(db, create('a'));
    db.prepare(`UPDATE beanconqueror_beans SET reviewed_at = NULL`).run();
    deleteCoffee(db, rows(db, `SELECT id FROM coffees`)[0].id as number);
    expect(getReviewBags(db)).toMatchObject([{ id: 'a', reviewed: true }]);
  });

  it('marks every bag still waiting, and unlinking marks too', () => {
    const db = make([bean('a'), bean('left'), bean('gone')]);
    dismissBeanConquerorBean(db, 'gone');
    commitBags(db, create('a'));
    const reviewed = () => rows(db, `SELECT id FROM beanconqueror_beans WHERE reviewed_at IS NOT NULL ORDER BY id`).map((r) => r.id);
    expect(reviewed()).toEqual(['a', 'left']);
    expect(getReviewBags(db)).toMatchObject([{ id: 'left', reviewed: true }]);
    db.prepare(`UPDATE beanconqueror_beans SET reviewed_at = NULL`).run();
    unlinkBeanConquerorBean(db, rows(db, `SELECT id FROM coffees`)[0].id as number);
    expect(reviewed()).toEqual(['a']);
  });

  it('junk fields are left blank', () => {
    const db = make(
      [bean('a', { url: 'www.x.example', customDegreeOfRoast: 'Omni' })], [],
      [origin('a', { country: 'Kenya', elevation: 'high', harvested: 'spring' })]
    );
    commitBags(db, create('a'));
    expect(rows(db, `SELECT product_url, elevation, harvest_time, roast_level, rest_days_low, origin FROM coffees`))
      .toEqual([{ product_url: null, elevation: null, harvest_time: null, roast_level: null, rest_days_low: null, origin: 'Kenya' }]);
  });

  it('odd and identical names', () => {
    const names = [`"Quoted" 'n' ; DROP`, '🔥🔥', 'x'.repeat(210), 'Twin', 'Twin'];
    const db = make(names.map((name, i) => bean(`b${i}`, { name })));
    commitBags(db, create(...names.map((_, i) => `b${i}`)));
    const made = rows(db, `SELECT coffee_name, slug FROM coffees ORDER BY id`);
    expect(made.map((r) => r.coffee_name)).toEqual(names);
    expect(new Set(made.map((r) => r.slug)).size).toBe(5);
  });

  it('full mock: 1,327 bags in one batch under 2 s', async () => {
    const { zipFiles } = mockEspressoExport({ size: 'full' });
    const db = createDb(':memory:');
    importBeanConquerorData(db, parseBeanConquerorJson(await readBeanConquerorZip(await zipOf(zipFiles))));
    const list: BagRow[] = getReviewBags(db).map((b) => ({ bagId: b.id, stage: b.stage, roaster: b.roaster || 'Unknown' }));
    expect(list).toHaveLength(1327);
    const start = performance.now();
    const out = commitBags(db, list);
    const ms = performance.now() - start;
    process.stdout.write(`full mock commitBags: ${Math.round(ms)} ms\n`);
    expect(out.created).toBe(1327);
    expect(ms).toBeLessThan(2000);
  }, 30_000);
});

describe('autoCreate', () => {
  const ids = (db: Db) => rows(db, `SELECT id FROM beanconqueror_beans`).map((r) => r.id as string);

  it('creates only all-new bags that need no decision, and marks every waiting bag', () => {
    const db = make([bean('older', { name: 'Older' })]);
    coffee(db, { coffee_name: 'Strong', roast_date: '2026-03-02' });
    coffee(db, { coffee_name: 'Weak' });
    linkBeanConquerorBean(db, 'older', coffee(db, { coffee_name: 'Older', roast_date: '2026-03-01' }));
    const before = ids(db);
    load(db, [
      bean('new', { name: 'Fresh one' }), bean('noRoaster', { roaster: null }), bean('strong', { name: 'Strong' }),
      bean('weak', { name: 'Weak' }), bean('have', { name: 'Older' }), bean('twin1', { name: 'Pair' }), bean('twin2', { name: 'Pair' }),
      bean('part1', { name: 'Old bag', frozenGroupId: 'g' })
    ]);
    load(db, [bean('part2', { name: 'Old bag', frozenGroupId: 'g' })]);
    const fresh = ids(db).filter((id) => !before.includes(id) && id !== 'part1');
    const coffees = count(db, 'coffees');
    const out = autoCreate(db, fresh, 7);
    expect(out).toMatchObject({ created: 2, waiting: 6 });
    expect(rows(db, `SELECT coffee_name FROM coffees ORDER BY id`).slice(coffees).map((r) => r.coffee_name).sort()).toEqual(['Fresh one', 'Pair']);
    expect(rows(db, `SELECT import_id FROM bq_batches WHERE id = ${out.batchId}`)).toEqual([{ import_id: 7 }]);
    // `older` was already linked, so it is not waiting.
    expect(rows(db, `SELECT id FROM beanconqueror_beans WHERE reviewed_at IS NULL`)).toEqual([{ id: 'older' }]);
  });

  it('matches under the account spelling of the roaster, so a tracked coffee is not doubled', () => {
    const db = make([bean('a', { name: 'Halo', roaster: 'Fennel' })]);
    const halo = coffee(db, { roaster: 'Fennel Roasters' });
    const [shown] = getReviewBags(db);
    expect(shown.roaster).toBe('Fennel Roasters');
    expect(classifyBags([shown], getMatchCoffees(db)).get('a')).toMatchObject({ kind: 'link', coffeeId: halo });
    expect(autoCreate(db, ['a'], 1)).toEqual({ batchId: null, created: 0, waiting: 1 });
    expect(count(db, 'coffees')).toBe(1);
  });

  it('two new bags of one roast under two spellings are twins', () => {
    const db = make([bean('a', { name: 'Halo', roaster: 'Fennel' }), bean('b', { name: 'Halo', roaster: 'Fennel Roasters' })]);
    expect(autoCreate(db, ['a', 'b'], 1)).toMatchObject({ created: 1, waiting: 1 });
  });

  it('records no batch when there is nothing to create', () => {
    const db = make([bean('a', { roaster: null })]);
    expect(autoCreate(db, ['a'], 1)).toEqual({ batchId: null, created: 0, waiting: 1 });
    expect(count(db, 'bq_batches')).toBe(0);
    expect(getReviewBags(db)[0].reviewed).toBe(true);
  });
});

describe('flag origin', () => {
  it('standardizing drops flag emoji', () => {
    expect(standardizeField('origin', '🇪🇹 Ethiopia')).toEqual({ value: 'Ethiopia' });
    expect(standardizeField('origin', '🇪🇹')).toEqual({ value: null });
  });
});
