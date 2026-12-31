import { dropKept, readKept } from '#lib/server/keptExport.ts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isActionFailure } from '@sveltejs/kit';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createAccount, getAccount, updateAccount, type Account } from '#lib/server/accounts.ts';
import { getSharedDb, resetSharedDbForTests } from '#lib/server/sharedDb.ts';
import { listAudit } from '#lib/server/audit.ts';
import { accountDir, getDb, withAccount } from '#lib/server/db.ts';
import { getReviewFirst, setReviewFirst } from '#lib/server/bqUpload.ts';
import { listImports, undoImport, UndoError } from '#lib/server/importBatches.ts';
import { bagZip } from '#lib/server/fixtures/beanconqueror/zipBags.ts';
import { forgetSize } from '#lib/server/accountSize.ts';
import { actions, load } from './+page.server';

vi.mock('#lib/server/keptExport.ts', async (original) => {
  const actual = await original<typeof import('#lib/server/keptExport.ts')>();
  return { ...actual, dropKept: vi.fn(actual.dropKept) };
});
vi.mock('#lib/server/importBatches.ts', async (original) => {
  const actual = await original<typeof import('#lib/server/importBatches.ts')>();
  return { ...actual, undoImport: vi.fn(actual.undoImport) };
});

type Act = (e: never) => Promise<unknown>;
type Fields = Record<string, string | string[] | File>;
const A = actions as unknown as Record<string, Act>;
let owner: Account, admin: Account, other: Account, user: Account;

const ev = (actor: Account, username: string, fields: Fields = {}) => {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) body.append(k, x);
  return { locals: { account: { id: actor.id, username: actor.username, displayName: null, role: actor.role } }, params: { username },
    request: new Request('https://beans.test/admin/users/x', { method: 'POST', body }), url: new URL('https://beans.test/admin/users/x') } as never;
};
const call = async (name: string, actor: Account, username: string, fields: Fields = {}) => {
  try { return await A[name](ev(actor, username, fields)); } catch (e) { return { status: (e as { status: number }).status, thrown: true }; }
};
const status = (r: unknown) => (isActionFailure(r) ? r.status : (r as { status?: number }).status ?? null);
const rows = () => listAudit(getSharedDb(), {});
const get = (id: number) => getAccount(getSharedDb(), id)!;
// Each staged change rides in `save`; `resetLink` is the one immediate action.
const STAGED: Record<string, Record<string, string>> = {
  disable: { lifecycle: 'disable' }, enable: { lifecycle: 'enable' }, delete: { lifecycle: 'delete' }, restore: { lifecycle: 'restore' },
  purge: { lifecycle: 'purge', confirm: 'x' }, role: { role: 'user' }, mfaOff: { mfaOff: '1' }, discordUnlink: { discordUnlink: '1' },
  visibility: { visibility: 'private' }, limits: { sizeLimitMb: '500', searchCap: '1' }, import: { file: '' }
};
const SELF_OK = ['discordUnlink', 'visibility', 'limits', 'import'];

beforeEach(() => {
  resetSharedDbForTests();
  const db = getSharedDb();
  owner = createAccount(db, { username: 'olive', role: 'owner' });
  admin = createAccount(db, { username: 'adam', role: 'admin' });
  other = createAccount(db, { username: 'otto', role: 'admin' });
  user = createAccount(db, { username: 'ursula', role: 'user' });
});

