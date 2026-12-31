import { describe, it, expect } from 'vitest';

// Own in-memory DB for this file (getDb is a per-account connection).

import { getDb } from '#lib/server/db.ts';
import { localToday } from '#lib/server/insights/time.ts';
import { loadFacts } from '#lib/server/insights/facts.ts';
import { trophyCase, gearArchive } from '#lib/server/insights/trophies.ts';
import { setCostHiding } from '#lib/server/costHiding.ts';
import { saveGearDetails } from '#lib/server/gearDetails.ts';
import { setBrewerType } from '#lib/server/brewGear.ts';
import { saveGrinderBurrs } from '#lib/server/burrs.ts';
import { load } from './+page.server';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const run = (canEdit = false) => load({ params: { username: "x" }, locals: { canEdit } } as never) as any;

describe('/gear load', () => {
  it('an empty database has no trophies', () => {
    expect(run().trophies).toEqual([]);
  });

  it('returns the all-time trophies: brews match trophyCase with no period', () => {
    const db = getDb();
    const today = localToday();
    db.exec(`INSERT OR REPLACE INTO beanconqueror_methods (id, name, imported_at) VALUES ('m1', 'V60', '${today}')`);
    const ins = db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, ground_coffee_g, rating, preparation_id, imported_at) VALUES (?, 15, 8, 'm1', ?)`);
    ins.run(`${today}T15:00:00.000Z`, today);
    ins.run('2020-01-01T15:00:00.000Z', today);
    const v60 = run().trophies.find((x: { key: string }) => x.key === 'dripper-v60');
    const all = trophyCase(loadFacts(db).brews, gearArchive(db), today).find((x) => x.key === 'dripper-v60')!;
    expect(v60.brews).toBe(2);
    expect(v60.brews).toBe(all.brews);
  });

  it('gives every card a Stats link, unrated grinders too', () => {
    const db = getDb();
    const today = localToday();
    db.exec(`INSERT OR REPLACE INTO beanconqueror_methods (id, name, imported_at) VALUES ('m9', 'Unrated Dripper', '${today}')`);
    db.exec(`INSERT OR REPLACE INTO beanconqueror_grinders (id, name, imported_at) VALUES ('g1', 'Rated Mill', '${today}'), ('g2', 'Unrated Mill', '${today}')`);
    const ins = db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, ground_coffee_g, rating, preparation_id, mill_id, imported_at) VALUES (?, 15, ?, ?, ?, ?)`);
    ins.run(`${today}T16:00:00.000Z`, null, 'm9', 'g2', today); // no rating
    ins.run(`${today}T16:00:01.000Z`, 8, 'm1', 'g1', today);
    const d = run();
    const key = (n: string) => d.trophies.find((x: { name: string }) => x.name === n).key;
    expect(d.statsLinks[key('Unrated Dripper')]).toBe('/stats?brewer=Unrated+Dripper');
    expect(d.statsLinks[key('Rated Mill')]).toBe('/stats?grinder=rated-mill');
    expect(d.statsLinks[key('Unrated Mill')]).toBe('/stats?grinder=unrated-mill');
  });

  it('a machine card links to machine=<slug>, a soup brewer to soupbrewer=<slug>', () => {
    const db = getDb();
    const today = localToday();
    db.exec(`INSERT OR REPLACE INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES ('m40', 'Harbor Twin', 'ESPRESSO', '${today}'), ('m41', 'Ladle', 'ESPRESSO', '${today}')`);
    setBrewerType(db, 'Ladle', 'soup');
    const ins = db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, ground_coffee_g, preparation_id, imported_at) VALUES (?, 18, ?, ?)`);
    ins.run(`${today}T17:00:00.000Z`, 'm40', today);
    ins.run(`${today}T17:00:01.000Z`, 'm41', today);
    const d = run();
    const key = (n: string) => d.trophies.find((x: { name: string }) => x.name === n).key;
    expect(d.statsLinks[key('Harbor Twin')]).toBe('/stats?machine=harbor-twin');
    expect(d.statsLinks[key('Ladle')]).toBe('/stats?soupbrewer=ladle');
  });

  it('doubleFilter counts brews with two filters ticked and links the first one\'s filter card; null when none', () => {
    const db = getDb();
    const today = localToday();
    expect(run().doubleFilter).toBeNull();
    db.exec(`INSERT OR REPLACE INTO beanconqueror_methods (id, name, imported_at) VALUES ('m30', 'Wave', '${today}')`);
    db.exec(`INSERT INTO beanconqueror_method_tools (uuid, method_id, name) VALUES ('ta', 'm30', 'Abaca'), ('tb', 'm30', 'Abaca+')`);
    db.prepare(`INSERT INTO beanconqueror_brews (bc_uuid, bc_created_at, ground_coffee_g, preparation_id, imported_at) VALUES ('bw1', ?, 15, 'm30', ?)`).run(`${today}T10:00:00.000Z`, today);
    db.prepare(`INSERT INTO beanconqueror_brews (bc_uuid, bc_created_at, ground_coffee_g, preparation_id, imported_at) VALUES ('bw2', ?, 15, 'm30', ?)`).run(`${today}T11:00:00.000Z`, today);
    // bw1 ticks both filters; bw2 only Abaca, so Abaca has a card to link to (a two-filter brew counts toward no filter card).
    db.exec(`INSERT INTO beanconqueror_brew_tools (brew_uuid, tool_uuid) VALUES ('bw1', 'ta'), ('bw1', 'tb'), ('bw2', 'ta')`);
    expect(run().doubleFilter).toEqual({ brews: 1, firstKey: 'filter-abaca' });
  });

  it('doubleFilter ignores a shot with two puck papers ticked', () => {
    const db = getDb();
    const today = localToday();
    db.exec(`DELETE FROM beanconqueror_brew_tools`);
    db.exec(`INSERT OR REPLACE INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES ('m32', 'Linea', 'ESPRESSO', '${today}')`);
    db.exec(`INSERT INTO beanconqueror_method_tools (uuid, method_id, name) VALUES ('te', 'm32', 'Puck paper top'), ('tf', 'm32', 'Puck paper bottom')`);
    db.prepare(`INSERT INTO beanconqueror_brews (bc_uuid, bc_created_at, ground_coffee_g, preparation_id, imported_at) VALUES ('bw4', ?, 18, 'm32', ?)`).run(`${today}T13:00:00.000Z`, today);
    db.exec(`INSERT INTO beanconqueror_brew_tools (brew_uuid, tool_uuid) VALUES ('bw4', 'te'), ('bw4', 'tf')`);
    expect(run().doubleFilter).toBeNull();
  });

  it('doubleFilter has no link when none of the two-filter brews\' filters has a card', () => {
    const db = getDb();
    db.exec(`DELETE FROM beanconqueror_brew_tools WHERE brew_uuid IN ('bw1', 'bw2')`);
    const today = localToday();
    db.exec(`INSERT OR REPLACE INTO beanconqueror_methods (id, name, imported_at) VALUES ('m31', 'Kalita', '${today}')`);
    db.exec(`INSERT INTO beanconqueror_method_tools (uuid, method_id, name) VALUES ('tc', 'm31', 'Zeta'), ('td', 'm31', 'Zeta+')`);
    db.prepare(`INSERT INTO beanconqueror_brews (bc_uuid, bc_created_at, ground_coffee_g, preparation_id, imported_at) VALUES ('bw3', ?, 15, 'm31', ?)`).run(`${today}T12:00:00.000Z`, today);
    db.exec(`INSERT INTO beanconqueror_brew_tools (brew_uuid, tool_uuid) VALUES ('bw3', 'tc'), ('bw3', 'td')`);
    expect(run().doubleFilter).toEqual({ brews: 1, firstKey: null });
  });
});

describe('/gear with stats costs hidden', () => {
  it('the gear cost is gone for a visitor, kept for the account editor, and back when off', () => {
    const db = getDb();
    db.exec(`INSERT OR REPLACE INTO beanconqueror_methods (id, name, imported_at) VALUES ('mc', 'Costly Dripper', '2026-01-01')`);
    db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, ground_coffee_g, rating, preparation_id, imported_at) VALUES ('2026-01-01T15:00:00.000Z', 15, 8, 'mc', '2026-01-01')`).run();
    saveGearDetails(db, { kind: 'dripper', name: 'Costly Dripper', values: { brand: 'Acme', cost: 42 }, imageUrl: null });
    const cost = (d: any) => d.trophies.find((t: any) => t.name === 'Costly Dripper').values.cost;
    expect(cost(run())).toBe(42);
    setCostHiding(db, { all: true, backlog: false, stats: true });
    const v = run();
    expect(v.hideCosts).toBe(true);
    expect(cost(v)).toBeUndefined();
    expect(v.trophies.find((t: any) => t.name === 'Costly Dripper').values.brand).toBe('Acme');
    expect(cost(run(true))).toBe(42);
    setCostHiding(db, { all: false, backlog: false, stats: true });
    expect(cost(run())).toBe(42);
  });
});

