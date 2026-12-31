import { describe, it, expect, vi } from 'vitest';
import { renameSync } from 'node:fs';
import { isActionFailure } from '@sveltejs/kit';

// Own in-memory DB for this file (getDb is a per-account connection).
import { getDb } from '#lib/server/db.ts';
import ExcelJS from 'exceljs';
import { fixtureZip } from '#lib/server/fixtures/beanconqueror/fixture.ts';
import { MAX_UPLOAD_BYTES } from '#lib/server/beanConquerorJson.ts';
import { linkMarks } from '#lib/server/brewNow/outcome.ts';
import { getReviewFirst, setReviewFirst } from '#lib/server/bqUpload.ts';
import type { ImportChanges } from '#lib/server/beanconqueror.ts';
import { createCoffee } from '#lib/server/coffees.ts';
import { getSharedDb, setSetting } from '#lib/server/sharedDb.ts';
import { createAccount, findByUsername, getAccount, hashToken } from '#lib/server/accounts.ts';
import { lastImport, listImports } from '#lib/server/importBatches.ts';
import { bagZip } from '#lib/server/fixtures/beanconqueror/zipBags.ts';
import { commitBags } from '#lib/server/bagBatch.ts';
import { actions, load } from './+page.server';

vi.mock('node:fs', async (original) => {
  const actual = await original<typeof import('node:fs')>();
  return { ...actual, renameSync: vi.fn(actual.renameSync) };
});
vi.mock('#lib/server/brewNow/outcome.ts', () => ({ linkMarks: vi.fn(() => 0) }));

const user2 = () => findByUsername(getSharedDb(), 'user2') ?? createAccount(getSharedDb(), { username: 'user2', role: 'owner' });
const event = (canEdit: boolean) =>
  ({ params: { username: "x" }, locals: { canEdit, account: canEdit ? user2() : null }, url: new URL('https://beans.example/users/x/account/bean-conqueror'), request: new Request('http://localhost/account', { method: 'POST', body: new FormData() }) }) as never;

describe('bean-conqueror guard', () => {
  it('redirects a signed-out visitor to sign in, and gives another account a 403', () => {
    expect(() => load(event(false))).toThrow(expect.objectContaining({ status: 303, location: '/login?redirectTo=%2Fusers%2Fx%2Faccount%2Fbean-conqueror' }));
    const other = { params: { username: 'x' }, locals: { canEdit: false, account: user2() }, url: new URL('https://beans.example/users/x/account/bean-conqueror') } as never;
    expect(() => load(other)).toThrow(expect.objectContaining({ status: 403 }));
  });
});

function failure(result: unknown) {
  expect(isActionFailure(result)).toBe(true);
  return isActionFailure(result) ? { status: result.status, data: result.data } : null;
}

function post(fields: Record<string, string>, canEdit = true) {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  return { request: new Request('http://localhost/account', { method: 'POST', body }), locals: { canEdit } } as never;
}

