import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { getDb, setTestAccount } from './db';
import { getSharedDb } from './sharedDb';
import { createCoffee, getCoffeeById, getRedirectSlug, type NewCoffeeInput } from './coffees';
import { validateCoffeeBatch, commitCoffeeBatch, commitCoffeeBatchWithStates, type CoffeeBatchChange } from './coffeeBatchActions';
import { stageFieldChange, type PendingChange } from '../pendingChanges';
import { setRoasterImage, getRoasterImage } from './roasterImages';
import { getRoasterWebsite } from './roasterWebsites';
import { getRatingSettings, saveRatingSettings } from './coffeeRating';
import { restoreCoffeeStates } from './coffees';
import { saveRoastLevels } from './roastLevels';
import { DEFAULT_ROAST_LEVELS } from '../roastLevels';

function sampleInput(overrides: Partial<NewCoffeeInput> = {}): NewCoffeeInput {
  return {
    roaster: 'Test Roasters',
    coffee_name: 'Sample Blend',
    origin: 'Ethiopia',
    roast_level: 'Light',
    processing: 'Washed',
    amount_g: 200,
    cost: 18,
    roast_date: '2026-01-01',
    frozen_start_date: null,
    frozen_end_date: null,
    rest_days_low: 10,
    rest_days_high: 20,
    image_url: null,
    ...overrides
  };
}

function fieldsFor(id: number, slug: string, overrides: Record<string, string> = {}): Record<string, string> {
  return {
    id: String(id),
    roaster: 'Test Roasters',
    coffee_name: 'Sample Blend',
    origin: 'Ethiopia',
    roast_level: 'Light',
    processing: 'Washed',
    amount_g: '200',
    cost: '18',
    roast_date: '2026-01-01',
    slug,
    ...overrides
  };
}

let db: DatabaseSync;

beforeEach(() => {
  // The shared account db (curation writes land in getDb()), reset per test; account 99 is the owner so account 1 writes its own override.
  getSharedDb().prepare(`INSERT OR IGNORE INTO accounts (id, username, role, created_at) VALUES (99, 'owner', 'owner', 0)`).run();
  db = getDb();
  db.exec('DELETE FROM coffees; DELETE FROM main.roaster_images; DELETE FROM main.roaster_websites');
});

describe('validateCoffeeBatch', () => {
  it('returns no errors for a batch of valid field edits', () => {
    const { id, slug } = createCoffee(db, sampleInput());
    const changes: CoffeeBatchChange[] = [{ id, fields: fieldsFor(id, slug, { roaster: 'Renamed' }) }];
    expect(validateCoffeeBatch(db, changes)).toEqual([]);
  });

  it('returns no errors for entries that only have a status action (no fields)', () => {
    const { id } = createCoffee(db, sampleInput());
    const changes: CoffeeBatchChange[] = [{ id, statusAction: 'archive' }];
    expect(validateCoffeeBatch(db, changes)).toEqual([]);
  });

  it('flags a missing required field', () => {
    const { id, slug } = createCoffee(db, sampleInput());
    const changes: CoffeeBatchChange[] = [{ id, fields: fieldsFor(id, slug, { roaster: '' }) }];
    const errors = validateCoffeeBatch(db, changes);
    expect(errors).toHaveLength(1);
    expect(errors[0].id).toBe(id);
    expect(errors[0].error).toMatch(/roaster/i);
  });

  it('flags a duplicate slug against another coffee', () => {
    const first = createCoffee(db, sampleInput({ coffee_name: 'First' }));
    const second = createCoffee(db, sampleInput({ coffee_name: 'Second' }));
    const changes: CoffeeBatchChange[] = [{ id: second.id, fields: fieldsFor(second.id, first.slug) }];
    const errors = validateCoffeeBatch(db, changes);
    expect(errors).toHaveLength(1);
    expect(errors[0].id).toBe(second.id);
    expect(errors[0].error).toMatch(/already in use/i);
  });

  it('flags two batch entries staging the same brand-new slug against each other', () => {
    const first = createCoffee(db, sampleInput({ coffee_name: 'First' }));
    const second = createCoffee(db, sampleInput({ coffee_name: 'Second' }));
    const changes: CoffeeBatchChange[] = [
      { id: first.id, fields: fieldsFor(first.id, 'brand-new-shared-slug') },
      { id: second.id, fields: fieldsFor(second.id, 'brand-new-shared-slug') }
    ];
    const errors = validateCoffeeBatch(db, changes);
    expect(errors).toHaveLength(2);
    expect(errors.map((e) => e.id).sort()).toEqual([first.id, second.id].sort());
    for (const error of errors) {
      expect(error.error).toMatch(/same batch/i);
    }
  });

  it('does not write anything to the database', () => {
    const { id, slug } = createCoffee(db, sampleInput());
    validateCoffeeBatch(db, [{ id, fields: fieldsFor(id, slug, { roaster: 'Should Not Persist' }) }]);
    expect(getCoffeeById(db, id)?.roaster).toBe('Test Roasters');
  });

  it('collects errors from multiple entries independently', () => {
    const a = createCoffee(db, sampleInput({ coffee_name: 'A' }));
    const b = createCoffee(db, sampleInput({ coffee_name: 'B' }));
    const changes: CoffeeBatchChange[] = [
      { id: a.id, fields: fieldsFor(a.id, a.slug, { roaster: '' }) },
      { id: b.id, fields: fieldsFor(b.id, b.slug, { coffee_name: '' }) }
    ];
    const errors = validateCoffeeBatch(db, changes);
    expect(errors.map((e) => e.id).sort()).toEqual([a.id, b.id].sort());
  });
});

