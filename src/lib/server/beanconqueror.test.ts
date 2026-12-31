import { describe, it, expect } from 'vitest';
import {
  importBeanConquerorData,
  countUnmatchedBeanConquerorBeans,
  dismissBeanConquerorBean,
  undismissBeanConquerorBean,
  fillBlankCoffeeFields,
  type ImportAdded,
  type ParsedBeanConquerorData
} from './beanconqueror';
import { getReviewBags } from './bagCoffee';
import { createCoffee, getBacklogCoffees } from './coffees';
import { findLikelyMatch } from '../bagMatch';
import { getLinkableCoffees } from './beanConquerorLinks';
import { coffeeBeanUuid } from './bqBeanUuid';
import { createDb } from './db';
import { parseBeanConquerorJson } from './beanConquerorJson';
import { fixtureFiles } from './fixtures/beanconqueror/fixture';
import { recordImport } from './importBatches';

const BASE_BREW = { bcCreatedAt: '2026-06-01T12:00:00.000Z', beanId: null, preparationId: null, millId: null, grindSetting: null, groundCoffeeG: 20, brewTemperature: null, beanType: null, grindSpeedRpm: null, grindTime: null, profile: null, preparationTools: null, toolUuids: [], temperatureTime: null, brewTime: null, bloomTime: null, firstDripTime: null, waterAmountG: null, coffeeType: null, coffeeConcentration: null, rating: 7, notes: null, beverageQuantity: null, tdsPercent: null, extractionYieldPercent: null, brewRatio: null, beanAgeDays: null, bcArchived: false, water: null };
describe('fillBlankCoffeeFields over several portions', () => {
  it('fills from the oldest portion first, whatever the row order', () => {
    const db = createDb(':memory:');
    const { id, slug } = createCoffee(db, {
      roaster: 'R', coffee_name: 'Bag', origin: null, roast_level: null, processing: null, amount_g: null, cost: null,
      roast_date: null, frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null, image_url: null
    });
    for (const [bean, at] of [['new', '2026-09-02'], ['old', '2026-09-01']]) {
      db.prepare(`INSERT INTO beanconqueror_beans (id, name, url, bc_created_at, imported_at, coffee_id) VALUES (?, 'x', ?, ?, 'x', ?)`)
        .run(bean, `https://example.com/${bean}`, at, id);
    }
    fillBlankCoffeeFields(db);
    expect(db.prepare(`SELECT product_url FROM coffees WHERE slug = ?`).get(slug)).toEqual({ product_url: 'https://example.com/old' });
  });
});