describe('load', () => {
  const run = (actor: Account, username: string) => (load as (e: unknown) => unknown)(ev(actor, username));
  it('404s for an unknown name and a purged account', () => {
    expect(() => run(admin, 'nobody')).toThrow(expect.objectContaining({ status: 404 }));
    updateAccount(getSharedDb(), user.id, { purgedAt: Date.now() });
    expect(() => run(owner, 'ursula')).toThrow(expect.objectContaining({ status: 404 }));
  });
  it('returns the account, help state and limits; only the owner may set roles', () => {
    updateAccount(getSharedDb(), user.id, { displayName: 'Ursula U' });
    expect(run(admin, 'ursula')).toMatchObject({ username: 'ursula', displayName: 'Ursula U', role: 'user', helpActive: false, sizeLimitMb: 250, canMakeRole: false });
    expect(run(owner, 'otto')).toMatchObject({ mode: 'full', canMakeRole: true });
  });
  it('anyone with /admin can view any account; mode says what they may do', () => {
    expect(run(admin, 'ursula')).toMatchObject({ mode: 'full', canMakeRole: false });
    expect(run(admin, 'otto')).toMatchObject({ mode: 'view', canMakeRole: false });
    expect(run(admin, 'olive')).toMatchObject({ mode: 'view' });
    expect(run(admin, 'adam')).toMatchObject({ mode: 'self', canMakeRole: false });
    expect(run(owner, 'olive')).toMatchObject({ mode: 'self', canMakeRole: false });
  });
});

describe('every staged change 404s on a target the actor cannot manage', () => {
  const stage = (name: string) => (name === 'import' ? { file: new File(['x'], 'b.zip') } : STAGED[name]);
  it.each(Object.keys(STAGED))('%s: admin on admin, owner and an unknown name', async (name) => {
    expect(await call('save', admin, 'otto', stage(name))).toMatchObject({ status: 404 });
    expect(await call('save', admin, 'olive', stage(name))).toMatchObject({ status: 404 });
    expect(await call('save', admin, 'nobody', stage(name))).toMatchObject({ status: 404 });
    expect(await call('resetLink', admin, 'otto')).toMatchObject({ status: 404 });
    expect(rows()).toHaveLength(0);
  });
  it.each(Object.keys(STAGED).filter((n) => !SELF_OK.includes(n)))('%s: refused for the owner and for an admin on their own page', async (name) => {
    for (const [actor, who] of [[owner, 'olive'], [admin, 'adam']] as const) {
      const r = await call('save', actor, who, stage(name));
      expect(status(r), `${name} as ${who}`).toBe(name === 'role' ? 403 : 404); // role is checked after the gate: 403; the rest never reach it
    }
    expect(await call('resetLink', owner, 'olive')).toMatchObject({ status: 404 });
    expect(await call('resetLink', admin, 'adam')).toMatchObject({ status: 404 });
    expect(rows()).toHaveLength(0);
  });
  it('a lifecycle change in a save alongside allowed self edits still refuses the whole save', async () => {
    expect(await call('save', owner, 'olive', { lifecycle: 'disable', sizeLimitMb: '500', searchCap: '5' })).toMatchObject({ status: 404 });
    expect(get(owner.id).sizeLimitMb).toBe(250);
  });
});

describe('the owner on their own page', () => {
  it('may unlink Discord, save visibility and limits, but not remove their own authenticator here; logs the owner as actor and account', async () => {
    updateAccount(getSharedDb(), owner.id, { totpSecret: 'abc', discordId: '7' });
    expect(await call('save', owner, 'olive', { mfaOff: '1' })).toMatchObject({ status: 404 }); // #157: the security page is the self-service path
    await call('save', owner, 'olive', { discordUnlink: '1' });
    await call('save', owner, 'olive', { visibility: 'public', section: ['stats'], sizeLimitMb: '500', searchCap: '5' });
    expect(get(owner.id)).toMatchObject({ totpSecret: 'abc', discordId: null, visibility: 'public', sizeLimitMb: 500, searchCap: 5, role: 'owner' });
    expect(rows().map((r) => [r.action, r.actorId, r.accountId])).toEqual([
      ['limits', owner.id, owner.id], ['visibility', owner.id, owner.id], ['discord_unlink', owner.id, owner.id]]);
  });
  it('a role change on themselves is a 403', async () => {
    expect(await call('save', owner, 'olive', { role: 'user' })).toMatchObject({ status: 403 });
    expect(get(owner.id).role).toBe('owner');
  });
  it('the export download passes the gate', async () => {
    const { GET } = await import('./export/+server');
    const res = await (GET as unknown as (e: never) => Promise<Response>)(ev(owner, 'olive'));
    expect(res.headers.get('Content-Type')).toBe('application/zip');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    await res.arrayBuffer();
  });
});

