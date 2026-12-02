import { describe, it, expect, vi } from 'vitest';
import { isActionFailure } from '@sveltejs/kit';

// Own in-memory DB for this file (getDb is a per-account connection).

import { getDb, getHouseholdSize, setHouseholdSize } from '#lib/server/db.ts';
import ExcelJS from 'exceljs';
import { fixtureZip } from '#lib/server/fixtures/beanconqueror/fixture.ts';
import { MAX_UPLOAD_BYTES } from '#lib/server/beanConquerorJson.ts';
import { linkMarks } from '#lib/server/brewNow/outcome.ts';
import type { ImportChanges } from '#lib/server/beanconqueror.ts';
import { createCoffee } from '#lib/server/coffees.ts';
import { brewingZone, localDate } from '#lib/localDate.ts';
import { localToday } from '#lib/server/localToday.ts';
import { getSharedDb, setSetting } from '#lib/server/sharedDb.ts';
import { createAccount, findByUsername, getAccount, hashToken, updateAccount } from '#lib/server/accounts.ts';
import { hashPassword } from '#lib/server/auth.ts';
import { isTrusted, trustDevice } from '#lib/server/mfa.ts';
import { base32Encode, currentStep, encryptSecret, totpAt } from '#lib/server/totp.ts';
import { actions, load } from './+page.server';

vi.mock('#lib/server/brewNow/outcome.ts', () => ({ linkMarks: vi.fn(() => 0) }));

const user2 = () => findByUsername(getSharedDb(), 'user2') ?? createAccount(getSharedDb(), { username: 'user2', role: 'owner' });
const event = (canEdit: boolean) =>
  ({ params: { username: "x" }, locals: { canEdit, account: canEdit ? user2() : null }, url: new URL('https://beans.example/account'), request: new Request('http://localhost/account', { method: 'POST', body: new FormData() }) }) as never;

describe('account load', () => {
  it('redirects a signed-out visitor to sign in', () => {
    try {
      load(event(false));
      expect.unreachable();
    } catch (e) {
      expect(e).toMatchObject({ status: 303, location: '/login?redirectTo=%2Faccount' });
    }
  });

  it('returns the upload status and this request\'s origin for an admin', () => {
    const db = getDb();
    db.prepare(`INSERT INTO beanconqueror_brews (bc_uuid, has_flow_profile, bc_created_at, imported_at) VALUES ('11111111-1111-1111-1111-111111111111', 1, '2026-10-01T00:00:00Z', 'x')`).run();
    db.prepare(`INSERT INTO beanconqueror_brew_flows (bc_uuid, format, step_ms, points, weights, uploaded_at) VALUES ('11111111-1111-1111-1111-111111111111', 1, 100, 1, '[1]', 'x'), ('22222222-2222-2222-2222-222222222222', 1, 100, 1, '[1]', 'x')`).run();
    const data = load(event(true)) as { status: Record<string, unknown>; uploadUrl: string; lastImportedAt: string | null };
    expect(data.status).toMatchObject({ flows: 2, joined: 1, waiting: 1, brewsWithFlow: 1 });
    expect(data.uploadUrl).toBe('https://beans.example/');
    expect(data.lastImportedAt).toBeNull();
    db.prepare(`DELETE FROM beanconqueror_brews`).run(); // the import test below counts rows
  });
});

describe('account actions: auth', () => {
  it('rejects a signed-out import with 401', async () => {
    await expect(actions.importBeanConqueror(event(false))).rejects.toMatchObject({ status: 401 });
  });
});