describe('/gear burr sets (#189)', () => {
  it('cards for unused sets, grinderBurrs and burrSets; hidden costs stay hidden from visitors', () => {
    const db = getDb();
    db.exec(`INSERT INTO beanconqueror_grinders (id, name, imported_at) VALUES ('gb', 'Burr Mill', 'x');
      INSERT OR REPLACE INTO beanconqueror_methods (id, name, imported_at) VALUES ('mbm', 'Burr Cone', 'x');
      INSERT INTO beanconqueror_brews (bc_created_at, mill_id, preparation_id, imported_at) VALUES ('2026-01-02T15:00:00.000Z', 'gb', 'mbm', 'x');
      INSERT INTO tool_kinds (name, kind, updated_at) VALUES ('Spare set', 'burrs', 'x')`);
    const history = [{ burrs: 'Daily set', from: null }];
    saveGrinderBurrs(db, 'Burr Mill', { sets: ['Daily set'], history });
    saveGearDetails(db, { kind: 'burrs', name: 'Daily set', values: { burrName: 'Daily', cost: 80 }, imageUrl: null });
    saveGearDetails(db, { kind: 'grinder', name: 'Burr Mill', values: { burrName: 'Stock', cost: 300 }, imageUrl: null });
    const d = run();
    expect(d.grinderBurrs['Burr Mill']).toEqual({ sets: ['Daily set'], history, ticked: [] });
    expect(d.burrSets).toEqual([
      { name: 'Daily set', key: 'burrs-daily-set', values: { cost: 80 } }, // a stored burrName is not a burr set field
      { name: 'Spare set', key: 'burrs-spare-set', values: {} }
    ]);
    const mill = (v: any) => v.trophies.find((t: any) => t.name === 'Burr Mill');
    expect(d.statsLinks['burrs-spare-set']).toBeUndefined(); // no brews, no link
    expect(mill(d)).toMatchObject({ values: { cost: 300 }, ownValues: { burrName: 'Stock', cost: 300 }, burrs: { name: 'Daily set' } });
    setCostHiding(db, { all: true, backlog: false, stats: true });
    const v = run();
    expect(mill(v).values).toEqual({});
    expect(mill(v).ownValues).toEqual({ burrName: 'Stock' });
    expect(v.burrSets[0].values).toEqual({});
    expect(JSON.stringify(v)).not.toContain('"cost":');
    setCostHiding(db, { all: false, backlog: false, stats: true });
  });
});