describe('an admin on their own page', () => {
  it('may save visibility and limits, never role; logs the admin as actor and account', async () => {
    await call('save', admin, 'adam', { visibility: 'public', section: ['stats'], sizeLimitMb: '400', searchCap: '5' });
    expect(get(admin.id)).toMatchObject({ visibility: 'public', sizeLimitMb: 400, role: 'admin' });
    expect(rows().map((r) => [r.action, r.actorId, r.accountId])).toEqual([['limits', admin.id, admin.id], ['visibility', admin.id, admin.id]]);
    expect(await call('save', admin, 'adam', { role: 'user' })).toMatchObject({ status: 403 });
    expect(get(admin.id).role).toBe('admin');
  });
});

describe('save', () => {
  it('role is owner-only: an admin gets 403, the owner changes it and it logs old and new', async () => {
    expect(await call('save', admin, 'ursula', { role: 'admin' })).toMatchObject({ status: 403 });
    expect(get(user.id).role).toBe('user');
    await call('save', owner, 'ursula', { role: 'admin' });
    expect(get(user.id).role).toBe('admin');
    expect(rows()).toMatchObject([{ action: 'role', detail: { old_role: 'user', new_role: 'admin' } }]);
  });
  it('rejects other role values', async () => {
    expect(status(await call('save', owner, 'ursula', { role: 'owner' }))).toBe(400);
  });
  it('an admin sending the unchanged role is fine', async () => {
    await call('save', admin, 'ursula', { role: 'user' });
    expect(rows()).toHaveLength(0);
  });
  it('applies all fields at once, one audit row each, none for unchanged', async () => {
    await call('save', owner, 'ursula', { role: 'admin', visibility: 'public', section: ['stats', 'gear'], sizeLimitMb: '500', searchCap: '300' });
    expect(get(user.id)).toMatchObject({ role: 'admin', visibility: 'public', publicSections: 'stats,gear', sizeLimitMb: 500, searchCap: 300 });
    expect(rows().map((r) => r.action).sort()).toEqual(['limits', 'role', 'visibility']);
    expect(rows().find((r) => r.action === 'visibility')!.detail).toEqual({ visibility: 'public', sections: ['stats', 'gear'] });
    expect(rows().find((r) => r.action === 'limits')!.detail).toEqual({ size_limit_mb: 500, search_cap: 300 });
    await call('save', owner, 'ursula', { role: 'admin', visibility: 'public', section: ['stats', 'gear'], sizeLimitMb: '500', searchCap: '300' });
    expect(rows()).toHaveLength(3);
    await call('save', owner, 'ursula', { visibility: 'public', section: ['stats', 'gear'], sizeLimitMb: '600', searchCap: '300' });
    expect(rows()[0].action).toBe('limits');
    expect(rows()).toHaveLength(4);
  });
  it('public with no sections is a 400 and writes nothing', async () => {
    expect(status(await call('save', admin, 'ursula', { visibility: 'public' }))).toBe(400);
    expect(get(user.id).visibility).toBe('private');
    expect(rows()).toHaveLength(0);
  });
  it('bad visibility or limits is a 400 and writes nothing, even beside a valid role', async () => {
    expect(status(await call('save', owner, 'ursula', { role: 'admin', visibility: 'public', section: ['nope'] }))).toBe(400);
    for (const f of [{ sizeLimitMb: '49', searchCap: '1' }, { sizeLimitMb: '100001', searchCap: '1' }, { sizeLimitMb: '60', searchCap: '-1' }, { sizeLimitMb: '60', searchCap: '10001' }, { sizeLimitMb: 'x', searchCap: '1' }])
      expect(status(await call('save', owner, 'ursula', { role: 'admin', ...f }))).toBe(400);
    expect(get(user.id).role).toBe('user');
    expect(rows()).toHaveLength(0);
  });
});