describe('account action: newUploadKey', () => {
  it('401s signed out; the owner gets a key once, and it replaces the old one', async () => {
    expect(() => actions.newUploadKey(event(false))).toThrow(expect.objectContaining({ status: 401 }));
    const shared = getSharedDb();
    setSetting(shared, 'owner_username', 'user2');
    const a = (await actions.newUploadKey(event(true))) as { uploadKey: string };
    expect(findByUsername(shared, 'user2')!.uploadKeyHash).toBe(hashToken(a.uploadKey));
    expect((load(event(true)) as { username: string; hasUploadKey: boolean })).toMatchObject({ username: 'user2', hasUploadKey: true });
    const b = (await actions.newUploadKey(event(true))) as { uploadKey: string };
    expect(b.uploadKey).not.toBe(a.uploadKey);
    expect(findByUsername(shared, 'user2')!.uploadKeyHash).toBe(hashToken(b.uploadKey));
  });
});

function upload(bytes: Uint8Array, name = 'Beanconqueror.zip') {
  const body = new FormData();
  body.set('file', new File([bytes as BlobPart], name));
  return { request: new Request('http://localhost/account', { method: 'POST', body }), locals: { canEdit: true } } as never;
}
function failure(result: unknown) {
  expect(isActionFailure(result)).toBe(true);
  return isActionFailure(result) ? { status: result.status, data: result.data } : null;
}

describe('?/importBeanConqueror', () => {
  it('rejects an .xlsx export with a clear message', async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('Beans').addRow(['Name']);
    const xlsx = new Uint8Array(await wb.xlsx.writeBuffer());
    const f = failure(await actions.importBeanConqueror(upload(xlsx, 'export.xlsx')));
    expect(f?.status).toBe(400);
    expect((f?.data as unknown as { importError: string }).importError).toMatch(/isn't a Bean Conqueror export/);
  });

  it('imports the .zip export and reports what it read', async () => {
    const r = (await actions.importBeanConqueror(upload(await fixtureZip()))) as { success: true; changes: ImportChanges };
    expect(r.success).toBe(true);
    expect(r.changes).toMatchObject({ beans: { new: 10 }, brews: { new: 68 }, waters: { new: 17 } });
    const n = getDb().prepare(`SELECT COUNT(*) n FROM beanconqueror_brews WHERE bc_uuid IS NOT NULL`).get() as { n: number };
    expect(n.n).toBe(68);
    expect(linkMarks).toHaveBeenCalledTimes(1); // Brew now marks link to the brews just imported
  });

  it('400s on a file that is not a zip', async () => {
    expect(failure(await actions.importBeanConqueror(upload(new TextEncoder().encode('hi'), 'x.txt')))).toEqual({
      status: 400, data: { importError: 'Could not read that file as a .zip' }
    });
  });

  it('400s on an upload over 20 MB without reading it', async () => {
    const f = failure(await actions.importBeanConqueror(upload(new Uint8Array(MAX_UPLOAD_BYTES + 1))));
    expect(f?.status).toBe(400);
    expect((f?.data as unknown as { importError: string }).importError).toMatch(/over 20 MB/);
  });
});

describe('brew now dose and ratio lists', () => {
  const post = (value: string, canEdit = true) => {
    const body = new FormData();
    body.set('value', value);
    return { request: new Request('http://localhost/account', { method: 'POST', body }), locals: { canEdit } } as never;
  };
  const data = () => load(event(true)) as unknown as { doses: number[]; ratios: { ratios: number[]; derived: boolean } };
  it('adds and removes doses; load returns them', async () => {
    await expect(actions.addDose(post('22'))).resolves.toEqual({ listSaved: true });
    expect(data().doses).toEqual([15, 18, 20, 22]);
    await actions.removeDose(post('15'));
    expect(data().doses).toEqual([18, 20, 22]);
  });
  it('ratios are derived until the first edit stores them', async () => {
    getDb().prepare(`DELETE FROM beanconqueror_brews`).run(); // the import test above left fixture brews
    expect(data().ratios).toEqual({ ratios: [15, 16, 17], derived: true });
    await actions.addRatio(post('16.5'));
    expect(data().ratios).toEqual({ ratios: [15, 16, 16.5, 17], derived: false });
    await actions.removeRatio(post('15'));
    expect(data().ratios.ratios).toEqual([16, 16.5, 17]);
  });
  it('rejects bad input with listError', async () => {
    expect(failure(await actions.addDose(post('3')))).toEqual({ status: 400, data: { listError: 'Each dose must be 5–40g', list: 'doses' } });
    expect(failure(await actions.addRatio(post('25')))).toEqual({ status: 400, data: { listError: 'Each ratio must be 10–20', list: 'ratios' } });
  });
  it('rejects a non-admin with 401', async () => {
    for (const a of ['addDose', 'removeDose', 'addRatio', 'removeRatio'] as const)
      await expect(actions[a](post('18', false))).rejects.toMatchObject({ status: 401 });
  });
});

