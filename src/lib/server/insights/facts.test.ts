import { describe, it, expect } from 'vitest';
import { setBrewingZone } from '#lib/localDate.ts';
import { parseMethod, restDays, costPerBrew, seconds, loadFacts, rpmOf, brewerType, accountBrewerWords, accountBrewerFacts, brewerWords, grindKey, grindValue, waitBucket, windowState, groupsOf, byGroup, tempC, grindOf, burrsOf, burrNames, loadFactsNoGear } from './facts';
import type { BrewFact } from './facts';
import type { BrewGroup } from '#lib/insightsUrl.ts';
import { createDb } from '#lib/server/db.ts';
import { FACT_TABLES } from '#lib/server/schema.ts';
import { loadPourFacts } from './pours';
import { gearArchive } from './trophies';
import { brewYears } from '../recaps/store';
import { constants } from 'node:sqlite';
import { setBrewerType } from '#lib/server/brewGear.ts';
import { saveGrinderBurrs } from '#lib/server/burrs.ts';
import { createCoffee } from '#lib/server/coffees.ts';
import { saveRoastLevels } from '#lib/server/roastLevels.ts';
import { createSubscription } from '#lib/server/subscriptions.ts';
import { getRatingSettings, saveRatingSettings, type RatingSettings } from '#lib/server/coffeeRating.ts';

// [name, preparation_tools, dripper, filter]: every prod method on 2026-10-09.
const METHODS: [string, string, string, string][] = [
  ['Alpha Switch - Cafec Abaca', 'Cafec Abaca filters', 'Alpha Switch', 'Cafec Abaca'],
  ['Alpha Switch - Cafec T90', 'Cafec T90 filters', 'Alpha Switch', 'Cafec T90'],
  ['Alpha Switch - Sibarist Fast', 'Sibarist Fast filters', 'Alpha Switch', 'Sibarist Fast'],
  ['Alpha Tritan - Cafec Abaca', 'Cafec Abaca filters', 'Alpha Tritan', 'Cafec Abaca'],
  ['CT62 - Cafec Abaca', 'Cafec Abaca filters', 'CT62', 'Cafec Abaca'],
  ['Gabi Master A', 'Kalita Wave 155 filters', 'Gabi Master A', 'Kalita Wave 155'],
  ['Graycano - Cafec Abaca', 'Cafec Abaca filters', 'Graycano', 'Cafec Abaca'],
  ['Graycano - Sibarist Fast', 'Sibarist Fast filters', 'Graycano', 'Sibarist Fast'],
  ['MK PRO V - Cafec Abaca', 'Cafec Abaca filters', 'MK PRO V', 'Cafec Abaca'],
  ['MK PRO V - Cafec T90', 'Cafec T90 filters', 'MK PRO V', 'Cafec T90'],
  ['MK PRO V - Sibarist Fast', 'Sibarist Fast filters', 'MK PRO V', 'Sibarist Fast'],
  ['OXO Rapid Brewer - Long Soup', '', 'OXO Rapid Brewer', 'Long Soup'],
  ['Origami - Cafec Abaca', 'Cafec Abaca filters', 'Origami', 'Cafec Abaca'],
  ['Origami - XBloom 155', 'XBloom 155 filters', 'Origami', 'XBloom 155'],
  ['V60 - Cafec Abaca', 'Cafec Abaca', 'V60', 'Cafec Abaca'],
  ['V60 - Cafec T90', 'Cafec T90 filters', 'V60', 'Cafec T90'],
  ['V60 - Sibarist Fast', 'Sibarist Fast filters', 'V60', 'Sibarist Fast'],
  ['V60 Kasuya - Cafec Abaca', 'Cafec Abaca filters', 'V60 Kasuya', 'Cafec Abaca'],
  ['V60 Kasuya - Sibarist Fast', 'Sibarist Fast filters', 'V60 Kasuya', 'Sibarist Fast'],
  ['V60 Neo - Cafec Abaca', 'Cafec Abaca filters', 'V60 Neo', 'Cafec Abaca'],
  ['V60 Neo - Cafec T90', 'Cafec T90 filters', 'V60 Neo', 'Cafec T90'],
  ['V60 Neo - Sibarist Fast', 'Sibarist Fast filters', 'V60 Neo', 'Sibarist Fast']
];

describe('parseMethod', () => {
  it('covers all 22 prod methods', () => expect(METHODS).toHaveLength(22));
  it.each(METHODS)('%s', (name, tools, dripper, filter) => expect(parseMethod(name, tools)).toEqual({ dripper, filter }));
  it('no " - ": filter from the tools, minus " filters"', () =>
    expect(parseMethod('Kalita Wave', 'Kalita Wave 185 filters')).toEqual({ dripper: 'Kalita Wave', filter: 'Kalita Wave 185' }));
  it('no " - " and no tools: no filter', () => expect(parseMethod('Aeropress', null)).toEqual({ dripper: 'Aeropress', filter: null }));
  it('no method', () => expect(parseMethod(null, null)).toEqual({ dripper: null, filter: null }));
});

describe('tempC', () => {
  it('reads 150-212 as °F, drops other values above 100 or at/below 0', () => {
    expect([tempC(92), tempC(100), tempC(null), tempC(0), tempC(-5)]).toEqual([92, 100, null, null, null]);
    expect([tempC(200), tempC(150), tempC(212)]).toEqual([93.3, 65.6, 100]);
    expect([tempC(101), tempC(149), tempC(213), tempC(300)]).toEqual([null, null, null, null]);
  });
});

