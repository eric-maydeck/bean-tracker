import { describe, it, expect, beforeAll } from 'vitest';
import { POST } from './+server';
import { getDb, withAccount } from '#lib/server/db.ts';
import { loadFacts } from '#lib/server/insights/facts.ts';
import { loadBrewTypeOverrides } from '#lib/server/brewGear.ts';
import { getGearDetails, loadDisowned } from '#lib/server/gearDetails.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';

// Account 1 (the test account) is a non-owner here, so its gear edits land in its own db.
beforeAll(() => {
  getSharedDb().prepare(`INSERT OR IGNORE INTO accounts (id, username, role, created_at) VALUES (99, 'owner', 'owner', 0)`).run();
});


// Admin-only save of a piece of gear's details; refused before the body is read.
const call = (body: unknown, canEdit = true) =>
  POST({
    request: new Request('http://localhost/api/gear', {
      method: 'POST',
      body: body === undefined ? undefined : JSON.stringify(body)
    }),
    locals: { canEdit }
  } as Parameters<typeof POST>[0]);

describe('POST /api/gear', () => {
  it('400s an unknown toolKind', async () => {
    const res = await call({ kind: 'basket', name: 'B1', values: {}, image_url: '', toolKind: 'grinder' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Unknown tool kind' });
  });

  it('rejects an unauthenticated request with a 401 before touching the request body', async () => {
    await expect(call(undefined, false)).rejects.toMatchObject({ status: 401 });
  });

  it('400s a bad kind, a blank name, bad values and a non-web image address', async () => {
    const ok = { kind: 'grinder', name: 'Niche Zero', values: {}, image_url: '' };
    for (const [body, error] of [
      [undefined, 'Unknown kind'],
      [{ ...ok, kind: 'toaster' }, 'Unknown kind'],
      [{ ...ok, name: '  ' }, 'Name is required'],
      [{ ...ok, name: 'x'.repeat(201) }, 'Name is too long (200 characters at most)'],
      [{ ...ok, values: [] }, 'Details must be an object'],
      [{ ...ok, image_url: 'javascript:x' }, "That image isn't a web address"]
    ] as const) {
      const res = await call(body);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error });
    }
  });

  it('400s an unknown toolKind; a valid one moves the card to that kind', async () => {
    const ok = { kind: 'filter', name: 'Switch base', values: { brand: 'Hario' }, image_url: '' };
    const bad = await call({ ...ok, toolKind: 'bogus' });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: 'Unknown tool kind' });
    expect((await call({ ...ok, toolKind: 'accessory' })).status).toBe(200);
    expect(getGearDetails(getDb()).map((d) => [d.kind, d.name])).toEqual([['accessory', 'Switch base']]);
  });

  it('owned: absent leaves it, false and true set it (following a Kind switch), a non-boolean is a 400', async () => {
    const ok = { kind: 'filter', name: 'Own test', values: {}, image_url: '' };
    const mine = () => [...loadDisowned(getDb())];
    const bad = await call({ ...ok, owned: 'no' });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: 'Owned must be true or false' });
    expect((await call({ ...ok, owned: false })).status).toBe(200);
    expect(mine()).toEqual(['filter\0Own test']);
    await call(ok);
    expect(mine()).toEqual(['filter\0Own test']);
    await call({ ...ok, owned: false, toolKind: 'accessory' });
    expect(mine()).toEqual(['accessory\0Own test']);
    await call({ ...ok, kind: 'accessory', owned: true });
    expect(mine()).toEqual([]);
  });

  it('a changed Brew type on a dripper clears its readings; an unchanged one keeps them', async () => {
    const db = getDb();
    db.prepare(`INSERT INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES ('m1', 'Kalita', 'POUR_OVER', 'x')`).run();
    db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bc_uuid, preparation_id, imported_at) VALUES ('2026-01-01T00:00:00Z', 'u1', 'm1', 'x')`).run();
    db.prepare(`INSERT INTO brew_pour_readings (bc_uuid, detector_version, flow_uploaded_at, pattern, pour_count, bloom_count, swirl_count, low_confidence, immersion, reading, read_at) VALUES ('u1', 1, 'x', '', 0, 0, 0, 0, 0, '{}', 'x')`).run();
    const n = () => (db.prepare(`SELECT COUNT(*) n FROM brew_pour_readings`).get() as { n: number }).n;
    const save = (brewType: string) => call({ kind: 'dripper', name: 'Kalita', values: { brewType }, image_url: '' });
    await save('Pour-over'); // set from nothing: a change
    expect(n()).toBe(0);
    db.prepare(`INSERT INTO brew_pour_readings (bc_uuid, detector_version, flow_uploaded_at, pattern, pour_count, bloom_count, swirl_count, low_confidence, immersion, reading, read_at) VALUES ('u1', 1, 'x', '', 0, 0, 0, 0, 0, '{}', 'x')`).run();
    await save('Pour-over');
    expect(n()).toBe(1);
  });

  it('a dripper whose only setting is Brew type shows it on the card, and a later save from that card keeps it', async () => {
    const card = () => getGearDetails(getDb()).find((d) => d.kind === 'dripper' && d.name === 'Solo Brewer')?.values;
    await call({ kind: 'dripper', name: 'Solo Brewer', values: { brewType: 'Soup' }, image_url: '' });
    expect(card()).toEqual({ brewType: 'Soup' });
    await call({ kind: 'dripper', name: 'Solo Brewer', values: { ...card(), material: 'steel' }, image_url: '' });
    expect(card()).toEqual({ material: 'steel', brewType: 'Soup' });
    expect(loadBrewTypeOverrides(getDb()).get('Solo Brewer')).toBe('soup');
  });

  it('Brew type is per account: the owner setting Soup leaves another account on the same brewer at espresso; blank removes it', async () => {
    const seed = () => {
      const db = getDb();
      db.prepare(`INSERT INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES ('mo', 'OXO Rapid Brewer', 'ESPRESSO', 'x')`).run();
      db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bc_uuid, preparation_id, imported_at) VALUES ('2026-02-01T00:00:00Z', 'uo', 'mo', 'x')`).run();
    };
    const types = () => loadFacts(getDb()).brews.slice(-1).map((b) => b.brewerType);
    seed();
    const save = (brewType: string) => call({ kind: 'dripper', name: 'OXO Rapid Brewer', values: { brewType, material: 'plastic' }, image_url: '' });
    await withAccount(99, async () => {
      seed();
      await save('Soup');
      expect(types()).toEqual(['soup']);
    });
    expect(types()).toEqual(['espresso']); // account 1 keeps BQ's style
    const shared = getSharedDb().prepare(`SELECT fields FROM gear_details WHERE kind = 'dripper' AND name = 'OXO Rapid Brewer'`).get() as { fields: string };
    expect(JSON.parse(shared.fields)).toEqual({ material: 'plastic' });
    expect(getGearDetails(getDb()).find((d) => d.name === 'OXO Rapid Brewer')?.values).toEqual({ material: 'plastic' });
    await withAccount(99, async () => {
      expect(getGearDetails(getDb()).find((d) => d.name === 'OXO Rapid Brewer')?.values).toEqual({ material: 'plastic', brewType: 'Soup' });
      await save('');
      expect(loadBrewTypeOverrides(getDb()).size).toBe(0);
    });
  });
});
