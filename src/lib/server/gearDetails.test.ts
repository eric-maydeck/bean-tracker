import { describe, it, expect } from 'vitest';
import { createDb, getDb, withAccount } from '#lib/server/db.ts';
import { createAccount } from './accounts';
import { getSharedDb } from './sharedDb';
import { parseGearValues } from '#lib/gear.ts';
import { getGearDetails, saveGearDetails, setToolKind } from './gearDetails';

const d = { kind: 'dripper' as const, name: 'V60', values: { brand: 'Hario', coneAngle: 60 }, imageUrl: 'https://x/v60.png' };

describe('gear details', () => {
  it('save → get round-trips values and image; created_at stays, updated_at moves', () => {
    const db = createDb(':memory:');
    saveGearDetails(db, d, new Date('2026-10-01T10:00:00Z'));
    saveGearDetails(db, { ...d, values: { brand: 'Hario' } }, new Date('2026-10-05T10:00:00Z'));
    expect(getGearDetails(db)).toEqual([{ kind: 'dripper', name: 'V60', values: { brand: 'Hario' }, imageUrl: 'https://x/v60.png',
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