describe('importBeanConquerorData', () => {
  it('writes grinders.has_adjustable_speed 1/0 and updates it on re-import', () => {
    const db = createDb(':memory:');
    const g = { name: 'G', notes: null, bcArchived: false, bcCreatedAt: null };
    const run = (a: boolean) => importBeanConquerorData(db, { beans: [], beanOrigins: [], methods: [], brews: [],
      grinders: [{ ...g, id: 'g1', hasAdjustableSpeed: a }, { ...g, id: 'g2', hasAdjustableSpeed: false }] });
    const read = () => db.prepare('SELECT id, has_adjustable_speed a FROM beanconqueror_grinders ORDER BY id').all();
    run(true);
    expect(read()).toEqual([{ id: 'g1', a: 1 }, { id: 'g2', a: 0 }]);
    run(false);
    expect(read()).toEqual([{ id: 'g1', a: 0 }, { id: 'g2', a: 0 }]);
  });

  it('inserts new rows across all 5 tables in one call', () => {
    const db = createDb(':memory:');
    importBeanConquerorData(db, {
      beans: [{ id: 'b1', name: 'Bean', roaster: 'R', roastDate: '2026-06-01', roastType: 'Filter', degreeOfRoast: 2, customDegreeOfRoast: null, blend: 'Single Origin', weightG: 200, cost: 18, aromatics: null, cuppingPoints: null, decaffeinated: false, url: null, eanArticleNumber: null, notes: null, rating: 7, bcCreatedAt: '2026-06-01T00:00:00.000Z', bcArchived: false, frozenGroupId: null, frozenDate: null, unfrozenDate: null }],
      beanOrigins: [{ beanId: 'b1', componentNumber: 1, country: 'Ethiopia', region: null, farm: null, farmer: null, elevation: null, variety: null, processing: 'Washed', certification: null, harvested: null, percentage: null }],
      methods: [{ id: 'm1', preparationMethod: 'V60', name: 'V60', preparationStyle: null, preparationTools: null, tools: [], notes: null, bcArchived: false, bcCreatedAt: null }],
      grinders: [{ id: 'g1', name: 'Grinder', notes: null, bcArchived: false, bcCreatedAt: null, hasAdjustableSpeed: false }],
      brews: [{ bcCreatedAt: '2026-06-01T12:00:00.000Z', beanId: 'b1', preparationId: 'm1', millId: 'g1', grindSetting: null, groundCoffeeG: 20, brewTemperature: 91, beanType: null, grindSpeedRpm: null, grindTime: null, profile: null, preparationTools: null, toolUuids: [], temperatureTime: null, brewTime: null, bloomTime: null, firstDripTime: null, waterAmountG: 300, coffeeType: null, coffeeConcentration: null, rating: 8, notes: null, beverageQuantity: null, tdsPercent: null, extractionYieldPercent: null, brewRatio: null, beanAgeDays: null, bcArchived: false, water: null }]
    });
    expect((db.prepare('SELECT COUNT(*) c FROM beanconqueror_beans').get() as { c: number }).c).toBe(1);
    expect((db.prepare('SELECT COUNT(*) c FROM beanconqueror_bean_origins').get() as { c: number }).c).toBe(1);
    expect((db.prepare('SELECT COUNT(*) c FROM beanconqueror_methods').get() as { c: number }).c).toBe(1);
    expect((db.prepare('SELECT COUNT(*) c FROM beanconqueror_grinders').get() as { c: number }).c).toBe(1);
    expect((db.prepare('SELECT COUNT(*) c FROM beanconqueror_brews').get() as { c: number }).c).toBe(1);
    const beanRow = db.prepare('SELECT * FROM beanconqueror_beans WHERE id = ?').get('b1') as { imported_at: string };
    expect(beanRow.imported_at).toBeTruthy();
  });

  it('updates a changed bean on re-import (same id) rather than duplicating it, without touching dismissed_at', () => {
    const db = createDb(':memory:');
    const bean = { id: 'b1', name: 'Bean v1', roaster: 'R', roastDate: '2026-06-01', roastType: null, degreeOfRoast: null, customDegreeOfRoast: null, blend: null, weightG: 200, cost: 18, aromatics: null, cuppingPoints: null, decaffeinated: false, url: null, eanArticleNumber: null, notes: null, rating: null, bcCreatedAt: null, bcArchived: false, frozenGroupId: null, frozenDate: null, unfrozenDate: null };
    importBeanConquerorData(db, { beans: [bean], beanOrigins: [], methods: [], grinders: [], brews: [] });
    db.prepare(`UPDATE beanconqueror_beans SET dismissed_at = ? WHERE id = ?`).run('2026-06-05T00:00:00.000Z', 'b1');
    importBeanConquerorData(db, { beans: [{ ...bean, name: 'Bean v2', rating: 9 }], beanOrigins: [], methods: [], grinders: [], brews: [] });
    const rows = db.prepare('SELECT id, name, rating, dismissed_at FROM beanconqueror_beans').all() as { id: string; name: string; rating: number; dismissed_at: string }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 'b1', name: 'Bean v2', rating: 9, dismissed_at: '2026-06-05T00:00:00.000Z' });
  });

  it('never deletes a row that a later import omits', () => {
    const db = createDb(':memory:');
    const bean = { id: 'b1', name: 'Bean', roaster: null, roastDate: null, roastType: null, degreeOfRoast: null, customDegreeOfRoast: null, blend: null, weightG: null, cost: null, aromatics: null, cuppingPoints: null, decaffeinated: false, url: null, eanArticleNumber: null, notes: null, rating: null, bcCreatedAt: null, bcArchived: false, frozenGroupId: null, frozenDate: null, unfrozenDate: null };
    importBeanConquerorData(db, { beans: [bean], beanOrigins: [], methods: [], grinders: [], brews: [] });
    importBeanConquerorData(db, { beans: [], beanOrigins: [], methods: [], grinders: [], brews: [] });
    expect((db.prepare('SELECT COUNT(*) c FROM beanconqueror_beans').get() as { c: number }).c).toBe(1);
  });

  it('diffs brews by the synthetic (bc_created_at, bean_id) identity, updating in place on a repeat', () => {
    const db = createDb(':memory:');
    const brew = BASE_BREW;
    importBeanConquerorData(db, { beans: [], beanOrigins: [], methods: [], grinders: [], brews: [brew] });
    importBeanConquerorData(db, { beans: [], beanOrigins: [], methods: [], grinders: [], brews: [{ ...brew, rating: 9 }] });
    const rows = db.prepare('SELECT rating FROM beanconqueror_brews').all() as { rating: number }[];
    expect(rows).toHaveLength(1);
    expect(rows[0].rating).toBe(9);
  });

  it('stores a 0 rating as unrated (Bean Conqueror\'s default, shown as no rating there)', () => {
    const db = createDb(':memory:');
    const bean = { id: 'b1', name: 'Bean', roaster: null, roastDate: null, roastType: null, degreeOfRoast: null, customDegreeOfRoast: null, blend: null, weightG: null, cost: null, aromatics: null, cuppingPoints: null, decaffeinated: false, url: null, eanArticleNumber: null, notes: null, rating: 0, bcCreatedAt: null, bcArchived: false, frozenGroupId: null, frozenDate: null, unfrozenDate: null };
    const brew = { ...BASE_BREW, beanId: 'b1', rating: 0 };
    importBeanConquerorData(db, { beans: [bean], beanOrigins: [], methods: [], grinders: [], brews: [brew] });
    expect(db.prepare('SELECT rating FROM beanconqueror_beans').get()).toEqual({ rating: null });
    expect(db.prepare('SELECT rating FROM beanconqueror_brews').get()).toEqual({ rating: null });
  });
});

