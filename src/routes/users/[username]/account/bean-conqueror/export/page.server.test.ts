import { rmSync } from 'node:fs';
import JSZip from 'jszip';
import { beforeEach, describe, expect, it } from 'vitest';
import { isActionFailure } from '@sveltejs/kit';
import { getDb } from '#lib/server/db.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { createAccount, findByUsername } from '#lib/server/accounts.ts';
import { listAudit } from '#lib/server/audit.ts';
import { createCoffee } from '#lib/server/coffees.ts';
import { keepExport, keptPath } from '#lib/server/keptExport.ts';
import type { ExportView, Pick } from '#lib/bqExportRows.ts';
import { AUDIT_ACTION, auditDetailText } from '#lib/adminLabels.ts';
import { actions, load } from './+page.server';
import { GET } from './download/+server';

const owner = () => findByUsername(getSharedDb(), 'exporter') ?? createAccount(getSharedDb(), { username: 'exporter', role: 'owner' });
const url = (q = '') => new URL(`https://beans.example/users/exporter/account/bean-conqueror/export${q}`);
const event = (over: Record<string, unknown> = {}) =>
  ({ params: { username: 'exporter' }, locals: { canEdit: true, account: owner() }, url: url(), ...over }) as never;
const post = (picks: unknown) => {
  const body = new FormData();
  body.set('picks', typeof picks === 'string' ? picks : JSON.stringify(picks));
  return event({ request: new Request('http://localhost/x', { method: 'POST', body }) });
};
const view = async () => ((await load(event())) as { view: ExportView | null }).view!;
const picksOf = (v: ExportView): Pick[] =>
  [...v.coffees.flatMap((c) => c.rows), ...v.newBeans].map(({ key, sig, ticked }) => ({ key, sig, ticked }));

async function keep() {
  const zip = new JSZip();
  zip.file('Beanconqueror.json', JSON.stringify({ BEANS: [], BREWS: [] }), { date: new Date(Date.UTC(2026, 11, 20, 9, 14)) });
  await keepExport(getDb(), owner().id, await zip.generateAsync({ type: 'uint8array' }), 1);
}

beforeEach(() => {
  rmSync(keptPath(owner().id), { force: true });
  getDb().exec('DELETE FROM coffees');
  createCoffee(getDb(), {
    roaster: 'Acme', coffee_name: 'Alpha', origin: null, roast_level: null, processing: null, amount_g: 250, cost: 20,
    roast_date: '2026-12-01', frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null,
    image_url: null, product_url: null
  });
});

describe('export to bq gates', () => {
  it('sends a signed-out visitor to sign in and refuses another account', async () => {
    await expect(load(event({ locals: { canEdit: false, account: null } }))).rejects.toMatchObject({ status: 303 });
    await expect(load(event({ locals: { canEdit: false, account: owner() } }))).rejects.toMatchObject({ status: 403 });
    await expect(actions.saveChoices(event({ locals: { canEdit: false, account: null } }))).rejects.toMatchObject({ status: 401 });
  });
});

describe('export to bq page', () => {
  it('loads null without a kept export, and the rows with one', async () => {
    expect(await view()).toBeNull();
    await keep();
    expect((await view()).newBeans.map((n) => n.name)).toEqual(['Alpha']);
  });

  it('saves the choices and returns the counts and the list', async () => {
    await keep();
    expect(await actions.saveChoices(post(picksOf(await view())))).toMatchObject({ changes: 0, newBeans: 1, list: expect.any(String) });
  });

  it('fails a stale or unreadable list with the message', async () => {
    await keep();
    const picks = picksOf(await view());
    for (const bad of [[{ ...picks[0], sig: 'old' }], 'not json']) {
      const out = await actions.saveChoices(post(bad));
      expect(isActionFailure(out) && out.status).toBe(400);
      expect(isActionFailure(out) && out.data).toMatchObject({ error: expect.stringContaining('changed since this list loaded') });
    }
  });
});

describe('export to bq download', () => {
  const get = (q = '') => GET(event({ url: new URL(`${url().href}/download${q}`) }));

  it('sends the zip BQ imports and logs the counts', async () => {
    await keep();
    const res = await get();
    expect(res.headers.get('Content-Type')).toBe('application/zip');
    expect(res.headers.get('Content-Disposition')).toBe('attachment; filename="Beanconqueror.zip"');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const zip = await JSZip.loadAsync(await res.arrayBuffer());
    expect(JSON.parse(await zip.file('Beanconqueror.json')!.async('string')).BEANS).toHaveLength(1);
    expect(listAudit(getSharedDb(), { accountId: owner().id })[0]).toMatchObject({
      action: 'bq_export', actorName: 'exporter', detail: { changes: 0, newBeans: 1 }
    });
    expect(AUDIT_ACTION.bq_export).toBe('Exported to BQ');
    expect(auditDetailText({ changes: 0, newBeans: 1 })).toBe('Changes: 0 · New beans: 1');
  });

  it('refuses with the message: nothing kept, a list that no longer matches, nothing ticked', async () => {
    await expect(get()).rejects.toMatchObject({ status: 400, body: { message: expect.stringContaining('Import one first') } });
    await keep();
    await expect(get('?list=old')).rejects.toMatchObject({ status: 400, body: { message: expect.stringContaining('changed since') } });
    await actions.saveChoices(post(picksOf(await view()).map((p) => ({ ...p, ticked: false }))));
    await expect(get()).rejects.toMatchObject({ status: 400, body: { message: 'Nothing is selected to export.' } });
  });
});
