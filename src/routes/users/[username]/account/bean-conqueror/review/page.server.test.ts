import { describe, it, expect, vi, beforeAll } from 'vitest';
import { isActionFailure } from '@sveltejs/kit';
import { getDb, currentAccountId, setTestAccount } from '#lib/server/db.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { createAccount, updateAccount } from '#lib/server/accounts.ts';
import { bqUpload } from '#lib/server/bqUpload.ts';
import { forgetSize } from '#lib/server/accountSize.ts';
import { markStep, startSetup } from '#lib/server/setup.ts';
import { saveReadScales, setBqScale, readScale } from '#lib/server/bqScales.ts';
import { bagZip } from '#lib/server/fixtures/beanconqueror/zipBags.ts';
import { actions, load } from './+page.server';

vi.mock('#lib/server/brewNow/outcome.ts', () => ({ linkMarks: vi.fn(() => 0) }));

const account = createAccount(getSharedDb(), { username: 'rev', role: 'user' });
beforeAll(() => setTestAccount(account.id));

const page = (search = '', canEdit = true) =>
  ({
    params: { username: 'rev' }, locals: { canEdit, account: canEdit ? account : null },
    url: new URL(`https://x/users/rev/account/bean-conqueror/review${search}`)
  }) as never;
const post = (fields: Record<string, string>, canEdit = true) => {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  return { params: { username: 'rev' }, locals: { canEdit, account: canEdit ? account : null }, request: new Request('http://x/review', { method: 'POST', body }) } as never;
};
const failed = (r: unknown) => (isActionFailure(r) ? { status: r.status, data: r.data } : r);
type Data = { bags: { id: string }[]; coffees: { coffee_name: string }[]; lastImport: unknown; aboveMax: string[]; lastBatch: unknown; next: unknown };
const data = (search = '') => load(page(search)) as unknown as Data;
const coffeeCount = () => (getDb().prepare(`SELECT COUNT(*) n FROM coffees`).get() as { n: number }).n;
const rows = (...ids: string[]) => JSON.stringify(ids.map((bagId) => ({ bagId, stage: 'backlog' })));

describe('review: owner only', () => {
  it('refuses a signed-out visitor and another account on load', () => {
    expect(() => load(page('', false))).toThrow(expect.objectContaining({ status: 303 }));
    const other = { params: { username: 'rev' }, locals: { canEdit: false, account }, url: new URL('https://x/users/rev/account/bean-conqueror/review') } as never;
    expect(() => load(other)).toThrow(expect.objectContaining({ status: 403 }));
  });
  it.each(['createBags', 'bagPrefill', 'create', 'dismissBeanConqueror', 'undismissBeanConqueror'] as const)('%s 401s', async (name) => {
    await expect((async () => actions[name](post({}, false)))()).rejects.toMatchObject({ status: 401 });
  });
});

describe('review: load and actions', () => {
  it('lists the waiting bags with the last import, then creates', async () => {
    await bqUpload(getDb(), await bagZip([{ id: 'a' }, { id: 'b' }]), { actor: 'rev', review: true });
    expect(data().bags.map((b) => b.id).sort()).toEqual(['a', 'b']);
    expect(data()).toMatchObject({ lastImport: { id: expect.any(Number) }, lastBatch: null, next: null, roasters: [], linkableCoffees: [] });

    const r = (await actions.createBags(post({ rows: rows('a') }))) as { batchId: number };
    expect(r).toEqual({ batchId: expect.any(Number), created: 1, linked: 0 });
    expect(data()).toMatchObject({ lastBatch: { id: r.batchId, created: 1 } });
    expect(data().coffees.map((c) => c.coffee_name)).toEqual(['a']);

    expect(failed(await actions.createBags(post({ rows: rows('a') })))).toEqual({ status: 400, data: { error: 'a: it is already linked to a coffee' } });
    getDb().prepare(`DELETE FROM coffees`).run(); // back to nothing for the tests below
  });

  it('says when the last export had a rating above the maximum', () => {
    expect(data().aboveMax).toEqual([]);
    const scales = { bean: readScale(10, 1, [7]), brew: readScale(10, 1, []) };
    saveReadScales(getDb(), scales);
    setBqScale(getDb(), 'bean', { max: 5, step: 1 });
    saveReadScales(getDb(), scales); // the next import, with the override in place
    expect(data().aboveMax).toEqual([expect.stringContaining('a rating of 7, above the maximum you set (5)')]);
  });

  it('bagPrefill answers for a waiting bag only', async () => {
    expect(await actions.bagPrefill(post({ id: 'b', stage: 'open' }))).toMatchObject({ prefill: { coffee_name: 'b', status: 'open' } });
    expect(failed(await actions.bagPrefill(post({ id: 'nope', stage: 'open' })))).toEqual({ status: 400, data: { error: 'That bag is no longer waiting' } });
  });

  it.each([[''], ['not json'], ['{}']])('rows %j is a 400 that writes nothing', async (raw) => {
    expect(failed(await actions.createBags(post(raw ? { rows: raw } : {})))).toEqual({ status: 400, data: { error: 'That list of bags could not be read' } });
    expect(coffeeCount()).toBe(0);
  });

  it('create with a beanconqueror_id creates the coffee and links the bag', async () => {
    const before = coffeeCount();
    const r = (await actions.create(post({ beanconqueror_id: 'b', roaster: 'Acme', coffee_name: 'From the form' }))) as { id: number };
    expect(coffeeCount()).toBe(before + 1);
    expect(getDb().prepare(`SELECT coffee_id FROM beanconqueror_beans WHERE id = 'b'`).get()).toEqual({ coffee_id: r.id });
    getDb().prepare(`DELETE FROM coffees WHERE id = ?`).run(r.id);
    getDb().prepare(`UPDATE beanconqueror_beans SET coffee_id = NULL WHERE id = 'b'`).run();
  });

  it('refuses over the size limit', async () => {
    updateAccount(getSharedDb(), account.id, { sizeLimitMb: 0 });
    forgetSize(currentAccountId());
    expect(failed(await actions.createBags(post({ rows: rows('b') })))).toEqual({
      status: 400, data: { error: 'This account is over its 0 MB limit. Ask an admin to raise it.' }
    });
    expect(coffeeCount()).toBe(0);
    updateAccount(getSharedDb(), account.id, { sizeLimitMb: 250 });
  });

  it('dismiss and undismiss move a bag out of and back into the list; 400s without an id', async () => {
    expect(await actions.dismissBeanConqueror(post({ id: 'b' }))).toEqual({ success: true });
    expect(data().bags.map((x) => x.id)).not.toContain('b');
    expect(await actions.undismissBeanConqueror(post({ id: 'b' }))).toEqual({ success: true });
    expect(data().bags.map((x) => x.id)).toContain('b');
    expect(failed(await actions.dismissBeanConqueror(post({})))).toMatchObject({ status: 400 });
    expect(failed(await actions.undismissBeanConqueror(post({})))).toMatchObject({ status: 400 });
  });

  it('next is offered only from setup: the next open step, then coffees and Finish', () => {
    expect(data('?from=setup').next).toBeNull(); // not a wizard account
    startSetup(getDb());
    markStep(getDb(), 'import');
    expect(data().next).toBeNull();
    expect(data('?FROM=Setup').next).toEqual({ url: '/users/rev/setup?step=coffee', last: false });
    markStep(getDb(), 'coffee');
    expect(data('?from=setup').next).toEqual({ url: '/users/rev/coffees', last: true });
  });
});
