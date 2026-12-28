import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createDb } from './db';
import type { ImportChanges } from './beanconqueror';
import {
  recordImport, recordCoffees, lastImport, lastCoffeeBatch, listImports, PERSON_MS, KEEP_MS
} from './importBatches';

const DAY = 86_400_000;
const changes: ImportChanges = {
  beans: { new: 1, updated: 0 }, brews: { new: 0, updated: 0 }, waters: { new: 0, updated: 0 },
  autoLinked: 0, untracked: { total: 1, added: 1 }
};
const data = { added: { beans: ['b1'], brews: [], methods: [], grinders: [], waters: [] }, changes };
const coffees = { created: [1, 2], linked: [{ coffeeId: 3, bagId: 'b1' }] };

describe('bq batches', () => {
  it('an older database gains the columns and the table', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'bq-batches-')), 'account.db');
    createDb(path).close();
    const old = new DatabaseSync(path);
    old.exec(`DROP TABLE bq_batches;
      ALTER TABLE beanconqueror_beans DROP COLUMN frozen_date;
      ALTER TABLE beanconqueror_beans DROP COLUMN unfrozen_date;
      ALTER TABLE beanconqueror_beans DROP COLUMN reviewed_at;`);
    old.close();
    const db = createDb(path);
    const cols = (db.prepare(`PRAGMA table_info(beanconqueror_beans)`).all() as { name: string }[]).map((c) => c.name);
    expect(cols).toEqual(expect.arrayContaining(['frozen_date', 'unfrozen_date', 'reviewed_at']));
    expect(() => recordImport(db, data, null)).not.toThrow();
    db.close();
  });

  it('records, lists and expires', () => {
    const db = createDb(':memory:');
    expect(lastImport(db)).toBeNull();
    expect(lastCoffeeBatch(db)).toBeNull();
    recordImport(db, data, 'sam', 0);
    const second = recordImport(db, data, null, 181 * DAY);
    expect(db.prepare(`SELECT COUNT(*) c FROM bq_batches`).get()).toEqual({ c: 1 });
    expect(listImports(db, 181 * DAY)).toEqual([{ id: second, at: 181 * DAY, actor: null, changes }]);
    expect(listImports(db, 181 * DAY + KEEP_MS + 1)).toEqual([]);
    expect(lastImport(db)).toEqual({ id: second, at: 181 * DAY, changes });

    const at = 182 * DAY;
    recordCoffees(db, coffees, second, at);
    const newest = recordCoffees(db, coffees, null, at + 1);
    expect(lastCoffeeBatch(db, at + 1 + PERSON_MS)).toEqual({ id: newest, at: at + 1, created: 2, linked: 1 });
    expect(lastCoffeeBatch(db, at + 2 + PERSON_MS)).toBeNull();
    db.prepare(`UPDATE bq_batches SET undone_at = ? WHERE id IN (?, ?)`).run(at + 2, newest, second);
    expect(lastCoffeeBatch(db, at + 3)).toBeNull(); // the older coffee batch doesn't come back
    expect(lastImport(db)).toBeNull();
    expect(listImports(db, at + 3)).toEqual([]);
  });

  it('lists newest first, and the last import skips an undone newest one', () => {
    const db = createDb(':memory:');
    const newer = recordImport(db, data, null, 2 * DAY);
    const older = recordImport(db, data, null, DAY);
    const newest = recordImport(db, data, null, 3 * DAY);
    expect(listImports(db, 3 * DAY).map((i) => i.id)).toEqual([newest, newer, older]);
    db.prepare(`UPDATE bq_batches SET undone_at = ? WHERE id = ?`).run(4 * DAY, newest);
    expect(lastImport(db)?.id).toBe(newer);
  });
});