describe('roast levels (#349)', () => {
  it('a fact carries the shown name, its step and the exact number, and a rename shows on the same connection', () => {
    const db = createDb(':memory:');
    const { id } = createCoffee(db, { roaster: 'Sey', coffee_name: 'K', origin: 'Kenya', roast_level: 'Nordic Light', processing: 'Washed', amount_g: 200, cost: 18, roast_date: '2026-01-01', frozen_start_date: null, frozen_end_date: null, rest_days_low: 5, rest_days_high: 10, image_url: null } as never);
    const bag = () => loadFacts(db).bags.find((b) => b.id === id)!;
    expect(bag()).toMatchObject({ roastLevel: 'Nordic Light', roastShown: 1.5, roastDegrees: 1.5 });
    expect(saveRoastLevels(db, new Map([[1.5, 'Cinnamon']]), 'on')).toBeNull();
    expect(bag()).toMatchObject({ roastLevel: 'Cinnamon', roastShown: 1.5 });
    expect(saveRoastLevels(db, new Map(), 'up')).toBeNull();
    expect(bag()).toMatchObject({ roastLevel: 'Nordic', roastShown: 2, roastDegrees: 1.5 });
  });
});

describe('restDays', () => {
  it('roast date to brew', () => expect(restDays('2026-09-01', null, null, '2026-09-21')).toBe(20));
  it('minus a finished freeze', () => expect(restDays('2026-09-01', '2026-09-05', '2026-09-15', '2026-09-21')).toBe(10));
  it('an open freeze runs to the brew', () => expect(restDays('2026-09-01', '2026-09-10', null, '2026-09-21')).toBe(9));
  it('a freeze ending after the brew counts up to the brew', () =>
    expect(restDays('2026-09-01', '2026-09-10', '2026-09-30', '2026-09-21')).toBe(9));
  it('a freeze after the brew is ignored', () => expect(restDays('2026-09-01', '2026-09-25', null, '2026-09-21')).toBe(20));
  it('no roast date', () => expect(restDays(null, null, null, '2026-09-21')).toBeNull());
});

describe('costPerBrew', () => {
  it('dose × cost per gram', () => expect(costPerBrew(15, 30, 250)).toBeCloseTo(1.8));
  it('null without a usable cost, amount or dose', () => {
    expect(costPerBrew(15, 0, 250)).toBeNull();
    expect(costPerBrew(15, null, 250)).toBeNull();
    expect(costPerBrew(15, 30, null)).toBeNull();
    expect(costPerBrew(15, 30, 0)).toBeNull();
    expect(costPerBrew(null, 30, 250)).toBeNull();
  });
});

describe('seconds', () => {
  it('reads Bean Conqueror text seconds; 0 means not entered', () => {
    expect(seconds('100')).toBe(100);
    expect(seconds('0')).toBeNull();
    expect(seconds('')).toBeNull();
    expect(seconds(null)).toBeNull();
    expect(seconds('abc')).toBeNull();
  });
});

describe('brewerType', () => {
  it('maps Bean Conqueror styles', () => {
    expect(brewerType('POUR OVER')).toBe('pourover');
    expect(brewerType('espresso')).toBe('espresso');
    expect(brewerType('FULL_IMMERSION')).toBe('immersion');
    expect(brewerType('FULL IMMERSION')).toBe('immersion');
    expect(brewerType('PERCOLATION')).toBe('batch');
    expect(brewerType(null)).toBe('other');
    expect(brewerType('WHATEVER')).toBe('other');
  });
  it('an override wins over the style', () => expect(brewerType('POUR OVER', 'soup')).toBe('soup'));
});

describe('brew type from gear details', () => {
  function espressoDb() {
    const db = createDb(':memory:');
    setBrewingZone('America/Denver');
    const now = '2026-10-09T00:00:00.000Z';
    db.prepare(`INSERT INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES ('e1', 'OXO Rapid Brewer - Long Soup', 'ESPRESSO', ?), ('e2', 'OXO Rapid Brewer - Filter', 'POUR OVER', ?)`).run(now, now);
    const ins = db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, preparation_id, ground_coffee_g, water_amount_g, beverage_quantity, bloom_time, first_drip_time, imported_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    ins.run('2026-07-01T08:00:01.000Z', 'e1', 18, 0, 36.4, '6', '4', now);
    ins.run('2026-07-02T08:00:01.000Z', 'e1', 18, 0, 0, '0', '0', now);
    ins.run('2026-07-03T08:00:01.000Z', 'e2', 20, 100, 0, null, null, now);
    ins.run('2026-07-04T08:00:01.000Z', 'e2', 20, 100, 80, null, null, now);
    ins.run('2026-07-05T08:00:01.000Z', 'e2', 15, 250, 220, '30', null, now);
    return { db, now };
  }
  it('an espresso-styled method is espresso without an override; its shot facts load', () => {
    const [a, b] = loadFacts(espressoDb().db).brews;
    expect(a.brewerType).toBe('espresso');
    expect(a).toMatchObject({ yieldG: 36.4, preinfusionSeconds: 6, bloomSeconds: null, firstDripSeconds: 4, volumeG: 36.4 });
    expect(a.ratio).toBeCloseTo(2.022, 3);
    expect(b).toMatchObject({ yieldG: null, ratio: null });
  });
  it('a dripper override applies to every method on that dripper', () => {
    const { db } = espressoDb();
    setBrewerType(db, 'OXO Rapid Brewer', 'soup');
    const brews = loadFacts(db).brews;
    expect(brews.map((b) => b.brewerType)).toEqual(['soup', 'soup', 'soup', 'soup', 'soup']);
    expect(brews.map((b) => b.ratio)).toEqual([36.4 / 18, null, 5, 4, 220 / 15]);
  });
  it('a brewType key left in a gear_details card has no effect', () => {
    const { db, now } = espressoDb();
    const before = loadFacts(db).brews.map((b) => b.brewerType);
    db.prepare(`INSERT INTO main.gear_details (kind, name, fields, created_at, updated_at) VALUES ('dripper', 'OXO Rapid Brewer', ?, ?, ?)`).run('{"brewType":"Soup"}', now, now);
    expect(loadFacts(db).brews.map((b) => b.brewerType)).toEqual(before);
    expect(before).not.toContain('soup');
  });
  it('pour-over keeps water / dose, volume = water, bloom kept', () => {
    const { db } = espressoDb();
    db.prepare(`UPDATE beanconqueror_methods SET preparation_style = 'POUR OVER'`).run();
    const b = loadFacts(db).brews[4];
    expect(b).toMatchObject({ brewerType: 'pourover', volumeG: 250, bloomSeconds: 30, preinfusionSeconds: null });
    expect(b.ratio).toBeCloseTo(16.67, 2);
  });
});