describe('disable, enable, delete, restore, purge', () => {
  it('each logs once, with no username in detail', async () => {
    await call('save', admin, 'ursula', { lifecycle: 'disable' });
    expect(get(user.id).status).toBe('disabled');
    await call('save', admin, 'ursula', { lifecycle: 'enable' });
    await call('save', admin, 'ursula', { lifecycle: 'delete' });
    expect(get(user.id).deletedAt).not.toBeNull();
    await call('save', admin, 'ursula', { lifecycle: 'restore' });
    expect(get(user.id).deletedAt).toBeNull();
    await call('save', admin, 'ursula', { lifecycle: 'delete' });
    expect(status(await call('save', admin, 'ursula', { lifecycle: 'purge', confirm: 'ursula' }))).toBe(303); // redirects to /admin: the page would 404 after
    expect(get(user.id).purgedAt).not.toBeNull();
    expect(rows().map((r) => r.action)).toEqual(['purge', 'delete', 'restore', 'delete', 'enable', 'disable']);
    expect(rows().every((r) => !JSON.stringify(r.detail).includes('ursula'))).toBe(true);
  });
  it('purge needs a deleted account and the typed username', async () => {
    expect(status(await call('save', admin, 'ursula', { lifecycle: 'purge', confirm: 'ursula' }))).toBe(400);
    await call('save', admin, 'ursula', { lifecycle: 'delete' });
    // Deleted, so only the typed name can be what is wrong.
    for (const fields of [{ lifecycle: 'purge' }, { lifecycle: 'purge', confirm: 'ursu' }] as Record<string, string>[]) {
      const r = (await call('save', admin, 'ursula', fields)) as { status: number; data: { error: string } };
      expect([r.status, r.data.error]).toEqual([400, 'Type the username to erase everything']);
    }
    expect(get(user.id).purgedAt).toBeNull();
  });
  it('restore past the window is a 400', async () => {
    await call('save', admin, 'ursula', { lifecycle: 'delete' });
    updateAccount(getSharedDb(), user.id, { deletedAt: Date.now() - 91 * 86_400_000 });
    expect(status(await call('save', admin, 'ursula', { lifecycle: 'restore' }))).toBe(400);
  });
  it('other actions refuse a deleted account', async () => {
    await call('save', admin, 'ursula', { lifecycle: 'delete' });
    expect(status(await call('save', admin, 'ursula', { lifecycle: 'enable' }))).toBe(400);
    expect(status(await call('resetLink', admin, 'ursula'))).toBe(400);
    expect(status(await call('save', admin, 'ursula', { visibility: 'private' }))).toBe(400);
    expect(status(await call('save', admin, 'ursula', { sizeLimitMb: '500', searchCap: '1' }))).toBe(400);
    await call('save', admin, 'ursula', { lifecycle: 'restore' });
    expect(get(user.id)).toMatchObject({ sizeLimitMb: 250, visibility: 'private', status: 'active' });
  });
});

describe('sign-in actions', () => {
  it('resetLink returns the url once and logs one row', async () => {
    const r = (await call('resetLink', admin, 'ursula')) as { resetUrl: string };
    expect(r.resetUrl).toMatch(/^https?:\/\/[^/]+\/reset\/[A-Za-z0-9_-]+$/);
    expect(rows()).toMatchObject([{ action: 'reset_link' }]);
  });
  it('mfaOff clears the secret and logs', async () => {
    updateAccount(getSharedDb(), user.id, { totpSecret: 'abc' });
    await call('save', admin, 'ursula', { mfaOff: '1' });
    expect(get(user.id).totpSecret).toBeNull();
    expect(rows()).toMatchObject([{ action: 'mfa_off' }]);
  });
  it('discordUnlink nulls discord_id and logs', async () => {
    updateAccount(getSharedDb(), user.id, { discordId: '99' });
    await call('save', admin, 'ursula', { discordUnlink: '1' });
    expect(get(user.id).discordId).toBeNull();
    expect(rows()).toMatchObject([{ action: 'discord_unlink' }]);
  });
});