function post(fields: Record<string, string>, canEdit = true) {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  return { request: new Request('http://localhost/account', { method: 'POST', body }), locals: { canEdit } } as never;
}

function addBeanAndCoffee(name: string) {
  const db = getDb();
  const { id } = createCoffee(db, {
    roaster: 'R', coffee_name: name, origin: null, roast_level: null, processing: null, amount_g: null, cost: null,
    roast_date: null, frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null, image_url: null
  });
  db.prepare(`INSERT INTO beanconqueror_beans (id, name, imported_at) VALUES (?, ?, '2026-10-01')`).run(`bean-${name}`, name);
  return id;
}

describe('not yet tracked: load', () => {
  it('lists unmatched beans with their total and the linkable coffees', () => {
    const db = getDb();
    db.prepare(`INSERT INTO beanconqueror_beans (id, name, imported_at) VALUES ('bean-u', 'Unmatched', '2026-10-01')`).run();
    const coffeeId = addBeanAndCoffee('Loadable');
    const d = load(event(true)) as { unmatchedBeans: { beans: { id: string }[]; total: number }; linkableCoffees: { id: number }[] };
    expect(d.unmatchedBeans.total).toBeGreaterThanOrEqual(1);
    expect(d.unmatchedBeans.beans.map((b) => b.id)).toContain('bean-u');
    expect(d.linkableCoffees.map((c) => c.id)).toContain(coffeeId);
  });
});

describe('not yet tracked: actions', () => {
  for (const name of ['linkBeanConqueror', 'dismissBeanConqueror', 'create'] as const) {
    it(`${name} rejects a signed-out request with 401`, async () => {
      await expect(actions[name](post({}, false))).rejects.toMatchObject({ status: 401 });
    });
  }

  it('links, then rejects a second link to the same coffee with a clean 400', async () => {
    const coffeeId = addBeanAndCoffee('Alpha');
    getDb().prepare(`INSERT INTO beanconqueror_beans (id, name, imported_at) VALUES ('bean-x', 'X', '2026-10-01')`).run();
    expect(await actions.linkBeanConqueror(post({ beanId: 'bean-Alpha', coffeeId: String(coffeeId) }))).toEqual({ success: true });
    const again = await actions.linkBeanConqueror(post({ beanId: 'bean-x', coffeeId: String(coffeeId) }));
    expect(failure(again)).toEqual({ status: 400, data: { error: 'Alpha is already linked to a Bean Conqueror bean' } });
  });

  it('400s on a missing or bad coffee id', async () => {
    expect(failure(await actions.linkBeanConqueror(post({ beanId: 'bean-x', coffeeId: 'abc' })))?.status).toBe(400);
  });

  it('dismiss removes the bean from the list; 400s without an id', async () => {
    getDb().prepare(`INSERT INTO beanconqueror_beans (id, name, imported_at) VALUES ('bean-d', 'D', '2026-10-01')`).run();
    expect(await actions.dismissBeanConqueror(post({ id: 'bean-d' }))).toEqual({ success: true });
    const d = load(event(true)) as { unmatchedBeans: { beans: { id: string }[] } };
    expect(d.unmatchedBeans.beans.map((b) => b.id)).not.toContain('bean-d');
    expect(failure(await actions.dismissBeanConqueror(post({})))?.status).toBe(400);
  });
});

