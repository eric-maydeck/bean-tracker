import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { accountDir, getDb, ownerId, withAccount } from './db';
import { getSharedDb, resetSharedDbForTests } from './sharedDb';
import { migrateToPerAccount, stepsForTests } from './migratePerAccount';
import { PAIRS_2026_10B_MARKER, PAIRS_2026_11_MARKER } from './beanConquerorPairs';
import { PAIRS_MARKER } from './beanConquerorLinks';
import { IMAGE_SOURCES_MARKER } from './imageSourceFixes';
import { RECIPE_FIXES_2026_10_MARKER, RECIPE_LENGTH_MARKER } from './recipeFixes';
import { ROASTER_IMAGE_DEFAULTS_MARKER, ROASTER_IMAGE_DEFAULTS_2026_10B_MARKER } from './roasterImageDefaults';
import { SUBSCRIPTION_LINKS_2026_10_MARKER } from './subscriptionLinks';
import { PRODUCT_PAGE_BACKFILLS } from './productPageBackfill';
import { BEAN_DATA_BACKFILLS } from './beanDataBackfill';
import { BEAN_BASE_BACKFILLS } from './beanBaseBackfill';
import { COFFEE_CORRECTIONS } from './coffeeCorrections';

const SHARED = ['image_fills', 'image_copies', 'roast_levels', 'roaster_images', 'gear_details', 'roaster_websites', 'roaster_recipes', 'short_links', 'search_usage'];
// The markers prod's app_meta carries: every legacy fix that touches a moved table is marker-gated.
const MARKERS = [
  PAIRS_MARKER, PAIRS_2026_10B_MARKER, PAIRS_2026_11_MARKER, IMAGE_SOURCES_MARKER, RECIPE_FIXES_2026_10_MARKER, RECIPE_LENGTH_MARKER,
  ROASTER_IMAGE_DEFAULTS_MARKER, ROASTER_IMAGE_DEFAULTS_2026_10B_MARKER, SUBSCRIPTION_LINKS_2026_10_MARKER,
  'data_standards_2026_11', 'subscription_urls_2026_10_08', 'image_fills_recompute_2026_10_06', 'shoebox_logo_fill_2026_10_08', 'brew_now_own_data_2026_10c',
  ...[...PRODUCT_PAGE_BACKFILLS, ...BEAN_DATA_BACKFILLS, ...BEAN_BASE_BACKFILLS, ...COFFEE_CORRECTIONS].map((b) => b.marker)
];

let dir: string;

// A pre-#152 database: the old schema, a few rows in every moved table, and (unless dropped) prod's markers.
function makeLegacy(markers: string[] = MARKERS): void {
  const db = new DatabaseSync(join(dir, 'bean-tracker.db'));
  db.exec(readFileSync(new URL('./fixtures/legacy-schema.sql', import.meta.url), 'utf8'));
  db.exec(`
    INSERT INTO coffees (roaster, coffee_name, slug, created_at, updated_at) VALUES ('Acme', 'House', 'acme-house', 't', 't'), ('Beta', 'Blend', 'beta-blend', 't', 't');
    INSERT INTO roaster_images VALUES ('Acme', 'https://acme.test/logo.png'), ('Beta', 'https://beta.test/logo.png');
    INSERT INTO roaster_websites VALUES ('Acme', 'https://acme.test');
    INSERT INTO gear_details VALUES ('dripper', 'V60', '{}', NULL, 't', 't');
    INSERT INTO image_copies VALUES ('https://acme.test/logo.png', 'roasters', 'abc.png'), ('https://x.test/c.png', 'coffees', 'def.png');
    INSERT INTO image_fills VALUES ('https://acme.test/logo.png', '#ffffff'), ('https://x.test/c.png', '#000000');
    INSERT INTO roaster_recipes VALUES ('Acme', NULL, NULL, NULL, 't');
    INSERT INTO short_links VALUES ('abc', '/coffees?x=1', 't', 't');
    INSERT INTO search_usage VALUES ('tavily', 't1'), ('tavily', 't2'), ('tavily', 't3');
    INSERT INTO app_meta VALUES ('last_deployed', 'long ago');`);
  for (const m of markers) db.prepare(`INSERT OR IGNORE INTO app_meta VALUES (?, 'x')`).run(m);
  db.close();
}