describe('commitCoffeeBatch', () => {
  it('applies a field edit', () => {
    const { id, slug } = createCoffee(db, sampleInput());
    commitCoffeeBatch(db, [{ id, fields: fieldsFor(id, slug, { roaster: 'Renamed' }) }]);
    expect(getCoffeeById(db, id)?.roaster).toBe('Renamed');
  });

  it('applies a status action', () => {
    const { id } = createCoffee(db, sampleInput());
    commitCoffeeBatch(db, [{ id, statusAction: 'archive' }]);
    expect(getCoffeeById(db, id)?.status).toBe('archive');
  });

  it('reports before/after states for status actions, none for a delete', () => {
    const { id } = createCoffee(db, sampleInput());
    const r = commitCoffeeBatchWithStates(db, [{ id, statusAction: 'open' }]);
    expect(r.before[0]).toMatchObject({ id, status: 'backlog', opened_date: null });
    expect(r.after[0]).toMatchObject({ id, status: 'open' });
    const d = commitCoffeeBatchWithStates(db, [{ id, statusAction: 'delete' }]);
    expect(d.before).toEqual([]);
  });

  it('unarchives an opened coffee back to open', () => {
    const { id } = createCoffee(db, sampleInput());
    commitCoffeeBatch(db, [{ id, statusAction: 'open' }]);
    commitCoffeeBatch(db, [{ id, statusAction: 'archive' }]);
    commitCoffeeBatch(db, [{ id, statusAction: 'unarchive' }]);
    expect(getCoffeeById(db, id)).toMatchObject({ status: 'open', moved_date: null });
  });

  it('applies both a field edit and a status action on the same entry, fields first', () => {
    const { id, slug } = createCoffee(db, sampleInput());
    commitCoffeeBatch(db, [{ id, fields: fieldsFor(id, slug, { roaster: 'Renamed' }), statusAction: 'archive' }]);
    const row = getCoffeeById(db, id);
    expect(row?.roaster).toBe('Renamed');
    expect(row?.status).toBe('archive');
  });

  it('applies a delete', () => {
    const { id } = createCoffee(db, sampleInput());
    commitCoffeeBatch(db, [{ id, statusAction: 'delete' }]);
    expect(getCoffeeById(db, id)).toBeUndefined();
  });

  it('applies every entry in a multi-entry batch', () => {
    const a = createCoffee(db, sampleInput({ coffee_name: 'A' }));
    const b = createCoffee(db, sampleInput({ coffee_name: 'B' }));
    commitCoffeeBatch(db, [
      { id: a.id, statusAction: 'archive' },
      { id: b.id, statusAction: 'archive' }
    ]);
    expect(getCoffeeById(db, a.id)?.status).toBe('archive');
    expect(getCoffeeById(db, b.id)?.status).toBe('archive');
  });

  it('rolls back the entire batch if one entry fails — atomicity', () => {
    const good = createCoffee(db, sampleInput({ coffee_name: 'Good' }));
    const BAD_ID = 999999;
    expect(() =>
      commitCoffeeBatch(db, [
        { id: good.id, statusAction: 'archive' },
        { id: BAD_ID, fields: fieldsFor(BAD_ID, 'nonexistent-slug') }
      ])
    ).toThrow();
    // The first entry's change must NOT have landed, even though it would
    // have succeeded on its own — this is the whole point of wrapping the
    // batch in one transaction.
    expect(getCoffeeById(db, good.id)?.status).toBe('backlog');
  });

  it('saves product_url from a staged field edit', () => {
    const { id, slug } = createCoffee(db, sampleInput());
    commitCoffeeBatch(db, [{ id, fields: fieldsFor(id, slug, { product_url: 'https://h.coffee/products/z' }) }]);
    expect(getCoffeeById(db, id)?.product_url).toBe('https://h.coffee/products/z');
  });
});