describe('water warning actions (#204)', () => {
  it('accept then undo flips the warning; 401 signed out, 400 without an id', async () => {
    getDb().prepare(`INSERT INTO beanconqueror_waters (id, name, bc_archived, imported_at) VALUES ('wa', 'Mystery', 0, 'x')`).run();
    const w = () => (load(event(true)) as { waterWarnings: { id: string; accepted: boolean }[] }).waterWarnings.find((x) => x.id === 'wa');
    expect(w()?.accepted).toBe(false);
    expect(await actions.acceptWaterWarning(post({ id: 'wa' }))).toEqual({ success: true });
    expect(w()?.accepted).toBe(true);
    expect(await actions.unacceptWaterWarning(post({ id: 'wa' }))).toEqual({ success: true });
    expect(w()?.accepted).toBe(false);
    for (const name of ['acceptWaterWarning', 'unacceptWaterWarning'] as const) {
      await expect(actions[name](post({}, false))).rejects.toMatchObject({ status: 401 });
      expect(failure(await actions[name](post({})))?.status).toBe(400);
    }
  });
});

describe('?/updateHouseholdSize', () => {
  it('load returns the size; a signed-out request is 401', async () => {
    expect((load(event(true)) as { householdSize: number }).householdSize).toBe(2);
    await expect(actions.updateHouseholdSize(post({}, false))).rejects.toMatchObject({ status: 401 });
  });

  it('saves a whole number from 1 to 20', async () => {
    expect(await actions.updateHouseholdSize(post({ householdSize: '3' }))).toEqual({ success: true });
    expect(getHouseholdSize(getDb())).toBe(3);
    setHouseholdSize(getDb(), 2);
  });

  it('400s on anything else and keeps the old size', async () => {
    for (const v of ['0', '21', '1.5', 'x', '']) {
      expect(failure(await actions.updateHouseholdSize(post({ householdSize: v })))).toEqual({
        status: 400,
        data: { error: 'Household size must be a whole number from 1 to 20' }
      });
    }
    expect(getHouseholdSize(getDb())).toBe(2);
  });
});