describe('grindKey', () => {
  it('parses dotted settings, rejects malformed ones', () => {
    expect(grindKey('2.4.1')).toEqual([2, 4, 1]);
    expect(grindKey('5.5')).toEqual([5, 5]);
    expect(grindKey('1..5.0')).toBeNull();
    expect(grindKey('')).toBeNull();
    expect(grindKey(null)).toBeNull();
  });
  it('grindValue orders like the setting', () => {
    expect(grindValue('2.4.1')).toBeCloseTo(2.004001, 9);
    expect(grindValue('1.10')!).toBeGreaterThan(grindValue('1.5')!);
    expect(grindValue('1..5')).toBeNull();
  });
});

describe('loadFacts', () => {
  it('loads a bag\'s subscription link, null when unlinked', () => {
    const db = createDb(':memory:');
    setBrewingZone('America/Denver'); // createDb pins UTC for an empty db
    const planId = createSubscription(db, {
      roaster_service: 'S', subscription_name: null, price: 20, bag_count: 1, amount_per_bag_g: 250, renewal_day: 1
    });
    const ins = db.prepare(`INSERT INTO coffees (roaster, coffee_name, slug, subscription_id, created_at, updated_at) VALUES ('R', ?, ?, ?, '2026-01-01', '2026-01-01')`);
    ins.run('A', 'r-a', planId);
    ins.run('B', 'r-b', null);
    expect(loadFacts(db).bags.map((b) => b.subscriptionId)).toEqual([planId, null]);
  });

  it('carries producer, variety and region on a brew and its bag', () => {
    const { db, coffeeId } = seed();
    db.prepare(`UPDATE coffees SET producer = 'Ture Waji', variety = 'Gesha, SL28', region = 'Guji' WHERE id = ?`).run(coffeeId);
    const { brews, bags } = loadFacts(db);
    const want = { producer: 'Ture Waji', variety: 'Gesha, SL28', region: 'Guji' };
    expect(brews[0]).toMatchObject(want);
    expect(bags[0]).toMatchObject(want);
  });

  function seed() {
    const db = createDb(':memory:');
    setBrewingZone('America/Denver'); // createDb pins UTC for an empty db
    const now = '2026-10-09T00:00:00.000Z';
    const { id: coffeeId } = createCoffee(db, {
      roaster: 'Sey', coffee_name: 'Kiambu', origin: 'Kenya', roast_level: 'Light/Medium', processing: 'Double Ferment Washed',
      amount_g: 250, cost: 30, roast_date: '2026-06-10', frozen_start_date: null, frozen_end_date: null,
      rest_days_low: null, rest_days_high: null, image_url: null
    });
    db.prepare(`UPDATE coffees SET status = 'archive' WHERE id = ?`).run(coffeeId);
    db.prepare(`INSERT INTO beanconqueror_beans (id, name, imported_at, coffee_id) VALUES ('b1', 'Kiambu', ?, ?)`).run(now, coffeeId);
    db.prepare(`INSERT INTO beanconqueror_methods (id, name, preparation_style, preparation_tools, imported_at) VALUES ('m1', 'CT62 - Cafec Abaca', 'POUR OVER', 'Cafec Abaca filters', ?)`).run(now);
    db.prepare(
      `INSERT INTO beanconqueror_waters (id, name, calcium, magnesium, sodium, potassium, chloride, sulfate, imported_at)
       VALUES ('w1', 'Lotus - Mg/K 60/10', 0, 14.6, 0, 7.8, 42.5, 0, ?)`
    ).run(now);
    db.prepare(`INSERT INTO beanconqueror_grinders (id, name, imported_at) VALUES ('g1', 'ZP6 (1ZPresso)', ?)`).run(now);
    const brew = db.prepare(
      `INSERT INTO beanconqueror_brews (bc_created_at, bean_id, preparation_id, mill_id, water_id, water, ground_coffee_g, rating, brew_time, bloom_time, water_amount_g, grind_setting, brew_temperature, imported_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    // stored as local wall time: 23:30 on Jun 30 stays on Jun 30 (no shift)
    brew.run('2026-06-30T23:30:00.000Z', 'b1', 'm1', 'g1', 'w1', 'Lotus - Mg/K 60/10', 15, 8.5, '100', '0', 250, '2.4.1', 92, now);
    brew.run('2026-07-03T15:00:00.000Z', 'b1', 'm1', null, null, null, 16, null, null, null, 0, null, 0, now);
    // a brew of an unlinked bean (no bean row at all)
    brew.run('2026-07-02T15:00:00.000Z', null, null, null, null, null, 14, 7, null, null, null, null, null, now);
    return { db, coffeeId };
  }

  it('a brew of a BQ bean not linked to a coffee carries the bean name and roaster; linked and beanless brews do not (#265)', () => {
    const { db } = seed();
    db.exec(`INSERT INTO beanconqueror_beans (id, name, roaster, imported_at) VALUES ('b2', 'Gichathaini', ' Sey ', 'x');
      INSERT INTO beanconqueror_brews (bc_created_at, bean_id, imported_at) VALUES ('2026-08-01T08:00:01.000Z', 'b2', 'x')`);
    const brews = loadFacts(db).brews;
    expect(brews.at(-1)!.bqBean).toEqual({ name: 'Gichathaini', roaster: 'Sey' });
    expect(brews.slice(0, -1).map((b) => b.bqBean)).toEqual([null, null, null]);
  });

  describe('cache (#208)', () => {
    const version = (db: ReturnType<typeof createDb>) => db.prepare(`SELECT (SELECT n FROM main.facts_version) + (SELECT n FROM shared.facts_version) AS n`).get();

    it('serves the same object until a fact table is written; costs stay separate', () => {
      const { db } = seed();
      const a = loadFacts(db);
      expect(loadFacts(db)).toBe(a);
      expect(loadFacts(db, true)).not.toBe(a);
      expect(loadFacts(db, true).brews[0].costPerBrew).toBeNull();
      const writes = [
        `UPDATE beanconqueror_brews SET rating = 9`,
        `UPDATE coffees SET roaster = 'Changed'`,
        `INSERT INTO main.gear_details (kind, name, created_at, updated_at) VALUES ('grinder', 'G', 'x', 'x')`,
        `INSERT INTO shared.gear_details (kind, name, created_at, updated_at) VALUES ('grinder', 'S', 'x', 'x')`,
        `INSERT INTO brew_pour_readings (bc_uuid, detector_version, flow_uploaded_at, pattern, pour_count, bloom_count, swirl_count, low_confidence, immersion, reading, read_at) VALUES ('u1', 3, 'x', 'p', 1, 0, 0, 0, 0, '{}', 'x')`
      ];
      for (const sql of writes) {
        const before = loadFacts(db), v = version(db);
        db.exec(sql);
        expect(version(db), sql).not.toEqual(v);
        expect(loadFacts(db), sql).not.toBe(before);
      }
      expect(loadFacts(db).brews[0].rating).toBe(9);
    });

    it('every fact table, and shared gear details, bumps facts_version on insert, update and delete', () => {
      const db = createDb(':memory:');
      const names = (schema: string) => new Set((db.prepare(`SELECT name FROM ${schema}.sqlite_master WHERE type = 'trigger'`).all() as { name: string }[]).map((r) => r.name));
      const main = names('main'), shared = names('shared');
      for (const t of FACT_TABLES) for (const op of ['insert', 'update', 'delete']) expect(main.has(`facts_${t}_${op}`), `${t} ${op}`).toBe(true);
      for (const op of ['insert', 'update', 'delete']) expect(shared.has(`facts_gear_details_${op}`)).toBe(true);
    });

    it('every table the loaders read is a fact table (missing from FACT_TABLES = stale stats)', () => {
      const { db } = seed();
      const read = new Set<string>();
      db.setAuthorizer((action, table, _col, schema) => {
        if (action === constants.SQLITE_READ && table && schema !== 'temp') read.add(`${schema}.${table}`);
        return constants.SQLITE_OK;
      });
      try { loadPourFacts(db, loadFacts(db).brews); accountBrewerFacts(db); gearArchive(db); brewYears(db); } finally { db.setAuthorizer(null); }
      const expected = new Set([...FACT_TABLES.map((t) => `main.${t}`), 'shared.gear_details', 'main.facts_version', 'shared.facts_version',
        'main.roast_names']); // a view over roast_levels and app_meta, both fact tables
      expect([...read].filter((t) => !expected.has(t))).toEqual([]);
      expect(read.has('main.beanconqueror_brews')).toBe(true);
    });

    it('facts read inside a rolled-back transaction are never served later', () => {
      const { db, coffeeId } = seed();
      db.exec('BEGIN');
      db.prepare(`UPDATE coffees SET roaster = 'InTx' WHERE id = ?`).run(coffeeId);
      loadFacts(db);
      db.exec('ROLLBACK');
      db.prepare(`UPDATE coffees SET roaster = 'After' WHERE id = ?`).run(coffeeId);
      expect(loadFacts(db).bags.find((b) => b.id === coffeeId)!.roaster).toBe('After');
    });

    it('a brewing-zone change rebuilds the facts', () => {
      const { db } = seed();
      const a = loadFacts(db);
      setBrewingZone('Asia/Tokyo');
      try { expect(loadFacts(db)).not.toBe(a); } finally { setBrewingZone('America/Denver'); }
    });

    it('a coffee slice holds exactly that coffee\'s brews and bag', () => {
      const { db, coffeeId } = seed();
      const slice = loadFacts(db, false, coffeeId);
      const ids = (db.prepare(`SELECT b.id FROM beanconqueror_brews b JOIN beanconqueror_beans bean ON bean.id = b.bean_id
        WHERE bean.coffee_id = ? ORDER BY b.bc_created_at, b.id`).all(coffeeId) as { id: number }[]).map((r) => r.id);
      expect(slice.brews.map((b) => b.id)).toEqual(ids);
      expect(slice.bags.map((b) => b.id)).toEqual([coffeeId]);
      expect(slice.brews.length).toBeGreaterThan(1);
      expect(slice.brews.map((b) => b.brewIndex)).toEqual(slice.brews.map((_, i) => i + 1));
    });
  });

  it('accountBrewerFacts: one row per brewer with a brew, override included', () => {
    const { db } = seed();
    db.exec(`INSERT INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES ('m8', 'OXO Rapid Brewer', 'ESPRESSO', 'x');
      INSERT INTO beanconqueror_brews (bc_created_at, bc_uuid, preparation_id, imported_at) VALUES ('2026-08-01T08:00:01.000Z', 'u8', 'm8', 'x')`);
    setBrewerType(db, 'OXO Rapid Brewer', 'soup');
    const facts = accountBrewerFacts(db);
    expect(facts.map((b) => b.brewerType).sort()).toEqual(['pourover', 'soup']);
    expect(facts).toHaveLength(2);
  });

  it('accountBrewerWords agrees with brewerWords over the full facts (ticked tool, override, no method)', () => {
    const { db } = seed();
    db.exec(`INSERT INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES ('m9', 'Harbor Twin', 'ESPRESSO', 'x');
      INSERT INTO beanconqueror_method_tools (uuid, method_id, name) VALUES ('t9', 'm9', 'Cafec Abaca');
      INSERT INTO beanconqueror_brews (bc_created_at, bc_uuid, preparation_id, imported_at) VALUES ('2026-08-01T08:00:01.000Z', 'u9', 'm9', 'x');
      INSERT INTO beanconqueror_brew_tools (brew_uuid, tool_uuid) VALUES ('u9', 't9')`);
    setBrewerType(db, 'CT62', 'batch');
    const words = accountBrewerWords(db);
    expect(words).toEqual(brewerWords(loadFacts(db).brews));
    expect(words.byName).toMatchObject({ CT62: 'Machine' });
    expect(words.label).toBe('Machine');
  });

  it('a blank distilled or RO water is a zero profile; a blank other water stays as entered (#198)', () => {
    const { db } = seed();
    db.exec(`INSERT INTO beanconqueror_waters (id, name, note, imported_at) VALUES ('w2', 'Tap', 'reverse osmosis', 'x'), ('w3', 'Mystery', null, 'x');
      INSERT INTO beanconqueror_brews (bc_created_at, water_id, imported_at) VALUES ('2026-08-01T08:00:01.000Z', 'w2', 'x'), ('2026-08-02T08:00:01.000Z', 'w3', 'x')`);
    const [ro, other] = loadFacts(db).brews.slice(-2);
    expect(ro.waterProfile).toEqual({ calcium: 0, magnesium: 0, sodium: 0, potassium: 0, chloride: 0, sulfate: 0, gh: 0, kh: 0, zero: true });
    expect(other.waterProfile).toMatchObject({ calcium: null, gh: 0 });
    expect(other.waterProfile!.zero).toBeUndefined();
  });

  it('flags whole-hour brews as back-filled', () => {
    const { brews } = loadFacts(seed().db);
    expect(brews.map((b) => b.backfilled)).toEqual([false, true, true]);
  });

  it('derives every brew field', () => {
    const { db, coffeeId } = seed();
    const { brews } = loadFacts(db);
    expect(brews.map((b) => b.localDate)).toEqual(['2026-06-30', '2026-07-02', '2026-07-03']);
    expect(brews[0]).toMatchObject({
      coffeeId, localTime: '2026-06-30T23:30', dose: 15, rating: 8.5, roaster: 'Sey', origin: 'Kenya',
      processGroup: 'Extended Ferment Washed', roastLevel: 'Light/Medium', decaf: false, dripper: 'CT62',
      filter: 'Cafec Abaca', grinder: 'ZP6 (1ZPresso)', water: 'Lotus - Mg/K 60/10', restDays: 20, brewTimeSeconds: 100, bloomSeconds: null
    });
    expect(brews[0].costPerBrew).toBeCloseTo(1.8);
    expect(brews[0].waterProfile).toMatchObject({ magnesium: 14.6, potassium: 7.8 });
    expect(brews[0].waterProfile!.gh).toBeCloseTo(60, 0);
    expect(brews[0].waterProfile!.kh).toBeCloseTo(10, 0);
    expect(brews[2].waterProfile).toBeNull();
    expect(brews[2].grinder).toBeNull();
  });

  it('loads brewer, type, water, ratio and grind', () => {
    const [a, b] = loadFacts(seed().db).brews;
    expect(a).toMatchObject({ brewer: 'CT62 - Cafec Abaca', brewerType: 'pourover', waterG: 250, grind: '2.4.1' });
    expect(a.ratio).toBeCloseTo(250 / a.dose!);
    expect(b).toMatchObject({ waterG: null, ratio: null, grind: null });
  });

  it('fills rpm per brew', () => {
    const { db } = seed();
    const now = '2026-10-09T00:00:00.000Z';
    db.prepare(`UPDATE beanconqueror_grinders SET has_adjustable_speed = 1 WHERE id = 'g1'`).run();
    db.prepare(`INSERT INTO main.gear_details (kind, name, fields, created_at, updated_at) VALUES ('grinder', 'ZP6 (1ZPresso)', ?, ?, ?)`).run(JSON.stringify({ rpmConvert: 'Yes', dialMin: 1, dialMax: 9, rpmMin: 200, rpmMax: 1700 }), now, now);
    db.prepare(`INSERT INTO beanconqueror_grinders (id, name, imported_at) VALUES ('g2', 'Fixed', ?)`).run(now);
    db.prepare(`UPDATE beanconqueror_brews SET grind_speed_rpm = 4 WHERE mill_id = 'g1'`).run();
    db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, mill_id, grind_speed_rpm, imported_at) VALUES ('2026-07-04T15:00:00.000Z', 'g2', 4, ?)`).run(now);
    const rpms = loadFacts(db).brews.map((b) => b.rpm);
    expect(rpms).toEqual([762.5, null, null, null]);
  });

  it('keeps a brew with no linked coffee, with null coffee fields', () => {
    const { brews } = loadFacts(seed().db);
    expect(brews[1]).toMatchObject({
      coffeeId: null, dose: 14, rating: 7, roaster: null, processGroup: 'Other / Unknown', restDays: null, costPerBrew: null, dripper: null
    });
  });

  it('bags carry purchase date and first/last brew', () => {
    const { db, coffeeId } = seed();
    const bag = loadFacts(db).bags.find((b) => b.id === coffeeId);
    expect(bag).toMatchObject({
      status: 'archive', purchaseDate: '2026-06-10', cost: 30, amountG: 250, processGroup: 'Extended Ferment Washed',
      roastLevel: 'Light/Medium', firstBrew: '2026-06-30', lastBrew: '2026-07-03', name: 'Kiambu', processing: 'Double Ferment Washed'
    });
    expect(bag!.slug).toEqual(expect.any(String));
    expect(bag).toMatchObject({ restLow: null, restHigh: null });
  });

  it('bags carry the rest window', () => {
    const { db, coffeeId } = seed();
    db.prepare(`UPDATE coffees SET rest_days_low = 7, rest_days_high = 21 WHERE id = ?`).run(coffeeId);
    expect(loadFacts(db).bags.find((b) => b.id === coffeeId)).toMatchObject({ restLow: 7, restHigh: 21 });
  });

  it('tempC: brew_temperature, 0 = not entered', () => {
    const [a, b, c] = loadFacts(seed().db).brews;
    expect(a.tempC).toBe(92);
    expect([b.tempC, c.tempC]).toEqual([null, null]);
  });
  it('hasNote, brewIndex and bagRating', () => {
    const { db, coffeeId } = seed();
    db.prepare(`UPDATE beanconqueror_brews SET notes = '  ' WHERE bc_created_at LIKE '2026-06-30%'`).run();
    db.prepare(`UPDATE beanconqueror_brews SET notes = 'bright' WHERE bc_created_at LIKE '2026-07-03%'`).run();
    let { brews, bags } = loadFacts(db);
    expect(brews.map((b) => b.hasNote)).toEqual([false, false, true]);
    expect(brews.map((b) => b.brewIndex)).toEqual([1, 0, 2]); // the unlinked brew is 0
    expect(bags.find((b) => b.id === coffeeId)!.bagRating).toBeNull();
    db.prepare(`UPDATE beanconqueror_beans SET rating = 0`).run();
    expect(loadFacts(db).bags.find((b) => b.id === coffeeId)!.bagRating).toBeNull();
    db.prepare(`UPDATE beanconqueror_beans SET rating = 4.5`).run();
    ({ brews, bags } = loadFacts(db));
    expect(bags.find((b) => b.id === coffeeId)!.bagRating).toBe(4.5);
  });

  it('bagRating is the coffee\'s effective rating, re-read after a setting change (#335)', () => {
    const { db, coffeeId } = seed();
    db.prepare(`UPDATE beanconqueror_beans SET rating = 7`).run();
    db.prepare(`UPDATE coffees SET rating = 9 WHERE id = ?`).run(coffeeId);
    const bagRating = () => loadFacts(db).bags.find((b) => b.id === coffeeId)!.bagRating;
    const set = (o: Partial<RatingSettings>) => saveRatingSettings(db, { ...getRatingSettings(db), ...o });
    expect(bagRating()).toBe(7);
    set({ siteOn: true });
    expect(bagRating()).toBe(9);
    set({ wins: 'bq' });
    expect(bagRating()).toBe(7);
  });

  it('an empty database has no facts', () => expect(loadFacts(createDb(':memory:'))).toEqual({ brews: [], bags: [] }));
});

