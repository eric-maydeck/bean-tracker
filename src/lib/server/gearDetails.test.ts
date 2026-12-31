import { describe, it, expect } from 'vitest';
import { createDb, getDb, withAccount } from '#lib/server/db.ts';
import { createAccount } from './accounts';
import { getSharedDb } from './sharedDb';
import { parseGearValues } from '#lib/gear.ts';
import { importBeanConquerorData } from './beanconqueror';
import { getGearDetails, loadDisowned, ownKey, saveGearDetails, setOwned, setToolKind } from './gearDetails';

const d = { kind: 'dripper' as const, name: 'V60', values: { brand: 'Hario', coneAngle: 60 }, imageUrl: 'https://x/v60.png' };

describe('gear details', () => {
  it('save → get round-trips values and image; created_at stays, updated_at moves', () => {
    const db = createDb(':memory:');
    saveGearDetails(db, d, new Date('2026-10-01T10:00:00Z'));
    saveGearDetails(db, { ...d, values: { brand: 'Hario' } }, new Date('2026-10-05T10:00:00Z'));
    expect(getGearDetails(db)).toEqual([{ own: 1, kind: 'dripper', name: 'V60', values: { brand: 'Hario' }, imageUrl: 'https://x/v60.png',
      imageCopy: null, imageFill: null, createdAt: '2026-10-01T10:00:00.000Z', updatedAt: '2026-10-05T10:00:00.000Z' }]);
  });
  it('image copy URL is /users/<name>/img for a named account, /img when it has no username', () => {
    const acct = createAccount(getSharedDb(), { username: 'owner1', role: 'user' });
    const copyIn = (id: number) => withAccount(id, () => {
      const adb = getDb();
      saveGearDetails(adb, d);
      adb.prepare(`INSERT INTO main.image_copies (url, kind, file) VALUES (?, 'gear', 'a.webp')`).run(d.imageUrl);
      return getGearDetails(adb)[0].imageCopy;
    });
    expect(copyIn(acct.id)).toBe('/users/owner1/img/gear/a.webp');
    expect(copyIn(acct.id + 50)).toBe('/img/gear/a.webp');
  });
  it('saving nothing deletes the row', () => {
    const db = createDb(':memory:');
    saveGearDetails(db, d);
    saveGearDetails(db, { ...d, values: {}, imageUrl: null });
    expect(getGearDetails(db)).toEqual([]);
  });
  it('image_copy and fill join by url', () => {
    const db = createDb(':memory:');
    saveGearDetails(db, d);
    db.prepare(`INSERT INTO main.image_copies (url, kind, file) VALUES (?, 'gear', 'a.webp')`).run(d.imageUrl);
    db.prepare(`INSERT INTO image_fills (url, fill) VALUES (?, '#112233')`).run(d.imageUrl);
    expect(getGearDetails(db)[0]).toMatchObject({ imageCopy: '/img/gear/a.webp', imageFill: '#112233' });
  });
  it('setToolKind moves a stored row with its image, replaces a row already there, and a rerun changes nothing', () => {
    const db = createDb(':memory:');
    const f = { kind: 'filter' as const, name: 'Switch base', values: { brand: 'Hario' }, imageUrl: 'https://x/base.png' };
    saveGearDetails(db, f);
    setToolKind(db, 'Switch base', 'accessory');
    expect(getGearDetails(db).map((r) => [r.kind, r.name, r.values, r.imageUrl])).toEqual([['accessory', 'Switch base', { brand: 'Hario' }, 'https://x/base.png']]);
    saveGearDetails(db, { ...f, values: { brand: 'Other' }, imageUrl: null });
    setToolKind(db, 'Switch base', 'accessory');
    expect(getGearDetails(db).map((r) => [r.kind, r.values])).toEqual([['accessory', { brand: 'Other' }]]);
    setToolKind(db, 'Switch base', 'accessory');
    expect(getGearDetails(db)).toHaveLength(1);
    expect(db.prepare(`SELECT kind FROM tool_kinds WHERE name = 'Switch base'`).get()).toEqual({ kind: 'accessory' });
  });
  it('setToolKind moves between espresso kinds with its image', () => {
    const db = createDb(':memory:');
    saveGearDetails(db, { kind: 'accessory', name: 'Gadget', values: { brand: 'X' }, imageUrl: 'https://x/g.png' });
    setToolKind(db, 'Gadget', 'basket');
    setToolKind(db, 'Gadget', 'puckscreen');
    setToolKind(db, 'Gadget', 'puckscreen');
    expect(getGearDetails(db).map((r) => [r.kind, r.values, r.imageUrl])).toEqual([['puckscreen', { brand: 'X' }, 'https://x/g.png']]);
    expect(db.prepare(`SELECT kind FROM tool_kinds WHERE name = 'Gadget'`).get()).toEqual({ kind: 'puckscreen' });
  });
  it('setToolKind replaces a row already at the target kind (the newest source wins) with espresso kinds', () => {
    const db = createDb(':memory:');
    saveGearDetails(db, { kind: 'tamper', name: 'Pull', values: { brand: 'Old' }, imageUrl: null });
    saveGearDetails(db, { kind: 'basket', name: 'Pull', values: { brand: 'New' }, imageUrl: null }, new Date('2030-01-01'));
    setToolKind(db, 'Pull', 'tamper');
    expect(getGearDetails(db).map((r) => [r.kind, r.values])).toEqual([['tamper', { brand: 'New' }]]);
  });
  it('a row moved from accessory Type Scale to tamper still saves (the stale select value is dropped)', () => {
    const db = createDb(':memory:');
    saveGearDetails(db, { kind: 'accessory', name: 'Gadget', values: { type: 'Scale' }, imageUrl: null });
    setToolKind(db, 'Gadget', 'tamper');
    const stored = getGearDetails(db)[0];
    const r = parseGearValues('tamper', stored.values);
    expect('values' in r && r.values).toEqual({});
  });
});

