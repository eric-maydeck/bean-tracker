import { describe, it, expect, vi, beforeAll } from 'vitest';
import { getDb, withAccount } from '#lib/server/db.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { createAccount } from '#lib/server/accounts.ts';
import { setVisibility } from '#lib/server/visibility.ts';
import { createCoffee } from '#lib/server/coffees.ts';
import { getUserKv } from '#lib/server/userKv.ts';
import { DEFAULT_RULES } from '#lib/pick/rules.ts';

const { POST } = await import('./+server');

let S: { id: number }, V: { id: number };
beforeAll(() => {
  const s = getSharedDb();
  S = { id: createAccount(s, { username: 'cp-src', role: 'user' }).id };
  V = { id: createAccount(s, { username: 'cp-viewer', role: 'user' }).id };
  setVisibility(s, S.id, 'public', ['coffees', 'recipes']);
  withAccount(S.id, () =>
    createCoffee(getDb(), { roaster: 'Sey', coffee_name: 'Gich', origin: 'Kenya', roast_level: 'Light', processing: 'Washed', amount_g: 250, cost: 18, roast_date: null, frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null, image_url: null }));
});

const slug = () => withAccount(S.id, () => (getDb().prepare('SELECT slug FROM coffees').get() as { slug: string }).slug);
const post = (body: unknown, raw?: string) =>
  withAccount(V.id, () =>
    POST({
      request: new Request('http://localhost/users/cp-viewer/api/copy', { method: 'POST', body: raw ?? JSON.stringify(body) }),
      locals: { canEdit: true, account: { id: V.id, role: 'user', username: 'cp-viewer' } }
    } as unknown as Parameters<typeof POST>[0]));
const pickKv = () => withAccount(V.id, () => getUserKv(getDb(), 'admin', 'pick.profiles'));

describe('POST /api/copy', () => {
  it('copies a coffee (200 href), then 409s a repeat, then force copies', async () => {
    const ok = await post({ kind: 'coffee', from: 'cp-src', slug: slug() });
    expect(ok.status).toBe(200);
    expect((await ok.json()).href).toMatch(/^\/users\/cp-viewer\/coffees\//);
    const again = await post({ kind: 'coffee', from: 'cp-src', slug: slug() });
    expect(again.status).toBe(409);
    expect((await again.json()).conflict.kind).toBe('coffee');
    expect((await post({ kind: 'coffee', from: 'cp-src', slug: slug(), force: true })).status).toBe(200);
  });

  it('404s a missing source or coffee with one shape', async () => {
    for (const body of [{ kind: 'coffee', from: 'nobody-here', slug: 'x' }, { kind: 'coffee', from: 'cp-src', slug: 'nope' }, { kind: 'recipe', from: 'cp-src', slug: 'nope' }]) {
      const r = await post(body);
      expect(r.status).toBe(404);
      expect(await r.json()).toEqual({ error: 'Not found' });
    }
  });

  it('404s a private source', async () => {
    setVisibility(getSharedDb(), S.id, 'private', ['coffees']);
    const r = await post({ kind: 'coffee', from: 'cp-src', slug: slug() });
    expect(r.status).toBe(404);
    expect(await r.json()).toEqual({ error: 'Not found' });
    setVisibility(getSharedDb(), S.id, 'public', ['coffees', 'recipes']);
  });

  it('saves pick rules as a profile, 409s a clash', async () => {
    const body = { kind: 'pick', rules: { ...DEFAULT_RULES, excluded: [1] }, name: 'Mine (x)' };
    const ok = await post(body);
    expect(ok.status).toBe(200);
    expect((await ok.json()).href).toBe('/users/cp-viewer/pick?select=Mine%20(x)');
    const clash = await post(body);
    expect(clash.status).toBe(409);
    expect((await clash.json()).conflict).toEqual({ kind: 'pick', name: 'Mine (x)' });
    expect((await post({ ...body, replace: true })).status).toBe(200);
  });

  it('saves brewer rules when pick=brewer and links to the brewer side', async () => {
    const coffee = JSON.stringify(pickKv());
    const ok = await post({ kind: 'pick', pick: 'brewer', rules: { ...DEFAULT_RULES }, name: 'Lever' });
    expect((await ok.json()).href).toBe('/users/cp-viewer/pick?pick=brewer&select=Lever');
    expect(withAccount(V.id, () => getUserKv(getDb(), 'admin', 'pick.brewer.profiles'))).toHaveProperty('Lever');
    expect(JSON.stringify(pickKv())).toBe(coffee);
  });

  it('400s an unknown kind and bad pick bodies, 413s an oversize body, saving nothing', async () => {
    const before = JSON.stringify(pickKv());
    expect((await post({ kind: 'nope' })).status).toBe(400);
    expect((await post({ kind: 'pick', rules: 'x', name: 'A' })).status).toBe(400);
    expect((await post(null, 'not json')).status).toBe(400);
    expect((await post({ kind: 'pick', rules: DEFAULT_RULES, name: 'x'.repeat(65 * 1024) })).status).toBe(413);
    expect(JSON.stringify(pickKv())).toBe(before);
  });
});