describe('waitBucket / windowState', () => {
  it('bucket edges', () => {
    expect([14, 15, 30, 31, 90, 91, 0].map(waitBucket)).toEqual([0, 1, 1, 2, 3, 4, 0]);
    expect([-2, null].map(waitBucket)).toEqual([null, null]);
  });
  it('window state', () => {
    expect([3, 7, 21, 22].map((d) => windowState(d, 7, 21))).toEqual(['before', 'in', 'in', 'past']);
    expect([windowState(null, 7, 21), windowState(5, null, 21), windowState(5, 7, undefined)]).toEqual(['none', 'none', 'none']);
  });
});

describe('rpmOf', () => {
  const conv = { rpmConvert: 'Yes', dialMin: 1, dialMax: 9, rpmMin: 200, rpmMax: 1700 };
  it('converts a dial speed, extrapolating past the dial', () => {
    expect(rpmOf(4, true, conv)).toBe(762.5);
    expect(rpmOf(10, true, conv)).toBe(1887.5);
  });
  it('uses the BQ value as-is without a conversion', () => {
    expect(rpmOf(1200, true, null)).toBe(1200);
    expect(rpmOf(1200, true, { ...conv, rpmConvert: 'No' })).toBe(1200);
  });
  it('is null for no or zero speed and fixed-speed grinders', () => {
    expect(rpmOf(0, true, conv)).toBeNull();
    expect(rpmOf(null, true, conv)).toBeNull();
    expect(rpmOf(4, false, conv)).toBeNull();
  });
});

