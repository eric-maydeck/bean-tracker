import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { handle } from '../hooks.server';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { setVisibility } from '#lib/server/visibility.ts';
import { createAccount } from '#lib/server/accounts.ts';
import { startSession } from '#lib/server/sessions.ts';
import { currentAccountId, setTestAccount } from '#lib/server/db.ts';
import { SECTION_OF } from '#lib/paths.ts';

// #157: every route under /users/[username] is probed through the real hook as someone who is not its owner.
// A new route is covered by listing the disk. Writes must never reach resolve; reads of a section the viewer may not see
// (and every owner-only area) must be refused; whatever does resolve runs as the URL's account, never the viewer's.

const root = 'src/routes/users/[username]';
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));

// Routes that answer everyone on purpose. Anything not listed here must be section-gated or owner-only.
const PUBLIC: Record<string, string> = {
  '': "the account's home page: name and links, nothing private",
  '/img/[kind]/[file]': 'content-hash image copies every viewer needs; no database, only the account folder, else the shared one'
};

type Route = { rel: string; url: string; actions: string[] };
const routes: Route[] = [...new Set(files(root).filter((f) => /\/\+(page\.svelte|page\.server\.ts|page\.ts|server\.ts)$/.test(f)).map(dirname))].sort().map((dir) => {
  const rel = relative(root, dir) && '/' + relative(root, dir);
  const server = join(dir, '+page.server.ts');
  const src = files(dir).includes(server) ? readFileSync(server, 'utf8') : '';
  const block = /export const actions\b[^]*?\n\};/.exec(src)?.[0] ?? '';
  return { rel, url: rel.replace(/\[(\.\.\.)?\w+\]/g, 'x'), actions: [...block.matchAll(/^ {2}(\w+)\s*[:(]/gm)].map((m) => m[1]) };
});

const ownerOnly = (rel: string) => /^\/(account|setup|api\/(alerts|recaps))(\/|$)/.test(rel);
const sectionOf = (rel: string) => { const [a, b] = rel.split('/').filter(Boolean); return SECTION_OF[a === 'api' ? b : a]; };
const ALL = [...new Set(Object.values(SECTION_OF))] as string[];

const personas = [
  { name: 'signed out, private account', target: 'iso-priv', who: null, sees: [] as string[] },
  { name: 'other account, private account', target: 'iso-priv', who: 'user', sees: [] as string[] },
  { name: 'signed out, public account', target: 'iso-pub', who: null, sees: ALL },
  { name: 'signed out, public account with hidden sections', target: 'iso-part', who: null, sees: ['coffees'] },
  { name: 'other account, public account', target: 'iso-pub', who: 'user', sees: ALL },
  { name: 'admin, private account (sees sections, not account pages)', target: 'iso-priv', who: 'admin', sees: ALL }
];

const seen: (number | null)[] = [];
const idOf = (name: string) => (getSharedDb().prepare(`SELECT id FROM accounts WHERE username = ?`).get(name) as { id: number }).id;
const cookieFor = (role: 'user' | 'admin') => {
  const m = new Map<string, string>();
  const jar = { get: (k: string) => m.get(k), set: (k: string, v: string) => void m.set(k, v), delete: () => {} };
  const a = createAccount(getSharedDb(), { username: `iso-${role}`, role });
  getSharedDb().prepare(`UPDATE accounts SET totp_secret = 'x' WHERE id = ?`).run(a.id); // admins without TOTP are fenced
  startSession({ cookies: jar, request: new Request('http://localhost/'), getClientAddress: () => '1.1.1.1' } as never, a.id, 'password', false);
  return jar;
};
const jars: Record<string, ReturnType<typeof cookieFor>> = {};

const send = async (method: string, path: string, who: string | null, target: string) => {
  const url = new URL(path.replace('/users/x', `/users/${target}`), 'http://localhost');
  const request = new Request(url, method === 'GET' ? {} : { method, body: new FormData(), headers: { origin: 'http://localhost' } });
  const event = { request, url, cookies: who ? jars[who] : { get: () => undefined }, locals: {} as Record<string, unknown>, getClientAddress: () => '1.1.1.1' };
  const resolve = vi.fn(async () => (seen.push((() => { try { return currentAccountId(); } catch { return null; } })()), new Response('ok')));
  const res = await handle({ event, resolve } as never);
  return { res, resolve, locals: event.locals };
};

beforeAll(() => {
  const s = getSharedDb();
  createAccount(s, { username: 'iso-owner', role: 'owner' });
  for (const [n, v, sec] of [['iso-priv', 'private', []], ['iso-pub', 'public', ALL], ['iso-part', 'public', ['coffees']]] as const)
    setVisibility(s, createAccount(s, { username: n, role: 'user' }).id, v, [...sec] as never);
  jars.user = cookieFor('user');
  jars.admin = cookieFor('admin');
  setTestAccount(null); // no fallback account: a resolve that runs outside withAccount shows as null
});
afterAll(() => setTestAccount(1));

it('finds the routes, and every allow-list entry is a real route', () => {
  expect(routes.length).toBeGreaterThan(40);
  expect(routes.flatMap((r) => r.actions).length).toBeGreaterThan(30);
  for (const k of Object.keys(PUBLIC)) expect(routes.map((r) => r.rel), k).toContain(k);
});

describe.each(personas)('$name', ({ target, who, sees }) => {
  it.each(routes.map((r) => [r.rel || '/', r] as const))('%s', async (_n, r) => {
    const tid = idOf(target);
    // Writes: the one gate refuses before anything resolves, for every verb and every named action.
    const writes = ['POST', 'PUT', 'PATCH', 'DELETE'].flatMap((m) => [`${m} ${r.url}`, ...(m === 'POST' ? r.actions.map((a) => `${m} ${r.url}?/${a}`) : [])]);
    for (const w of writes) {
      const [m, path] = w.split(' ');
      const out = await send(m, `/users/x${path}`, who, target);
      expect([w, out.res.status, out.resolve.mock.calls.length]).toEqual([w, 403, 0]);
    }
    // Reads: the page and its data request.
    for (const path of [`/users/x${r.url}`, `/users/x${r.url}/__data.json`]) {
      seen.length = 0;
      const g = await send('GET', path, who, target);
      const refused = !g.resolve.mock.calls.length || !!g.locals.sectionBlocked || g.res.status >= 400;
      const section = sectionOf(r.rel);
      const open = r.rel in PUBLIC || (!ownerOnly(r.rel) && !!section && sees.includes(section));
      expect({ path, refused }, `${path} as ${who ?? 'visitor'} of ${target}`).toEqual({ path, refused: !open });
      for (const id of seen) expect(id, `${path} resolved as the URL's account`).toBe(tid);
    }
  });
});