describe('blank limits', () => {
  it('absent fields are unchanged; a blank one is a 400, never a silent 0', async () => {
    const { sizeLimitMb, searchCap } = get(user.id);
    await call('save', admin, 'ursula', { visibility: 'private' });
    expect(get(user.id)).toMatchObject({ sizeLimitMb, searchCap });
    expect(status(await call('save', admin, 'ursula', { sizeLimitMb: '', searchCap: '5' }))).toBe(400);
    expect(status(await call('save', admin, 'ursula', { sizeLimitMb: '300', searchCap: ' ' }))).toBe(400);
    expect(get(user.id)).toMatchObject({ sizeLimitMb, searchCap });
  });
});

describe('import', () => {
  it('shows the over-limit message and logs nothing', async () => {
    updateAccount(getSharedDb(), user.id, { sizeLimitMb: 1 });
    mkdirSync(accountDir(user.id), { recursive: true });
    writeFileSync(join(accountDir(user.id), 'big'), Buffer.alloc(2 * 1048576));
    forgetSize(user.id);
    const r = await call('save', admin, 'ursula', { file: new File(['x'], 'Beanconqueror.zip') });
    expect(status(r)).toBe(400);
    expect(JSON.stringify((r as { data: unknown }).data)).toContain('over its 1 MB limit');
    expect(rows()).toHaveLength(0);
  });
  it('a save with no file chosen imports nothing and logs nothing', async () => {
    expect(await call('save', admin, 'ursula', { file: new File([], '') })).toMatchObject({ done: expect.any(String) });
    expect(rows()).toHaveLength(0);
  });
  it('an import that is refused stops the rest of the save', async () => {
    updateAccount(getSharedDb(), user.id, { sizeLimitMb: 1 });
    mkdirSync(accountDir(user.id), { recursive: true });
    writeFileSync(join(accountDir(user.id), 'big'), Buffer.alloc(2 * 1048576));
    forgetSize(user.id);
    expect(status(await call('save', admin, 'ursula', { lifecycle: 'disable', file: new File(['x'], 'Beanconqueror.zip') }))).toBe(400);
    expect(get(user.id).status).toBe('active');
  });
});

