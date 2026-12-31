import { describe, it, expect } from 'vitest';
import { setBrewingZone } from '#lib/localDate.ts';
import { createDb, setHouseholdSize } from '#lib/server/db.ts';
import { dialInIds, onceDialed } from '#lib/server/insights/dialed.ts';
import { setCostHiding } from '#lib/server/costHiding.ts';
import { POOL } from './pool';
import { recap } from './recap';
import { loadYear, toGenCtx, dataStamp } from './year';
import { readScale, saveReadScales, setBqScale } from '../bqScales';

function seed() {
  const db = createDb(':memory:');
  setBrewingZone('America/Denver'); // createDb pins UTC for an empty db
  const now = '2026-10-09T00:00:00.000Z';
  const coffee = db.prepare(`INSERT INTO coffees (roaster, coffee_name, slug, decaf, created_at, updated_at) VALUES ('R', ?, ?, ?, '2025-01-01', '2025-01-01')`);
  const reg = coffee.run('Reg', 'r-reg', 0).lastInsertRowid;
  const dec = coffee.run('Dec', 'r-dec', 1).lastInsertRowid;
  const bean = db.prepare(`INSERT INTO beanconqueror_beans (id, name, imported_at, coffee_id) VALUES (?, ?, ?, ?)`);
  bean.run('b1', 'Reg', now, reg);
  bean.run('b2', 'Dec', now, dec);
  const brew = db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, ground_coffee_g, rating, imported_at) VALUES (?, ?, 15, 8, ?)`);
  const add = (at: string, bean: string) => brew.run(at, bean, now);
  add('2025-12-31T23:30:00.000Z', 'b1');
  add('2026-01-01T00:10:00.000Z', 'b1');
  add('2026-07-01T09:00:00.000Z', 'b2');
  add('2027-01-01T00:05:00.000Z', 'b1');
  return { db, add };
}

describe('loadYear', () => {
  it('the calendar year by local wall date, decaf included', () => {
    const y = loadYear(seed().db, 2026, '2027-02-01', false)!;
    expect(y.brews.map((b) => b.localDate)).toEqual(['2026-01-01', '2026-07-01']);
    expect(y.brews.some((b) => b.decaf)).toBe(true);
    expect(y.period).toEqual({ start: '2026-01-01', end: '2026-12-31' });
    expect(y.prevBrews.map((b) => b.localDate)).toEqual(['2025-12-31']);
  });
  it('espresso tool cards stay out of the recap trophies', () => {
    const { db } = seed();
    db.prepare(`INSERT INTO beanconqueror_methods (id, name, preparation_style, preparation_tools, imported_at) VALUES ('m1', 'Linea', 'ESPRESSO', '', '2026-10-09')`).run();
    db.prepare(`INSERT INTO beanconqueror_method_tools (uuid, method_id, name) VALUES ('t1', 'm1', 'VST 18g basket')`).run();
    db.prepare(`UPDATE beanconqueror_brews SET bc_uuid = 'u1', preparation_id = 'm1' WHERE bc_created_at = '2026-01-01T00:10:00.000Z'`).run();
    db.prepare(`INSERT INTO beanconqueror_brew_tools (brew_uuid, tool_uuid) VALUES ('u1', 't1')`).run();
    expect(loadYear(db, 2026, '2027-02-01', false)!.trophies.map((t) => t.kind)).toEqual(['dripper']);
  });
  it('burr set cards stay out of the recap trophies (#189)', () => {
    const { db } = seed();
    db.exec(`INSERT INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES ('m1', 'V60', 'POUR OVER', 'x');
      INSERT INTO beanconqueror_method_tools (uuid, method_id, name) VALUES ('t1', 'm1', 'Burr set A');
      UPDATE beanconqueror_brews SET bc_uuid = 'u1', preparation_id = 'm1' WHERE bc_created_at = '2026-01-01T00:10:00.000Z';
      INSERT INTO beanconqueror_brew_tools (brew_uuid, tool_uuid) VALUES ('u1', 't1')`);
    expect(loadYear(db, 2026, '2027-02-01', false)!.trophies.map((t) => t.kind)).not.toContain('burrs');
  });
  it('23:30 Dec 31 brew counts in its own year', () => {
    expect(loadYear(seed().db, 2025, '2027-02-01', false)!.brews).toHaveLength(1);
  });
  it('preview year ends today; no brews = null', () => {
    const { db } = seed();
    expect(loadYear(db, 2027, '2027-01-01', true)!.period).toEqual({ start: '2027-01-01', end: '2027-01-01' });
    expect(loadYear(db, 2024, '2027-02-01', false)).toBeNull();
  });
  it('toGenCtx: scored brews, every-rating allBrews, history-wide dial-in and dataStart', () => {
    const y = loadYear(seed().db, 2026, '2027-02-01', false)!;
    const g = toGenCtx(y);
    expect(g.brews).toBe(y.scored);
    expect(g.allBrews).toBe(y.brews);
    expect(g.wholeBrews).toBe(y.brews);
    expect(g.prevBrews).toEqual(onceDialed(y.prevBrews, dialInIds(y.everyBrew)));
    expect(g.dataStart).toBe('2025-12-31');
    expect(g.period).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(g.ratings).toBe('current');
  });
});

describe('dataStamp', () => {
  it('changes on a brew insert, a coffee edit and a household size change', () => {
    const { db, add } = seed();
    const seen = [dataStamp(db)];
    add('2026-08-01T09:00:00.000Z', 'b1');
    seen.push(dataStamp(db));
    db.prepare(`UPDATE coffees SET updated_at = '2026-11-01' WHERE slug = 'r-reg'`).run();
    seen.push(dataStamp(db));
    setHouseholdSize(db, 3);
    seen.push(dataStamp(db));
    expect(new Set(seen).size).toBe(4);
  });
  it('changes when a BQ brew scale rewrites ratings', () => {
    const { db } = seed();
    const nothingSaved = dataStamp(db);
    saveReadScales(db, { bean: readScale(10, 0.5, []), brew: readScale(10, 0.5, []) });
    const read = dataStamp(db);
    expect(read).not.toBe(nothingSaved);
    expect(setBqScale(db, 'brew', { max: 20, step: 1 })).toBeNull();
    expect(dataStamp(db)).not.toBe(read);
  });
  it('changes when "Hide costs in stats" turns on, so a cached card with a cost is never served', () => {
    const { db } = seed();
    const shown = dataStamp(db);
    setCostHiding(db, { all: true, backlog: false, stats: true });
    const hidden = dataStamp(db);
    expect(hidden).not.toBe(shown);
    setCostHiding(db, { all: false, backlog: false, stats: true }); // parent off: nothing hidden
    expect(dataStamp(db)).toBe(shown);
  });
});

describe('loadYear with stats costs hidden', () => {
  it('has no bag cost or cost per brew, so the recap has no cost line; off brings them back', () => {
    const { db } = seed();
    db.prepare(`UPDATE coffees SET cost = 20, amount_g = 250`).run();
    expect(loadYear(db, 2026, '2027-02-01', false)!.brews.some((b) => b.costPerBrew !== null)).toBe(true);
    setCostHiding(db, { all: true, backlog: false, stats: true });
    const y = loadYear(db, 2026, '2027-02-01', false)!;
    expect(y.brews.every((b) => b.costPerBrew === null)).toBe(true);
    expect(y.bags.every((b) => b.cost === null)).toBe(true);
  });

  it('the recap pool has no price, spend or best-value fact and no "$" in any slide; with costs shown they exist', () => {
    const { db, add } = seed();
    db.prepare(`UPDATE coffees SET cost = 20, amount_g = 250, roast_date = '2026-02-01'`).run();
    for (let i = 0; i < 12; i++) add(`2026-0${1 + (i % 6)}-1${i % 9}T09:00:00.000Z`, i % 2 ? 'b1' : 'b2');
    const ids = () => { const y = loadYear(db, 2026, '2027-02-01', false)!; return POOL.filter((f) => f.run(y) !== null).map((f) => f.id); };
    expect(ids()).toContain('price'); // guards the test: the fact exists while costs are shown
    setCostHiding(db, { all: true, backlog: false, stats: true });
    expect(ids()).not.toEqual(expect.arrayContaining(['price']));
    expect(ids().filter((id) => ['price', 'spend', 'best-value'].includes(id))).toEqual([]);
    const r = recap(db, 2026, { today: '2027-02-01', preview: true, freeze: false })!;
    expect(r.slides.map((x) => x.id).filter((id) => ['price', 'spend', 'best-value'].includes(id))).toEqual([]);
    expect(JSON.stringify(r)).not.toContain('$');
  });
});
