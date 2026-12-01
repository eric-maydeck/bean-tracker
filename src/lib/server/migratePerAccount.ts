// One-time move from the single bean-tracker.db to shared.db + users/<owner>/account.db (#152).
// Each step is safe to rerun, so a crash anywhere leaves a state the next run finishes. Nothing here deletes the
// pre-move-<ts>.db backup.
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { accountDir, ownerId } from './db.ts';
import { dataDir, getSharedDb } from './sharedDb.ts';

// Tables copied into shared.db. roaster_images, gear_details, roaster_websites and image_copies stay (emptied) in the account file.
const COPIED = ['image_fills', 'image_copies', 'roast_levels', 'roaster_images', 'gear_details', 'roaster_websites', 'roaster_recipes', 'short_links', 'search_usage'];
const SHARED_ONLY = ['image_fills', 'roast_levels', 'roaster_recipes', 'short_links', 'search_usage'];
const OVERRIDES = ['roaster_images', 'gear_details', 'roaster_websites', 'image_copies'];

const cols = (db: DatabaseSync, schema: string, t: string): string[] =>
  (db.prepare(`SELECT name FROM pragma_table_info(?, ?)`).all(t, schema) as { name: string }[]).map((r) => r.name);

function backup(legacy: string, dir: string): void {
  const db = new DatabaseSync(legacy);
  try {
    // VACUUM INTO refuses an existing file, so a clash throws before anything changes.
    db.prepare(`VACUUM INTO ?`).run(join(dir, `pre-move-${new Date().toISOString().replace(/[:.]/g, '-')}.db`));
  } finally {
    db.close();
  }
}

function copyToShared(legacy: string): void {
  const shared = getSharedDb();
  const owner = ownerId();
  shared.prepare(`ATTACH DATABASE ? AS old`).run(legacy);
  try {
    const present = new Set((shared.prepare(`SELECT name FROM old.sqlite_master WHERE type = 'table'`).all() as { name: string }[]).map((r) => r.name));
    shared.exec('BEGIN');
    try {
      for (const t of COPIED.filter((t) => present.has(t))) {
        const old = cols(shared, 'old', t);
        const into = cols(shared, 'main', t).filter((c) => old.includes(c) || (t === 'search_usage' && c === 'account_id'));
        const from = into.map((c) => (t === 'search_usage' && c === 'account_id' && !old.includes(c) ? String(owner) : `"${c}"`));
        // search_usage has no key, so INSERT OR REPLACE would duplicate on a rerun: clear the owner's rows first.
        if (t === 'search_usage') shared.prepare(`DELETE FROM main.search_usage WHERE account_id = ?`).run(owner);
        shared.exec(`INSERT OR REPLACE INTO main.${t} (${into.map((c) => `"${c}"`).join(', ')}) SELECT ${from.join(', ')} FROM old.${t}`);
      }
      shared.exec('COMMIT');
    } catch (e) {
      shared.exec('ROLLBACK');
      throw e;
    }
  } finally {
    shared.exec(`DETACH DATABASE old`);
  }
}

function stripLegacy(legacy: string): void {
  const db = new DatabaseSync(legacy);
  try {
    db.exec('BEGIN');
    for (const t of SHARED_ONLY) db.exec(`DROP TABLE IF EXISTS ${t}`);
    for (const t of OVERRIDES) if (db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(t)) db.exec(`DELETE FROM ${t}`);
    db.exec(`DELETE FROM app_meta WHERE key = 'last_deployed'`);
    db.exec('COMMIT');
  } finally {
    db.close(); // an open transaction rolls back here
  }
}

function place(legacy: string, dir: string): void {
  const dest = accountDir(ownerId());
  mkdirSync(dest, { recursive: true });
  rmSync(join(dir, 'recap-cards'), { recursive: true, force: true }); // a cache; before the rename so a rerun still finishes it
  renameSync(legacy, join(dest, 'account.db'));
}

// Test-only: the steps in order, to simulate a crash after any of them.
export const stepsForTests = [
  (legacy: string, dir: string) => backup(legacy, dir),
  (legacy: string) => copyToShared(legacy),
  (legacy: string) => stripLegacy(legacy),
  (legacy: string, dir: string) => place(legacy, dir)
];

export function migrateToPerAccount(dir: string): 'migrated' | 'none' {
  if (resolve(dir) !== resolve(dataDir())) throw new Error('DATA_DIR must be the directory being migrated');
  const legacy = join(dir, 'bean-tracker.db');
  if (!existsSync(legacy)) return 'none';
  if (existsSync(join(accountDir(ownerId()), 'account.db'))) throw new Error('Both layouts present');
  for (const step of stepsForTests) step(legacy, dir);
  return 'migrated';
}
