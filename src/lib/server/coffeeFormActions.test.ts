import { describe, it, expect, beforeAll } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { getRoasterImage } from './roasterImages';
import { getRoasterWebsite } from './roasterWebsites';
import { isActionFailure, type ActionFailure } from '@sveltejs/kit';
import { createDb, getDb } from './db';
import { getSharedDb } from './sharedDb';
import { bagPrefill, handleCoffeeCreate, handleCoffeeCreateAndLink } from './coffeeFormActions';
import { commitBags } from './bagBatch';
import { importBeanConquerorData } from './beanconqueror';
import { getRatingSettings, saveRatingSettings } from './coffeeRating';
import { saveRoastLevels } from './roastLevels';

function formData(fields: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    fd.set(key, value);
  }
  return fd;
}

const validFields = {
  roaster: 'Test Roasters',
  coffee_name: 'Sample Blend',
  origin: 'Ethiopia',
  roast_level: 'Light',
  processing: 'Washed',
  amount_g: '200',
  cost: '18',
  roast_date: '2026-01-01',
  rest_days_low: '10',
  rest_days_high: '20'
};

describe('handleCoffeeCreate', () => {
  it('creates a coffee row and returns success', async () => {
    const db = createDb(':memory:');
    const result = await handleCoffeeCreate(db, formData(validFields));
    const rows = db.prepare(`SELECT id, slug FROM coffees`).all() as { id: number; slug: string }[];
    expect(rows).toHaveLength(1);
    expect(result).toEqual({ success: true, id: rows[0].id, slug: rows[0].slug });
  });

  it('fails validation when roaster is missing', async () => {
    const db = createDb(':memory:');
    const { roaster: _roaster, ...rest } = validFields;
    const result = await handleCoffeeCreate(db, formData(rest));
    expect(isActionFailure(result)).toBe(true);
    if (isActionFailure(result)) {
      expect(result.status).toBe(400);
      expect((result as unknown as ActionFailure<{ error: string }>).data.error).toMatch(/roaster/i);
    }
  });
});

describe('handleCoffeeCreateAndLink', () => {
  const beanFields = {
    name: 'From BQ', roaster: 'Elsewhere', roastDate: null, roastType: null, degreeOfRoast: null, customDegreeOfRoast: null,
    blend: null, weightG: null, cost: null, aromatics: null, cuppingPoints: null, decaffeinated: false, url: null,
    eanArticleNumber: null, notes: null, rating: null, bcCreatedAt: null, bcArchived: false, frozenGroupId: null, frozenDate: null, unfrozenDate: null
  };
  function dbWithBean() {
    const db = createDb(':memory:');
    importBeanConquerorData(db, { beans: [{ id: 'b1', ...beanFields }], beanOrigins: [], methods: [], grinders: [], brews: [] });
    return db;
  }
  const link = (db: ReturnType<typeof createDb>) =>
    (db.prepare(`SELECT coffee_id FROM beanconqueror_beans WHERE id = 'b1'`).get() as { coffee_id: number | null }).coffee_id;

  it('creates the coffee and links the bean', () => {
    const db = dbWithBean();
    const result = handleCoffeeCreateAndLink(db, formData({ ...validFields, beanconqueror_id: 'b1' }));
    expect(isActionFailure(result)).toBe(false);
    if ('id' in result) expect(link(db)).toBe(result.id);
  });

  it('creates nothing when the bean is already linked (one transaction)', () => {
    const db = dbWithBean();
    handleCoffeeCreateAndLink(db, formData({ ...validFields, beanconqueror_id: 'b1' }));
    const result = handleCoffeeCreateAndLink(db, formData({ ...validFields, coffee_name: 'Second', beanconqueror_id: 'b1' }));
    expect(result).toMatchObject({ status: 400, data: { error: expect.stringMatching(/already linked/) } });
    expect((db.prepare(`SELECT COUNT(*) c FROM coffees`).get() as { c: number }).c).toBe(1);
  });

  it('without a bean id it is a plain create', () => {
    const db = dbWithBean();
    handleCoffeeCreateAndLink(db, formData(validFields));
    expect(link(db)).toBeNull();
  });

  it('creates in the stage the review row had, dated as a batch would', () => {
    const db = dbWithBean();
    db.prepare(`UPDATE beanconqueror_beans SET bc_archived = 1, bc_created_at = '2026-05-01T10:00:00.000Z' WHERE id = 'b1'`).run();
    const result = handleCoffeeCreateAndLink(db, formData({ ...validFields, beanconqueror_id: 'b1', stage: 'archive' }));
    const id = (result as { id: number }).id;
    expect(db.prepare(`SELECT status, drank, moved_date FROM coffees WHERE id = ?`).get(id)).toMatchObject({ status: 'archive', drank: 1 });
    expect((db.prepare(`SELECT moved_date FROM coffees WHERE id = ?`).get(id) as { moved_date: string }).moved_date).toContain('2026-05-01');
  });

  it('ignores a stage it does not know', () => {
    const db = dbWithBean();
    const result = handleCoffeeCreateAndLink(db, formData({ ...validFields, beanconqueror_id: 'b1', stage: 'gone' }));
    expect(db.prepare(`SELECT status FROM coffees WHERE id = ?`).get((result as { id: number }).id)).toEqual({ status: 'backlog' });
  });
});

