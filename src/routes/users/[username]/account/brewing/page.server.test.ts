import { describe, it, expect, vi } from 'vitest';
import { isActionFailure } from '@sveltejs/kit';

// Own in-memory DB for this file (getDb is a per-account connection).
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { createAccount, findByUsername } from '#lib/server/accounts.ts';
import { getDb, getHouseholdSize, setHouseholdSize } from '#lib/server/db.ts';
import { getRoastCard } from '#lib/server/roastLevels.ts';
import { actions, load } from './+page.server';

const user2 = () => findByUsername(getSharedDb(), 'user2') ?? createAccount(getSharedDb(), { username: 'user2', role: 'owner' });
const event = (canEdit: boolean) =>
  ({ params: { username: "x" }, locals: { canEdit, account: canEdit ? user2() : null }, url: new URL('https://beans.example/users/x/account/brewing'), request: new Request('http://localhost/account', { method: 'POST', body: new FormData() }) }) as never;

describe('brewing guard', () => {
  it('redirects a signed-out visitor to sign in, and gives another account a 403', () => {
    expect(() => load(event(false))).toThrow(expect.objectContaining({ status: 303, location: '/login?redirectTo=%2Fusers%2Fx%2Faccount%2Fbrewing' }));
    const other = { params: { username: 'x' }, locals: { canEdit: false, account: user2() }, url: new URL('https://beans.example/users/x/account/brewing') } as never;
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

describe('default caffeine filter', () => {
  it('saves a known value, 400s on junk, and load returns it; signed out is 401', async () => {
    expect((load(event(true)) as { defaultCaffeine: string }).defaultCaffeine).toBe('caffeinated');
    for (const v of ['decaf', 'all', 'caffeinated']) expect(await actions.setDefaultCaffeine(post({ value: v }))).toEqual({ settingSaved: true });
    await actions.setDefaultCaffeine(post({ value: 'decaf' }));
    expect((load(event(true)) as { defaultCaffeine: string }).defaultCaffeine).toBe('decaf');
    expect(failure(await actions.setDefaultCaffeine(post({ value: '' })))?.status).toBe(400);
    expect((load(event(true)) as { defaultCaffeine: string }).defaultCaffeine).toBe('decaf');
    await expect(actions.setDefaultCaffeine(post({ value: 'all' }, false))).rejects.toMatchObject({ status: 401 });
  });
});

describe('?/saveRoastLevels', () => {
  const card = () => getRoastCard(getDb());
  const name = (step: number) => card().levels.find((l) => l.degrees === step)!.name;

  it('load returns the card; a signed-out request is 401', async () => {
    expect((load(event(true)) as unknown as { roast: unknown }).roast).toEqual(card());
    await expect(actions.saveRoastLevels(post({ half: 'up' }, false))).rejects.toMatchObject({ status: 401 });
    expect(card().half).toBe('on');
  });

  it('saves a rename and a mode; an absent name keeps its own', async () => {
    expect(await actions.saveRoastLevels(post({ half: 'keep', 'name-2': 'Scandi' }))).toEqual({ roastSaved: true });
    expect([card().half, name(2), name(1.5)]).toEqual(['keep', 'Scandi', 'Nordic Light']);
    await actions.saveRoastLevels(post({ half: 'on', 'name-2': 'Nordic' }));
    expect([card().half, name(2)]).toEqual(['on', 'Nordic']);
  });

  it('400s with the message on a bad mode or name', async () => {
    const bad: [Record<string, string>, string][] = [
      [{ half: 'sideways' }, 'Unknown half-step choice'],
      [{ 'name-2': 'Scandi' }, 'Unknown half-step choice'],
      [{ half: 'on', 'name-2': '' }, 'Give this level a name'],
      [{ half: 'on', 'name-2': 'light' }, 'Two levels have this name']
    ];
    for (const [fields, roastError] of bad) expect(failure(await actions.saveRoastLevels(post(fields)))).toEqual({ status: 400, data: { roastError } });
    expect([card().half, name(2)]).toEqual(['on', 'Nordic']);
  });
});
