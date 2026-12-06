import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { handle } from '../hooks.server';
import { accountDir, currentAccountId, getDb, setTestAccount, withAccount } from '#lib/server/db.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { createAccount, getAccount, hashToken } from '#lib/server/accounts.ts';
import { setVisibility } from '#lib/server/visibility.ts';
import { startSession } from '#lib/server/sessions.ts';
import { startViewAs, stopViewAs } from '#lib/server/viewAs.ts';
import { listAudit } from '#lib/server/audit.ts';
import { createCoffee } from '#lib/server/coffees.ts';
import { listRecipes, saveRecipe } from '#lib/server/recipes.ts';
import { _resetForTests } from '#lib/server/loginRateLimit.ts';
import { DEFAULT_RULES } from '#lib/pick/rules.ts';
import { recipeSlugs } from '#lib/recipeSlug.ts';

// #157 handler-level probes: the real route handlers, run through the real hook, with two accounts holding different data.
// (Per-route gating for every route is in isolation.test.ts.)

const ALL = ['coffees', 'stats', 'recaps', 'recipes', 'water', 'gear', 'pick'] as const;
const bbs = JSON.parse(readFileSync('src/lib/server/fixtures/bcflow/bbs.json', 'utf8'));
const coffee = (name: string) => ({ roaster: 'Iso', coffee_name: name, origin: 'Kenya', roast_level: 'Light', processing: 'Washed', amount_g: 250, cost: 18, roast_date: null, frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null, image_url: null });
const def = { v: 1, pours: [], pourCount: { min: 1, max: 1 }, ratio: { targets: [16], tol: 1 }, tempC: null, totalS: null, notes: null, drippers: [], anySpeed: false, equalSplit: false } as never;

const ids: Record<string, number> = {};
const keys: Record<string, string> = { ha: 'key-a', hb: 'key-b' };
const mk = (username: string, role: 'owner' | 'admin' | 'user', sections: readonly string[] | null) => {
  const a = createAccount(getSharedDb(), { username, role });
  ids[username] = a.id;
  if (sections) setVisibility(getSharedDb(), a.id, 'public', [...sections] as never);
  return a;
};
const jarFor = (username: string) => {
  const m = new Map<string, string>();
  const jar = { get: (k: string) => m.get(k), set: (k: string, v: string) => void m.set(k, v), delete: () => {} };
  getSharedDb().prepare(`UPDATE accounts SET totp_secret = 'x' WHERE id = ?`).run(ids[username]);
  startSession({ cookies: jar, request: new Request('http://localhost/'), getClientAddress: () => '1.1.1.1' } as never, ids[username], 'password', false);
  return jar;
};
const none = { get: () => undefined as string | undefined };