describe('commitCoffeeBatch: slug follows identity edits', () => {
  it('regenerates the slug on a name change, returns it, and redirects the old one', () => {
    const { id, slug } = createCoffee(db, sampleInput());
    expect(slug).toBe('2026-test-roasters-sample-blend');
    const slugs = commitCoffeeBatch(db, [{ id, fields: fieldsFor(id, slug, { coffee_name: 'Kenya Kiambu' }) }]);
    expect(slugs).toEqual({ [id]: '2026-test-roasters-kenya-kiambu' });
    expect(getCoffeeById(db, id)?.slug).toBe('2026-test-roasters-kenya-kiambu');
    expect(getRedirectSlug(db, slug)).toBe('2026-test-roasters-kenya-kiambu');
  });

  it('regenerates on a roaster or roast-year change, not on other or cosmetic-only edits', () => {
    const { id, slug } = createCoffee(db, sampleInput());
    commitCoffeeBatch(db, [{ id, fields: fieldsFor(id, slug, { origin: 'Kenya', roast_date: '2026-06-01', roaster: 'TEST ROASTERS' }) }]);
    expect(getCoffeeById(db, id)?.slug).toBe(slug);
    expect(getRedirectSlug(db, slug)).toBeUndefined();
    const byYear = commitCoffeeBatch(db, [{ id, fields: fieldsFor(id, slug, { roast_date: '2025-12-30' }) }]);
    expect(byYear[id]).toBe('2025-test-roasters-sample-blend');
    const byRoaster = commitCoffeeBatch(db, [{ id, fields: fieldsFor(id, byYear[id], { roast_date: '2025-12-30', roaster: 'Sey' }) }]);
    expect(byRoaster[id]).toBe('2025-sey-sample-blend');
  });

  it('keeps a slug the user typed in the same save (and still redirects the old one)', () => {
    const { id, slug } = createCoffee(db, sampleInput());
    commitCoffeeBatch(db, [{ id, fields: fieldsFor(id, 'my-kenya', { coffee_name: 'Kenya Kiambu' }) }]);
    expect(getCoffeeById(db, id)?.slug).toBe('my-kenya');
    expect(getRedirectSlug(db, slug)).toBe('my-kenya');
  });

  it('resolves a chain of renames to the current slug', () => {
    const { id, slug: a } = createCoffee(db, sampleInput());
    const b = commitCoffeeBatch(db, [{ id, fields: fieldsFor(id, a, { coffee_name: 'B' }) }])[id];
    const c = commitCoffeeBatch(db, [{ id, fields: fieldsFor(id, b, { coffee_name: 'C' }) }])[id];
    expect(getRedirectSlug(db, a)).toBe(c);
    expect(getRedirectSlug(db, b)).toBe(c);
  });

  it("counts old slugs as taken: an identical new coffee gets -2, and staging another coffee's old slug is rejected", () => {
    const { id, slug } = createCoffee(db, sampleInput());
    commitCoffeeBatch(db, [{ id, fields: fieldsFor(id, slug, { coffee_name: 'Renamed' }) }]);
    expect(createCoffee(db, sampleInput()).slug).toBe(`${slug}-2`);
    const other = createCoffee(db, sampleInput({ coffee_name: 'Other' }));
    expect(validateCoffeeBatch(db, [{ id: other.id, fields: fieldsFor(other.id, slug, { coffee_name: 'Other' }) }])).toEqual([
      { id: other.id, error: 'That URL is already in use by another coffee' }
    ]);
  });

  it('lets a coffee rename back to its own old slug, dropping that redirect', () => {
    const { id, slug } = createCoffee(db, sampleInput());
    const renamed = commitCoffeeBatch(db, [{ id, fields: fieldsFor(id, slug, { coffee_name: 'Renamed' }) }])[id];
    commitCoffeeBatch(db, [{ id, fields: fieldsFor(id, renamed) }]); // name back to 'Sample Blend'
    expect(getCoffeeById(db, id)?.slug).toBe(slug);
    expect(getRedirectSlug(db, slug)).toBeUndefined();
    expect(getRedirectSlug(db, renamed)).toBe(slug);
  });

  it("drops a deleted coffee's redirects", () => {
    const { id, slug } = createCoffee(db, sampleInput());
    commitCoffeeBatch(db, [{ id, fields: fieldsFor(id, slug, { coffee_name: 'Renamed' }) }]);
    commitCoffeeBatch(db, [{ id, statusAction: 'delete' }]);
    expect((db.prepare('SELECT COUNT(*) AS n FROM slug_redirects').get() as { n: number }).n).toBe(0);
    expect(getRedirectSlug(db, slug)).toBeUndefined();
  });

  // Controller ruling: auto-regeneration only ever replaces a slug that is
  // itself auto-generated. A slug the user set earlier survives an identity
  // edit that would otherwise change the base slug.
  it('preserves a custom slug across an identity edit that would otherwise regenerate it', () => {
    const { id, slug } = createCoffee(db, sampleInput());
    commitCoffeeBatch(db, [{ id, fields: fieldsFor(id, 'my-custom-slug') }]);
    expect(getCoffeeById(db, id)?.slug).toBe('my-custom-slug');

    const slugs = commitCoffeeBatch(db, [{ id, fields: fieldsFor(id, 'my-custom-slug', { coffee_name: 'Kenya Kiambu' }) }]);

    expect(slugs).toEqual({ [id]: 'my-custom-slug' });
    expect(getCoffeeById(db, id)?.slug).toBe('my-custom-slug');
    expect(getRedirectSlug(db, slug)).toBe('my-custom-slug');
  });
});

