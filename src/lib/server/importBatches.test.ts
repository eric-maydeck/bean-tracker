import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createDb, ownerId, withAccount, getDb } from './db';
import { getSharedDb, bootstrapOwner } from './sharedDb';
import { importBeanConquerorData, type ImportChanges, type ParsedBeanConquerorData } from './beanconqueror';
import {
  recordImport, recordCoffees, lastImport, lastCoffeeBatch, listImports, undoCoffees, undoImport, UndoError, PERSON_MS, KEEP_MS
} from './importBatches';
import { autoCreate, commitBags, type BagRow } from './bagBatch';
import { createCoffee, deleteCoffee } from './coffees';
import { saveCoffeeRating } from './coffeeRating';
import { linkBeanConquerorBean, unlinkBeanConquerorBean } from './beanConquerorLinks';
import { saveGearDetails, setOwned } from './gearDetails';
import { linkMarks } from './brewNow/outcome';
import { saveShot } from './visualizerUpload';
import { parseBeanConquerorJson, readBeanConquerorZip } from './beanConquerorJson';
import { mockEspressoExport } from './fixtures/beanconqueror/mockEspresso';
import { zipOf } from './fixtures/beanconqueror/fixture';
import { bean, brew, load, origin } from './fixtures/beanconqueror/bags';

const DAY = 86_400_000;
const changes: ImportChanges = {
  beans: { new: 1, updated: 0 }, brews: { new: 0, updated: 0 }, waters: { new: 0, updated: 0 },
  autoLinked: 0, untracked: { total: 1, added: 1 }
};
const data = { added: { beans: ['b1'], brews: [], methods: [], grinders: [], waters: [] }, changes };
const coffees = { created: [{ coffeeId: 1, bagId: 'b2' }, { coffeeId: 2, bagId: 'b3' }], linked: [{ coffeeId: 3, bagId: 'b1' }] };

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
    recordCoffees(db, coffees, at);
    const newest = recordCoffees(db, coffees, at + 1);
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

type Db = ReturnType<typeof createDb>;
const q = (db: Db, sql: string) => db.prepare(sql).all() as Record<string, unknown>[];
const count = (db: Db, table: string) => q(db, `SELECT COUNT(*) c FROM ${table}`)[0].c as number;
const fkClean = (db: Db) => expect(q(db, `PRAGMA foreign_key_check`)).toEqual([]);

const file = (over: Partial<ParsedBeanConquerorData>): ParsedBeanConquerorData => ({
  beans: [], beanOrigins: [], methods: [], grinders: [], brews: [], waters: [], ...over
});
const method = (id: string, name: string, tools: string[] = []) => ({
  id, preparationMethod: null, name, preparationStyle: null, preparationTools: null, notes: null, bcArchived: false, bcCreatedAt: null,
  tools: tools.map((t) => ({ uuid: `${id}-${t}`, name: t, archived: false, createdAt: null }))
});
const grinder = (id: string, name = id) => ({ id, name, notes: null, bcArchived: false, bcCreatedAt: null, hasAdjustableSpeed: false });
const water = (id: string, name = id) => ({
  id, name, calcium: 1, magnesium: 1, sodium: null, potassium: null, chloride: null, sulfate: null, tds: null,
  storedGh: null, storedGhType: null, storedKh: null, storedKhType: null, type: null, note: null, bcArchived: false
});
const AT = '2026-03-05T08:00:00.000Z';
const gearBrew = (beanId: string, at = AT, over: Partial<ReturnType<typeof brew>> = {}) =>
  ({ ...brew(beanId, at), preparationId: 'm', millId: 'g', waterId: 'w', toolUuids: ['m-Paper'], ...over });