/** Through the hook into the real route module (the hook's account and locals, no mocks). */
async function call(path: string, o: { method?: string; jar?: { get: (k: string) => string | undefined }; body?: BodyInit; headers?: Record<string, string>; params?: Record<string, string> } = {}) {
  const url = new URL(path, 'http://localhost');
  const method = o.method ?? 'GET';
  const request = new Request(url, method === 'GET' ? { headers: o.headers } : { method, body: o.body ?? new FormData(), headers: { origin: 'http://localhost', ...o.headers } });
  const event = { request, url, cookies: o.jar ?? none, locals: {} as Record<string, unknown>, getClientAddress: () => '1.1.1.1', params: o.params ?? {} };
  const mod = (await routeFor(path)) as Record<string, (e: unknown) => Promise<Response>>;
  const res = await handle({ event, resolve: async (e: unknown) => { try { return await mod[method](e); } catch (err) { const s = err as { status?: number; location?: string }; if (s.status === undefined) throw err; return new Response(s.location ?? 'err', { status: s.status, headers: s.location ? { location: s.location } : {} }); } } } as never);
  return { res, locals: event.locals };
}
const routeFor = async (path: string) => {
  const p = new URL(path, 'http://localhost').pathname;
  if (p === '/api/shots/upload') return import('./api/shots/upload/+server.ts');
  if (/^\/users\/[^/]+\/api\/copy$/.test(p)) return import('./users/[username]/api/copy/+server.ts');
  if (/\/coffees\/[^/]+\/go$/.test(p)) return import('./users/[username]/coffees/[slug]/go/+server.ts');
  if (/\/recaps\/\d+\/card\//.test(p)) return import('./users/[username]/recaps/[year]/card/[slide].png/+server.ts');
  if (p === '/view-as/stop') return import('./view-as/stop/+server.ts');
  if (/\/shots\/[^/]+$/.test(p)) return import('./users/[username]/shots/[id]/+server.ts');
  const ok = async () => new Response('ok'); // a page: nothing to run, the hook's locals are what we look at
  return { GET: ok, POST: ok };
};
// the hook decodes params from the URL in real Kit; the tests that call handlers directly pass them
const paramsOf = (p: string) => {
  const [, , username, a, b, c, d] = p.split('?')[0].split('/');
  return { username, slug: a === 'coffees' ? b : '', id: a === 'shots' ? b : '', year: a === 'recaps' ? b : '', slide: d ?? c ?? '' };
};
const shoot = (path: string, o: Parameters<typeof call>[1] = {}) => call(path, { ...o, params: paramsOf(path) });

const snapshot = (name: string) => withAccount(ids[name], () => JSON.stringify(['coffees', 'recipes', 'user_kv', 'beanconqueror_brew_flows'].map((t) => getDb().prepare(`SELECT * FROM ${t} ORDER BY 1`).all())));
const count = (name: string, table: string) => withAccount(ids[name], () => (getDb().prepare(`SELECT COUNT(*) n FROM ${table}`).get() as { n: number }).n);

beforeAll(() => {
  mk('hs-owner', 'owner', ALL);
  const a = mk('ha', 'user', ALL);
  const b = mk('hb', 'user', ALL);
  mk('hpriv', 'user', []);
  mk('hadmin', 'admin', null);
  for (const [n, k] of Object.entries(keys)) getSharedDb().prepare(`UPDATE accounts SET upload_key_hash = ? WHERE username = ?`).run(hashToken(k), n);
  withAccount(a.id, () => createCoffee(getDb(), coffee('Only A')));
  withAccount(b.id, () => { createCoffee(getDb(), coffee('Only B')); saveRecipe(getDb(), { name: 'B recipe', tags: [], def }); });
  withAccount(ids.hpriv, () => createCoffee(getDb(), coffee('Hidden')));
  setTestAccount(null);
  _resetForTests();
});
afterAll(() => setTestAccount(1));

const basic = (user: string, key: string) => 'Basic ' + Buffer.from(`${user}:${key}`).toString('base64');
const upload = (user: string, key: string, uuid: string) => {
  const form = new FormData();
  form.set('file', new Blob([JSON.stringify({ application: 'BEANCONQUEROR', brew: { config: { uuid } }, brewFlow: bbs })]), 'visualizer.json');
  return call('/api/shots/upload', { method: 'POST', body: form, headers: { authorization: basic(user, key) } });
};

describe('Bean Conqueror upload', () => {
  const U1 = '0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0';
  it("lands only in the account named by a verified Basic username and key", async () => {
    const before = [snapshot('hb'), snapshot('hs-owner'), snapshot('hpriv')];
    expect((await upload('ha', keys.ha, U1)).res.status).toBe(200);
    expect(count('ha', 'beanconqueror_brew_flows')).toBe(1);
    expect([snapshot('hb'), snapshot('hs-owner'), snapshot('hpriv')]).toEqual(before);
  });
  it("refuses another account's key, either way round, and writes nothing", async () => {
    const before = [snapshot('ha'), snapshot('hb')];
    expect((await upload('ha', keys.hb, '1b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0')).res.status).toBe(401);
    expect((await upload('hb', keys.ha, '2b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0')).res.status).toBe(401);
    expect([snapshot('ha'), snapshot('hb')]).toEqual(before);
  });
  it('refuses an unknown name and a missing header', async () => {
    expect((await upload('nobody', keys.ha, '3b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0')).res.status).toBe(401);
    expect((await call('/api/shots/upload', { method: 'POST' })).res.status).toBe(401);
    expect([count('ha', 'beanconqueror_brew_flows'), count('hb', 'beanconqueror_brew_flows')]).toEqual([1, 0]);
  });
});

describe('image files', () => {
  const F = `${'c'.repeat(64)}.webp`;
  it("a file in B's folder is not served under A's URL, and traversal never leaves the account's images", async () => {
    const { GET } = await import('./users/[username]/img/[kind]/[file]/+server.ts');
    mkdirSync(join(accountDir(ids.hb), 'images', 'coffees'), { recursive: true });
    writeFileSync(join(accountDir(ids.hb), 'images', 'coffees', F), 'b-bytes');
    const status = async (id: number, kind: string, file: string) => {
      try { return (await withAccount(id, () => GET({ params: { kind, file } } as never))).status; } catch (e) { return (e as { status: number }).status; }
    };
    expect(await status(ids.hb, 'coffees', F)).toBe(200);
    expect(await status(ids.ha, 'coffees', F)).toBe(404);
    const rel = `../../../${ids.hb}/images/coffees`;
    for (const [kind, file] of [['coffees', `../../${ids.hb}/images/coffees/${F}`], ['coffees', `..%2F..%2F${ids.hb}%2Fimages%2Fcoffees%2F${F}`], [rel, F], ['coffees', `${F}\0`], ['coffees', `${F}/../${F}`], ['coffees', `%2e%2e/${F}`]])
      expect(await status(ids.ha, kind, file), `${kind}/${file}`).toBe(404);
  });
});

describe('/go, shots and recap cards', () => {
  it('refuse a hidden section, and answer from the URL account only', async () => {
    const hidden = await shoot('/users/hpriv/coffees/hidden/go?to=product');
    expect(hidden.res.status).toBe(403);
    expect((await shoot('/users/hpriv/recaps/2020/card/cover.png')).res.status).toBe(403);
    expect((await shoot('/users/hpriv/shots/0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0')).res.status).toBe(403);
    // B's coffee does not exist under A's URL, even for a signed-in B.
    const slugB = withAccount(ids.hb, () => (getDb().prepare(`SELECT slug FROM coffees`).get() as { slug: string }).slug);
    for (const jar of [none, jarFor('hb')]) expect((await shoot(`/users/ha/coffees/${slugB}/go?to=product`, { jar })).res.status).toBe(404);
    // A shot that is not in this account (the upload went to A) falls back to B's coffee list, never to A's coffee.
    const r = await shoot('/users/hb/shots/0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0');
    expect([r.res.status, r.res.headers.get('location')]).toEqual([303, '/users/hb/coffees']);
  });
  it('a recap card for a year with no brews in this account is a 404, whatever other accounts hold', async () => {
    expect((await shoot('/users/ha/recaps/2020/card/cover.png')).res.status).toBe(404);
  });
});

describe('copy to my account', () => {
  const copy = (as: string, body: unknown, jar: { get: (k: string) => string | undefined } = jarFor(as), at = as) => call(`/users/${at}/api/copy`, { method: 'POST', jar, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
  const slugOf = (name: string) => withAccount(ids[name], () => (getDb().prepare(`SELECT slug FROM coffees`).get() as { slug: string }).slug);

  it('a signed-in user copies into their own account and leaves the source and everyone else untouched', async () => {
    const before = [snapshot('hb'), snapshot('hs-owner'), snapshot('hpriv')];
    const ok = await copy('ha', { kind: 'coffee', from: 'hb', slug: slugOf('hb') });
    expect(ok.res.status).toBe(200);
    expect(count('ha', 'coffees')).toBe(2);
    const rs = withAccount(ids.hb, () => listRecipes(getDb()));
    const slug = withAccount(ids.hb, () => recipeSlugs(rs).get(rs[0].id)!);
    expect((await copy('ha', { kind: 'recipe', from: 'hb', slug })).res.status).toBe(200);
    expect((await copy('ha', { kind: 'pick', rules: { ...DEFAULT_RULES, excluded: [1] }, name: 'Iso pick' })).res.status).toBe(200);
    expect(withAccount(ids.ha, () => listRecipes(getDb()).map((r) => r.name))).toContain('B recipe');
    expect([snapshot('hb'), snapshot('hs-owner'), snapshot('hpriv')]).toEqual(before);
  });

  it("refuses a hidden source, and a write aimed at someone else's URL", async () => {
    expect((await copy('ha', { kind: 'coffee', from: 'hpriv', slug: slugOf('hpriv') })).res.status).toBe(404);
    const before = [snapshot('hb'), snapshot('ha')];
    expect((await copy('ha', { kind: 'coffee', from: 'hb', slug: slugOf('hb'), force: true }, jarFor('ha'), 'hb')).res.status).toBe(403);
    expect((await copy('ha', { kind: 'pick', rules: DEFAULT_RULES, name: 'X' }, none, 'ha')).res.status).toBe(403);
    expect([snapshot('hb'), snapshot('ha')]).toEqual(before);
  });

  it('an admin copying into their own account writes there, not into the source', async () => {
    const before = snapshot('hpriv');
    const r = await copy('hadmin', { kind: 'coffee', from: 'hpriv', slug: slugOf('hpriv') });
    expect(r.res.status).toBe(200); // admins may see a hidden section, so may copy from it
    expect([count('hadmin', 'coffees'), snapshot('hpriv')]).toEqual([1, before]);
  });

  it('while viewing as someone, copy is refused and nothing is written to the viewed account, the admin or the source', async () => {
    const s = getSharedDb();
    const admin = getAccount(s, ids.hadmin)!;
    const jar = jarFor('hadmin');
    const sid = (s.prepare(`SELECT id FROM sessions WHERE account_id = ? ORDER BY id DESC`).get(ids.hadmin) as { id: number }).id;
    s.prepare(`UPDATE accounts SET help_until = ? WHERE id = ?`).run(Date.now() + 60_000, ids.hb);
    expect(startViewAs(s, admin, getAccount(s, ids.hb)!, sid)).toBe('ok');
    const before = [snapshot('hb'), snapshot('hadmin'), snapshot('ha'), snapshot('hpriv')];
    const r = await copy('hadmin', { kind: 'coffee', from: 'ha', slug: slugOf('ha') }, jar, 'hb');
    expect([r.res.status, await r.res.text()]).toEqual([403, 'Not available while viewing as someone']);
    expect([snapshot('hb'), snapshot('hadmin'), snapshot('ha'), snapshot('hpriv')]).toEqual(before);
  });
});

// Impersonation, end to end through the hook. The unit pieces (consent window, start/stop rows, canManage, the off-limits table) are in
// viewAs.test.ts, viewAsLimits.test.ts, adminRules.test.ts and hooks.server.test.ts; this walks the whole flow once.
describe('viewing as someone', () => {
  const s = () => getSharedDb();
  const audit = () => listAudit(s(), {}).filter((e) => e.actorName === 'hadmin').map((e) => e.action);
  const begin = (target: string) => {
    const jar = jarFor('hadmin');
    const row = s().prepare(`SELECT id, token_hash FROM sessions WHERE account_id = ? ORDER BY id DESC`).get(ids.hadmin) as { id: number; token_hash: string };
    s().prepare(`UPDATE accounts SET help_until = ? WHERE id = ?`).run(Date.now() + 60_000, ids[target]);
    expect(startViewAs(s(), getAccount(s(), ids.hadmin)!, getAccount(s(), ids[target])!, row.id)).toBe('ok');
    return { jar, row };
  };

  it("the bar's data is the target and the admin; a write runs as the target's account, never the admin's; closed pages are refused", async () => {
    const { jar } = begin('hb');
    const seen: number[] = [];
    const url = new URL('http://localhost/users/hb/coffees?/save');
    const locals = {} as Record<string, unknown>;
    const res = await handle({ event: { request: new Request(url, { method: 'POST', body: new FormData(), headers: { origin: 'http://localhost' } }), url, cookies: jar, locals, getClientAddress: () => '1.1.1.1' }, resolve: async () => (seen.push(currentAccountId()), new Response('ok')) } as never);
    expect(res.status).toBe(200);
    expect(seen).toEqual([ids.hb]);
    expect(locals).toMatchObject({ account: { username: 'hb' }, actingAdmin: { username: 'hadmin' }, canEdit: true });
    for (const p of ['/users/hb/account/security?/setPassword', '/users/hb/account/privacy?/visibility', '/users/hb/account/data?/delete', '/users/hb/account/bean-conqueror?/newUploadKey', '/users/hb/account/profile?/rename', '/users/hb/api/alerts/dismiss', '/users/hb/api/copy', '/admin/users/hb?/role']) {
      const r = await call(p, { method: 'POST', jar });
      expect([p, r.res.status, await r.res.text()]).toEqual([p, 403, 'Not available while viewing as someone']);
    }
  });

  it('stopping logs the stop, ends the view, and the next request is the admin again', async () => {
    const { jar } = begin('ha');
    const stop = await call('/view-as/stop', { method: 'POST', jar });
    expect([stop.res.status, stop.res.headers.get('location')]).toEqual([303, '/admin/users/ha']);
    expect(audit().slice(0, 2)).toEqual(['view_as_stop', 'view_as_start']);
    expect((await call('/help', { jar })).locals).toMatchObject({ account: { username: 'hadmin' }, actingAdmin: null });
  });

  it('help ending mid-view ends it: the next request is the admin, and one stop row is logged', async () => {
    const { jar } = begin('hb');
    s().prepare(`UPDATE accounts SET help_until = ? WHERE id = ?`).run(Date.now() - 1, ids.hb);
    const before = audit().filter((a) => a === 'view_as_stop').length;
    expect((await call('/help', { jar })).locals).toMatchObject({ account: { username: 'hadmin' }, actingAdmin: null });
    expect(audit().filter((a) => a === 'view_as_stop').length).toBe(before + 1);
  });

  it('start and stop each give the session a new token; the old one stops working', async () => {
    const { actions } = await import('./admin/users/[username]/+page.server.ts');
    const jar = jarFor('hadmin');
    const old = jar.get('bt_session')!;
    const sid = (s().prepare(`SELECT id FROM sessions WHERE account_id = ? ORDER BY id DESC`).get(ids.hadmin) as { id: number }).id;
    s().prepare(`UPDATE accounts SET help_until = ? WHERE id = ?`).run(Date.now() + 60_000, ids.hb);
    const admin = getAccount(s(), ids.hadmin)!;
    await (actions.viewAs as (e: unknown) => Promise<unknown>)({
      locals: { sessionId: sid, account: { id: admin.id, username: 'hadmin', displayName: null, role: 'admin' } }, params: { username: 'hb' }, cookies: jar
    }).catch(() => {}); // redirects
    const started = jar.get('bt_session')!;
    expect(started).not.toBe(old);
    expect((await call('/help', { jar: { get: () => old } })).locals).toMatchObject({ account: null });
    expect((await call('/help', { jar })).locals).toMatchObject({ account: { username: 'hb' }, actingAdmin: { username: 'hadmin' } });
    await call('/view-as/stop', { method: 'POST', jar });
    expect(jar.get('bt_session')).not.toBe(started);
    expect((await call('/help', { jar: { get: () => started } })).locals).toMatchObject({ account: null });
    expect((await call('/help', { jar })).locals).toMatchObject({ account: { username: 'hadmin' }, actingAdmin: null });
  });

  it('a write made while viewing as someone is audited (admin as actor, viewed account); reads and refused writes are not', async () => {
    const { jar } = begin('hb');
    const writes = () => listAudit(s(), {}).filter((e) => e.action === 'view_as_write');
    const before = writes().length;
    await call('/users/hb/coffees', { jar });
    await call('/users/hb/account/security?/setPassword', { method: 'POST', jar }); // refused: off-limits
    expect(writes()).toHaveLength(before);
    await call('/users/hb/coffees?/save', { method: 'POST', jar });
    expect(writes()).toHaveLength(before + 1);
    expect(writes()[0]).toMatchObject({ actorName: 'hadmin', accountName: 'hb', detail: { path: '/users/hb/coffees', action: 'save' } });
    // an enhanced action that fails answers 200 with { type: 'failure' }: not a write
    const url = new URL('http://localhost/users/hb/coffees?/save');
    const request = new Request(url, { method: 'POST', body: new FormData(), headers: { origin: 'http://localhost', 'x-sveltekit-action': 'true' } });
    await handle({ event: { request, url, cookies: jar, locals: {}, getClientAddress: () => '1.1.1.1' }, resolve: async () => Response.json({ type: 'failure', status: 400 }) } as never);
    expect(writes()).toHaveLength(before + 1);
  });
});