describe('commitCoffeeBatch: roaster default image', () => {
  it("stores NULL for an image equal to the roaster's default", () => {
    setRoasterImage(db, 'Test Roasters', 'https://img.example/logo.png');
    const { id, slug } = createCoffee(db, sampleInput());
    commitCoffeeBatch(db, [{ id, fields: fieldsFor(id, slug, { image_url: 'https://img.example/logo.png' }) }]);
    expect(getCoffeeById(db, id)?.image_url).toBeNull();
  });
});

describe('commitCoffeeBatch: set_roaster_default', () => {
  const LOGO = 'https://img.example/norml.png';

  it('sets the default for the roaster typed in the same save, and the coffee inherits it', () => {
    const { id, slug } = createCoffee(db, sampleInput({ roaster: 'Sey' }));
    commitCoffeeBatch(db, [
      { id, fields: fieldsFor(id, slug, { roaster: 'Norml', image_url: LOGO, set_roaster_default: '1' }) }
    ]);
    expect(getRoasterImage(db, 'Norml')).toBe(LOGO);
    expect(getRoasterImage(db, 'Sey')).toBeNull();
    expect(getCoffeeById(db, id)?.image_url).toBeNull();
  });

  it('rolls the default back with the rest of a failed batch', () => {
    const { id, slug } = createCoffee(db, sampleInput());
    expect(() =>
      commitCoffeeBatch(db, [
        { id, fields: fieldsFor(id, slug, { image_url: LOGO, set_roaster_default: '1' }) },
        { id: 999999, statusAction: 'archive' }
      ])
    ).toThrow();
    expect(getRoasterImage(db, 'Test Roasters')).toBeNull();
  });

  it('leaves roaster_images alone without the flag', () => {
    const { id, slug } = createCoffee(db, sampleInput());
    commitCoffeeBatch(db, [{ id, fields: fieldsFor(id, slug, { image_url: LOGO }) }]);
    expect(getRoasterImage(db, 'Test Roasters')).toBeNull();
    expect(getCoffeeById(db, id)?.image_url).toBe(LOGO);
  });
});