describe('import mode and undo', () => {
  const inUser = <T>(fn: (db: ReturnType<typeof getDb>) => T, id = user.id) => withAccount(id, () => fn(getDb()));
  const coffees = (id = user.id) => inUser((db) => db.prepare(`SELECT coffee_name FROM coffees ORDER BY coffee_name`).all().map((r) => r.coffee_name), id);
  const beans = () => inUser((db) => db.prepare(`SELECT id FROM beanconqueror_beans ORDER BY id`).all().map((r) => r.id));
  const imports = (id = user.id) => inUser((db) => listImports(db).map((i) => i.id), id);
  const info = (actor: Account, username: string) => (load as (e: unknown) => unknown)(ev(actor, username)) as { imports: { id: number }[]; reviewFirst: boolean };
  const put = async (actor: Account, username: string, fields: Fields) => {
    const r = await call('save', actor, username, fields);
    expect(status(r), JSON.stringify(r)).toBeNull();
    return r as { undone?: string[]; auto?: { created: number; waiting: number } | null };
  };
  // Account databases outlive resetSharedDbForTests (the ids repeat), so each test starts them empty.
  beforeEach(() => {
    for (const id of [owner.id, user.id])
      inUser((db) => db.exec(`DELETE FROM bq_batches; DELETE FROM beanconqueror_beans; DELETE FROM coffees; DELETE FROM app_meta WHERE key = 'bq_review_first'`), id);
  });

  it('override wins and the saved choice stays', async () => {
    await put(admin, 'ursula', { file: await bagZip([{ id: 'a' }]), importMode: 'auto' });
    expect(coffees()).toEqual(['a']);
    expect(inUser(getReviewFirst)).toBe(true);
    inUser((db) => setReviewFirst(db, false));
    await put(admin, 'ursula', { file: await bagZip([{ id: 'b' }]), importMode: 'review' });
    expect(coffees()).toEqual(['a']);
    expect(inUser(getReviewFirst)).toBe(false);
    await put(admin, 'ursula', { file: await bagZip([{ id: 'c' }]) }); // absent = their setting
    expect(coffees()).toEqual(['a', 'c']);
    expect(rows().map((r) => [r.action, r.detail])).toEqual([['import', { mode: 'automatic' }], ['import', { mode: 'review' }], ['import', { mode: 'automatic' }]]);
  });

  it('returns what the automatic creation did, or null when reviewing', async () => {
    expect((await put(admin, 'ursula', { file: await bagZip([{ id: 'a' }, { id: 'b' }]), importMode: 'auto' })).auto).toMatchObject({ created: 2, waiting: 0 });
    expect((await put(admin, 'ursula', { file: await bagZip([{ id: 'c' }]), importMode: 'review' })).auto).toBeNull();
  });

  it('looking at an account never creates its database', async () => {
    const nina = createAccount(getSharedDb(), { username: 'nina', role: 'user' });
    const file = join(accountDir(nina.id), 'account.db');
    expect(info(admin, 'nina')).toMatchObject({ imports: [], reviewFirst: true });
    expect(status(await call('save', admin, 'nina', { undoImport: '1' }))).toBe(400);
    expect(existsSync(file)).toBe(false);
  });

  it('a database that will not open leaves the page up', () => {
    createAccount(getSharedDb(), { username: 'nina', role: 'user' });
    const bert = createAccount(getSharedDb(), { username: 'bert', role: 'user' });
    mkdirSync(accountDir(bert.id), { recursive: true });
    writeFileSync(join(accountDir(bert.id), 'account.db'), 'not a database'.repeat(100));
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    expect(info(admin, 'bert')).toMatchObject({ username: 'bert', imports: [] });
  });

  it('an import that only added waters says they were removed', async () => {
    await put(admin, 'ursula', { file: new File([readFileSync('tests/ui/fixtures/bq-tiny.zip')], 'Beanconqueror.zip') });
    const r = await put(admin, 'ursula', { undoImport: String(imports()[0]) });
    expect(r.undone).toEqual(['Removed 1 grinder, method or water.']);
    expect(rows()[0].detail).toMatchObject({ removed_gear_or_waters: 1 });
  });

  it('an unknown mode changes nothing', async () => {
    expect(status(await call('save', admin, 'ursula', { file: await bagZip([{ id: 'a' }]), importMode: 'x', lifecycle: 'disable' }))).toBe(400);
    expect(beans()).toEqual([]);
    expect(get(user.id).status).toBe('active');
    expect(rows()).toHaveLength(0);
  });

  it('load lists the imports and the saved choice, only where they can be changed', async () => {
    await put(admin, 'ursula', { file: await bagZip([{ id: 'a' }]) });
    expect(info(admin, 'ursula')).toMatchObject({ reviewFirst: true, imports: [{ actor: 'adam', changes: { beans: { new: 1 } } }] });
    expect(info(admin, 'otto').imports).toEqual([]);
    await put(admin, 'ursula', { lifecycle: 'delete' });
    expect(info(admin, 'ursula').imports).toEqual([]);
  });

  it('undo runs, logs and counts', async () => {
    await put(admin, 'ursula', { file: await bagZip([{ id: 'a' }, { id: 'b' }]), importMode: 'auto' });
    const r = await put(admin, 'ursula', { undoImport: String(imports()[0]) });
    expect(r.undone).toEqual(['Removed 2 beans and 2 coffees.']);
    expect([beans(), coffees(), imports()]).toEqual([[], [], []]);
    expect(rows()[0]).toMatchObject({
      action: 'import_undo', actorId: admin.id, accountId: user.id,
      detail: { beans: 2, brews: 0, coffees: 2, kept_coffees_or_bags: 0, kept_gear_or_waters: 0, removed_gear_or_waters: 0 }
    });
  });

  it('several run newest first, whatever order they were sent in', async () => {
    await put(admin, 'ursula', { file: await bagZip([{ id: 'p1', group: 'g' }]) });
    await put(admin, 'ursula', { file: await bagZip([{ id: 'p1', group: 'g' }, { id: 'p2', group: 'g' }]) });
    const ids = imports().reverse().map(String);
    const r = await put(admin, 'ursula', { undoImport: ids });
    expect(r.undone).toEqual(['Removed 2 beans.']); // oldest first would keep the first part as a bag that grew
    expect(beans()).toEqual([]);
  });

  it('a changed coffee is kept and said so', async () => {
    await put(admin, 'ursula', { file: await bagZip([{ id: 'a' }]), importMode: 'auto' });
    inUser((db) => db.exec(`UPDATE coffees SET updated_at = '2999-01-01'`));
    const r = await put(admin, 'ursula', { undoImport: String(imports()[0]) });
    expect(r.undone).toEqual(['Nothing was removed.', 'Kept 1 coffee or bag changed since.']);
    expect(coffees()).toEqual(['a']);
  });

  it('undo runs before a staged upload', async () => {
    const zip = await bagZip([{ id: 'a' }]);
    await put(admin, 'ursula', { file: zip, importMode: 'auto' });
    const first = imports()[0];
    await put(admin, 'ursula', { undoImport: String(first), file: zip, importMode: 'auto' });
    expect(coffees()).toEqual(['a']);
    expect(imports()).not.toContain(first);
    expect(imports()).toHaveLength(1);
  });

  it('an undo removes the kept export it supplied', async () => {
    await put(admin, 'ursula', { file: await bagZip([{ id: 'a' }]) });
    expect(await readKept(user.id)).not.toBeNull();
    await put(admin, 'ursula', { undoImport: String(imports()[0]) });
    expect(await readKept(user.id)).toBeNull();
  });

  it('a kept export that cannot be removed: the undo is still logged and says so', async () => {
    await put(admin, 'ursula', { file: await bagZip([{ id: 'a' }]) });
    vi.mocked(dropKept).mockImplementationOnce(() => { throw new Error('EACCES'); });
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    const r = await put(admin, 'ursula', { undoImport: String(imports()[0]) });
    expect((r as { undone: string[] }).undone).toContain("The copy kept for Export to BQ couldn't be removed and is still there.");
    expect(rows().map((x) => x.action)).toContain('import_undo');
    expect(await readKept(user.id)).not.toBeNull();
  });

  it('an upload refused after an undo says the undo stays', async () => {
    await put(admin, 'ursula', { file: await bagZip([{ id: 'a' }]) });
    const r = await call('save', admin, 'ursula', { undoImport: String(imports()[0]), file: new File(['x'], 'b.zip'), lifecycle: 'disable' });
    expect(status(r)).toBe(400);
    expect((r as { data: { error: string } }).data.error).toBe('Could not read that file as a .zip. The undo was done; nothing else was saved.');
    expect((r as { data: { undone: string[] } }).data.undone).toEqual(['Removed 1 bean.']);
    expect(beans()).toEqual([]);
    expect(get(user.id).status).toBe('active');
  });

  it('a refused undo reaches the admin and stops the rest of the save', async () => {
    await put(admin, 'ursula', { file: await bagZip([{ id: 'a' }]) });
    vi.mocked(undoImport).mockImplementationOnce(() => { throw new UndoError('That was already undone.'); });
    const r = await call('save', admin, 'ursula', { undoImport: String(imports()[0]), file: await bagZip([{ id: 'b' }]), lifecycle: 'disable' });
    expect(status(r)).toBe(400);
    expect((r as { data: { error: string } }).data.error).toBe('That was already undone.');
    expect(beans()).toEqual(['a']);
    expect(get(user.id).status).toBe('active');
    expect(rows().map((x) => x.action)).toEqual(['import']);
  });

  it('an unknown id changes nothing', async () => {
    await put(admin, 'ursula', { file: await bagZip([{ id: 'a' }]) });
    const id = imports()[0];
    for (const bad of ['999', 'x', '', `${id}.0`]) {
      const r = await call('save', admin, 'ursula', { undoImport: [String(id), bad], file: await bagZip([{ id: 'b' }]), lifecycle: 'disable' });
      expect(status(r), bad).toBe(400);
    }
    expect(beans()).toEqual(['a']);
    expect(imports()).toEqual([id]);
    expect(get(user.id).status).toBe('active');
    expect(rows().map((x) => x.action)).toEqual(['import']);
  });

  it('a lower role and a deleted account are refused', async () => {
    for (const who of ['otto', 'olive']) expect(await call('save', admin, who, { undoImport: '1' })).toMatchObject({ status: 404 });
    await put(admin, 'ursula', { file: await bagZip([{ id: 'a' }]) });
    await put(admin, 'ursula', { lifecycle: 'delete' });
    const r = await call('save', admin, 'ursula', { undoImport: String(imports()[0]) });
    expect((r as { data: { error: string } }).data.error).toBe('Restore the account first');
    expect(beans()).toEqual(['a']);
  });

  it('own page allowed', async () => {
    await put(owner, 'olive', { file: await bagZip([{ id: 'a' }]), importMode: 'auto' });
    await put(owner, 'olive', { undoImport: String(imports(owner.id)[0]) });
    expect(coffees(owner.id)).toEqual([]);
    expect(rows()[0]).toMatchObject({ action: 'import_undo', actorId: owner.id, accountId: owner.id });
  });
});