describe('groups', () => {
  it('loadFacts keeps each brew group', () => {
    const db = createDb(':memory:');
    setBrewingZone('America/Denver');
    const now = '2026-10-09T00:00:00.000Z';
    db.prepare(`INSERT INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES ('m1', 'V60 - x', 'POUR OVER', ?), ('m2', 'Machine - e', 'ESPRESSO', ?), ('m3', 'CT62 - x', 'PERCOLATION', ?), ('m4', 'OXO Rapid Brewer - Long Soup', 'ESPRESSO', ?)`).run(now, now, now, now);
    const ins = db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, preparation_id, ground_coffee_g, water_amount_g, imported_at) VALUES (?, ?, 18, 250, ?)`);
    ['m1', 'm2', 'm3', 'm4'].forEach((m, i) => ins.run(`2026-07-0${i + 1}T08:00:01.000Z`, m, now));
    setBrewerType(db, 'OXO Rapid Brewer', 'soup');
    expect(loadFacts(db).brews.map((b) => [b.brewerType, b.group])).toEqual([
      ['pourover', 'filter'], ['espresso', 'espresso'], ['batch', 'filter'], ['soup', 'soup']]);
  });
  it('groupsOf: groups present, most brews first', () => {
    const g = (...xs: BrewGroup[]) => xs.map((group) => ({ group }));
    expect(groupsOf(g('soup', 'filter', 'filter'))).toEqual(['filter', 'soup']);
    expect(groupsOf(g('soup', 'espresso'))).toEqual(['espresso', 'soup']); // tie: fixed order
    expect(groupsOf([])).toEqual([]);
  });
  it('byGroup: runs once per group present on its own brews', () => {
    const b = (group: BrewGroup) => ({ group }) as BrewFact;
    const r = byGroup([b('filter'), b('espresso'), b('espresso'), b('espresso'), b('filter')], (bs, g) => [g, bs.length]);
    expect(r).toEqual([{ group: 'espresso', result: ['espresso', 3] }, { group: 'filter', result: ['filter', 2] }]);
    expect(byGroup([], () => 1)).toEqual([]);
  });
});

describe('loadFacts coffeeId filter', () => {
  it('reads only that coffee\'s brews and its bag; unset reads the account', () => {
    const db = createDb(':memory:');
    setBrewingZone('America/Denver');
    const a = createCoffee(db, { roaster: 'A', coffee_name: 'One', origin: 'Kenya', roast_level: 'Light', processing: 'Washed', amount_g: 200, cost: 18, roast_date: '2026-01-01', frozen_start_date: null, frozen_end_date: null, rest_days_low: 5, rest_days_high: 10, image_url: null } as never);
    const b = createCoffee(db, { roaster: 'B', coffee_name: 'Two', origin: 'Peru', roast_level: 'Light', processing: 'Washed', amount_g: 200, cost: 18, roast_date: '2026-01-01', frozen_start_date: null, frozen_end_date: null, rest_days_low: 5, rest_days_high: 10, image_url: null } as never);
    const now = '2026-10-09T00:00:00.000Z';
    db.prepare(`INSERT INTO beanconqueror_beans (id, name, imported_at, coffee_id) VALUES ('x1', 'C', ?, ?), ('x2', 'C', ?, ?)`).run(now, a.id, now, b.id);
    for (const [at, bean] of [['2026-07-01T08:00:01.000Z', 'x1'], ['2026-07-02T08:00:01.000Z', 'x2'], ['2026-07-03T08:00:01.000Z', 'x1']])
      db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, ground_coffee_g, rating, imported_at) VALUES (?, ?, 15, 8, ?)`).run(at, bean, now);
    const one = loadFacts(db, false, a.id);
    expect(one.brews.map((x) => x.coffeeId)).toEqual([a.id, a.id]);
    expect(one.bags.map((x) => x.id)).toEqual([a.id]);
    expect(one.brews.map((x) => x.brewIndex)).toEqual([1, 2]);
    const all = loadFacts(db);
    expect(all.brews).toHaveLength(3);
    expect(all.bags).toHaveLength(2);
  });
});

