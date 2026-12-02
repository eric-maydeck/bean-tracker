import { describe, it, expect, vi } from 'vitest';
import { createDb } from '#lib/server/db.ts';

const h = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('#lib/server/db.ts', async (orig) => ({ ...(await orig<object>()), getDb: () => h.db, isOwner: (id: number) => id === 1 }));
const { GET } = await import('./+server');

const db = createDb(':memory:');
h.db = db;
db.prepare(
  `INSERT INTO coffees (roaster, coffee_name, slug, product_url, created_at, updated_at)
   VALUES ('Sey', 'X', 'sey-x', 'https://sey.example/products/x', 'x', 'x'),
          ('Odd', 'Y', 'odd-y', 'https://evil.example/phish', 'x', 'x')`
).run();
// The owner lists Sey's website (shared.db), so its host goes straight out for every account.
db.prepare(`INSERT INTO shared.roaster_websites (roaster, url) VALUES ('Sey', 'https://www.sey.example')`).run();

const OWNER = { target: { id: 1 } };
const OTHER = { target: { id: 2 } };
const call = async (slug: string, to: string, locals: object = OWNER) => {
  try {
    await GET({ params: { username: 'u', slug }, url: new URL(`http://localhost/users/u/coffees/${slug}/go?to=${to}`), locals } as unknown as Parameters<typeof GET>[0]);
  } catch (e) {
    return e as { status: number; location?: string };
  }
  throw new Error('no redirect');
};

describe('GET /coffees/[slug]/go', () => {
  it("redirects the owner's links straight out (kit 3 needs external: true)", async () => {
    expect(await call('sey-x', 'product')).toMatchObject({ status: 302, location: 'https://sey.example/products/x' });
    expect(await call('odd-y', 'product')).toMatchObject({ status: 302, location: 'https://evil.example/phish' });
  });
  it("redirects another account's link straight out when the owner lists its host", async () => {
    expect(await call('sey-x', 'product', OTHER)).toMatchObject({ status: 302, location: 'https://sey.example/products/x' });
  });
  it("sends another account's link to any other host to the coffee page's leaving dialog (#242)", async () => {
    expect(await call('odd-y', 'product', OTHER)).toMatchObject({ status: 303, location: '/users/u/coffees/odd-y?leave=product' });
    expect(await call('odd-y', 'product', {})).toMatchObject({ status: 303, location: '/users/u/coffees/odd-y?leave=product' });
  });
  it('404s an unknown coffee, a missing link and an unknown target', async () => {
    expect(await call('nope', 'product')).toMatchObject({ status: 404 });
    expect(await call('sey-x', 'credit')).toMatchObject({ status: 404 });
    expect(await call('sey-x', 'other')).toMatchObject({ status: 404 });
  });
});