const full = () => file({
  beans: [bean('a'), bean('b')], beanOrigins: [origin('a', { country: 'Kenya' })],
  methods: [method('m', 'V60', ['Paper'])], grinders: [grinder('g', 'K6')], waters: [water('w', 'Soft')],
  brews: [gearBrew('a'), gearBrew('b', '2026-03-06T08:00:00.000Z')]
});
const imp = (db: Db, data: ParsedBeanConquerorData, at?: number) => {
  let id = 0;
  importBeanConquerorData(db, data, { beforeCommit: (added, c) => { id = recordImport(db, { added, changes: c }, null, at); } });
  return id;
};
const make = (db: Db, ...ids: string[]) => commitBags(db, ids.map((bagId): BagRow => ({ bagId, stage: 'backlog' })));
const coffee = (db: Db, name = 'Hand', now?: string) => createCoffee(db, {
  roaster: 'Acme', coffee_name: name, origin: null, roast_level: null, processing: null, amount_g: null, cost: null,
  roast_date: null, frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null, image_url: null
}, now).id;
const coffeeOf = (db: Db, beanId: string) =>
  (db.prepare(`SELECT coffee_id FROM beanconqueror_beans WHERE id = ?`).get(beanId) as { coffee_id: number | null }).coffee_id;
const edit = (db: Db, id: number) => db.prepare(`UPDATE coffees SET updated_at = '2030-01-01T00:00:00.000Z' WHERE id = ?`).run(id);
const fresh = () => createDb(':memory:');