describe('bean conqueror load', () => {
  it('returns the upload status and this request\'s origin for an admin', () => {
    const db = getDb();
    db.prepare(`INSERT INTO beanconqueror_brews (bc_uuid, has_flow_profile, bc_created_at, imported_at) VALUES ('11111111-1111-1111-1111-111111111111', 1, '2026-10-01T00:00:00Z', 'x')`).run();
    db.prepare(`INSERT INTO beanconqueror_brew_flows (bc_uuid, format, step_ms, points, weights, uploaded_at) VALUES ('11111111-1111-1111-1111-111111111111', 1, 100, 1, '[1]', 'x'), ('22222222-2222-2222-2222-222222222222', 1, 100, 1, '[1]', 'x')`).run();
    const data = load(event(true)) as unknown as { status: Record<string, unknown>; uploadUrl: string; lastImportedAt: string | null };
    expect(data.status).toMatchObject({ flows: 2, joined: 1, waiting: 1, brewsWithFlow: 1 });
    expect(data.uploadUrl).toBe('https://beans.example/');
    expect(data.lastImportedAt).toBeNull();
    expect(data).toMatchObject({ reviewFirst: true });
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

function upload(bytes: Uint8Array, name = 'Beanconqueror.zip', review = true) {
  const body = new FormData();
  body.set('file', new File([bytes as BlobPart], name));
  if (review) body.set('review', 'on');
  return { params: { username: 'x' }, request: new Request('http://localhost/account', { method: 'POST', body }), locals: { canEdit: true, account: user2() } } as never;
}

describe('newUploadKey for another account', () => {
  it('newUploadKey on a role-user account changes that account, not the site owner', async () => {
    const o = createAccount(getSharedDb(), { username: 'own1', role: 'owner' }), u = createAccount(getSharedDb(), { username: 'usr1', role: 'user' });
    setSetting(getSharedDb(), 'owner_username', o.username);
    await expect(async () => actions.newUploadKey({ ...(event(false) as object), locals: { canEdit: false, account: u } } as never)).rejects.toMatchObject({ status: 401 });
    await actions.newUploadKey({ ...(event(true) as object), locals: { canEdit: true, account: u } } as never);
    expect(getAccount(getSharedDb(), u.id)!.uploadKeyHash).toBeTruthy();
    expect(getAccount(getSharedDb(), o.id)!.uploadKeyHash).toBeFalsy();
  });
});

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
    getDb().prepare(`DELETE FROM coffees`).run();
    const r = (await actions.importBeanConqueror(upload(await fixtureZip(), 'x.zip', false))) as { success: true; changes: ImportChanges; auto: object };
    expect(r.success).toBe(true);
    expect(r.auto).toMatchObject({ created: expect.any(Number), waiting: expect.any(Number) });
    expect(getReviewFirst(getDb())).toBe(false);
    expect(r.changes).toMatchObject({ beans: { new: 10 }, brews: { new: 68 }, waters: { new: 17 } });
    const n = getDb().prepare(`SELECT COUNT(*) n FROM beanconqueror_brews WHERE bc_uuid IS NOT NULL`).get() as { n: number };
    expect(n.n).toBe(68);
    expect(linkMarks).toHaveBeenCalledTimes(1); // Brew now marks link to the brews just imported
  });

  it('redirects to review only when bags wait, and saves the ticked box', async () => {
    setReviewFirst(getDb(), false);
    getDb().prepare(`INSERT OR IGNORE INTO beanconqueror_beans (id, name, imported_at) VALUES ('bean-wait', 'Waiting', 'x')`).run();
    await expect(actions.importBeanConqueror(upload(await fixtureZip()))).rejects.toMatchObject({ status: 303, location: '/users/x/account/bean-conqueror/review' });
    expect(getReviewFirst(getDb())).toBe(true);
    getDb().prepare(`UPDATE beanconqueror_beans SET dismissed_at = 'x' WHERE coffee_id IS NULL`).run();
    expect(await actions.importBeanConqueror(upload(await fixtureZip()))).toMatchObject({ success: true, auto: null });
  });

  it('under "view as" the import records the admin, not the account', async () => {
    const admin = findByUsername(getSharedDb(), 'viewer') ?? createAccount(getSharedDb(), { username: 'viewer', role: 'admin' });
    const event = upload(new Uint8Array(await (await bagZip([{ id: 'viewed' }])).arrayBuffer())) as unknown as { locals: App.Locals };
    event.locals.actingAdmin = admin;
    await expect(actions.importBeanConqueror(event as never)).rejects.toMatchObject({ status: 303 });
    expect(listImports(getDb())[0].actor).toBe('viewer');
  });

  it('goes to review even when the export could not be kept, which is told there', async () => {
    vi.mocked(renameSync).mockImplementationOnce(() => { throw new Error('disk full'); });
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    const bytes = new Uint8Array(await (await bagZip([{ id: 'unkept' }])).arrayBuffer());
    await expect(actions.importBeanConqueror(upload(bytes))).rejects.toMatchObject({ status: 303, location: '/users/x/account/bean-conqueror/review' });
    expect(lastImport(getDb())).toMatchObject({ keptFailed: true });
  });

  it('a failed import does not change the choice', async () => {
    setReviewFirst(getDb(), true);
    failure(await actions.importBeanConqueror(upload(new TextEncoder().encode('hi'), 'x.txt', false)));
    expect(getReviewFirst(getDb())).toBe(true);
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
  it('returns the waiting count and the last coffee batch', async () => {
    const data = () => load(event(true)) as { untracked: number; lastBatch: { created: number; linked: number } | null };
    const before = data().untracked;
    getDb().prepare(`INSERT INTO beanconqueror_beans (id, name, imported_at) VALUES ('bean-u', 'Unmatched', '2026-10-01')`).run();
    expect(data().untracked).toBe(before + 1);
    await actions.importBeanConqueror(upload(new Uint8Array(await (await bagZip([{ id: 'batched' }])).arrayBuffer()), 'b.zip', false));
    expect(data()).toMatchObject({ untracked: before + 1, lastBatch: { created: 1, linked: 0 } });
  });
});

describe('not yet tracked: actions', () => {
  it('linkBeanConqueror rejects a signed-out request with 401', async () => {
    await expect(actions.linkBeanConqueror(post({}, false))).rejects.toMatchObject({ status: 401 });
  });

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
});

describe('?/undoBatch', () => {
  it('401s signed out and says why it cannot undo', async () => {
    await expect(actions.undoBatch(post({ id: '1' }, false))).rejects.toMatchObject({ status: 401 });
    expect(failure(await actions.undoBatch(post({ id: '999999' })))).toEqual({ status: 400, data: { error: 'It is too late to undo that.' } });
  });
});

describe('?/undoBatch on a batch', () => {
  it('undoes a coffee batch once, and never an import record', async () => {
    getDb().prepare(`INSERT INTO beanconqueror_beans (id, name, roaster, imported_at) VALUES ('bean-undo', 'Undo me', 'R', 'x')`).run();
    const { batchId } = commitBags(getDb(), [{ bagId: 'bean-undo', stage: 'backlog' }]);
    const importId = listImports(getDb())[0].id;
    expect(failure(await actions.undoBatch(post({ id: String(importId) })))).toEqual({ status: 400, data: { error: 'It is too late to undo that.' } });
    expect(await actions.undoBatch(post({ id: String(batchId) }))).toEqual({ removed: 1, unlinked: 0, kept: 0 });
    expect(failure(await actions.undoBatch(post({ id: String(batchId) })))).toEqual({ status: 400, data: { error: 'That was already undone.' } });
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