describe('time and stats settings', () => {
  type Settings = { settings: { brewingZone: string; displayZone: string; dateFormat: string; defaultCaffeine: string }; zones: { value: string; label: string }[] };
  const settings = () => (load(event(true)) as unknown as Settings).settings;

  it('load returns the settings and a zone list that includes UTC', () => {
    const d = load(event(true)) as unknown as Settings;
    expect(d.settings).toMatchObject({ displayZone: 'browser', dateFormat: 'iso12', defaultCaffeine: 'caffeinated' });
    const v = d.zones.map((z) => z.value);
    expect(v).toContain('UTC');
    expect(v).not.toContain('browser'); // the display select adds it first; a duplicate key breaks the page
    expect(new Set(v).size).toBe(v.length);
    expect(v).toContain('America/Denver');
  });

  it('signed out is 401', async () => {
    for (const a of ['setBrewingZone', 'setDisplayZone', 'setDateFormat', 'setDefaultCaffeine'] as const)
      await expect(actions[a](post({ value: 'UTC' }, false))).rejects.toMatchObject({ status: 401 });
  });

  it('a valid zone saves; setBrewingZone also moves the process zone (localToday follows)', async () => {
    expect(await actions.setBrewingZone(post({ value: 'Pacific/Kiritimati' }))).toEqual({ settingSaved: true });
    expect(settings().brewingZone).toBe('Pacific/Kiritimati');
    expect(brewingZone()).toBe('Pacific/Kiritimati');
    expect(localToday()).toBe(localDate(new Date().toISOString()));
    expect(await actions.setDisplayZone(post({ value: 'Asia/Tokyo' }))).toEqual({ settingSaved: true });
    expect(await actions.setDisplayZone(post({ value: 'browser' }))).toEqual({ settingSaved: true });
    expect(settings().displayZone).toBe('browser');
    await actions.setBrewingZone(post({ value: 'America/Denver' }));
  });

  it('an unknown zone is a 400 and changes nothing', async () => {
    expect(failure(await actions.setBrewingZone(post({ value: 'Mars/Base' })))?.status).toBe(400);
    expect(failure(await actions.setDisplayZone(post({ value: 'Mars/Base' })))?.status).toBe(400);
    expect(failure(await actions.setBrewingZone(post({ value: 'browser' })))?.status).toBe(400); // only Display has "browser"
    expect(settings().brewingZone).toBe('America/Denver');
    expect(brewingZone()).toBe('America/Denver');
  });

  it('date format and default caffeine save; junk is a 400', async () => {
    for (const v of ['iso24', 'us', 'eu', 'iso12']) expect(await actions.setDateFormat(post({ value: v }))).toEqual({ settingSaved: true });
    for (const v of ['decaf', 'all', 'caffeinated']) expect(await actions.setDefaultCaffeine(post({ value: v }))).toEqual({ settingSaved: true });
    await actions.setDateFormat(post({ value: 'eu' }));
    await actions.setDefaultCaffeine(post({ value: 'decaf' }));
    expect(settings()).toMatchObject({ dateFormat: 'eu', defaultCaffeine: 'decaf' });
    expect(failure(await actions.setDateFormat(post({ value: 'zz' })))?.status).toBe(400);
    expect(failure(await actions.setDefaultCaffeine(post({ value: '' })))?.status).toBe(400);
    expect(settings()).toMatchObject({ dateFormat: 'eu', defaultCaffeine: 'decaf' });
    await actions.setDateFormat(post({ value: 'iso12' }));
    await actions.setDefaultCaffeine(post({ value: 'caffeinated' }));
  });
});