describe('undoCoffees', () => {
  it('undo coffees puts bags back, unticked', () => {
    const db = fresh();
    imp(db, full());
    const halo = coffee(db, 'Halo', '2020-01-01T00:00:00.000Z');
    const { batchId } = commitBags(db, [{ bagId: 'a', stage: 'backlog' }, { bagId: 'b', coffeeId: halo }]);
    db.exec(`UPDATE beanconqueror_beans SET reviewed_at = NULL`);
    expect(undoCoffees(db, batchId)).toEqual({ removed: 1, unlinked: 1, kept: 0 });
    expect(q(db, `SELECT coffee_id, reviewed_at IS NOT NULL AS seen FROM beanconqueror_beans`))
      .toEqual([{ coffee_id: null, seen: 1 }, { coffee_id: null, seen: 1 }]);
    expect(q(db, `SELECT id FROM coffees`)).toEqual([{ id: halo }]);
    expect(count(db, 'beanconqueror_brews')).toBe(2);
    expect(lastCoffeeBatch(db)).toBeNull();
    fkClean(db);
  });

  it.each([
    ['an edit', (db: Db, id: number) => edit(db, id)],
    ['a brew-now mark', (db: Db, id: number) => db.prepare(
      `INSERT INTO brew_now_marks (coffee_id, marked_at, marked_local, suggestion) VALUES (?, 'x', 'x', '{}')`).run(id)],
    ['an old slug', (db: Db, id: number) => db.prepare(`INSERT INTO slug_redirects (old_slug, coffee_id) VALUES ('old', ?)`).run(id)],
    ['a subscription', (db: Db, id: number) => {
      db.exec(`INSERT INTO subscriptions (id, roaster_service) VALUES (1, 'x')`);
      db.prepare(`UPDATE coffees SET subscription_id = 1 WHERE id = ?`).run(id);
    }]
  ])('keeps an edited coffee and counts it: %s', (_, touch) => {
    const db = fresh();
    imp(db, full());
    const { batchId } = make(db, 'a', 'b');
    const kept = coffeeOf(db, 'a')!;
    touch(db, kept);
    expect(undoCoffees(db, batchId)).toEqual({ removed: 1, unlinked: 0, kept: 1 });
    expect(q(db, `SELECT id FROM coffees`)).toEqual([{ id: kept }]);
    expect(coffeeOf(db, 'a')).toBe(kept);
    fkClean(db);
  });

  it('keeps a relinked bag', () => {
    const db = fresh();
    imp(db, full());
    const halo = coffee(db, 'Halo', '2020-01-01T00:00:00.000Z');
    const other = coffee(db, 'Other', '2020-01-01T00:00:00.000Z');
    const { batchId } = commitBags(db, [{ bagId: 'a', coffeeId: halo }]);
    unlinkBeanConquerorBean(db, halo);
    linkBeanConquerorBean(db, 'a', other);
    expect(undoCoffees(db, batchId)).toEqual({ removed: 0, unlinked: 0, kept: 1 });
    expect(coffeeOf(db, 'a')).toBe(other);
  });

  it('a hand-made coffee that reused a deleted id survives', () => {
    const db = fresh();
    imp(db, full());
    const { batchId } = make(db, 'a', 'b');
    const newest = Math.max(coffeeOf(db, 'a')!, coffeeOf(db, 'b')!);
    deleteCoffee(db, newest);
    const hand = coffee(db, 'Hand', new Date(Date.now() + 1000).toISOString());
    expect(hand).toBe(newest);
    linkBeanConquerorBean(db, 'b', hand);
    expect(undoCoffees(db, batchId)).toEqual({ removed: 1, unlinked: 0, kept: 0 });
    expect(q(db, `SELECT id FROM coffees`)).toEqual([{ id: hand }]);
    expect(coffeeOf(db, 'b')).toBe(hand);
  });

  it('keeps and counts a made coffee moved to another bag', () => {
    const db = fresh();
    imp(db, full());
    const { batchId } = make(db, 'a');
    const made = coffeeOf(db, 'a')!;
    unlinkBeanConquerorBean(db, made);
    linkBeanConquerorBean(db, 'b', made);
    expect(undoCoffees(db, batchId)).toEqual({ removed: 0, unlinked: 0, kept: 1 });
    expect(coffeeOf(db, 'b')).toBe(made);
  });

  it('undo still removes a coffee with a saved choice', () => {
    const db = createDb(':memory:');
    load(db, [bean('a')]);
    const { batchId } = make(db, 'a');
    db.exec(`INSERT INTO bq_export_choices (coffee_id, field, sig, ticked) SELECT id, 'new', 'new', 0 FROM coffees`);
    expect(undoCoffees(db, batchId)).toEqual({ removed: 1, unlinked: 0, kept: 0 });
    expect(count(db, 'bq_export_choices')).toBe(0);
    fkClean(db);
  });

  it('a linked coffee id reused by a newer coffee keeps its link', () => {
    const db = fresh();
    imp(db, full());
    const halo = coffee(db, 'Halo', '2020-01-01T00:00:00.000Z');
    const { batchId } = commitBags(db, [{ bagId: 'a', coffeeId: halo }]);
    deleteCoffee(db, halo);
    const hand = coffee(db, 'Hand', new Date(Date.now() + 1000).toISOString());
    linkBeanConquerorBean(db, 'a', hand);
    expect(undoCoffees(db, batchId)).toEqual({ removed: 0, unlinked: 0, kept: 1 });
    expect(coffeeOf(db, 'a')).toBe(hand);
  });

  it('second undo and 8 days later both refuse', () => {
    const db = fresh();
    imp(db, full());
    const first = make(db, 'a').batchId;
    expect(() => undoCoffees(db, first, Date.now() + PERSON_MS + 60_000)).toThrow('It is too late to undo that.');
    expect(count(db, 'coffees')).toBe(1);
    undoCoffees(db, first);
    expect(() => undoCoffees(db, first)).toThrow(new UndoError('That was already undone.'));
    expect(() => undoCoffees(db, 999)).toThrow(UndoError);
    const older = make(db, 'a').batchId;
    make(db, 'b');
    expect(() => undoCoffees(db, older)).toThrow('It is too late to undo that.');
    expect(() => undoCoffees(db, lastImport(db)!.id)).toThrow(UndoError);
    expect(count(db, 'coffees')).toBe(2);
  });

  it('undo after a re-import', () => {
    const db = fresh();
    imp(db, full());
    const { batchId } = make(db, 'a', 'b');
    imp(db, file({ ...full(), beanOrigins: [origin('a', { country: 'Kenya', region: 'Nyeri' })] }));
    expect(undoCoffees(db, batchId)).toEqual({ removed: 2, unlinked: 0, kept: 0 });
    expect(count(db, 'coffees')).toBe(0);
    fkClean(db);
  });
});

const TABLES = ['coffees', 'beanconqueror_beans', 'beanconqueror_bean_origins', 'beanconqueror_brews', 'beanconqueror_brew_tools',
  'beanconqueror_methods', 'beanconqueror_method_tools', 'beanconqueror_grinders', 'beanconqueror_waters', 'brew_pour_readings'];