describe('viewAs', () => {
  const go = (actor: Account, username: string) =>
    A.viewAs({ ...(ev(actor, username) as object), cookies: { set: () => {} }, locals: { sessionId: 1, account: { id: actor.id, username: actor.username, displayName: null, role: actor.role } } } as never).catch((e) => e);
  const info = (actor: Account, username: string) => (load as (e: unknown) => unknown)(ev(actor, username));
  beforeEach(() => {
    getSharedDb().prepare(`INSERT INTO sessions (id, token_hash, account_id, created_at, expires_at, last_seen_at, method) VALUES (1, 'h', ?, 0, 9e15, 0, 'password')`).run(admin.id);
  });
  it('help off: fails and changes nothing; help on: 303 to the account and logs the start', async () => {
    expect(status(await go(admin, 'ursula'))).toBe(400);
    updateAccount(getSharedDb(), user.id, { helpUntil: Date.now() + 60_000 });
    expect(await go(admin, 'ursula')).toMatchObject({ status: 303, location: '/users/ursula' });
    expect(rows().map((r) => r.action)).toEqual(['view_as_start']);
  });
  it('never on yourself or a peer; load says why it is off', async () => {
    expect(await go(admin, 'adam')).toMatchObject({ status: 404 });
    expect(await go(admin, 'otto')).toMatchObject({ status: 404 });
    expect(info(admin, 'ursula')).toMatchObject({ viewAsBlocked: 'Help is off for this account.' });
    expect(info(owner, 'ursula')).toMatchObject({ viewAsBlocked: null, viewAsAlerts: true });
    expect(info(admin, 'ursula')).toMatchObject({ viewAsAlerts: false });
    expect(info(admin, 'otto')).toMatchObject({ viewAsBlocked: expect.any(String) });
  });
});