describe('a brew\'s burrs (#189)', () => {
  it('the ticked sets, else the grinder\'s default on the brew\'s local date, else none', () => {
    const db = createDb(':memory:');
    setBrewingZone('America/Denver');
    db.exec(`INSERT INTO beanconqueror_methods (id, name, imported_at) VALUES ('m', 'V60', 'x');
      INSERT INTO beanconqueror_grinders (id, name, imported_at) VALUES ('g', 'G', 'x'), ('h', 'H', 'x');
      INSERT INTO beanconqueror_method_tools (uuid, method_id, name) VALUES ('c', 'm', 'C');
      INSERT INTO tool_kinds (name, kind, updated_at) VALUES ('C', 'burrs', 'x')`);
    const add = db.prepare(`INSERT INTO beanconqueror_brews (bc_uuid, bc_created_at, preparation_id, mill_id, imported_at) VALUES (?, ?, 'm', ?, 'x')`);
    add.run('b1', '2026-03-09T23:30:00.000Z', 'g');
    add.run('b2', '2026-03-10T08:00:01.000Z', 'g');
    add.run('b3', '2026-03-10T09:00:01.000Z', 'g');
    add.run('b4', '2026-03-11T08:00:01.000Z', 'h');
    db.exec(`INSERT INTO beanconqueror_brew_tools (brew_uuid, tool_uuid) VALUES ('b3', 'c')`);
    expect(loadFacts(db).brews.map((b) => b.burrs)).toEqual([[], [], ['C'], []]);
    saveGrinderBurrs(db, 'G', { sets: ['A', 'B'], history: [{ burrs: 'A', from: null }, { burrs: 'B', from: '2026-03-10' }] });
    expect(loadFacts(db).brews.map((b) => b.burrs)).toEqual([['A'], ['B'], ['C'], []]);
  });
});