const counts = (db: Db) => Object.fromEntries(TABLES.map((t) => [t, count(db, t)]));
const reading = (db: Db, uuid: string) => db.prepare(
  `INSERT INTO brew_pour_readings (bc_uuid, detector_version, flow_uploaded_at, pattern, pour_count, bloom_count, swirl_count,
     low_confidence, immersion, reading, read_at) VALUES (?, 1, 'x', 'x', 0, 0, 0, 0, 0, '{}', 'x')`).run(uuid);

describe('undoImport', () => {
  it('undo import removes beans, brews, gear, waters and made coffees', () => {
    const db = fresh();
    const id = imp(db, full());
    reading(db, `a-${AT}`);
    saveShot(db, { uuid: `a-${AT}`, flow: { v: 1, stepMs: 100, w: [1, 2] } as never });
    const { batchId } = make(db, 'a', 'b');
    expect(undoImport(db, id)).toEqual({ beans: 2, brews: 2, coffees: 2, keptBags: 0, keptGear: 0, removedGear: 3 });
    expect(counts(db)).toEqual(Object.fromEntries(TABLES.map((t) => [t, 0])));
    expect(count(db, 'beanconqueror_brew_flows')).toBe(1);
    expect(q(db, `SELECT undone_at IS NOT NULL AS u FROM bq_batches WHERE id IN (${id}, ${batchId})`)).toEqual([{ u: 1 }, { u: 1 }]);
    expect(listImports(db)).toEqual([]);
    expect(() => undoImport(db, id)).toThrow('That was already undone.');
    expect(() => undoCoffees(db, batchId)).toThrow('That was already undone.');
    fkClean(db);
  });

  it('keeps an edited coffee with its bean, brews and gear', () => {
    const db = fresh();
    const id = imp(db, full());
    const { batchId } = make(db, 'a', 'b');
    const kept = coffeeOf(db, 'a')!;
    edit(db, kept);
    reading(db, `a-${AT}`);
    expect(undoImport(db, id)).toEqual({ beans: 1, brews: 1, coffees: 1, keptBags: 1, keptGear: 3, removedGear: 0 });
    expect(counts(db)).toEqual({
      coffees: 1, beanconqueror_beans: 1, beanconqueror_bean_origins: 1, beanconqueror_brews: 1, beanconqueror_brew_tools: 1,
      beanconqueror_methods: 1, beanconqueror_method_tools: 1, beanconqueror_grinders: 1, beanconqueror_waters: 1, brew_pour_readings: 1
    });
    expect(coffeeOf(db, 'a')).toBe(kept);
    expect(q(db, `SELECT undone_at FROM bq_batches WHERE id = ${batchId}`)).toEqual([{ undone_at: null }]);
    fkClean(db);
  });

  it('keeps a coffee rated since the import', () => {
    const db = fresh();
    const id = imp(db, full());
    make(db, 'a', 'b');
    const rated = coffeeOf(db, 'a')!;
    saveCoffeeRating(db, rated, { rating: 8, comment: null });
    expect(undoImport(db, id)).toMatchObject({ beans: 1, coffees: 1, keptBags: 1 });
    expect(coffeeOf(db, 'a')).toBe(rated);
    fkClean(db);
  });

  it('keeps a coffee linked by hand since the import', () => {
    const db = fresh();
    const id = imp(db, full());
    const hand = coffee(db);
    linkBeanConquerorBean(db, 'a', hand);
    expect(undoImport(db, id)).toMatchObject({ beans: 1, coffees: 0 });
    expect(coffeeOf(db, 'a')).toBe(hand);
    fkClean(db);
  });

  it('an older linked coffee survives without its link', () => {
    const db = fresh();
    const older = coffee(db, 'a', '2020-01-01T00:00:00.000Z');
    const id = imp(db, full());
    linkBeanConquerorBean(db, 'a', older);
    expect(undoImport(db, id)).toEqual({ beans: 2, brews: 2, coffees: 0, keptBags: 0, keptGear: 0, removedGear: 3 });
    expect(q(db, `SELECT id FROM coffees`)).toEqual([{ id: older }]);
    fkClean(db);
  });

  it('a split bag is decided together, and a coffee made before a later import stays', () => {
    const db = fresh();
    const part = (pid: string) => bean(pid, { name: 'Split', frozenGroupId: 'f' });
    const first = imp(db, file({ beans: [part('p1')] }));
    make(db, 'p1');
    const made = coffeeOf(db, 'p1')!;
    const second = imp(db, file({ beans: [part('p1'), part('p2')] }), Date.now() + 1);
    expect(coffeeOf(db, 'p2')).toBe(made);
    expect(undoImport(db, second)).toEqual({ beans: 1, brews: 0, coffees: 0, keptBags: 0, keptGear: 0, removedGear: 0 });
    expect(coffeeOf(db, 'p1')).toBe(made);
    expect(undoImport(db, first)).toEqual({ beans: 1, brews: 0, coffees: 1, keptBags: 0, keptGear: 0, removedGear: 0 });
    fkClean(db);
  });

  it('keeps a bag that a later import added brews to', () => {
    const db = fresh();
    const first = imp(db, full());
    make(db, 'a', 'b');
    imp(db, file({ ...full(), brews: [...full().brews, gearBrew('a', '2026-03-09T08:00:00.000Z')] }));
    expect(undoImport(db, first)).toEqual({ beans: 1, brews: 1, coffees: 1, keptBags: 1, keptGear: 3, removedGear: 0 });
    expect(q(db, `SELECT bean_id FROM beanconqueror_brews`)).toEqual([{ bean_id: 'a' }, { bean_id: 'a' }]);
    fkClean(db);
  });

  it.each([
    ['gear card', (db: Db) => saveGearDetails(db, { kind: 'grinder', name: 'K6', values: { notes: 'x' } as never, imageUrl: null }), 'beanconqueror_grinders'],
    ['brewer type', (db: Db) => db.exec(`INSERT INTO brewer_types VALUES ('V60', 'pourover', 'x')`), 'beanconqueror_methods'],
    ['locked dripper', (db: Db) => db.exec(`INSERT INTO locked_drippers VALUES ('V60')`), 'beanconqueror_methods'],
    ['tool kind', (db: Db) => db.exec(`INSERT INTO tool_kinds VALUES ('Paper', 'filter', 'x')`), 'beanconqueror_methods'],
    ['recipe', (db: Db) => db.exec(`INSERT INTO recipes (name, definition, created_at, updated_at) VALUES ('r', '{"drippers":["V60"]}', 'x', 'x')`), 'beanconqueror_methods'],
    ['grinder marked not owned', (db: Db) => setOwned(db, 'grinder', 'K6', false), 'beanconqueror_grinders'],
    ['tool marked not owned', (db: Db) => setOwned(db, 'filter', 'Paper', false), 'beanconqueror_methods'],
    ['grinder with a burr set', (db: Db) => db.exec(`INSERT INTO grinder_burr_sets VALUES ('K6', 'Flat 64')`), 'beanconqueror_grinders'],
    ['grinder with a dated default', (db: Db) => db.exec(`INSERT INTO grinder_burr_defaults VALUES ('K6', '2026-03-01', NULL, 'x')`), 'beanconqueror_grinders'],
    ["tool that is a grinder's burr set", (db: Db) => db.exec(`INSERT INTO grinder_burr_sets VALUES ('Other', 'Paper')`), 'beanconqueror_methods'],
    ["tool that is a grinder's default", (db: Db) => db.exec(`INSERT INTO grinder_burr_defaults VALUES ('Other', '', 'Paper', 'x')`), 'beanconqueror_methods'],
    ['set only a brew mark names', (db: Db) => db.prepare(`INSERT INTO brew_now_marks (coffee_id, marked_at, marked_local, burrs, suggestion) VALUES (?, 'x', 'x', 'Paper', '{}')`).run(coffee(db)), 'beanconqueror_methods'],
    ['accepted water warning', (db: Db) => db.exec(`UPDATE beanconqueror_waters SET warning_accepted = '[]'`), 'beanconqueror_waters']
  ])('keeps gear the account uses: %s', (_, use, table) => {
    const db = fresh();
    const id = imp(db, full());
    use(db);
    expect(undoImport(db, id)).toMatchObject({ beans: 2, keptBags: 0, keptGear: 1 });
    expect(count(db, table)).toBe(1);
    fkClean(db);
  });

  it("keeps gear on the owner's card, which lives in shared.db", () => {
    bootstrapOwner(getSharedDb(), { OWNER_USERNAME: 'owner', ADMIN_PASSWORD_HASH: 'x' });
    withAccount(ownerId(), () => {
      const db = getDb();
      const id = imp(db, full());
      saveGearDetails(getSharedDb(), { kind: 'grinder', name: 'K6', values: { notes: 'x' } as never, imageUrl: null });
      expect(undoImport(db, id)).toMatchObject({ beans: 2, keptBags: 0, keptGear: 1 });
      expect(count(db, 'beanconqueror_grinders')).toBe(1);
    });
  });

  it('updated rows stay', () => {
    const db = fresh();
    imp(db, full());
    const second = imp(db, file({ ...full(), beans: [bean('a', { name: 'Renamed' }), bean('b'), bean('c')] }));
    expect(undoImport(db, second)).toEqual({ beans: 1, brews: 0, coffees: 0, keptBags: 0, keptGear: 0, removedGear: 0 });
    expect(q(db, `SELECT id, name FROM beanconqueror_beans ORDER BY id`)).toEqual([{ id: 'a', name: 'Renamed' }, { id: 'b', name: 'b' }]);
    expect(count(db, 'beanconqueror_brews')).toBe(2);
    fkClean(db);
  });

  it('importing the file again restores everything', () => {
    const db = fresh();
    const id = imp(db, full());
    make(db, 'a', 'b');
    const before = counts(db);
    undoImport(db, id);
    const again = imp(db, full());
    autoCreate(db, ['a', 'b']);
    expect(counts(db)).toEqual(before);
    fkClean(db);
  });

  it('an import 181 days old refuses', () => {
    const db = fresh();
    const id = imp(db, full(), Date.now() - 181 * DAY);
    expect(() => undoImport(db, id)).toThrow('It is too late to undo that.');
    expect(() => undoImport(db, 999)).toThrow(UndoError);
    expect(count(db, 'beanconqueror_beans')).toBe(2);
  });

  it('a failure part way changes nothing', () => {
    const db = fresh();
    const id = imp(db, full());
    make(db, 'a', 'b');
    const before = counts(db);
    db.exec(`CREATE TRIGGER boom BEFORE DELETE ON beanconqueror_waters BEGIN SELECT RAISE(ABORT, 'boom'); END`);
    expect(() => undoImport(db, id)).toThrow('boom');
    expect(counts(db)).toEqual(before);
    expect(listImports(db)).toHaveLength(1);
  });

  const part = (id: string) => bean(id, { name: 'Split', frozenGroupId: 'f' });

  it.each([
    ['with a brew', [brew('p2', AT)]],
    ['without brews', []]
  ])("keeps a bag that a later import added a part to, %s", (_, brews) => {
    const db = fresh();
    const first = imp(db, file({ beans: [part('p1')] }));
    make(db, 'p1');
    const made = coffeeOf(db, 'p1');
    imp(db, file({ beans: [part('p1'), part('p2')], brews }));
    expect(undoImport(db, first)).toEqual({ beans: 0, brews: 0, coffees: 0, keptBags: 1, keptGear: 0, removedGear: 0 });
    expect([coffeeOf(db, 'p1'), coffeeOf(db, 'p2')]).toEqual([made, made]);
    fkClean(db);
  });

  it('keeps a bag that a later import added brews to, on a part neither import added', () => {
    const db = fresh();
    imp(db, file({ beans: [part('p1')] }));
    const second = imp(db, file({ beans: [part('p1'), part('p2')] }));
    imp(db, file({ beans: [part('p1'), part('p2')], brews: [brew('p1', AT)] }));
    expect(undoImport(db, second)).toMatchObject({ beans: 0, keptBags: 1 });
    fkClean(db);
  });

  it.each([['an older coffee', true], ['no coffee', false]])("undoing a later import removes only its part and brews: %s", (_, linked) => {
    const db = fresh();
    imp(db, file({ beans: [part('p1')], brews: [brew('p1', AT)] }));
    if (linked) make(db, 'p1');
    const made = coffeeOf(db, 'p1');
    const second = imp(db, file({ beans: [part('p1'), part('p2')], brews: [brew('p1', AT), brew('p2', AT)] }), Date.now() + 1);
    expect(undoImport(db, second)).toEqual({ beans: 1, brews: 1, coffees: 0, keptBags: 0, keptGear: 0, removedGear: 0 });
    expect(q(db, `SELECT id, coffee_id FROM beanconqueror_beans`)).toEqual([{ id: 'p1', coffee_id: made }]);
    expect(q(db, `SELECT bean_id FROM beanconqueror_brews`)).toEqual([{ bean_id: 'p1' }]);
    fkClean(db);
  });

  it.each([
    // the bag moved to is added by the same import: that bag stays with the coffee
    ['moved to another added bag', 'b', { beans: 1, coffees: 0, keptBags: 1 }],
    // moved to a bag from before the import: the coffee stays there
    ['moved to an older bag', 'old', { beans: 2, coffees: 0, keptBags: 1 }],
    ['unlinked', null, { beans: 2, coffees: 0, keptBags: 1 }]
  ])('keeps and counts a made coffee the person %s', (_, to, want) => {
    const db = fresh();
    imp(db, file({ beans: [bean('old')] }));
    const id = imp(db, full(), Date.now() - 1);
    make(db, 'a');
    const made = coffeeOf(db, 'a')!;
    unlinkBeanConquerorBean(db, made);
    if (to) linkBeanConquerorBean(db, to, made);
    expect(undoImport(db, id)).toMatchObject(want);
    expect(q(db, `SELECT id FROM coffees`)).toEqual([{ id: made }]);
    if (to) expect(coffeeOf(db, to)).toBe(made);
    fkClean(db);
  });

  it('matches gear names with stray spaces on either side', () => {
    const db = fresh();
    const id = imp(db, { ...full(), grinders: [grinder('g', 'K6 ')] });
    db.exec(`INSERT INTO locked_drippers VALUES (' V60')`);
    saveGearDetails(db, { kind: 'grinder', name: ' K6', values: { notes: 'x' } as never, imageUrl: null });
    expect(undoImport(db, id)).toMatchObject({ keptGear: 2 });
  });

  it('a brew-now mark whose brew goes waits again and re-links on the next import', () => {
    const db = fresh();
    const older = coffee(db, 'a', '2020-01-01T00:00:00.000Z');
    imp(db, file({ beans: [bean('a')] }));
    linkBeanConquerorBean(db, 'a', older);
    const second = imp(db, file({ beans: [bean('a')], brews: [brew('a', AT)] }));
    db.prepare(`INSERT INTO brew_now_marks (coffee_id, marked_at, marked_local, suggestion) VALUES (?, ?, '2026-03-04T23:00', '{}')`)
      .run(older, new Date().toISOString());
    expect(linkMarks(db)).toBe(1);
    undoImport(db, second);
    expect(q(db, `SELECT status, brew_id FROM brew_now_marks`)).toEqual([{ status: 'pending', brew_id: null }]);
    imp(db, file({ beans: [bean('a')], brews: [brew('a', AT)] }));
    expect(linkMarks(db)).toBe(1);
  });

  it('full mock import undoes', async () => {
    const { zipFiles } = mockEspressoExport({ size: 'full' });
    const db = fresh();
    const id = imp(db, parseBeanConquerorJson(await readBeanConquerorZip(await zipOf(zipFiles))));
    autoCreate(db, q(db, `SELECT id FROM beanconqueror_beans`).map((r) => r.id as string));
    const [beans, brews, coffees] = [count(db, 'beanconqueror_beans'), count(db, 'beanconqueror_brews'), count(db, 'coffees')];
    const gear = ['methods', 'grinders', 'waters'].reduce((n, t) => n + count(db, `beanconqueror_${t}`), 0);
    const start = performance.now();
    const out = undoImport(db, id);
    process.stdout.write(`full mock undoImport: ${Math.round(performance.now() - start)} ms (${beans} beans, ${brews} brews, ${coffees} coffees)\n`);
    expect(out).toEqual({ beans, brews, coffees, keptBags: 0, keptGear: 0, removedGear: gear });
    expect(counts(db)).toEqual(Object.fromEntries(TABLES.map((t) => [t, 0])));
    fkClean(db);
  }, 60_000);
});
