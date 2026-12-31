import { describe, it, expect, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createDb, applySchema } from './db';
import { sharedTablesSchema } from './schema';
import { getHalfSteps, getRoastLevels, getRoastNames, getRoastCard, saveRoastLevels, resolveRoast, syncRoastLevels } from './roastLevels';
import { DEFAULT_ROAST_LEVELS, shownStep, type HalfSteps } from '../roastLevels';

const STEPS = DEFAULT_ROAST_LEVELS.map((r) => r.degrees_of_roast);
const defaults = () => new Map(DEFAULT_ROAST_LEVELS.map((r) => [r.degrees_of_roast, r.roast_level]));
type Db = ReturnType<typeof createDb>;

const add = (db: Db, text: string | null, degrees: number | null = null) =>
  Number(db.prepare(`INSERT INTO coffees (roaster, coffee_name, roast_level, roast_degrees, created_at, updated_at) VALUES ('R', 'C', ?, ?, 'x', 'x')`)
    .run(text, degrees).lastInsertRowid);
const get = (db: Db, id: number) =>
  ({ ...db.prepare(`SELECT roast_level AS text, roast_degrees AS degrees, updated_at FROM coffees WHERE id = ?`).get(id) }) as
    { text: string | null; degrees: number | null; updated_at: string };