describe('commitCoffeeBatch: a staged set_roaster_default', () => {
  it('writes the default when the staged change is committed', () => {
    const { id, slug } = createCoffee(db, sampleInput());
    const pending = new Map<number, PendingChange>();
    stageFieldChange(pending, id, fieldsFor(id, slug, { image_url: 'https://img.example/logo.png', set_roaster_default: '1' }));
    const changes = [...pending].map(([cid, p]) => ({ id: cid, ...p })) as CoffeeBatchChange[];
    expect(validateCoffeeBatch(db, changes)).toEqual([]);
    commitCoffeeBatch(db, changes);
    expect(getRoasterImage(db, 'Test Roasters')).toBe('https://img.example/logo.png');
    expect(getCoffeeById(db, id)?.image_url).toBeNull();
  });
});

describe('commitCoffeeBatch: roaster_website', () => {
  it('writes the website for the roaster typed in the same save', () => {
    const { id, slug } = createCoffee(db, sampleInput({ roaster: 'Sey' }));
    commitCoffeeBatch(db, [{ id, fields: fieldsFor(id, slug, { roaster: 'Lume', roaster_website: 'https://lume.coffee' }) }]);
    expect(getRoasterWebsite(db, 'Lume')).toBe('https://lume.coffee');
    expect(getRoasterWebsite(db, 'Sey')).toBeNull();
  });

  it('rolls the website back with the rest of a failed batch', () => {
    const { id, slug } = createCoffee(db, sampleInput());
    expect(() =>
      commitCoffeeBatch(db, [
        { id, fields: fieldsFor(id, slug, { roaster_website: 'https://test.example' }) },
        { id: 999999, statusAction: 'archive' }
      ])
    ).toThrow();
    expect(getRoasterWebsite(db, 'Test Roasters')).toBeNull();
  });
});