describe('getReviewBags: which beans wait', () => {
  it('excludes a bean that matches an existing coffee by roaster, name, and roast date', () => {
    const db = createDb(':memory:');
    createCoffee(db, {
      roaster: 'Roaster A',
      coffee_name: 'Bean X',
      origin: null,
      roast_level: null,
      processing: null,
      amount_g: null,
      cost: null,
      roast_date: '2026-06-01',
      frozen_start_date: null,
      frozen_end_date: null,
      rest_days_low: null,
      rest_days_high: null,
      image_url: null
    });
    importBeanConquerorData(db, {
      beans: [{ id: 'b1', name: 'Bean X', roaster: 'Roaster A', roastDate: '2026-06-01', roastType: null, degreeOfRoast: null, customDegreeOfRoast: null, blend: null, weightG: null, cost: null, aromatics: null, cuppingPoints: null, decaffeinated: false, url: null, eanArticleNumber: null, notes: null, rating: null, bcCreatedAt: null, bcArchived: false, frozenGroupId: null, frozenDate: null, unfrozenDate: null }],
      beanOrigins: [],
      methods: [],
      grinders: [],
      brews: []
    });
    expect(getReviewBags(db)).toHaveLength(0);
  });

  it('includes a bean with no matching coffee, with its first origin component attached', () => {
    const db = createDb(':memory:');
    importBeanConquerorData(db, {
      beans: [{ id: 'b1', name: 'New Bean', roaster: 'Roaster A', roastDate: '2026-06-01', roastType: null, degreeOfRoast: null, customDegreeOfRoast: null, blend: null, weightG: 200, cost: 18, aromatics: null, cuppingPoints: null, decaffeinated: false, url: null, eanArticleNumber: null, notes: null, rating: null, bcCreatedAt: null, bcArchived: false, frozenGroupId: null, frozenDate: null, unfrozenDate: null }],
      beanOrigins: [{ beanId: 'b1', componentNumber: 1, country: 'Ethiopia', region: null, farm: null, farmer: null, elevation: null, variety: null, processing: 'Washed', certification: null, harvested: null, percentage: null }],
      methods: [],
      grinders: [],
      brews: []
    });
    const unmatched = getReviewBags(db);
    expect(unmatched).toHaveLength(1);
    expect(unmatched[0]).toMatchObject({ id: 'b1', name: 'New Bean', origin: 'Ethiopia' });
  });

  it('orders candidates newest-bean-first by their Bean Conqueror creation date', () => {
    const db = createDb(':memory:');
    const base = { roaster: 'Roaster A', roastDate: null, roastType: null, degreeOfRoast: null, customDegreeOfRoast: null, blend: null, weightG: null, cost: null, aromatics: null, cuppingPoints: null, decaffeinated: false, url: null, eanArticleNumber: null, notes: null, rating: null, bcArchived: false, frozenGroupId: null, frozenDate: null, unfrozenDate: null };
    // All three arrive in one import, so they share an identical
    // imported_at — only bc_created_at can order them.
    importBeanConquerorData(db, {
      beans: [
        { ...base, id: 'b1', name: 'Oldest', bcCreatedAt: '2026-01-01T00:00:00.000Z' },
        { ...base, id: 'b2', name: 'Newest', bcCreatedAt: '2026-06-01T00:00:00.000Z' },
        { ...base, id: 'b3', name: 'Middle', bcCreatedAt: '2026-03-01T00:00:00.000Z' }
      ],
      beanOrigins: [],
      methods: [],
      grinders: [],
      brews: []
    });
    expect(getReviewBags(db).map((b) => b.name)).toEqual(['Newest', 'Middle', 'Oldest']);
  });

  it('lists as many bags as countUnmatchedBeanConquerorBeans reports', () => {
    const db = createDb(':memory:');
    const base = { roaster: null, roastDate: null, roastType: null, degreeOfRoast: null, customDegreeOfRoast: null, blend: null, weightG: null, cost: null, aromatics: null, cuppingPoints: null, decaffeinated: false, url: null, eanArticleNumber: null, notes: null, rating: null, bcCreatedAt: null, bcArchived: false, frozenGroupId: null, frozenDate: null, unfrozenDate: null };
    importBeanConquerorData(db, {
      beans: [
        { ...base, id: 'b1', name: 'Bean 1' },
        { ...base, id: 'b2', name: 'Bean 2' },
        { ...base, id: 'b3', name: 'Bean 3' }
      ],
      beanOrigins: [],
      methods: [],
      grinders: [],
      brews: []
    });
    expect(getReviewBags(db)).toHaveLength(3);
    expect(countUnmatchedBeanConquerorBeans(db)).toBe(3);
  });

  it('excludes a dismissed bean even though it has no matching coffee', () => {
    const db = createDb(':memory:');
    importBeanConquerorData(db, {
      beans: [{ id: 'b1', name: 'Dismissed Bean', roaster: null, roastDate: null, roastType: null, degreeOfRoast: null, customDegreeOfRoast: null, blend: null, weightG: null, cost: null, aromatics: null, cuppingPoints: null, decaffeinated: false, url: null, eanArticleNumber: null, notes: null, rating: null, bcCreatedAt: null, bcArchived: false, frozenGroupId: null, frozenDate: null, unfrozenDate: null }],
      beanOrigins: [],
      methods: [],
      grinders: [],
      brews: []
    });
    dismissBeanConquerorBean(db, 'b1');
    expect(getReviewBags(db)).toHaveLength(0);
  });

  // Real examples pulled from this user's own production data (2026-09-23),
  // used to calibrate the likely-match heuristic against actual failure
  // modes rather than invented ones.
  describe('likelyMatch', () => {
    const likely = (db: ReturnType<typeof createDb>) =>
      findLikelyMatch(getReviewBags(db)[0], getLinkableCoffees(db));

    function importBean(
      db: ReturnType<typeof createDb>,
      overrides: Partial<Parameters<typeof importBeanConquerorData>[1]['beans'][0]> & { id: string; name: string }
    ) {
      importBeanConquerorData(db, {
        beans: [
          {
            roaster: null,
            roastDate: null,
            roastType: null,
            degreeOfRoast: null,
            customDegreeOfRoast: null,
            blend: null,
            weightG: null,
            cost: null,
            aromatics: null,
            cuppingPoints: null,
            decaffeinated: false,
            url: null,
            eanArticleNumber: null,
            notes: null,
            rating: null,
            bcCreatedAt: null,
            bcArchived: false,
            frozenGroupId: null, frozenDate: null, unfrozenDate: null,
            ...overrides
          }
        ],
        beanOrigins: [],
        methods: [],
        grinders: [],
        brews: []
      });
    }

    it('flags an accent-only name difference on the same roast date', () => {
      const db = createDb(':memory:');
      createCoffee(db, {
        roaster: 'H&S',
        coffee_name: 'Yulisa Carhuallocllo: Corazon de Chirinos',
        origin: null,
        roast_level: null,
        processing: null,
        amount_g: null,
        cost: null,
        roast_date: '2026-03-22',
        frozen_start_date: null,
        frozen_end_date: null,
        rest_days_low: null,
        rest_days_high: null,
        image_url: null
      });
      importBean(db, {
        id: 'b1',
        name: 'Yulisa Carhuallocllo: Corazón de Chirinos',
        roaster: 'H&S',
        roastDate: '2026-03-22'
      });
      expect(likely(db)).toMatchObject({ coffee_name: 'Yulisa Carhuallocllo: Corazon de Chirinos' });
    });

    it('flags a country-prefix-only name difference within the date window', () => {
      const db = createDb(':memory:');
      createCoffee(db, {
        roaster: 'Scenery',
        coffee_name: 'Ethiopia - Kebena Natural Decaf',
        origin: null,
        roast_level: null,
        processing: null,
        amount_g: null,
        cost: null,
        roast_date: '2026-06-11',
        frozen_start_date: null,
        frozen_end_date: null,
        rest_days_low: null,
        rest_days_high: null,
        image_url: null
      });
      importBean(db, { id: 'b1', name: 'Kebena Natural Decaf', roaster: 'Scenery', roastDate: '2026-06-11' });
      expect(likely(db)).toMatchObject({ coffee_name: 'Ethiopia - Kebena Natural Decaf' });
    });

    it('flags a single-character typo within the date window', () => {
      const db = createDb(':memory:');
      createCoffee(db, {
        roaster: 'Ordinary',
        coffee_name: 'Burundi Gakenke Washing Station',
        origin: null,
        roast_level: null,
        processing: null,
        amount_g: null,
        cost: null,
        roast_date: '2026-07-11',
        frozen_start_date: null,
        frozen_end_date: null,
        rest_days_low: null,
        rest_days_high: null,
        image_url: null
      });
      importBean(db, {
        id: 'b1',
        name: 'Burundu Gakenke Washing Station',
        roaster: 'Ordinary',
        roastDate: '2026-07-11'
      });
      expect(likely(db)).toMatchObject({ coffee_name: 'Burundi Gakenke Washing Station' });
    });

    it('flags a same-name match a couple of days off, not requiring an exact date', () => {
      const db = createDb(':memory:');
      createCoffee(db, {
        roaster: 'Aviary',
        coffee_name: '023 - Shibru Dube',
        origin: null,
        roast_level: null,
        processing: null,
        amount_g: null,
        cost: null,
        roast_date: '2026-02-10',
        frozen_start_date: null,
        frozen_end_date: null,
        rest_days_low: null,
        rest_days_high: null,
        image_url: null
      });
      importBean(db, { id: 'b1', name: '023 - Shibru Dube', roaster: 'Aviary', roastDate: '2026-02-09' });
      expect(likely(db)).toMatchObject({ coffee_name: '023 - Shibru Dube' });
    });

    it('flags a matching name with no roast date on either side', () => {
      const db = createDb(':memory:');
      createCoffee(db, {
        roaster: 'H&S',
        coffee_name: 'Rwanda Gitega 861',
        origin: null,
        roast_level: null,
        processing: null,
        amount_g: null,
        cost: null,
        roast_date: '2026-03-01',
        frozen_start_date: null,
        frozen_end_date: null,
        rest_days_low: null,
        rest_days_high: null,
        image_url: null
      });
      importBean(db, { id: 'b1', name: 'Rwanda Gitega 861', roaster: 'H&S', roastDate: null });
      expect(likely(db)).toMatchObject({ coffee_name: 'Rwanda Gitega 861' });
    });

    // The core safety case this whole feature is built around: this exact
    // coffee was genuinely repurchased 3 separate times, each tracked as
    // its own coffee entry — a repurchase months apart must never be
    // flagged as a likely duplicate of an earlier one.
    it('does NOT flag the same name+roaster when roast dates are months apart (a genuine repurchase)', () => {
      const db = createDb(':memory:');
      createCoffee(db, {
        roaster: 'The Picky Chemist',
        coffee_name: 'El Dorado Double Ferment Washed Gesha',
        origin: null,
        roast_level: null,
        processing: null,
        amount_g: null,
        cost: null,
        roast_date: '2026-04-04',
        frozen_start_date: null,
        frozen_end_date: null,
        rest_days_low: null,
        rest_days_high: null,
        image_url: null
      });
      importBean(db, {
        id: 'b1',
        name: 'El Dorado Double Ferment Washed Gesha',
        roaster: 'The Picky Chemist',
        roastDate: '2026-06-13'
      });
      expect(likely(db)).toBeNull();
    });

    // The other real failure mode this heuristic must avoid: two genuinely
    // different processing lots of the same named coffee, bought weeks
    // apart, must not be flagged just because only one word differs.
    it('does NOT flag two different processing lots of the same coffee outside the date window', () => {
      const db = createDb(':memory:');
      createCoffee(db, {
        roaster: 'Shoebox',
        coffee_name: 'Colombia Marlon Bolaños Gesha Natural',
        origin: null,
        roast_level: null,
        processing: null,
        amount_g: null,
        cost: null,
        roast_date: '2026-05-05',
        frozen_start_date: null,
        frozen_end_date: null,
        rest_days_low: null,
        rest_days_high: null,
        image_url: null
      });
      importBean(db, {
        id: 'b1',
        name: 'Colombia Marlon Bolaños Gesha Washed',
        roaster: 'Shoebox',
        roastDate: '2026-06-08'
      });
      expect(likely(db)).toBeNull();
    });

    it('does NOT flag a different roaster even with an identical name and roast date', () => {
      const db = createDb(':memory:');
      createCoffee(db, {
        roaster: 'Roaster A',
        coffee_name: 'Same Name',
        origin: null,
        roast_level: null,
        processing: null,
        amount_g: null,
        cost: null,
        roast_date: '2026-06-01',
        frozen_start_date: null,
        frozen_end_date: null,
        rest_days_low: null,
        rest_days_high: null,
        image_url: null
      });
      importBean(db, { id: 'b1', name: 'Same Name', roaster: 'Roaster B', roastDate: '2026-06-01' });
      expect(likely(db)).toBeNull();
    });
  });
});

