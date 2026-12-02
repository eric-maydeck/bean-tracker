import { describe, it, expect, vi } from 'vitest';
import { isActionFailure } from '@sveltejs/kit';

// Own in-memory DB for this file (getDb is a per-account connection).
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { createAccount, findByUsername } from '#lib/server/accounts.ts';
import { brewingZone, localDate } from '#lib/localDate.ts';
import { localToday } from '#lib/server/localToday.ts';
import { actions, load } from './+page.server';

const user2 = () => findByUsername(getSharedDb(), 'user2') ?? createAccount(getSharedDb(), { username: 'user2', role: 'owner' });
const event = (canEdit: boolean) =>
  ({ params: { username: "x" }, locals: { canEdit, account: canEdit ? user2() : null }, url: new URL('https://beans.example/users/x/account/time'), request: new Request('http://localhost/account', { method: 'POST', body: new FormData() }) }) as never;

describe('time guard', () => {
  it('redirects a signed-out visitor to sign in, and gives another account a 403', () => {
    expect(() => load(event(false))).toThrow(expect.objectContaining({ status: 303, location: '/login?redirectTo=%2Fusers%2Fx%2Faccount%2Ftime' }));
    const other = { params: { username: 'x' }, locals: { canEdit: false, account: user2() }, url: new URL('https://beans.example/users/x/account/time') } as never;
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

describe('time settings', () => {
  type Settings = { settings: { brewingZone: string; displayZone: string; dateFormat: string }; zones: { value: string; label: string }[] };
  const settings = () => (load(event(true)) as unknown as Settings).settings;

  it('load returns the settings and a zone list that includes UTC', () => {
    const d = load(event(true)) as unknown as Settings;
    expect(d.settings).toMatchObject({ displayZone: 'browser', dateFormat: 'iso12' });
    const v = d.zones.map((z) => z.value);
    expect(v).toContain('UTC');
    expect(v).not.toContain('browser'); // the display select adds it first; a duplicate key breaks the page
    expect(new Set(v).size).toBe(v.length);
    expect(v).toContain('America/Denver');
  });

  it('signed out is 401', async () => {
    for (const a of ['setBrewingZone', 'setDisplayZone', 'setDateFormat'] as const)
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

  it('date format saves; junk is a 400', async () => {
    for (const v of ['iso24', 'us', 'eu', 'iso12']) expect(await actions.setDateFormat(post({ value: v }))).toEqual({ settingSaved: true });
    await actions.setDateFormat(post({ value: 'eu' }));
    expect(settings()).toMatchObject({ dateFormat: 'eu' });
    expect(failure(await actions.setDateFormat(post({ value: 'zz' })))?.status).toBe(400);
    expect(settings()).toMatchObject({ dateFormat: 'eu' });
    await actions.setDateFormat(post({ value: 'iso12' }));
  });
});