describe('account security block', () => {
  const shared = getSharedDb();
  const PW = 'correct horse battery';
  let n = 0;
  const mkAccount = (role: 'owner' | 'admin' | 'user', o: { password?: boolean; discord?: boolean } = {}) =>
    createAccount(shared, {
      username: `sec${++n}`, role, discordId: o.discord ? `d${n}` : null, passwordHash: o.password ? hashPassword(PW) : null
    });
  const mkSession = (accountId: number, ua = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) Firefox/120.0', createdAt = 1) =>
    Number(shared.prepare(
      `INSERT INTO sessions (token_hash, account_id, created_at, expires_at, last_seen_at, method, user_agent, needs_totp_setup) VALUES (?, ?, ?, ?, 1, 'password', ?, 0)`
    ).run(`h${Math.random()}`, accountId, createdAt, Date.now() + 1e6, ua).lastInsertRowid);
  const ev = (a: { id: number; role: string } | null, sessionId: number | null, fields: Record<string, string> = {}, search = '', edit = a !== null) => {
    const body = new FormData();
    for (const [k, v] of Object.entries(fields)) body.set(k, v);
    const deleted: string[] = [];
    return {
      params: { username: "x" },
      locals: { canEdit: edit, account: a, sessionId },
      url: new URL(`https://beans.example/account${search}`), request: new Request('http://localhost/account', { method: 'POST', body }),
      cookies: { get: () => 'tok', delete: (k: string) => deleted.push(k) }, getClientAddress: () => '1.2.3.4', deleted
    } as never;
  };
  const sessionCount = (id: number) => (shared.prepare(`SELECT COUNT(*) n FROM sessions WHERE account_id = ?`).get(id) as { n: number }).n;

  it('load: signed out redirects with the current path, another account gets 403, own account loads', async () => {
    const u = mkAccount('user', { password: true });
    expect(() => load(ev(null, null, {}, '?x=1', false))).toThrow(expect.objectContaining({ status: 303, location: '/login?redirectTo=' + encodeURIComponent('/account?x=1') }));
    expect(() => load(ev(u, mkSession(u.id), {}, '', false))).toThrow(expect.objectContaining({ status: 403 }));
    expect(await load(ev(u, mkSession(u.id)))).toMatchObject({ owner: true, username: u.username });
  });

  it('newUploadKey on a role-user account changes that account, not the site owner', async () => {
    const o = mkAccount('owner'), u = mkAccount('user');
    setSetting(shared, 'owner_username', o.username);
    expect(() => actions.newUploadKey(ev(u, null, {}, '', false))).toThrow(expect.objectContaining({ status: 401 }));
    await actions.newUploadKey(ev(u, null));
    expect(getAccount(shared, u.id)!.uploadKeyHash).toBeTruthy();
    expect(getAccount(shared, o.id)!.uploadKeyHash).toBeFalsy();
  });

  it('devices list marks This device and links outcomes', async () => {
    const u = mkAccount('user', { discord: true });
    const a = mkSession(u.id), b = mkSession(u.id, 'Mozilla/5.0 (Windows NT 10.0) Chrome/120');
    const s = ((await load(ev(u, b, {}, '?discord=taken'))) as { security: { devices: { id: number; current: boolean; device: string }[]; discord: string | null } }).security;
    expect(s.devices.find((d) => d.id === b)).toMatchObject({ current: true, device: 'Chrome on Windows' });
    expect(s.devices.find((d) => d.id === a)!.current).toBe(false);
    expect(s.discord).toBe('taken');
  });

  it('signOutSession ignores other accounts\' sessions', async () => {
    const u = mkAccount('user'), other = mkAccount('user');
    const mine = mkSession(u.id), cur = mkSession(u.id), theirs = mkSession(other.id);
    await actions.signOutSession(ev(u, cur, { sessionId: String(theirs) }));
    expect(sessionCount(other.id)).toBe(1);
    await actions.signOutSession(ev(u, cur, { sessionId: String(mine) }));
    expect(sessionCount(u.id)).toBe(1);
  });

  it('unlink refused without a password; remove password refused without Discord', async () => {
    const d = mkAccount('user', { discord: true }), p = mkAccount('user', { password: true });
    const fresh = (a: { id: number }) => mkSession(a.id, undefined, Date.now() - 60_000);
    expect(await actions.unlinkDiscord(ev(d, fresh(d)))).toMatchObject({ status: 400 });
    expect(await actions.removePassword(ev(p, fresh(p)))).toMatchObject({ status: 400 });
    expect(getAccount(shared, d.id)!.discordId).not.toBeNull();
    expect(getAccount(shared, p.id)!.passwordHash).not.toBeNull();
    const both = mkAccount('user', { discord: true, password: true });
    await actions.removePassword(ev(both, fresh(both)));
    expect(getAccount(shared, both.id)!.passwordHash).toBeNull();
    expect(await actions.unlinkDiscord(ev(both, fresh(both)))).toMatchObject({ status: 400 });
  });

  it('removing a password or unlinking Discord needs a recent sign-in', async () => {
    const REAUTH = { status: 400, data: { sec: 'For your security, sign in again to do this.' } };
    const both = mkAccount('user', { discord: true, password: true });
    const old = mkSession(both.id);
    expect(await actions.removePassword(ev(both, old))).toMatchObject(REAUTH);
    expect(await actions.unlinkDiscord(ev(both, old))).toMatchObject(REAUTH);
    expect(getAccount(shared, both.id)).toMatchObject({ discordId: expect.any(String), passwordHash: expect.any(String) });
    const fresh = mkSession(both.id, undefined, Date.now() - 60_000);
    expect(await actions.unlinkDiscord(ev(both, fresh))).toMatchObject({ secDone: 'Discord unlinked' });
    updateAccount(shared, both.id, { discordId: 'd1' });
    expect(await actions.removePassword(ev(both, fresh))).toMatchObject({ secDone: 'Password removed' });
  });

  it('wrong current password refused; right one, 12+ chars typed twice, saves', async () => {
    const u = mkAccount('user', { password: true });
    const set = (f: Record<string, string>) => actions.setPassword(ev(u, null, f)) as Promise<{ status?: number }>;
    expect((await set({ current: 'nope', password: 'a-new-long-password', confirm: 'a-new-long-password' })).status).toBe(400);
    expect((await set({ current: PW, password: 'short', confirm: 'short' })).status).toBe(400);
    expect((await set({ current: PW, password: 'a-new-long-password', confirm: 'different-long-one' })).status).toBe(400);
    const before = getAccount(shared, u.id)!.passwordHash;
    expect((await set({ current: PW, password: 'a-new-long-password', confirm: 'a-new-long-password' })).status).toBeUndefined();
    expect(getAccount(shared, u.id)!.passwordHash).not.toBe(before);
    const none = mkAccount('user', { discord: true });
    const keep = mkSession(none.id, undefined, Date.now()); mkSession(none.id);
    await actions.setPassword(ev(none, keep, { password: 'a-new-long-password', confirm: 'a-new-long-password' }));
    expect(sessionCount(none.id)).toBe(1); // other sessions ended, this one kept
    expect((shared.prepare(`SELECT id FROM sessions WHERE account_id = ?`).get(none.id) as { id: number }).id).toBe(keep);
    await actions.setPassword(ev(none, keep, { password: 'a-new-long-password', confirm: 'a-new-long-password' }));
    expect(getAccount(shared, none.id)!.passwordHash).not.toBeNull();
  });

  it('a passwordless account needs a recent sign-in to set a password', async () => {
    const none = mkAccount('user', { discord: true });
    const f = { password: 'a-new-long-password', confirm: 'a-new-long-password' };
    const old = mkSession(none.id);
    expect(await actions.setPassword(ev(none, old, f))).toMatchObject({ status: 400, data: { sec: 'For your security, sign in again to do this.' } });
    expect(getAccount(shared, none.id)!.passwordHash).toBeNull();
    const fresh = mkSession(none.id, undefined, Date.now() - 60_000);
    expect((await actions.setPassword(ev(none, fresh, f)) as { status?: number }).status).toBeUndefined();
    expect(getAccount(shared, none.id)!.passwordHash).not.toBeNull();
  });

  it('owner cannot turn off TOTP while a password is set', async () => {
    vi.stubEnv('TOTP_KEY', 'a'.repeat(64));
    const owner = mkAccount('owner', { password: true });
    updateAccount(shared, owner.id, { totpSecret: encryptSecret(base32Encode(Buffer.alloc(20, 7))) });
    const code = totpAt(Buffer.alloc(20, 7), currentStep() + 1);
    expect(await actions.turnOffTotp(ev(owner, null, { code }))).toMatchObject({ status: 400 });
    expect(getAccount(shared, owner.id)!.totpSecret).not.toBeNull();
    updateAccount(shared, owner.id, { passwordHash: null });
    expect(await actions.turnOffTotp(ev(owner, null, { code: '000000' }))).toMatchObject({ status: 400 });
    await actions.turnOffTotp(ev(owner, null, { code }));
    expect(getAccount(shared, owner.id)!.totpSecret).toBeNull();
  });

  it('signOutEverywhere ends this session too and clears trusted devices', async () => {
    const u = mkAccount('user');
    const cur = mkSession(u.id);
    mkSession(u.id);
    const t = trustDevice(shared, u.id);
    const e = ev(u, cur);
    expect(() => actions.signOutEverywhere(e)).toThrow(expect.objectContaining({ status: 303, location: '/login' }));
    expect(sessionCount(u.id)).toBe(0);
    expect(isTrusted(shared, u.id, t)).toBe(false);
    expect((e as unknown as { deleted: string[] }).deleted).toEqual(['bt_session']);
  });
});