describe('dismissBeanConquerorBean', () => {
  it('sets dismissed_at without touching other fields', () => {
    const db = createDb(':memory:');
    importBeanConquerorData(db, {
      beans: [{ id: 'b1', name: 'Bean', roaster: null, roastDate: null, roastType: null, degreeOfRoast: null, customDegreeOfRoast: null, blend: null, weightG: null, cost: null, aromatics: null, cuppingPoints: null, decaffeinated: false, url: null, eanArticleNumber: null, notes: null, rating: null, bcCreatedAt: null, bcArchived: false, frozenGroupId: null, frozenDate: null, unfrozenDate: null }],
      beanOrigins: [],
      methods: [],
      grinders: [],
      brews: []
    });
    dismissBeanConquerorBean(db, 'b1');
    const row = db.prepare('SELECT name, dismissed_at FROM beanconqueror_beans WHERE id = ?').get('b1') as { name: string; dismissed_at: string };
    expect(row.name).toBe('Bean');
    expect(row.dismissed_at).toBeTruthy();
  });
});

const NOTHING = { beans: [], beanOrigins: [], methods: [], grinders: [], brews: [] };
type BrewRow = { id: number; bc_uuid: string | null; rating: number | null; water_id: string | null; water: string | null; best_brew: number; favourite: number; vessel_name: string | null; has_flow_profile: number; first_drip_time: string | null; bc_created_at: string };
const brewRows = (db: ReturnType<typeof createDb>) =>
  db.prepare(`SELECT id, bc_uuid, rating, water_id, water, best_brew, favourite, vessel_name, has_flow_profile, first_drip_time, bc_created_at FROM beanconqueror_brews ORDER BY id`).all() as BrewRow[];

