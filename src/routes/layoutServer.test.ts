import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';

const dir = mkdtempSync(join(tmpdir(), 'layout-'));
const cfg = join(dir, 'c.yaml');
writeFileSync(cfg, `hosts:
  - domain: a.test
    contactName: A
    contactEmail: hi@a.test
  - domain: b.test
    contactName: B
`);
process.env.CONFIG_PATH = cfg;

const { load } = await import('./+layout.server');
const { resetSiteConfig } = await import('#lib/server/siteConfig.ts');

const siteOf = async (host: string) => {
  const r = (await (load as any)({ params: {}, locals: { canEdit: false }, url: new URL(`https://${host}/`), cookies: { get: () => undefined } })) as { site: unknown };
  return r.site;
};

describe('root layout load: site', () => {
  beforeEach(resetSiteConfig);
  it('returns siteFor for the request host, including the email when listed', async () =>
    expect(await siteOf('a.test')).toEqual({ contactName: 'A', contactEmail: 'hi@a.test', canonical: 'https://a.test' }));
  it('a listed host without contactEmail yields null (no email line)', async () =>
    expect(await siteOf('b.test')).toEqual({ contactName: 'B', contactEmail: null, canonical: 'https://a.test' }));
});

describe('root layout load: signedIn', () => {
  const run = async (locals: object) =>
    (await (load as any)({ params: {}, locals, url: new URL('https://a.test/'), cookies: { get: () => undefined } })) as { signedIn: boolean; canEdit: boolean };
  it('a signed-in non-owner is signedIn but not admin', async () =>
    expect(await run({ canEdit: false, account: { id: 2, username: 'u', role: 'user' } })).toMatchObject({ signedIn: true, canEdit: false }));
  it('isAdmin is true for owner and admin only', async () => {
    const admin = async (role: string | null) => ((await run({ canEdit: false, account: role && { id: 2, username: 'u', role } })) as unknown as { isAdmin: boolean }).isAdmin;
    expect([await admin('owner'), await admin('admin'), await admin('user'), await admin(null)]).toEqual([true, true, false, false]);
  });
  it('viewingAs names the viewed account only while an admin is acting as it', async () => {
    const acct = { id: 2, username: 'sam', displayName: 'Sam S', role: 'user' };
    expect(await run({ canEdit: false, account: acct, actingAdmin: { id: 1, username: 'boss', role: 'owner' } })).toMatchObject({ viewingAs: { name: 'Sam S', username: 'sam' } });
    expect(await run({ canEdit: false, account: acct, actingAdmin: null })).toMatchObject({ viewingAs: null });
  });
  it('visiting names the page\'s account only for someone signed in as another one (#272)', async () => {
    const { createAccount } = await import('#lib/server/accounts.ts');
    const { getSharedDb } = await import('#lib/server/sharedDb.ts');
    const { id } = createAccount(getSharedDb(), { username: 'vera', displayName: 'Vera V', role: 'user' });
    const target = { id, username: 'vera', visible: new Set(['stats']) };
    const me = { id: id + 1, username: 'sam', displayName: null, role: 'user' };
    const visiting = async (l: object) => ((await run({ canEdit: false, target, account: me, actingAdmin: null, ...l })) as unknown as { visiting: unknown }).visiting;
    expect(await visiting({})).toEqual({ name: 'Vera V' });
    expect(await visiting({ sectionBlocked: true })).toEqual({ name: 'vera' }); // hidden: nothing beyond the url
    expect(await visiting({ account: null })).toBeNull();
    expect(await visiting({ account: { ...me, id } })).toBeNull();
    expect(await visiting({ target: null })).toBeNull();
    expect(await visiting({ actingAdmin: { id: 99, username: 'boss', role: 'owner' } })).toBeNull();
  });
  it('signed out is not signedIn', async () => expect(await run({ canEdit: false, account: null })).toMatchObject({ signedIn: false }));
});