describe('commitCoffeeBatch as the owner', () => {
  beforeEach(() => setTestAccount(99)); // the owner: curation writes go to shared.db, a separate file
  afterEach(() => setTestAccount(1));

  it('a batch whose first change reads the roaster default and a later one sets a shared website commits (no lock wait)', () => {
    const odb = getDb();
    odb.exec('DELETE FROM coffees');
    getSharedDb().exec('DELETE FROM roaster_images; DELETE FROM roaster_websites');
    const a = createCoffee(odb, sampleInput({ coffee_name: 'A' }));
    const b = createCoffee(odb, sampleInput({ coffee_name: 'B' }));
    const slugs = commitCoffeeBatch(odb, [
      { id: a.id, fields: fieldsFor(a.id, a.slug, { image_url: 'https://x.test/a.png' }) },
      { id: b.id, fields: fieldsFor(b.id, b.slug, { roaster_website: 'https://testroasters.test' }) }
    ]);
    expect(Object.keys(slugs)).toHaveLength(2);
    expect(getRoasterWebsite(getSharedDb(), 'Test Roasters')).toBe('https://testroasters.test');
    expect(getCoffeeById(odb, a.id)?.image_url).toBe('https://x.test/a.png');
  });

  it('a batch whose later change fails to parse leaves shared defaults unchanged', () => {
    const odb = getDb();
    odb.exec('DELETE FROM coffees');
    getSharedDb().exec('DELETE FROM roaster_images; DELETE FROM roaster_websites');
    const a = createCoffee(odb, sampleInput({ coffee_name: 'A' }));
    const b = createCoffee(odb, sampleInput({ coffee_name: 'B' }));
    expect(() =>
      commitCoffeeBatch(odb, [
        { id: a.id, fields: fieldsFor(a.id, a.slug, { image_url: 'https://x.test/a.png', set_roaster_default: '1', roaster_website: 'https://testroasters.test' }) },
        { id: b.id, fields: fieldsFor(b.id, b.slug, { amount_g: 'nope' }) }
      ])
    ).toThrow();
    expect(getRoasterImage(getSharedDb(), 'Test Roasters')).toBeNull();
    expect(getRoasterWebsite(getSharedDb(), 'Test Roasters')).toBeNull();
  });

  it('a batch that fails inside the transaction restores prior shared defaults', () => {
    const odb = getDb();
    odb.exec('DELETE FROM coffees');
    getSharedDb().exec('DELETE FROM roaster_images; DELETE FROM roaster_websites');
    setRoasterImage(getSharedDb(), 'Test Roasters', 'https://x.test/old.png');
    const a = createCoffee(odb, sampleInput({ coffee_name: 'A' }));
    expect(() =>
      commitCoffeeBatch(odb, [
        { id: a.id, fields: fieldsFor(a.id, a.slug, { image_url: 'https://x.test/new.png', set_roaster_default: '1', roaster_website: 'https://testroasters.test' }) },
        { id: 999999, statusAction: 'archive' }
      ])
    ).toThrow();
    expect(getRoasterImage(getSharedDb(), 'Test Roasters')).toBe('https://x.test/old.png');
    expect(getRoasterWebsite(getSharedDb(), 'Test Roasters')).toBeNull();
  });
});