describe('?/rename', () => {
  const session = (acct: { id: number }, createdAt = Date.now()) =>
    Number(getSharedDb().prepare(
      `INSERT INTO sessions (token_hash, account_id, created_at, expires_at, last_seen_at, method, user_agent, needs_totp_setup) VALUES (?, ?, ?, ?, 1, 'password', 'x', 0)`
    ).run(`h${Math.random()}`, acct.id, createdAt, Date.now() + 1e6).lastInsertRowid);
  const rn = (name: string, acct = user2(), sessionId = session(acct)) => {
    const body = new FormData();
    body.append('username', name);
    return { locals: { canEdit: true, account: acct, sessionId }, request: new Request('http://localhost/account', { method: 'POST', body }) } as never;
  };

  it('renames, redirects to the new account page, keeps the account id (sessions key on it)', async () => {
    const acct = user2();
    await expect(actions.rename(rn('Renamed-One'))).rejects.toMatchObject({ status: 303, location: '/users/renamed-one/account' });
    expect(getAccount(getSharedDb(), acct.id)!.username).toBe('renamed-one');
    await expect(actions.rename(rn('user2', acct))).rejects.toMatchObject({ status: 303 }); // taking the old name back
    expect(getAccount(getSharedDb(), acct.id)!.username).toBe('user2');
  });

  it('needs a recent sign-in', async () => {
    const acct = user2();
    expect(failure(await actions.rename(rn('fresh-name', acct, session(acct, 1))))).toMatchObject({ status: 400, data: { renameError: 'For your security, sign in again to do this.' } });
    expect(getAccount(getSharedDb(), acct.id)!.username).toBe('user2');
  });

  it('fails with the problem for a reserved name, and is 401 signed out', async () => {
    expect(failure(await actions.rename(rn('stats')))).toMatchObject({ status: 400, data: { renameError: 'That name is reserved' } });
    await expect(actions.rename({ locals: { account: null } } as never)).rejects.toMatchObject({ status: 401 });
  });
});