const count = (db: DatabaseSync, t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
const sharedCounts = () => Object.fromEntries(SHARED.map((t) => [t, count(getSharedDb(), t)]));
const accountPath = () => join(accountDir(ownerId()), 'account.db');
const accountCounts = () => {
  const db = new DatabaseSync(accountPath());
  try {
    return { coffees: count(db, 'coffees'), app_meta_last_deployed: (db.prepare(`SELECT COUNT(*) AS n FROM app_meta WHERE key = 'last_deployed'`).get() as { n: number }).n };
  } finally {
    db.close();
  }
};
const EXPECTED_SHARED = { image_fills: 2, image_copies: 2, roast_levels: 11, roaster_images: 2, gear_details: 1, roaster_websites: 1, roaster_recipes: 1, short_links: 1, search_usage: 3 };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bt-migrate-'));
  process.env.DATA_DIR = dir;
  process.env.OWNER_USERNAME = 'tester';
  process.env.ADMIN_PASSWORD_HASH = 'x';
  resetSharedDbForTests();
});
afterEach(() => {
  resetSharedDbForTests();
  rmSync(dir, { recursive: true, force: true });
});

describe('migrateToPerAccount', () => {
  it("moves the owner's data", () => {
    makeLegacy();
    mkdirSync(join(dir, 'images/coffees'), { recursive: true });
    writeFileSync(join(dir, 'images/coffees/def.png'), 'img');
    mkdirSync(join(dir, 'recap-cards'));
    expect(migrateToPerAccount(dir)).toBe('migrated');
    expect(sharedCounts()).toEqual(EXPECTED_SHARED);
    expect(accountCounts()).toEqual({ coffees: 2, app_meta_last_deployed: 0 });
    const acct = new DatabaseSync(accountPath());
    for (const t of ['image_fills', 'roast_levels', 'roaster_recipes', 'short_links', 'search_usage'])
      expect(acct.prepare(`SELECT 1 FROM sqlite_master WHERE name = ?`).get(t)).toBeUndefined();
    for (const t of ['roaster_images', 'gear_details', 'roaster_websites', 'image_copies']) expect(count(acct, t)).toBe(0);
    acct.close();
    expect((getSharedDb().prepare(`SELECT DISTINCT account_id FROM search_usage`).all() as object[])).toEqual([{ account_id: ownerId() }]);
    expect(existsSync(join(dir, 'bean-tracker.db'))).toBe(false);
    expect(existsSync(join(dir, 'recap-cards'))).toBe(false);
    expect(readFileSync(join(dir, 'images/coffees/def.png'), 'utf8')).toBe('img');
    const backups = readdirSync(dir).filter((f) => /^pre-move-.*\.db$/.test(f));
    expect(backups).toHaveLength(1);
    const b = new DatabaseSync(join(dir, backups[0]));
    expect(count(b, 'search_usage')).toBe(3); // the backup is the untouched original
    b.close();
  });

  it('second run is a no-op', () => {
    makeLegacy();
    migrateToPerAccount(dir);
    expect(migrateToPerAccount(dir)).toBe('none');
    expect(sharedCounts()).toEqual(EXPECTED_SHARED);
    expect(accountCounts().coffees).toBe(2);
    expect(readdirSync(dir).filter((f) => f.startsWith('pre-move-'))).toHaveLength(1);
  });

  it.each([1, 2, 3])('resumes after a crash following step %i', (k) => {
    makeLegacy();
    const legacy = join(dir, 'bean-tracker.db');
    for (const step of stepsForTests.slice(0, k)) step(legacy, dir);
    expect(migrateToPerAccount(dir)).toBe('migrated');
    expect(sharedCounts()).toEqual(EXPECTED_SHARED);
    expect(accountCounts()).toEqual({ coffees: 2, app_meta_last_deployed: 0 });
    expect(existsSync(legacy)).toBe(false);
  });

  it('resumes after the rename when recap-cards was already cleared (nothing left to do)', () => {
    makeLegacy();
    const legacy = join(dir, 'bean-tracker.db');
    for (const step of stepsForTests) step(legacy, dir);
    expect(migrateToPerAccount(dir)).toBe('none');
  });

  it('refuses without a backup', () => {
    makeLegacy();
    const legacy = join(dir, 'bean-tracker.db');
    const before = readFileSync(legacy);
    // A directory where the backup would go is not writable only for the backup name; make the whole dir read-only.
    getSharedDb(); // shared.db exists already, so the migration only needs to write the backup
    chmodSync(dir, 0o555);
    try {
      expect(() => migrateToPerAccount(dir)).toThrow();
    } finally {
      chmodSync(dir, 0o755);
    }
    expect(readFileSync(legacy).equals(before)).toBe(true);
    expect(count(getSharedDb(), 'search_usage')).toBe(0);
    expect(existsSync(accountPath())).toBe(false);
  });

  it('throws when both layouts are present', () => {
    makeLegacy();
    mkdirSync(accountDir(ownerId()), { recursive: true });
    writeFileSync(accountPath(), '');
    expect(() => migrateToPerAccount(dir)).toThrow('Both layouts present');
  });

  it('is a no-op on a fresh install', () => {
    expect(migrateToPerAccount(dir)).toBe('none');
  });

  it('boots after the move: legacy fixes are no-ops and the roaster image shows through the view', () => {
    makeLegacy();
    migrateToPerAccount(dir);
    withAccount(ownerId(), () => {
      const row = getDb().prepare(`SELECT image_url FROM roaster_images WHERE roaster = 'acme'`).get() as { image_url: string };
      expect(row.image_url).toBe('https://acme.test/logo.png');
      expect(count(getDb(), 'coffees')).toBe(2);
    });
  });
});

