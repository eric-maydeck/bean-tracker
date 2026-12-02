import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { sharedTablesSchema } from './schema.ts';
import { getDb, withAccount, curationDb, accountDir, setTestAccount, ownerId, isOwner, createDb } from './db.ts';
import { getSharedDb } from './sharedDb.ts';
import { getImageFill } from './imageFills.ts';
import { getRoasterImage, setRoasterImage } from './roasterImages.ts';
import { getGearDetails, saveGearDetails } from './gearDetails.ts';
import { getRoasterWebsite, setRoasterWebsite, backfillRoasterWebsites } from './roasterWebsites.ts';
import { POST } from '../../routes/s/+server.ts';
import { load } from '../../routes/s/[code]/+page.server.ts';

const OWNER = 9;
beforeAll(() => {
  getSharedDb().prepare(`INSERT INTO accounts (id, username, role, created_at) VALUES (?, 'owner', 'owner', 0)`).run(OWNER);
});
afterEach(() => setTestAccount(1));

const count = (table: string) => (getDb().prepare(`SELECT COUNT(*) n FROM main.${table}`).get() as { n: number }).n;
const gear = { kind: 'grinder' as const, name: 'G1', values: { brand: 'A' }, imageUrl: null };

describe('account connections', () => {
  it('getDb() throws with no account', () => {
    setTestAccount(null);
    expect(() => getDb()).toThrow('No account set');
  });

  it('accountDir rejects bad ids', () => {
    for (const id of [0, -1, 1.5, NaN, Number.MAX_SAFE_INTEGER + 1]) expect(() => accountDir(id)).toThrow('Bad account id');
    expect(accountDir(7).endsWith('/users/7')).toBe(true);
  });

  it('rows stay in their account', () => {
    withAccount(1, () =>
      getDb().prepare(`INSERT INTO coffees (roaster, coffee_name, created_at, updated_at) VALUES ('R', 'C', 'x', 'x')`).run());
    expect(withAccount(2, () => (getDb().prepare('SELECT COUNT(*) n FROM coffees').get() as { n: number }).n)).toBe(0);
    expect(withAccount(1, () => (getDb().prepare('SELECT COUNT(*) n FROM coffees').get() as { n: number }).n)).toBe(1);
  });

  it('shared is read-only from an account connection', () => {
    expect(() => withAccount(1, () => getDb().exec(`INSERT INTO shared.image_fills (url, fill) VALUES ('x','y')`))).toThrow();
  });

  it('shared-only tables read through the account connection', () => {
    getSharedDb().prepare(`INSERT INTO image_fills (url, fill) VALUES ('https://u/x.png', '#abc')`).run();
    expect(withAccount(1, () => getImageFill(getDb(), 'https://u/x.png'))).toBe('#abc');
  });

  it('account file has no shared-only tables', () => {
    const names = (getDb().prepare(`SELECT name FROM main.sqlite_master WHERE type = 'table'`).all() as { name: string }[]).map((r) => r.name);
    for (const t of ['image_fills', 'roast_levels', 'roaster_recipes', 'search_usage', 'short_links']) expect(names).not.toContain(t);
    for (const t of ['roaster_images', 'gear_details', 'roaster_websites', 'image_copies']) expect(names).toContain(t);
  });

  it('knows the owner', () => {
    expect(ownerId()).toBe(OWNER);
    expect(isOwner(OWNER)).toBe(true);
    expect(isOwner(2)).toBe(false);
  });
});