describe('gear ownership', () => {
  const rows = (db: ReturnType<typeof createDb>) => [...loadDisowned(db)];
  it('is owned by default; set and unset', () => {
    const db = createDb(':memory:');
    expect(rows(db)).toEqual([]);
    setOwned(db, 'dripper', 'V60', false);
    setOwned(db, 'dripper', 'V60', false);
    expect(rows(db)).toEqual(['dripper\0V60']);
    setOwned(db, 'dripper', 'V60', true);
    expect(rows(db)).toEqual([]);
  });
  it('survives a BQ re-import', () => {
    const db = createDb(':memory:');
    const run = () => importBeanConquerorData(db, { beans: [], beanOrigins: [], brews: [],
      methods: [], grinders: [{ id: 'g1', name: 'ZP6', notes: null, bcArchived: false, bcCreatedAt: null, hasAdjustableSpeed: false }] });
    run();
    setOwned(db, 'grinder', 'ZP6', false);
    run();
    expect(rows(db)).toEqual(['grinder\0ZP6']);
  });
  it('is one mark for every tool kind, so a kind worked out differently later keeps it; other kinds stay apart', () => {
    const db = createDb(':memory:');
    setOwned(db, 'filter', 'Switch base', false); // no gear card at all
    expect(loadDisowned(db).has(ownKey('accessory', 'Switch base'))).toBe(true);
    expect(loadDisowned(db).has(ownKey('dripper', 'Switch base'))).toBe(false);
    setToolKind(db, 'Switch base', 'accessory');
    expect(rows(db)).toEqual(['tool\0Switch base']);
    setOwned(db, 'accessory', 'Switch base', true);
    expect(rows(db)).toEqual([]);
  });
  it('stays in the account db when the gear card lives in another db', () => {
    const db = createDb(':memory:'), gearDb = createDb(':memory:');
    saveGearDetails(gearDb, { kind: 'filter', name: 'Switch base', values: { brand: 'Hario' }, imageUrl: null });
    setOwned(db, 'filter', 'Switch base', false);
    setToolKind(db, 'Switch base', 'accessory', new Date(), gearDb);
    expect(rows(db)).toEqual(['tool\0Switch base']);
    expect(rows(gearDb)).toEqual([]);
    expect(getGearDetails(gearDb).map((d) => d.kind)).toEqual(['accessory']);
  });
});