describe('?/visibility', () => {
  const vis = (fields: [string, string][], acct = user2(), canEdit = true) => {
    const body = new FormData();
    for (const [k, v] of fields) body.append(k, v);
    return { locals: { canEdit, account: acct }, request: new Request('http://localhost/account', { method: 'POST', body }) } as never;
  };
  const saved = () => getAccount(getSharedDb(), user2().id)!;

  it('saves visibility and the checked sections, kept while Private', async () => {
    expect(await actions.visibility(vis([['visibility', 'public'], ['section', 'stats'], ['section', 'gear']]))).toEqual({ visSaved: true });
    expect(saved()).toMatchObject({ visibility: 'public', publicSections: 'stats,gear' });
    await actions.visibility(vis([['visibility', 'private'], ['section', 'stats'], ['section', 'gear']]));
    expect(saved()).toMatchObject({ visibility: 'private', publicSections: 'stats,gear' });
    expect((load(event(true)) as unknown as { visibility: string; publicSections: string[] })).toMatchObject({ visibility: 'private', publicSections: ['stats', 'gear'] });
  });

  it('rejects unknown keys and a bad visibility, keeping the old values', async () => {
    for (const f of [[['visibility', 'public'], ['section', 'admin']], [['visibility', 'friends']]] as [string, string][][]) {
      expect(failure(await actions.visibility(vis(f)))?.status).toBe(400);
    }
    expect(saved()).toMatchObject({ visibility: 'private', publicSections: 'stats,gear' });
  });

  it('is 401 signed out', async () => {
    await expect(actions.visibility(vis([['visibility', 'public']], null as never, false))).rejects.toMatchObject({ status: 401 });
  });
});