describe('ratings in a batch (#335)', () => {
  beforeEach(() => saveRatingSettings(db, { ...getRatingSettings(db), siteOn: true, scale: '10' }));
  afterEach(() => saveRatingSettings(db, { ...getRatingSettings(db), siteOn: false, scale: null }));

  function rated(name: string, rating: number | null, comment: string | null) {
    const c = createCoffee(db, sampleInput({ coffee_name: name }));
    db.prepare(`UPDATE coffees SET rating = ?, rating_comment = ? WHERE id = ?`).run(rating, comment, c.id);
    return c;
  }
  const stored = (id: number) => ({ ...db.prepare(`SELECT coffee_name, rating, rating_comment FROM coffees WHERE id = ?`).get(id) });
  const change = (c: { id: number; slug: string }, name: string, o: Record<string, string> = {}): CoffeeBatchChange =>
    ({ id: c.id, fields: fieldsFor(c.id, c.slug, { coffee_name: name, ...o }) });
  const posted = (rating: string, comment: string) => ({ rating, rating_comment: comment, rating_scale: '1-10-0.5' });

  it('stores an edited rating and comment', () => {
    const a = rated('A', null, null);
    commitCoffeeBatch(db, [change(a, 'A', posted('7', 'Nice'))]);
    expect(stored(a.id)).toMatchObject({ rating: 7, rating_comment: 'Nice' });
  });

  it('keeps both when the fields are not sent', () => {
    const a = rated('A', 8.37, 'Kept');
    commitCoffeeBatch(db, [change(a, 'A2')]);
    expect(stored(a.id)).toMatchObject({ coffee_name: 'A2', rating: 8.37, rating_comment: 'Kept' });
  });

  // The form leaves out what it didn't change, so a newer value saved elsewhere survives.
  it('keeps a comment that is not sent while the rating changes, and the other way round', () => {
    const a = rated('A', 8, 'Newer');
    commitCoffeeBatch(db, [change(a, 'A', { rating: '7', rating_scale: '1-10-0.5' })]);
    expect(stored(a.id)).toMatchObject({ rating: 7, rating_comment: 'Newer' });
    commitCoffeeBatch(db, [change(a, 'A', { rating_comment: 'Mine' })]);
    expect(stored(a.id)).toMatchObject({ rating: 7, rating_comment: 'Mine' });
  });

  it('clears a rating or comment sent empty', () => {
    const a = rated('A', 8, 'Old');
    commitCoffeeBatch(db, [change(a, 'A', posted('', ''))]);
    expect(stored(a.id)).toMatchObject({ rating: null, rating_comment: null });
  });

  it('never rewrites an untouched off-step rating', () => {
    const a = rated('A', 8.37, 'Kept');
    commitCoffeeBatch(db, [change(a, 'A2', posted('8.5', 'Kept'))]);
    expect(stored(a.id)).toMatchObject({ coffee_name: 'A2', rating: 8.37, rating_comment: 'Kept' });
  });

  it('a bad rating in one row saves nothing and is reported against that coffee', () => {
    const a = rated('A', 8, null);
    const b = rated('B', 6, null);
    const changes = [change(a, 'A2', posted('9', '')), change(b, 'B', posted('11', ''))];
    expect(validateCoffeeBatch(db, changes)).toEqual([{ id: b.id, error: 'Use 1 to 10 in steps of 0.5.' }]);
    expect(() => commitCoffeeBatch(db, changes)).toThrow('B: Use 1 to 10 in steps of 0.5.');
    expect(stored(a.id)).toMatchObject({ coffee_name: 'A', rating: 8 });
    expect(stored(b.id)).toMatchObject({ coffee_name: 'B', rating: 6 });
  });

  it('refuses a rating typed on another scale', () => {
    const a = rated('A', 8, null);
    const changes = [change(a, 'A', { rating: '4', rating_scale: '1-5-0.25' })];
    expect(validateCoffeeBatch(db, changes)).toEqual([{ id: a.id, error: expect.stringMatching(/scale changed/) }]);
  });

  // Only a status-only batch has an Undo (undoable in coffeeToast.ts), so the rating is never part of one.
  it('a status change and its Undo leave the stored rating and comment exactly as they were', () => {
    const a = rated('A', 8.37, 'Kept');
    const { before, after } = commitCoffeeBatchWithStates(db, [{ id: a.id, statusAction: 'archive' }]);
    restoreCoffeeStates(db, before, after);
    expect(stored(a.id)).toMatchObject({ rating: 8.37, rating_comment: 'Kept' });
  });
});

describe('roast level names in a batch (#349)', () => {
  // The account db outlives a test; put the names and the switch back.
  afterEach(() => {
    saveRoastLevels(db, new Map([[2, 'Nordic']]), 'on');
  });

  it('a name that is no longer shown is an error, and nothing is saved', () => {
    const { id, slug } = createCoffee(db, sampleInput({ roast_level: 'Nordic' }));
    saveRoastLevels(db, new Map([[2, 'Northern']]), 'on');
    const changes = [{ id, fields: fieldsFor(id, slug, { roast_level: 'Nordic', cost: '30' }) }];
    expect(validateCoffeeBatch(db, changes)).toEqual([{ id, error: '"Nordic" isn\'t one of your roast levels' }]);
    expect(() => commitCoffeeBatch(db, changes)).toThrow("isn't one of your roast levels");
    expect(getCoffeeById(db, id)!.cost).toBe(18);
  });

  it('an edit ignores a submitted number', () => {
    const { id, slug } = createCoffee(db, sampleInput({ roast_level: 'Nordic Light' }));
    saveRoastLevels(db, new Map(), 'up');
    commitCoffeeBatch(db, [{ id, fields: fieldsFor(id, slug, { roast_level: 'Nordic', roast_degrees: '2' }) }]);
    expect(getCoffeeById(db, id)!.roast_degrees).toBe(1.5);
  });

  it('a kept half step is accepted unchanged', () => {
    const { id, slug } = createCoffee(db, sampleInput({ roast_level: 'Nordic Light' }));
    saveRoastLevels(db, new Map(), 'keep');
    const changes = [{ id, fields: fieldsFor(id, slug, { roast_level: 'Nordic Light' }) }];
    expect(validateCoffeeBatch(db, changes)).toEqual([]);
    commitCoffeeBatch(db, changes);
    expect(getCoffeeById(db, id)!.roast_degrees).toBe(1.5);
  });
});