describe('importBeanConquerorData: brew identity by bc_uuid', () => {
  it('a UUID brew claims the legacy (xlsx) row with the same key and backfills bc_uuid', () => {
    const db = createDb(':memory:');
    importBeanConquerorData(db, { ...NOTHING, brews: [BASE_BREW] });
    const [legacy] = brewRows(db);
    importBeanConquerorData(db, { ...NOTHING, brews: [{ ...BASE_BREW, bcUuid: 'u1', rating: 8 }] });
    expect(brewRows(db)).toMatchObject([{ id: legacy.id, bc_uuid: 'u1', rating: 8 }]);
  });

  it('keeps two brews with the same second and bean as two rows (one claims, one inserts)', () => {
    const db = createDb(':memory:');
    importBeanConquerorData(db, { ...NOTHING, brews: [BASE_BREW] }); // the xlsx merged them into one
    importBeanConquerorData(db, {
      ...NOTHING,
      brews: [{ ...BASE_BREW, bcUuid: 'u1' }, { ...BASE_BREW, bcUuid: 'u2', rating: 9 }]
    });
    expect(brewRows(db).map((r) => [r.bc_uuid, r.rating])).toEqual([['u1', 7], ['u2', 9]]);
  });

  it('identifies a brew by bc_uuid on re-import, even if its timestamp changed', () => {
    const db = createDb(':memory:');
    importBeanConquerorData(db, { ...NOTHING, brews: [{ ...BASE_BREW, bcUuid: 'u1' }] });
    importBeanConquerorData(db, { ...NOTHING, brews: [{ ...BASE_BREW, bcUuid: 'u1', bcCreatedAt: '2026-06-01T12:05:00.000Z' }] });
    expect(brewRows(db)).toMatchObject([{ bc_uuid: 'u1', bc_created_at: '2026-06-01T12:05:00.000Z' }]);
  });
});

describe('importBeanConquerorData: waters and new brew fields', () => {
  const water = { id: 'w1', name: 'Lotus - Mg/K 60/10', calcium: 0, magnesium: 14.6, sodium: 0, potassium: 7.8, chloride: 42.5, sulfate: 0, tds: 0, storedGh: 60, storedGhType: 'PPM', storedKh: 10, storedKhType: 'PPM', type: 'CUSTOM_WATER', note: 'Mg 6, K 2', bcArchived: false };

  it('upserts waters and stores water_id, best_brew, favourite, vessel, flow profile, first drip', () => {
    const db = createDb(':memory:');
    const brew = { ...BASE_BREW, bcUuid: 'u1', water: 'Lotus - Mg/K 60/10', waterId: 'w1', bestBrew: true, favourite: true, vesselName: 'Carafe', hasFlowProfile: true, firstDripTime: '12' };
    importBeanConquerorData(db, { ...NOTHING, waters: [water], brews: [brew] });
    importBeanConquerorData(db, { ...NOTHING, waters: [{ ...water, name: 'Renamed' }], brews: [{ ...brew, water: 'Renamed' }] });
    expect(db.prepare(`SELECT id, name, magnesium, stored_gh, stored_gh_type, stored_kh, bc_archived FROM beanconqueror_waters`).all()).toEqual([
      { id: 'w1', name: 'Renamed', magnesium: 14.6, stored_gh: 60, stored_gh_type: 'PPM', stored_kh: 10, bc_archived: 0 }
    ]);
    expect(brewRows(db)).toMatchObject([
      { bc_uuid: 'u1', water_id: 'w1', water: 'Renamed', best_brew: 1, favourite: 1, vessel_name: 'Carafe', has_flow_profile: 1, first_drip_time: '12' }
    ]);
  });
});

