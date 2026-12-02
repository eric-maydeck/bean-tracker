import { describe, it, expect, beforeAll } from 'vitest';
import { POST } from './+server';
import { getDb } from '#lib/server/db.ts';
import { getGearDetails } from '#lib/server/gearDetails.ts';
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
});