describe('brewer words with a listed burr (#189)', () => {
  it('a listed or ticked burr does not rename the dripper', () => {
    const db = createDb(':memory:');
    db.exec(`INSERT INTO beanconqueror_methods (id, name, preparation_style, preparation_tools, bc_archived, imported_at) VALUES ('mb', 'V60 - House paper', 'POUR OVER', 'House paper, Burr set A', 1, 'x');
      INSERT INTO beanconqueror_method_tools (uuid, method_id, name) VALUES ('p', 'mb', 'House paper'), ('br', 'mb', 'Burr set A');
      INSERT INTO beanconqueror_brews (bc_uuid, bc_created_at, preparation_id, imported_at) VALUES ('u1', '2026-01-01T08:00:01.000Z', 'mb', 'x'), ('u2', '2026-01-02T08:00:01.000Z', 'mb', 'x')`);
    expect(accountBrewerFacts(db).map((b) => b.dripper)).toEqual(['V60']);
  });
});

describe('the grind compare key (#189)', () => {
  // One brew per entry: the sets ticked on it; null = no grinder.
  const load = (ticks: (string[] | null)[], dflt: string | null = 'Alpha') => {
    const db = createDb(':memory:');
    db.exec(`INSERT INTO beanconqueror_methods (id, name, imported_at) VALUES ('m', 'V60', 'x');
      INSERT INTO beanconqueror_grinders (id, name, imported_at) VALUES ('g', 'Mill', 'x');
      INSERT INTO beanconqueror_method_tools (uuid, method_id, name) VALUES ('Alpha', 'm', 'Alpha'), ('Beta', 'm', 'Beta');
      INSERT INTO tool_kinds (name, kind, updated_at) VALUES ('Alpha', 'burrs', 'x'), ('Beta', 'burrs', 'x')`);
    if (dflt) saveGrinderBurrs(db, 'Mill', { sets: ['Alpha', 'Beta'], history: [{ burrs: dflt, from: null }] });
    ticks.forEach((t, i) => {
      db.prepare(`INSERT INTO beanconqueror_brews (bc_uuid, bc_created_at, preparation_id, mill_id, imported_at) VALUES (?, ?, 'm', ?, 'x')`)
        .run(`b${i}`, `2026-03-0${i + 1}T08:00:01.000Z`, t && 'g');
      for (const tool of t ?? []) db.prepare(`INSERT INTO beanconqueror_brew_tools (brew_uuid, tool_uuid) VALUES (?, ?)`).run(`b${i}`, tool);
    });
    return loadFacts(db).brews;
  };
  const on = (bs: ReturnType<typeof load>) => bs.map(grindOf);

  it('splits a grinder that has used two sets', () => {
    const bs = load([[], ['Beta']]);
    expect(on(bs)).toEqual(['Mill, Alpha', 'Mill, Beta']);
    expect(bs.map(burrsOf)).toEqual(['Alpha', 'Beta']);
  });
  it('stock burrs count as a set', () => {
    const bs = load([[], ['Beta']], null);
    expect(on(bs)).toEqual(['Mill stock burrs', 'Mill, Beta']);
    expect(bs.map(burrsOf)).toEqual(['Stock burrs', 'Beta']);
  });
  it('one set ever: the grinder alone', () => {
    const bs = load([[], ['Alpha']]);
    expect(on(bs)).toEqual(['Mill', 'Mill']);
    expect(bs.map(burrsOf)).toEqual([null, null]);
  });
  it('two sets ticked: in no grind figure', () => {
    const [b] = load([['Alpha', 'Beta']]);
    expect([b.grindOn, grindOf(b), burrsOf(b)]).toEqual([null, null, 'Alpha, Beta']);
  });
  it('no grinder: neither', () => {
    const b = load([['Beta'], [], null])[2];
    expect([grindOf(b), burrsOf(b)]).toEqual([null, null]);
  });
  it('burrNames: the sets on the brew; stock burrs only where the grinder is split', () => {
    expect(load([[], ['Beta'], ['Alpha', 'Beta']], null).map(burrNames)).toEqual([['Mill stock burrs'], ['Beta'], ['Alpha', 'Beta']]);
    expect(load([[], []], null).map(burrNames)).toEqual([[], []]);
    expect(load([['Beta'], null], null).map(burrNames)).toEqual([['Beta'], []]);
  });
  it('no burr sets: every brew compares under its grinder', () => {
    const bs = load([[], [], null], null);
    expect(bs.map((b) => b.grindOn)).toEqual(['Mill', 'Mill', null]);
  });
});