describe('derived bean uuid and blank filling', () => {
  const bean = (o: Record<string, unknown>) => ({ id: 'x', name: 'Bean', roaster: 'R', roastDate: '2026-06-01', roastType: null, degreeOfRoast: null, customDegreeOfRoast: null, blend: null, weightG: null, cost: null, aromatics: null, cuppingPoints: null, decaffeinated: false, url: null, eanArticleNumber: null, notes: null, rating: null, bcCreatedAt: null, bcUnix: Math.floor(Date.now() / 1000) + 60, bcArchived: false, frozenGroupId: null, frozenDate: null, unfrozenDate: null, ...o });
  const origin = (o: Record<string, unknown>) => ({ beanId: 'x', componentNumber: 0, country: null, region: null, farm: null, farmer: null, elevation: null, variety: null, processing: null, certification: null, harvested: null, percentage: null, ...o });
  const input = { roaster: 'R', coffee_name: 'Same', origin: null, roast_level: null, processing: null, amount_g: null, cost: null, roast_date: '2026-06-01', frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null, image_url: null };
  const empty = { methods: [], grinders: [], brews: [] };
  const linked = (db: ReturnType<typeof createDb>, id: string) => (db.prepare('SELECT coffee_id FROM beanconqueror_beans WHERE id = ?').get(id) as { coffee_id: number | null }).coffee_id;

  it('derived uuid links the right bag', () => {
    const db = createDb(':memory:');
    const a = createCoffee(db, input).id;
    const b = createCoffee(db, input).id;
    importBeanConquerorData(db, { ...empty, beanOrigins: [], beans: [bean({ id: coffeeBeanUuid(b) }), bean({ id: coffeeBeanUuid(a) })] });
    expect(linked(db, coffeeBeanUuid(a))).toBe(a);
    expect(linked(db, coffeeBeanUuid(b))).toBe(b);
  });

  it('derived uuid links no bean older than the coffee, or of unknown age', () => {
    for (const bcUnix of [1_700_000_000, null]) {
      const db = createDb(':memory:');
      const a = createCoffee(db, input).id;
      importBeanConquerorData(db, { ...empty, beanOrigins: [], beans: [bean({ id: coffeeBeanUuid(a), name: 'Other', bcUnix })] });
      expect(linked(db, coffeeBeanUuid(a))).toBeNull();
    }
  });

  it('derived link skips a coffee already linked', () => {
    const db = createDb(':memory:');
    const a = createCoffee(db, input).id;
    importBeanConquerorData(db, { ...empty, beanOrigins: [], beans: [bean({ id: 'other', name: 'Other' })] });
    db.prepare(`UPDATE beanconqueror_beans SET coffee_id = ? WHERE id = 'other'`).run(a);
    importBeanConquerorData(db, { ...empty, beanOrigins: [], beans: [bean({ id: coffeeBeanUuid(a) })] });
    expect(linked(db, coffeeBeanUuid(a))).toBeNull();
    expect(linked(db, 'other')).toBe(a);
  });

  it('import fills a blank and never replaces or blanks', () => {
    const db = createDb(':memory:');
    const a = createCoffee(db, { ...input, origin: 'Kenya', farm: 'Mine', variety: 'Gesha' }).id;
    const data = {
      ...empty,
      beans: [bean({ id: coffeeBeanUuid(a), url: 'https://r.example/p' })],
      beanOrigins: [origin({ beanId: coffeeBeanUuid(a), country: 'Peru', farm: 'Theirs', farmer: 'Ana', variety: '', processing: 'Washed, Anaerobic' })]
    };
    importBeanConquerorData(db, data);
    const row = db.prepare('SELECT * FROM coffees WHERE id = ?').get(a) as Record<string, unknown>;
    expect(row).toMatchObject({ origin: 'Kenya', farm: 'Mine', producer: 'Ana', product_url: 'https://r.example/p' });
    expect(row.processing).toBe('Anaerobic Washed');
    expect(row.variety).toBe('Gesha'); // blank BQ value doesn't blank the site's
    // second import changes nothing
    const slug = row.slug;
    importBeanConquerorData(db, data);
    expect(db.prepare('SELECT * FROM coffees WHERE id = ?').get(a)).toEqual(row);
    expect(slug).toBe(row.slug);
  });

  it('fills only the coffee the bean links to when origin id differs from coffee id', () => {
    const db = createDb(':memory:');
    const first = createCoffee(db, { ...input, coffee_name: 'First' }).id;
    const second = createCoffee(db, { ...input, coffee_name: 'Second' }).id;
    importBeanConquerorData(db, {
      ...empty,
      beans: [bean({ id: coffeeBeanUuid(second) })],
      beanOrigins: [origin({ beanId: coffeeBeanUuid(second), farm: 'Theirs' })]
    });
    const farm = (id: number) => (db.prepare('SELECT farm FROM coffees WHERE id = ?').get(id) as { farm: string | null }).farm;
    expect(db.prepare('SELECT id FROM beanconqueror_bean_origins').get()).toEqual({ id: 1 });
    expect(farm(first)).toBeNull();
    expect(farm(second)).toBe('Theirs');
  });

  it('fills product_url for a linked bean that has no origin rows', () => {
    const db = createDb(':memory:');
    createCoffee(db, { ...input, coffee_name: 'First' });
    const b = createCoffee(db, { ...input, coffee_name: 'Second' }).id;
    importBeanConquerorData(db, { ...empty, beans: [bean({ id: coffeeBeanUuid(b), url: 'https://r.example/p' })], beanOrigins: [] });
    expect((db.prepare('SELECT product_url FROM coffees WHERE id = ?').get(b) as { product_url: string }).product_url).toBe('https://r.example/p');
  });

  it('linked coffee no longer offers Import into BQ', () => {
    const db = createDb(':memory:');
    const a = createCoffee(db, input).id;
    importBeanConquerorData(db, { ...empty, beanOrigins: [], beans: [bean({ id: coffeeBeanUuid(a) })] });
    expect(getBacklogCoffees(db)[0].in_bean_conqueror).toBe(1);
  });
});