describe('root layout load: accountHome', () => {
  it('is the signed-in account, not the page\'s account', async () => {
    const r = (await (load as any)({ params: {}, locals: { canEdit: false, target: { id: 1, username: 'a' }, account: { id: 2, username: 'b', role: 'user' } }, url: new URL('https://a.test/'), cookies: { get: () => undefined } })) as { home: string; accountHome: string | null };
    expect(r).toMatchObject({ home: '/users/a', accountHome: '/users/b' });
  });
  it('is null signed out', async () => {
    const r = (await (load as any)({ params: {}, locals: { canEdit: false, target: { id: 1, username: 'a' }, account: null }, url: new URL('https://a.test/'), cookies: { get: () => undefined } })) as { accountHome: string | null };
    expect(r.accountHome).toBeNull();
  });
});

describe('root layout load: no target account', () => {
  it('returns safe defaults and a home without touching the account db', async () => {
    const r = (await (load as any)({ params: {}, locals: { canEdit: false, target: null, account: { id: 2, username: 'sam', role: 'user' } }, url: new URL('https://a.test/'), cookies: { get: () => undefined } })) as Record<string, unknown>;
    expect(r).toMatchObject({ home: '/users/sam', alerts: [], coloredNames: [], recapReady: null, recapsTab: false, lastUpdated: r.lastDeployed });
  });
});

describe('root layout load: alerts while viewing as someone', () => {
  it('loading the layout leaves the person\'s alerts unread and undismissed', async () => {
    const { getDb } = await import('#lib/server/db.ts');
    const { createAlert } = await import('#lib/server/alerts.ts');
    createAlert(getDb(), { source: 'view_as', message: 'boss viewed your account while help was off.', severity: 'warning' });
    const locals = { canEdit: true, canSeePrivate: true, target: { id: 1, username: 'u', visible: new Set() }, account: { id: 2, username: 'sam', role: 'user' }, actingAdmin: { id: 1, username: 'boss', role: 'owner' } };
    const r = (await (load as any)({ params: {}, locals, url: new URL('https://a.test/'), cookies: { get: () => undefined } })) as { alerts: { message: string; read_at: string | null; dismissed_at: string | null }[] };
    expect(r.alerts.find((a) => a.message.startsWith('boss viewed'))).toMatchObject({ read_at: null, dismissed_at: null });
    const again = (await (load as any)({ params: {}, locals, url: new URL('https://a.test/'), cookies: { get: () => undefined } })) as typeof r;
    expect(again.alerts.find((a) => a.message.startsWith('boss viewed'))!.read_at).toBeNull();
  });
});

describe('root layout load: canSeePrivate without canEdit', () => {
  it('no recap banner (its action is canEdit-only)', async () => {
    const r = (await (load as any)({ params: {}, locals: { canEdit: false, canSeePrivate: true, target: { id: 1, username: 'u' }, account: { id: 2, username: 'adm', role: 'admin' } }, url: new URL('https://a.test/'), cookies: { get: () => undefined } })) as Record<string, unknown>;
    expect(r).toMatchObject({ recapReady: null, recapTone: null, alerts: [] });
  });
});

describe('AiNote footer', () => {
  it('Contact and the dot after it live inside the {#if email} block; Privacy always shows (#31)', () => {
    const src = readFileSync('src/lib/components/AiNote.svelte', 'utf8');
    expect(src).toMatch(/\{#if email\}<span class="fi lk"><a href="mailto:[^"]*">Contact<\/a><span class="d keep"[^>]*>[^<]*<\/span><\/span>\{\/if\}/);
    expect(src).toMatch(/\{\/if\}\n<span class="fi lk"><a href="\/help\/privacy">Privacy<\/a><\/span>/);
  });
});

describe('root layout load: blocked section', () => {
  it('carries none of the account\'s data, only the visible list', async () => {
    const r = (await (load as any)({ params: {}, locals: { canEdit: false, sectionBlocked: true, target: { id: 1, username: 'a', visible: new Set(['stats']) } }, url: new URL('https://a.test/'), cookies: { get: () => undefined } })) as Record<string, unknown>;
    expect(r).toMatchObject({ coloredNames: [], recapsTab: false, recapReady: null, alerts: [], visible: ['stats'] });
  });
});