describe('a form opened before a level change (#349)', () => {
  afterEach(() => {
    saveRoastLevels(db, new Map(DEFAULT_ROAST_LEVELS.map((l) => [l.degrees_of_roast, l.roast_level])), 'on');
  });

  // A coffee at `level`, and the fields its form posts when opened now, with a new cost.
  const open = (level: string, cost = '30') => {
    const { id, slug } = createCoffee(db, sampleInput({ roast_level: level, coffee_name: `At ${level}` }));
    return { id, changes: [{ id, fields: fieldsFor(id, slug, { coffee_name: `At ${level}`, roast_level: level, opened_roast_level: level, cost }) }] };
  };
  const stored = (id: number) => getCoffeeById(db, id)!;
  const save = (changes: CoffeeBatchChange[]) => {
    expect(validateCoffeeBatch(db, changes)).toEqual([]);
    commitCoffeeBatch(db, changes);
  };

  // saveRoastLevels returns why it refused: a refused rename would make these pass for nothing.
  const rename = (names: [number, string][], half: 'on' | 'up' = 'on') => expect(saveRoastLevels(db, new Map(names), half)).toBeNull();

  it('keeps the number when its name has moved to another step', () => {
    const { id, changes } = open('Light'); // 2.5
    rename([[2, 'Light'], [2.5, 'Nordic'], [3, 'Bright']], 'up');
    save(changes);
    expect(stored(id)).toMatchObject({ roast_degrees: 2.5, roast_level: 'Bright', cost: 30 });
  });

  it('keeps the numbers when two names are swapped, for one edit or several', () => {
    const a = open('Nordic');
    const b = open('Light');
    rename([[2, 'Light'], [2.5, 'Nordic']]);
    save([...a.changes, ...b.changes]);
    expect([stored(a.id).roast_degrees, stored(b.id).roast_degrees]).toEqual([2, 2.5]);
    expect(stored(a.id).roast_level).toBe('Light');
  });

  it('saves another field after a rename, ignoring case', () => {
    const { id, changes } = open('Nordic');
    changes[0].fields.roast_level = 'nordic';
    rename([[2, 'Northern']]);
    save(changes);
    expect(stored(id)).toMatchObject({ roast_degrees: 2, roast_level: 'Northern', cost: 30 });
  });

  it('a changed pick that no longer exists is an error', () => {
    const { id, changes } = open('Nordic');
    changes[0].fields.roast_level = 'Light';
    rename([[2.5, 'Gone']]);
    expect(validateCoffeeBatch(db, changes)).toEqual([{ id, error: '"Light" isn\'t one of your roast levels' }]);
    expect(() => commitCoffeeBatch(db, changes)).toThrow("isn't one of your roast levels");
    expect(stored(id)).toMatchObject({ roast_degrees: 2, cost: 18 });
  });

  it('a changed pick is resolved by name', () => {
    const { id, changes } = open('Nordic');
    changes[0].fields.roast_level = 'Light';
    save(changes);
    expect(stored(id).roast_degrees).toBe(2.5);
  });
});