describe('legacy marker guard', () => {
  it.each(['image_fills_recompute_2026_10_06', 'shoebox_logo_fill_2026_10_08', ROASTER_IMAGE_DEFAULTS_MARKER, ROASTER_IMAGE_DEFAULTS_2026_10B_MARKER, MARKERS[MARKERS.length - 1]])('refuses when %s is missing, changing nothing', (m) => {
    makeLegacy(MARKERS.filter((x) => x !== m));
    const legacy = join(dir, 'bean-tracker.db');
    const before = readFileSync(legacy);
    expect(() => migrateToPerAccount(dir)).toThrow(m);
    expect(readFileSync(legacy).equals(before)).toBe(true);
    expect(count(getSharedDb(), 'image_fills')).toBe(0);
    expect(readdirSync(dir).filter((f) => f.startsWith('pre-move-'))).toHaveLength(0);
    expect(existsSync(accountPath())).toBe(false);
  });
});

describe('reruns and live databases', () => {
  it('does not back up the stripped file on a rerun', () => {
    makeLegacy();
    const legacy = join(dir, 'bean-tracker.db');
    for (const step of stepsForTests.slice(0, 3)) step(legacy, dir);
    migrateToPerAccount(dir);
    const backups = readdirSync(dir).filter((f) => f.startsWith('pre-move-'));
    expect(backups).toHaveLength(1);
    const b = new DatabaseSync(join(dir, backups[0]));
    expect(count(b, 'search_usage')).toBe(3);
    b.close();
  });

  it('refuses to rename while a -wal file sits beside the legacy file', () => {
    makeLegacy();
    writeFileSync(join(dir, 'bean-tracker.db-wal'), '');
    expect(() => migrateToPerAccount(dir)).toThrow('-wal');
    expect(existsSync(join(dir, 'bean-tracker.db'))).toBe(true);
    expect(existsSync(accountPath())).toBe(false);
  });

  it('refuses to rename while a -journal file sits beside the legacy file', () => {
    makeLegacy();
    const legacy = join(dir, 'bean-tracker.db');
    for (const step of stepsForTests.slice(0, 3)) step(legacy, dir);
    writeFileSync(`${legacy}-journal`, 'x'); // a non-empty one SQLite would not delete on its own
    expect(() => stepsForTests[3](legacy, dir)).toThrow('-journal');
    expect(existsSync(accountPath())).toBe(false);
  });

  it('recovers a real hot journal (a process killed mid-transaction) before moving', () => {
    makeLegacy();
    const legacy = join(dir, 'bean-tracker.db');
    const child = `const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(${JSON.stringify(legacy)});
      d.exec("BEGIN; DROP TABLE image_fills; CREATE TABLE junk(x); INSERT INTO junk SELECT randomblob(1000) FROM roast_levels, roast_levels, roast_levels, roast_levels;");
      process.kill(process.pid, 'SIGKILL');`;
    expect(spawnSync(process.execPath, ['-e', child]).signal).toBe('SIGKILL');
    expect(existsSync(`${legacy}-journal`)).toBe(true);
    expect(migrateToPerAccount(dir)).toBe('migrated');
    expect(sharedCounts()).toEqual(EXPECTED_SHARED); // image_fills came back and moved
    expect(existsSync(`${legacy}-journal`)).toBe(false);
    expect(readdirSync(dir).filter((f) => /^pre-move-.*\.db$/.test(f))).toHaveLength(1);
  });

  it('a rolled-back move (legacy file unstripped again) gets a fresh backup, not skipped', () => {
    makeLegacy();
    const legacy = join(dir, 'bean-tracker.db');
    stepsForTests[0](legacy, dir);
    writeFileSync(join(dir, 'pre-move-old.db'), 'stale'); // earlier backup still on disk
    expect(readdirSync(dir).filter((f) => f.startsWith('pre-move-'))).toHaveLength(2);
    // ISO timestamps differ per ms; wait out the clash window
    const t = Date.now() + 5;
    while (Date.now() < t);
    stepsForTests[0](legacy, dir);
    expect(readdirSync(dir).filter((f) => f.startsWith('pre-move-'))).toHaveLength(3);
  });
});