const changes = (db: Db) => (db.prepare('SELECT total_changes() n').get() as { n: number }).n;
const meta = (db: Db) => db.prepare(`SELECT value FROM app_meta WHERE key = 'roast_half_steps'`).get() as { value: string } | undefined;
const setMode = (db: Db, v: string) => db.prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES ('roast_half_steps', ?)`).run(v);
const save = (db: Db, edits: [number, string][] = [], half: HalfSteps = getHalfSteps(db)) => saveRoastLevels(db, new Map(edits), half);
const sync = (db: Db) => {
  const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
  syncRoastLevels(db);
  log.mockRestore();
};

describe('levels', () => {
  it('a fresh database has the defaults with half steps on', () => {
    const db = createDb(':memory:');
    expect(getRoastLevels(db).map((r) => ({ ...r }))).toEqual(DEFAULT_ROAST_LEVELS);
    expect(getHalfSteps(db)).toBe('on');
  });

  it('offers whole steps when half steps are off', () => {
    const db = createDb(':memory:');
    for (const half of ['up', 'down', 'keep'] as const) {
      setMode(db, half);
      expect(getRoastLevels(db).map((r) => r.degrees_of_roast)).toEqual([0, 1, 2, 3, 4, 5]);
    }
  });

  it('the view agrees with shownStep for every step and mode', () => {
    const db = createDb(':memory:');
    for (const half of ['on', 'up', 'down', 'keep', 'junk']) {
      setMode(db, half);
      const mode = half === 'junk' ? 'on' : (half as HalfSteps);
      expect(getHalfSteps(db)).toBe(mode);
      expect(getRoastNames(db).map((r) => ({ ...r }))).toEqual(
        STEPS.map((degrees) => ({ degrees, shown: shownStep(degrees, mode), name: defaults().get(shownStep(degrees, mode)) }))
      );
    }
  });

  it('resolves a shown name, ignoring case, to its shown step', () => {
    const db = createDb(':memory:');
    expect(resolveRoast(db, 'nordic light')).toBe(1.5);
    expect(resolveRoast(db, 'Burnt')).toBeNull();
    expect(resolveRoast(db, null)).toBeNull();
    save(db, [], 'up');
    expect(resolveRoast(db, 'Nordic')).toBe(2);
    expect(resolveRoast(db, 'Nordic Light')).toBeNull();
  });

  it('a shown step wins over a lower hidden one with the same name', () => {
    const db = createDb(':memory:');
    save(db, [], 'up');
    db.exec(`UPDATE roast_levels SET roast_level = 'Nordic Light' WHERE degrees_of_roast = 3`); // Save refuses this; hidden 1.5 has it too
    const id = add(db, 'Nordic Light');
    sync(db);
    expect(get(db, id)).toMatchObject({ text: 'Nordic Light', degrees: 3 });
  });

  it('a shown step wins over a hidden one with the same name', () => {
    const db = createDb(':memory:');
    save(db, [], 'up');
    db.exec(`UPDATE roast_levels SET roast_level = 'Light' WHERE degrees_of_roast = 2`);
    expect(resolveRoast(db, 'Light')).toBe(2);
    const id = add(db, 'Light');
    sync(db);
    expect(get(db, id)).toMatchObject({ text: 'Light', degrees: 2 });
  });
});

describe('syncRoastLevels', () => {
  it('numbers the text, leaves what it cannot match, then writes nothing', () => {
    const db = createDb(':memory:');
    const ids = ['Light', 'nordic light', 'Med/Light', 'Light/Med', '', null, 'Burnt'].map((t) => add(db, t));
    sync(db);
    expect(ids.map((id) => get(db, id).degrees)).toEqual([2.5, 1.5, 3.5, 3, null, null, null]);
    expect(ids.map((id) => get(db, id).text)).toEqual(['Light', 'Nordic Light', 'Medium/Light', 'Light/Medium', '', null, 'Burnt']);
    const before = changes(db);
    sync(db);
    expect(changes(db)).toBe(before);
  });

  it('picks up a level saved by the previous version', () => {
    const db = createDb(':memory:');
    const id = add(db, 'Light', 2.5);
    db.prepare(`UPDATE coffees SET roast_level = 'Dark' WHERE id = ?`).run(id);
    sync(db);
    expect(get(db, id)).toEqual({ text: 'Dark', degrees: 5, updated_at: 'x' });
  });

  it('clears the number when the previous version cleared the level', () => {
    const db = createDb(':memory:');
    const ids = [add(db, null, 2.5), add(db, '  ', 2)];
    sync(db);
    expect(ids.map((id) => get(db, id).degrees)).toEqual([null, null]);
  });

  it('drops the number when the text no longer matches', () => {
    const db = createDb(':memory:');
    const id = add(db, 'Burnt', 2.5);
    sync(db);
    expect(get(db, id)).toMatchObject({ text: 'Burnt', degrees: null });
  });

  it('never moves a number whose shown name the text already is', () => {
    const db = createDb(':memory:');
    save(db, [], 'up');
    const id = add(db, 'Nordic', 1.5);
    const lower = add(db, 'nordic', 1.5);
    sync(db);
    expect(get(db, id).degrees).toBe(1.5);
    expect(get(db, lower)).toMatchObject({ text: 'Nordic', degrees: 1.5 });
  });

  it('writes the shown name back while rounding, then nothing', () => {
    const db = createDb(':memory:');
    save(db, [], 'up');
    const id = add(db, 'Nordic Light');
    sync(db);
    expect(get(db, id)).toMatchObject({ text: 'Nordic', degrees: 1.5 });
    const before = changes(db);
    sync(db);
    expect(changes(db)).toBe(before);
  });

  it("uses the account's own names first, then the default ones", () => {
    const db = createDb(':memory:');
    save(db, [[1, 'Nordic'], [2, 'Scandi']]);
    const own = add(db, 'Nordic');
    const scandi = add(db, 'scandi');
    const old = add(db, 'Ultralight');
    sync(db);
    expect(get(db, own).degrees).toBe(1);
    expect(get(db, scandi).degrees).toBe(2);
    expect(get(db, old)).toMatchObject({ text: 'Nordic', degrees: 1 });
  });

  it('logs unmatched text once per boot', () => {
    const db = createDb(':memory:');
    db.exec(`DELETE FROM app_meta WHERE key = 'fresh_db'`); // an older file: the legacy fixes run between the two syncs
    add(db, 'Burnt');
    const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
    applySchema(db);
    expect(log.mock.calls.filter((c) => String(c[0]).includes('Burnt'))).toHaveLength(1);
    log.mockRestore();
  });
});

describe('saveRoastLevels', () => {
  it('swaps two names in one call, leaving numbers alone', () => {
    const db = createDb(':memory:');
    const id = add(db, 'Nordic', 2);
    expect(save(db, [[2, 'Light'], [2.5, ' Nordic ']])).toBeNull();
    expect(get(db, id)).toEqual({ text: 'Light', degrees: 2, updated_at: 'x' });
    expect(getRoastCard(db).levels.slice(4, 6).map((l) => l.name)).toEqual(['Light', 'Nordic']);
  });

  it('writes nothing when a name is invalid', () => {
    const db = createDb(':memory:');
    const id = add(db, 'Nordic', 2);
    const before = changes(db);
    for (const name of ['', 'light']) expect(save(db, [[2, name]], 'keep')).toEqual(expect.any(String));
    expect(saveRoastLevels(db, new Map(), 'sideways' as HalfSteps)).toEqual(expect.any(String));
    expect(changes(db)).toBe(before);
    expect(get(db, id).text).toBe('Nordic');
  });

  it('refuses a name that a hidden half step has: the previous release finds levels by name', () => {
    const db = createDb(':memory:');
    for (const mode of ['on', 'up', 'down', 'keep'] as const) {
      const before = changes(db);
      expect(save(db, [[2, 'light']], mode)).toBe('Two levels have this name');
      expect(changes(db)).toBe(before);
    }
    expect(save(db, [[2, 'Light'], [2.5, 'Blonde']], 'up')).toBeNull();
  });

  it('refuses a hidden name that is empty or too long', () => {
    const db = createDb(':memory:');
    const before = changes(db);
    expect(save(db, [[1.5, '  ']], 'up')).toBe('Give this level a name');
    expect(save(db, [[1.5, 'x'.repeat(31)]], 'down')).toBe('Use 30 characters or fewer');
    expect(changes(db)).toBe(before);
    expect(save(db, [[1.5, ` ${'x'.repeat(30)} `]], 'up')).toBeNull();
  });

  it('turns half steps off and on again, in text only', () => {
    const db = createDb(':memory:');
    const id = add(db, 'Nordic Light', 1.5);
    expect(save(db, [], 'up')).toBeNull();
    expect(meta(db)?.value).toBe('up');
    expect(get(db, id)).toEqual({ text: 'Nordic', degrees: 1.5, updated_at: 'x' });
    expect(save(db, [], 'on')).toBeNull();
    expect(meta(db)).toBeUndefined();
    expect(get(db, id)).toEqual({ text: 'Nordic Light', degrees: 1.5, updated_at: 'x' });
  });

  it('works inside a transaction', () => {
    const db = createDb(':memory:');
    db.exec('BEGIN');
    expect(save(db, [[2, 'Scandi']])).toBeNull();
    db.exec('ROLLBACK');
    expect(getRoastCard(db).levels[4].name).toBe('Nordic');
  });

  it('a rename bumps the facts version', () => {
    const db = createDb(':memory:');
    const version = () => (db.prepare('SELECT n FROM main.facts_version').get() as { n: number }).n;
    const before = version();
    save(db, [[2, 'Scandi']]);
    expect(version()).toBeGreaterThan(before);
  });
});

describe('getRoastCard', () => {
  it('counts coffees at their exact step, whatever the mode', () => {
    const db = createDb(':memory:');
    add(db, 'Nordic Light', 1.5);
    add(db, 'Nordic', 2);
    add(db, null);
    for (const half of ['on', 'up', 'down', 'keep'] as const) {
      save(db, [], half);
      expect(getRoastCard(db).half).toBe(half);
      expect(getRoastCard(db).levels.map((l) => l.coffees)).toEqual([0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0]);
    }
  });
});

describe('a database file', () => {
  it('keeps renamed levels when reopened', () => {
    const dir = mkdtempSync(join(tmpdir(), 'roast-'));
    try {
      const shared = new DatabaseSync(join(dir, 'shared.db'));
      shared.exec(sharedTablesSchema);
      shared.close();
      const open = () => createDb(join(dir, 'a.db'), join(dir, 'shared.db'));
      let db = open();
      save(db, [[2, 'Scandi']]);
      db.close();
      db = open();
      expect(getRoastCard(db).levels).toHaveLength(11);
      expect(getRoastCard(db).levels[4].name).toBe('Scandi');
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