describe('loadFactsNoGear (#326)', () => {
  const NAMES = ['Leakdripper', 'Leakfilter', 'Leakgrinder', 'Leakburr', 'Leaktool', 'Leakprofile', '7.7.7', '1234'];
  function seed() {
    const db = createDb(':memory:');
    setBrewingZone('America/Denver');
    db.exec(`INSERT INTO coffees (id, roaster, coffee_name, cost, amount_g, roast_date, created_at, updated_at) VALUES (1, 'R', 'C', 30, 250, '2026-03-01', 'x', 'x');
      INSERT INTO beanconqueror_beans (id, name, coffee_id, imported_at) VALUES ('b', 'C', 1, 'x');
      INSERT INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES ('m', 'Leakdripper - Leakfilter', 'POUR OVER', 'x');
      INSERT INTO beanconqueror_grinders (id, name, has_adjustable_speed, imported_at) VALUES ('g', 'Leakgrinder', 1, 'x');
      INSERT INTO beanconqueror_method_tools (uuid, method_id, name) VALUES ('a', 'm', 'Leakburr A'), ('b', 'm', 'Leakburr B'), ('t', 'm', 'Leaktool');
      INSERT INTO tool_kinds (name, kind, updated_at) VALUES ('Leakburr A', 'burrs', 'x'), ('Leakburr B', 'burrs', 'x'), ('Leaktool', 'accessory', 'x')`);
    saveGrinderBurrs(db, 'Leakgrinder', { sets: ['Leakburr A', 'Leakburr B'], history: [{ burrs: 'Leakburr A', from: null }] });
    const add = db.prepare(`INSERT INTO beanconqueror_brews (bc_uuid, bc_created_at, bean_id, preparation_id, mill_id, ground_coffee_g, water_amount_g, grind_setting, grind_speed_rpm, profile, imported_at)
      VALUES (?, ?, 'b', 'm', 'g', 15, 250, '7.7.7', 1234, 'Leakprofile', 'x')`);
    add.run('u1', '2026-03-10T08:00:01.000Z');
    add.run('u2', '2026-03-11T08:00:01.000Z');
    db.exec(`INSERT INTO beanconqueror_brew_tools (brew_uuid, tool_uuid) VALUES ('u1', 't'), ('u2', 'b'), ('u2', 't')`);
    return db;
  }
  const named = (f: ReturnType<typeof loadFacts>) => NAMES.filter((n) => JSON.stringify(f).includes(n));

  it('blanks the gear and keeps everything else', () => {
    const db = seed();
    const full = loadFacts(db), none = loadFactsNoGear(db);
    expect(named(full)).toEqual(NAMES);
    expect(full.brews.map((b) => b.grindOn)).toEqual(['Leakgrinder, Leakburr A', 'Leakgrinder, Leakburr B']);
    expect(named(none)).toEqual([]);
    const blank = { brewer: null, dripper: null, filter: null, filters: [], tools: {}, burrs: [], grinder: null, grindOn: null, grind: null, rpm: null, profile: null };
    expect(none.brews).toEqual(full.brews.map((b) => ({ ...b, ...blank })));
    expect(none.brews.map((b) => [b.brewerType, b.group, b.brewIndex])).toEqual([['pourover', 'filter', 1], ['pourover', 'filter', 2]]);
    expect(none.brews[0].ratio).toBeCloseTo(250 / 15, 10);
    expect(none.brews[0].restDays).toBe(9);
    expect(none.bags).toEqual(full.bags);
  });
  it('the two copies never leak into each other, in either order', () => {
    let db = seed();
    expect(named(loadFacts(db))).toEqual(NAMES);
    expect(named(loadFactsNoGear(db))).toEqual([]);
    expect(named(loadFacts(db))).toEqual(NAMES);
    db = seed();
    expect(named(loadFactsNoGear(db))).toEqual([]);
    expect(named(loadFacts(db))).toEqual(NAMES);
    expect(named(loadFactsNoGear(db))).toEqual([]);
  });
  it('noCost drops prices too, apart from the priced copy', () => {
    const db = seed();
    expect(loadFactsNoGear(db).brews[0].costPerBrew).toBeCloseTo(1.8, 10);
    const none = loadFactsNoGear(db, true);
    expect([none.brews[0].costPerBrew, none.bags[0].cost, named(none)]).toEqual([null, null, []]);
  });
});