describe('Edit first', () => {
  // A bag with something in every place a batch reads from.
  function richDb() {
    const db = createDb(':memory:');
    db.prepare(
      `INSERT INTO beanconqueror_beans (id, name, roaster, roast_date, custom_degree_of_roast, blend, weight_g, cost, aromatics,
         decaffeinated, url, bc_created_at, frozen_date, unfrozen_date, imported_at)
       VALUES ('r1', 'Rich Bag', NULL, '2026-05-01', 'Light', 'Single Origin', 250, NULL, 'peach, jasmine', 1,
         'https://example.com/rich', '2026-05-02T08:00:00.000Z', '2026-05-03', '2026-05-10', 'x')`
    ).run();
    db.prepare(
      `INSERT INTO beanconqueror_bean_origins (bean_id, component_number, country, region, farm, farmer, elevation, variety, processing, certification, harvested)
       VALUES ('r1', 1, 'colombia', 'Huila', 'La Loma', 'A. Perez', '1800', 'gesha', 'washed', 'Organic', '2025')`
    ).run();
    db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, imported_at) VALUES ('2026-05-12T09:00:00.000Z', 'r1', 'x')`).run();
    createCoffeeWithRest(db);
    return db;
  }
  // An earlier coffee of the same roaster and level, so rest days are suggested.
  const createCoffeeWithRest = (db: ReturnType<typeof createDb>) =>
    handleCoffeeCreate(db, formData({ ...validFields, roaster: 'Fennel Roasters', coffee_name: 'Earlier' }));
  const row = (db: ReturnType<typeof createDb>) => {
    const { id, slug, created_at, updated_at, ...rest } = db.prepare(`SELECT * FROM coffees WHERE coffee_name = 'Rich Bag'`).get() as Record<string, unknown>;
    return rest;
  };
  // What an untouched form posts for these values: a box only when checked, every other field as text.
  const posted = (prefill: Record<string, unknown>, stage: string) => {
    const fields: Record<string, string> = { beanconqueror_id: 'r1', stage };
    for (const [k, v] of Object.entries(prefill)) {
      if (k === 'decaf') { if (v === 1) fields.decaf = 'on'; }
      else if (!['status', 'opened_date', 'moved_date'].includes(k)) fields[k] = v == null ? '' : String(v);
    }
    return formData(fields);
  };

  it.each(['backlog', 'open', 'archive'] as const)('saved unchanged it is the coffee a batch creates (%s)', (stage) => {
    const batch = richDb();
    commitBags(batch, [{ bagId: 'r1', stage, roaster: 'fennel', gift: true }]);
    const form = richDb();
    const out = bagPrefill(form, formData({ id: 'r1', stage, roaster: 'fennel', gift: '1' })) as { prefill: Record<string, unknown> };
    expect(out.prefill).toMatchObject({ roaster: 'Fennel Roasters', roast_level: 'Light', tasting_notes: expect.any(String), rest_days_low: 10, cost: 0 });
    handleCoffeeCreateAndLink(form, posted(out.prefill, stage));
    expect(row(form)).toEqual(row(batch));
    expect(row(form)).toMatchObject({ variety: 'gesha', farm: 'La Loma', origin: expect.stringMatching(/colombia/i) });
  });

  it.each(['up', 'keep'] as const)('saved unchanged keeps the exact roast number (half steps %s)', (half) => {
    const db = richDb();
    saveRoastLevels(db, new Map(), half);
    db.prepare(`UPDATE beanconqueror_beans SET custom_degree_of_roast = NULL, degree_of_roast = 1.5`).run();
    const out = bagPrefill(db, formData({ id: 'r1', stage: 'open', roaster: 'Fennel' })) as { prefill: Record<string, unknown> };
    // The form's picker lists the prefilled level from roast_shown when it isn't a whole step.
    expect(out.prefill).toMatchObject({ roast_degrees: 1.5, roast_shown: half === 'up' ? 2 : 1.5 });
    expect(handleCoffeeCreateAndLink(db, posted(out.prefill, 'open'))).toMatchObject({ success: true });
    expect(row(db)).toMatchObject({ roast_degrees: 1.5 });
  });

  it('keeps what the person typed over what BQ has', () => {
    const db = richDb();
    handleCoffeeCreateAndLink(db, formData({ ...validFields, coffee_name: 'Rich Bag', beanconqueror_id: 'r1', origin: 'Kenya' }));
    expect(row(db)).toMatchObject({ origin: 'Kenya', farm: 'La Loma' });
  });

  it('prefills origin and processing as they will be stored', () => {
    const db = richDb();
    db.prepare(`UPDATE beanconqueror_bean_origins SET country = 'Kenya', processing = 'Washed'`).run();
    const out = bagPrefill(db, formData({ id: 'r1', stage: 'open' })) as { prefill: Record<string, unknown> };
    expect(out.prefill).toMatchObject({ origin: 'Kenya', processing: 'Washed', farm: 'La Loma', variety: 'gesha', product_url: 'https://example.com/rich' });
  });

  it('leaves a prefilled field the person cleared blank', () => {
    const db = richDb();
    const out = bagPrefill(db, formData({ id: 'r1', stage: 'open' })) as { prefill: Record<string, unknown> };
    handleCoffeeCreateAndLink(db, posted({ ...out.prefill, roaster: 'Fennel', farm: '', origin: '', product_url: '' }, 'open'));
    expect(row(db)).toMatchObject({ farm: null, origin: null, product_url: null, variety: 'gesha' });
  });

  it.each([['backlog', '2026-05-03'], ['open', null], ['archive', null]])('a frozen start with no end, saved as %s', (stage, kept) => {
    const db = richDb();
    handleCoffeeCreateAndLink(db, formData({ ...validFields, coffee_name: 'Rich Bag', beanconqueror_id: 'r1', stage: stage!, frozen_start_date: '2026-05-03', frozen_end_date: '' }));
    expect(row(db)).toMatchObject({ frozen_start_date: kept, frozen_end_date: null });
  });

  it('keeps frozen dates with both ends', () => {
    const db = richDb();
    handleCoffeeCreateAndLink(db, formData({ ...validFields, coffee_name: 'Rich Bag', beanconqueror_id: 'r1', stage: 'open', frozen_start_date: '2026-05-03', frozen_end_date: '2026-05-10' }));
    expect(row(db)).toMatchObject({ frozen_start_date: '2026-05-03', frozen_end_date: '2026-05-10' });
  });

  it('refuses a bag that is not waiting', () => {
    const db = richDb();
    db.prepare(`UPDATE beanconqueror_beans SET dismissed_at = 'x'`).run();
    expect(bagPrefill(db, formData({ id: 'r1', stage: 'open' }))).toMatchObject({ status: 400 });
  });
});

describe('handleCoffeeCreate: set_roaster_default', () => {
  const LOGO = 'https://img.example/norml.png';
  const defaults = (db: DatabaseSync) => db.prepare(`SELECT roaster, image_url FROM roaster_images`).all();
  const coffeeImage = (db: DatabaseSync) => db.prepare(`SELECT image_url FROM coffees`).get();

  it("saves the default and stores the coffee's image as NULL", () => {
    const db = freshAccountDb();
    const result = handleCoffeeCreate(db, formData({ ...validFields, roaster: 'Norml', image_url: LOGO, set_roaster_default: '1' }));
    expect(result).toMatchObject({ success: true });
    expect(getRoasterImage(db, 'Norml')).toBe(LOGO);
    expect(coffeeImage(db)).toEqual({ image_url: null });
  });

  it('leaves roaster_images alone without the flag', () => {
    const db = freshAccountDb();
    handleCoffeeCreate(db, formData({ ...validFields, roaster: 'Norml', image_url: LOGO }));
    expect(defaults(db)).toEqual([]);
    expect(coffeeImage(db)).toEqual({ image_url: LOGO });
  });

  it('ignores the flag when the image is empty', () => {
    const db = freshAccountDb();
    handleCoffeeCreate(db, formData({ ...validFields, roaster: 'Norml', image_url: '', set_roaster_default: '1' }));
    expect(defaults(db)).toEqual([]);
  });

  it('rolls the default back when the coffee insert fails', () => {
    const db = freshAccountDb();
    db.exec(`CREATE TRIGGER no_insert BEFORE INSERT ON coffees BEGIN SELECT RAISE(ABORT, 'boom'); END`);
    expect(() =>
      handleCoffeeCreate(db, formData({ ...validFields, roaster: 'Norml', image_url: LOGO, set_roaster_default: '1' }))
    ).toThrow('boom');
    expect(defaults(db)).toEqual([]);
  });

  it("works inside handleCoffeeCreateAndLink's transaction", () => {
    const db = freshAccountDb();
    db.prepare(`INSERT INTO beanconqueror_beans (id, name, imported_at) VALUES ('b1', 'x', 'x')`).run();
    const result = handleCoffeeCreateAndLink(
      db,
      formData({ ...validFields, roaster: 'Norml', image_url: LOGO, set_roaster_default: '1', beanconqueror_id: 'b1' })
    );
    expect(result).toMatchObject({ success: true });
    expect(getRoasterImage(db, 'Norml')).toBe(LOGO);
    expect(db.prepare(`SELECT coffee_id FROM beanconqueror_beans WHERE id = 'b1'`).get()).toEqual({
      coffee_id: (result as { id: number }).id
    });
  });
});

describe('handleCoffeeCreate: roaster_website', () => {
  it('writes the roaster website with the new coffee', () => {
    const db = freshAccountDb();
    const result = handleCoffeeCreate(db, formData({ ...validFields, roaster: 'Lume', roaster_website: 'https://lume.coffee' }));
    expect(result).toMatchObject({ success: true });
    expect(getRoasterWebsite(db, 'lume')).toBe('https://lume.coffee');
  });

  it('rolls the website back when the coffee insert fails', () => {
    const db = freshAccountDb();
    db.exec(`CREATE TRIGGER no_insert BEFORE INSERT ON coffees BEGIN SELECT RAISE(ABORT, 'boom'); END`);
    expect(() => handleCoffeeCreate(db, formData({ ...validFields, roaster: 'Lume', roaster_website: 'https://lume.coffee' }))).toThrow('boom');
    expect(getRoasterWebsite(db, 'Lume')).toBeNull();
  });
});

// Roaster defaults are curation writes: a non-owner's land in the account db (getDb()), which these tests share, so reset it.
beforeAll(() => {
  getSharedDb().prepare(`INSERT OR IGNORE INTO accounts (id, username, role, created_at) VALUES (99, 'owner', 'owner', 0)`).run();
});
function freshAccountDb() {
  const db = getDb();
  db.exec(`DROP TRIGGER IF EXISTS no_insert; DELETE FROM beanconqueror_beans; DELETE FROM coffees; DELETE FROM main.roaster_images; DELETE FROM main.roaster_websites`);
  return db;
}

describe('handleCoffeeCreate ratings (#335)', () => {
  const rated = (o: Record<string, string>) => formData({ ...validFields, rating_scale: '1-10-0.5', ...o });
  const stored = (db: DatabaseSync) => db.prepare(`SELECT rating, rating_comment FROM coffees`).all().map((r) => ({ ...r }));
  const site = (db: DatabaseSync) => saveRatingSettings(db, { ...getRatingSettings(db), siteOn: true, scale: '10' });

  it('stores the rating and comment with the coffee', () => {
    const db = createDb(':memory:');
    site(db);
    handleCoffeeCreate(db, rated({ rating: '8.5', rating_comment: ' Juicy ' }));
    expect(stored(db)).toEqual([{ rating: 8.5, rating_comment: 'Juicy' }]);
  });

  it.each([
    ['off the scale', { rating: '8.2' }, /steps of 0\.5/],
    ['typed on another scale', { rating: '4', rating_scale: '1-5-0.25' }, /scale changed/]
  ])('saves nothing when the rating is %s', (_, fields, message) => {
    const db = createDb(':memory:');
    site(db);
    const result = handleCoffeeCreate(db, rated(fields));
    expect((result as ActionFailure<{ error: string }>).data.error).toMatch(message);
    expect(stored(db)).toEqual([]);
  });

  it('leaves a coffee without the fields unrated', () => {
    const db = createDb(':memory:');
    handleCoffeeCreate(db, formData(validFields));
    expect(stored(db)).toEqual([{ rating: null, rating_comment: null }]);
  });
});

describe('handleCoffeeCreate roast level (#349)', () => {
  it('refuses a name that was renamed away', () => {
    const db = createDb(':memory:');
    saveRoastLevels(db, new Map([[2, 'Northern']]), 'on');
    const result = handleCoffeeCreate(db, formData({ ...validFields, roast_level: 'Nordic' }));
    expect(isActionFailure(result) && result.data).toEqual({ error: '"Nordic" isn\'t one of your roast levels' });
    expect(db.prepare(`SELECT COUNT(*) AS n FROM coffees`).get()).toEqual({ n: 0 });
  });
});

describe('a clone keeps the exact roast number (#349)', () => {
  const rounding = () => {
    const db = createDb(':memory:');
    saveRoastLevels(db, new Map(), 'up');
    return db;
  };
  const degrees = (db: DatabaseSync) =>
    (db.prepare(`SELECT roast_degrees AS d FROM coffees ORDER BY id`).all() as { d: number }[]).map((r) => r.d);
  // What the clone form posts for a 1.5 coffee, which shows as "Nordic" under up.
  const clone = { ...validFields, roast_level: 'Nordic', roast_degrees: '1.5' };

  it('keeps it on add, also through the add-and-link path, each time', () => {
    const db = rounding();
    handleCoffeeCreate(db, formData(clone));
    handleCoffeeCreateAndLink(db, formData({ ...clone, roast_level: 'nordic' }));
    expect(degrees(db)).toEqual([1.5, 1.5]);
  });

  it('takes the picked level when it is another one', () => {
    const db = rounding();
    handleCoffeeCreate(db, formData({ ...clone, roast_level: 'Medium' }));
    expect(degrees(db)).toEqual([4]);
  });

  it('falls back to the name for a number that is no step or not shown by that name', () => {
    const db = rounding();
    for (const roast_degrees of ['7', '4', '1.25', '', 'x']) handleCoffeeCreate(db, formData({ ...clone, roast_degrees }));
    expect(degrees(db)).toEqual([2, 2, 2, 2, 2]);
  });

  // The clone form also posts the name it opened with.
  const opened = { ...clone, opened_roast_level: 'Nordic' };

  it('keeps it when the level changed under the open form', () => {
    const db = rounding();
    handleCoffeeCreate(db, formData(opened));
    saveRoastLevels(db, new Map([[2, 'Northern'], [3, 'Nordic']]), 'up');
    handleCoffeeCreate(db, formData(opened));
    saveRoastLevels(db, new Map([[3, 'Bright']]), 'up');
    handleCoffeeCreateAndLink(db, formData(opened));
    expect(degrees(db)).toEqual([1.5, 1.5, 1.5]);
  });

  it('resolves a changed pick by name, even the name the number now shows', () => {
    const db = rounding();
    handleCoffeeCreate(db, formData({ ...opened, opened_roast_level: 'Medium' }));
    expect(degrees(db)).toEqual([2]);
    const result = handleCoffeeCreate(db, formData({ ...opened, roast_level: 'Gone' }));
    expect(isActionFailure(result) && result.data).toEqual({ error: '"Gone" isn\'t one of your roast levels' });
  });

  it('an unchanged name with no usable number must still exist', () => {
    const db = rounding();
    handleCoffeeCreate(db, formData({ ...opened, roast_degrees: '7' }));
    expect(degrees(db)).toEqual([2]);
    const result = handleCoffeeCreate(db, formData({ ...opened, roast_level: 'Gone', opened_roast_level: 'Gone', roast_degrees: '' }));
    expect(isActionFailure(result)).toBe(true);
  });
});