describe('fillBlankCoffeeFields origin format', () => {
  it('fills the standard format, and a second run changes nothing', () => {
    const db = createDb(':memory:');
    const { id } = createCoffee(db, { roaster: 'R', coffee_name: 'C', origin: null, roast_level: null, processing: null, amount_g: null, cost: null, roast_date: null, frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null, image_url: null });
    importBeanConquerorData(db, {
      beans: [{ id: 'b1', name: 'Bean', roaster: 'R', roastDate: null, roastType: null, degreeOfRoast: 2, customDegreeOfRoast: null, blend: 'Single Origin', weightG: 200, cost: 18, aromatics: null, cuppingPoints: null, decaffeinated: false, url: null, eanArticleNumber: null, notes: null, rating: 7, bcCreatedAt: '2026-06-01T00:00:00.000Z', bcArchived: false, frozenGroupId: null, frozenDate: null, unfrozenDate: null }],
      beanOrigins: [{ beanId: 'b1', componentNumber: 1, country: 'Ethiopia', region: 'Bench Maji \u2013 Oma', farm: null, farmer: null, elevation: '1500masl', variety: 'Geisha & SL-28', processing: null, certification: null, harvested: 'Sept 2025', percentage: null }],
      methods: [], grinders: [], brews: []
    });
    db.prepare('UPDATE beanconqueror_beans SET coffee_id = ? WHERE id = ?').run(id, 'b1');
    expect(fillBlankCoffeeFields(db)).toBeGreaterThan(0);
    const row = () => db.prepare('SELECT region, elevation, variety, harvest_time FROM coffees WHERE id = ?').get(id);
    expect(row()).toEqual({ region: 'Bench Maji, Oma', elevation: '1,500 masl', variety: 'Gesha, SL28', harvest_time: 'September 2025' });
    expect(fillBlankCoffeeFields(db)).toBe(0);
    expect(row()).toEqual({ region: 'Bench Maji, Oma', elevation: '1,500 masl', variety: 'Gesha, SL28', harvest_time: 'September 2025' });
  });
});

describe('fillBlankCoffeeFields standards', () => {
  const run = (origin: Record<string, unknown>) => {
    const db = createDb(':memory:');
    const { id } = createCoffee(db, { roaster: 'R', coffee_name: 'C', origin: null, roast_level: null, processing: null, amount_g: null, cost: null, roast_date: null, frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null, image_url: null });
    importBeanConquerorData(db, {
      beans: [{ id: 'b1', name: 'Bean', roaster: 'R', roastDate: null, roastType: null, degreeOfRoast: 2, customDegreeOfRoast: null, blend: 'Single Origin', weightG: 200, cost: 18, aromatics: null, cuppingPoints: null, decaffeinated: false, url: null, eanArticleNumber: null, notes: null, rating: 7, bcCreatedAt: '2026-06-01T00:00:00.000Z', bcArchived: false, frozenGroupId: null, frozenDate: null, unfrozenDate: null }],
      beanOrigins: [{ beanId: 'b1', componentNumber: 1, country: 'Kenya', region: null, farm: null, farmer: null, elevation: null, variety: null, processing: null, certification: null, harvested: null, percentage: null, ...origin }],
      methods: [], grinders: [], brews: []
    });
    db.prepare('UPDATE beanconqueror_beans SET coffee_id = ? WHERE id = ?').run(id, 'b1');
    fillBlankCoffeeFields(db);
    return db.prepare('SELECT variety, elevation FROM coffees WHERE id = ?').get(id);
  };
  it('standardizes what it fills', () => {
    expect(run({ variety: 'SL-28, Batian' })).toMatchObject({ variety: 'Batian, SL28' });
  });
  it('does not write an unparseable elevation', () => {
    expect(run({ elevation: 'high up' })).toMatchObject({ elevation: null });
  });
});