describe('override tables', () => {
  it('own override wins; a non-owner never touches the shared default', () => {
    getSharedDb().prepare(`INSERT INTO roaster_images (roaster, image_url) VALUES ('Acme', 'a.jpg')`).run();
    withAccount(2, () => setRoasterImage(curationDb(), 'Acme', 'b.jpg'));
    expect(withAccount(2, () => getRoasterImage(getDb(), 'Acme'))).toBe('b.jpg');
    expect(withAccount(3, () => getRoasterImage(getDb(), 'Acme'))).toBe('a.jpg');
    expect((getSharedDb().prepare(`SELECT image_url FROM roaster_images WHERE roaster = 'Acme'`).get() as { image_url: string }).image_url).toBe('a.jpg');
  });

  it('the owner writes the shared default', () => {
    withAccount(OWNER, () => setRoasterImage(curationDb(), 'Beta', 'o.jpg'));
    expect((getSharedDb().prepare(`SELECT image_url FROM roaster_images WHERE roaster = 'Beta'`).get() as { image_url: string }).image_url).toBe('o.jpg');
    expect(withAccount(OWNER, count.bind(null, 'roaster_images'))).toBe(0);
    expect(withAccount(3, () => getRoasterImage(getDb(), 'Beta'))).toBe('o.jpg');
  });

  it('gear details: own override, owner shared', () => {
    withAccount(OWNER, () => saveGearDetails(curationDb(), gear));
    withAccount(2, () => saveGearDetails(curationDb(), { ...gear, values: { brand: 'B' } }));
    expect(withAccount(2, () => getGearDetails(getDb()).map((g) => g.values.brand))).toEqual(['B']);
    expect(withAccount(3, () => getGearDetails(getDb()).map((g) => g.values.brand))).toEqual(['A']);
    expect(withAccount(OWNER, count.bind(null, 'gear_details'))).toBe(0);
    expect((getSharedDb().prepare(`SELECT fields FROM gear_details`).all() as { fields: string }[]).map((g) => JSON.parse(g.fields).brand)).toEqual(['A']);
  });

  it('roaster website: own override, owner shared', () => {
    withAccount(OWNER, () => setRoasterWebsite(curationDb(), 'Acme', 'https://acme.example'));
    withAccount(2, () => setRoasterWebsite(curationDb(), 'Acme', 'https://mine.example'));
    expect(withAccount(2, () => getRoasterWebsite(getDb(), 'Acme'))).toBe('https://mine.example');
    expect(withAccount(3, () => getRoasterWebsite(getDb(), 'Acme'))).toBe('https://acme.example');
    expect(withAccount(OWNER, count.bind(null, 'roaster_websites'))).toBe(0);
    expect(getRoasterWebsite(getSharedDb(), 'Acme')).toBe('https://acme.example');
  });
});

describe('boot backfill of roaster websites', () => {
  const addCoffee = () =>
    getDb().prepare(`INSERT INTO coffees (roaster, coffee_name, product_url, created_at, updated_at) VALUES ('Backfilled', 'C', 'https://bf.example/p/1', 'x', 'x')`).run();

  it("the owner's results go to shared.db, never the owner's own file", () => {
    withAccount(OWNER, () => {
      addCoffee();
      expect(backfillRoasterWebsites(getDb(), curationDb())).toBe(1);
      expect(backfillRoasterWebsites(getDb(), curationDb())).toBe(0); // the shared row is seen as existing
    });
    expect(getRoasterWebsite(getSharedDb(), 'Backfilled')).toBe('https://bf.example');
    expect(withAccount(OWNER, count.bind(null, 'roaster_websites'))).toBe(0);
  });

  it("a non-owner's results stay in its own file", () => {
    getSharedDb().prepare(`DELETE FROM roaster_websites WHERE roaster = 'Backfilled'`).run();
    withAccount(4, () => {
      addCoffee();
      expect(backfillRoasterWebsites(getDb(), curationDb())).toBe(1);
    });
    expect(withAccount(4, count.bind(null, 'roaster_websites'))).toBe(1);
    expect(getRoasterWebsite(getSharedDb(), 'Backfilled')).toBeNull();
  });
});

describe('data dir with a quote in its path', () => {
  it('still attaches shared', () => {
    const dir = mkdtempSync(join(tmpdir(), "it's-"));
    try {
      const shared = new DatabaseSync(join(dir, 'shared.db'));
      shared.exec(sharedTablesSchema);
      shared.close();
      const db = createDb(join(dir, 'a.db'), join(dir, 'shared.db'));
      expect(db.prepare('SELECT COUNT(*) n FROM roast_levels').get()).toMatchObject({ n: 11 });
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('short links', () => {
  it('round-trips with its row only in shared.db', async () => {
    const res = await POST({ request: new Request('http://x/s', { method: 'POST', body: JSON.stringify({ url: '/users/tester/stats?tab=gear' }) }), locals: { canEdit: true }, getClientAddress: () => '1.1.1.1' } as never);
    const { code } = await res.json();
    expect(getSharedDb().prepare('SELECT COUNT(*) n FROM short_links').get()).toMatchObject({ n: 1 });
    expect(() => getDb().prepare('SELECT 1 FROM main.short_links').get()).toThrow();
    let location = '';
    try { await load({ params: { code } } as never); } catch (e) { location = (e as { location: string }).location; }
    expect(location).toBe('/users/tester/stats?tab=gear');
  });
});