describe('importBeanConquerorData changes', () => {
  const E = { beanOrigins: [], methods: [], grinders: [] };
  const bean = (id: string, over = {}) => ({ id, name: id, roaster: 'R', roastDate: '2026-06-01', roastType: null, degreeOfRoast: null, customDegreeOfRoast: null, blend: null, weightG: 200, cost: 18, aromatics: null, cuppingPoints: null, decaffeinated: false, url: null, eanArticleNumber: null, notes: null, rating: null, bcCreatedAt: null, bcArchived: false, frozenGroupId: null, frozenDate: null, unfrozenDate: null, ...over });
  const water = { id: 'w1', name: 'W', calcium: null, magnesium: null, sodium: null, potassium: null, chloride: null, sulfate: null, tds: null, storedGh: null, storedGhType: null, storedKh: null, storedKhType: null, type: null, note: null, bcArchived: false };
  const brews = (n: number, over = {}) => Array.from({ length: n }, (_, i) => ({ ...BASE_BREW, bcCreatedAt: `2026-06-0${i + 1}T12:00:00.000Z`, bcUuid: `u${i}`, ...over }));
  const data = (rating = 7) => ({ ...E, beans: [bean('b1'), bean('b2')], waters: [water], brews: brews(3).map((b, i) => (i === 0 ? { ...b, rating } : b)) });

  it('first import counts everything new', () => {
    const c = importBeanConquerorData(createDb(':memory:'), data());
    expect(c).toMatchObject({ beans: { new: 2, updated: 0 }, brews: { new: 3, updated: 0 }, waters: { new: 1, updated: 0 } });
  });

  it('same file again changes nothing', () => {
    const db = createDb(':memory:');
    const first = importBeanConquerorData(db, data());
    expect(importBeanConquerorData(db, data())).toEqual({
      beans: { new: 0, updated: 0 }, brews: { new: 0, updated: 0 }, waters: { new: 0, updated: 0 },
      autoLinked: 0, untracked: { total: first.untracked.total, added: 0 }
    });
  });

  it('an edited brew rating counts as updated', () => {
    const db = createDb(':memory:');
    importBeanConquerorData(db, data());
    expect(importBeanConquerorData(db, data(9)).brews).toEqual({ new: 0, updated: 1 });
  });

  it('a legacy row claimed by uuid is not new', () => {
    const db = createDb(':memory:');
    importBeanConquerorData(db, { ...E, beans: [], brews: [{ ...BASE_BREW }] });
    db.prepare(`UPDATE beanconqueror_brews SET bc_uuid = NULL`).run();
    const c = importBeanConquerorData(db, { ...E, beans: [], brews: [{ ...BASE_BREW, bcUuid: 'u9' }] });
    expect(c.brews).toEqual({ new: 0, updated: 1 });
  });

  it('untracked counts the total and this upload\'s share', () => {
    const db = createDb(':memory:');
    importBeanConquerorData(db, { ...E, beans: [bean('b1')], brews: [] });
    const c = importBeanConquerorData(db, { ...E, beans: [bean('b1'), bean('b2')], brews: [] });
    expect(c.untracked).toEqual({ total: 2, added: 1 });
  });
  it('undismiss clears dismissed_at so the bean is untracked again', () => {
    const db = createDb(':memory:');
    importBeanConquerorData(db, { ...E, beans: [bean('b1')], brews: [] });
    dismissBeanConquerorBean(db, 'b1');
    expect(countUnmatchedBeanConquerorBeans(db)).toBe(0);
    undismissBeanConquerorBean(db, 'b1');
    expect(countUnmatchedBeanConquerorBeans(db)).toBe(1);
  });
});

describe('importBeanConquerorData: method tools and brew ticks', () => {
  const method = (tools: { uuid: string; name: string }[]) => ({
    id: 'm1', preparationMethod: null, name: 'M', preparationStyle: null, preparationTools: null, notes: null,
    bcArchived: false, bcCreatedAt: null, tools: tools.map((t) => ({ ...t, archived: false, createdAt: null }))
  });
  const rows = (db: ReturnType<typeof createDb>, sql: string) => db.prepare(sql).all();

  it('replaces tools per method and ticks per brew on re-import', () => {
    const db = createDb(':memory:');
    const brew = { ...BASE_BREW, bcUuid: 'u1', preparationId: 'm1' };
    importBeanConquerorData(db, { ...NOTHING, methods: [method([{ uuid: 't1', name: 'Paper' }, { uuid: 't2', name: 'Mesh' }])], brews: [{ ...brew, toolUuids: ['t1'] }] });
    importBeanConquerorData(db, { ...NOTHING, methods: [method([{ uuid: 't1', name: 'Paper B' }, { uuid: 't2', name: 'Mesh' }])], brews: [{ ...brew, toolUuids: ['t2'] }] });
    expect(rows(db, `SELECT uuid, name FROM beanconqueror_method_tools ORDER BY uuid`)).toEqual([
      { uuid: 't1', name: 'Paper B' }, { uuid: 't2', name: 'Mesh' }
    ]);
    expect(rows(db, `SELECT brew_uuid, tool_uuid FROM beanconqueror_brew_tools`)).toEqual([{ brew_uuid: 'u1', tool_uuid: 't2' }]);
  });
});

describe('beforeCommit', () => {
  const fixture = () => parseBeanConquerorJson(fixtureFiles());
  const run = (db: ReturnType<typeof createDb>, parsed: ParsedBeanConquerorData) => {
    let got: ImportAdded | undefined;
    importBeanConquerorData(db, parsed, { beforeCommit: (added) => { got = added; } });
    return got!;
  };

  it('beforeCommit gets only new ids', () => {
    const db = createDb(':memory:');
    const parsed = fixture();
    const first = run(db, parsed);
    expect(first.beans.sort()).toEqual(parsed.beans.map((b) => b.id).sort());
    expect(first.brews).toHaveLength(parsed.brews.length);
    expect(first.methods.sort()).toEqual(parsed.methods.map((m) => m.id).sort());
    expect(first.grinders.sort()).toEqual(parsed.grinders.map((g) => g.id).sort());
    expect(first.waters.sort()).toEqual(parsed.waters!.map((w) => w.id).sort());
    // An existing bean and brew change too: updated rows are never in `added`.
    let second: ImportAdded | undefined;
    const [bean0, ...beans] = parsed.beans;
    const [brew0, ...brews] = parsed.brews;
    const changes = importBeanConquerorData(db, {
      ...parsed,
      beans: [{ ...bean0, notes: 'edited' }, ...beans, { ...bean0, id: 'one-more' }],
      brews: [{ ...brew0, notes: 'edited' }, ...brews]
    }, { beforeCommit: (added) => { second = added; } });
    expect(changes).toMatchObject({ beans: { updated: 1 }, brews: { updated: 1 } });
    expect(second).toEqual({ beans: ['one-more'], brews: [], methods: [], grinders: [], waters: [] });
  });

  it('a throwing beforeCommit leaves nothing behind', () => {
    const db = createDb(':memory:');
    expect(() => importBeanConquerorData(db, fixture(), {
      beforeCommit: (added, changes) => {
        recordImport(db, { added, changes }, null);
        throw new Error('boom');
      }
    })).toThrow('boom');
    for (const t of ['beanconqueror_beans', 'beanconqueror_brews', 'bq_batches']) {
      expect(db.prepare(`SELECT COUNT(*) c FROM ${t}`).get()).toEqual({ c: 0 });
    }
  });
});
