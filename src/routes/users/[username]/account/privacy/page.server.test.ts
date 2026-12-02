import { describe, it, expect, vi } from 'vitest';
import { isActionFailure } from '@sveltejs/kit';

// Own in-memory DB for this file (getDb is a per-account connection).
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { createAccount, findByUsername, getAccount } from '#lib/server/accounts.ts';
import { getDb } from '#lib/server/db.ts';
import { getCostHiding } from '#lib/server/costHiding.ts';
import { actions, load } from './+page.server';

const user2 = () => findByUsername(getSharedDb(), 'user2') ?? createAccount(getSharedDb(), { username: 'user2', role: 'owner' });
const event = (canEdit: boolean) =>
  ({ params: { username: "x" }, locals: { canEdit, account: canEdit ? user2() : null }, url: new URL('https://beans.example/users/x/account/privacy'), request: new Request('http://localhost/account', { method: 'POST', body: new FormData() }) }) as never;

describe('privacy guard', () => {
  it('redirects a signed-out visitor to sign in, and gives another account a 403', () => {
    expect(() => load(event(false))).toThrow(expect.objectContaining({ status: 303, location: '/login?redirectTo=%2Fusers%2Fx%2Faccount%2Fprivacy' }));
    const other = { params: { username: 'x' }, locals: { canEdit: false, account: user2() }, url: new URL('https://beans.example/users/x/account/privacy') } as never;
    expect(() => load(other)).toThrow(expect.objectContaining({ status: 403 }));
  });
});

function failure(result: unknown) {
  expect(isActionFailure(result)).toBe(true);
  return isActionFailure(result) ? { status: result.status, data: result.data } : null;
}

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

const post = (fields: [string, string][], acct: unknown = user2(), canEdit = true) => {
  const body = new FormData();
  for (const [k, v] of fields) body.append(k, v);
  return { locals: { canEdit, account: acct }, request: new Request('http://localhost/account', { method: 'POST', body }) } as never;
};

describe('?/costs', () => {
  it('saves the parent and both children, and load reports them', async () => {
    expect(await actions.costs(post([['all', 'on'], ['stats', 'on']]))).toEqual({ costsSaved: true });
    expect(getCostHiding(getDb())).toEqual({ all: true, backlog: false, stats: true });
    expect((load(event(true)) as unknown as { costs: unknown }).costs).toEqual({ all: true, backlog: false, stats: true });
    await actions.costs(post([['backlog', 'on']])); // children kept while the parent is off
    expect(getCostHiding(getDb())).toEqual({ all: false, backlog: true, stats: false });
  });
  it('is 401 signed out', async () => {
    await expect(actions.costs(post([], null, false))).rejects.toMatchObject({ status: 401 });
  });
});

describe('?/help', () => {
  const until = () => getAccount(getSharedDb(), user2().id)!.helpUntil;
  it('turns on with a length, reads back, and off clears', async () => {
    expect(await actions.help(post([['help', 'on'], ['length', '7d']]))).toEqual({ helpSaved: true });
    expect(until()! - Date.now()).toBeGreaterThan(6.9 * 86_400_000);
    expect((load(event(true)) as unknown as { help: { until: number } }).help.until).toBe(until());
    expect((load(event(true)) as unknown as { help: { length: string } }).help.length).toBe('7d'); // a saved 7d reloads as 7d
    await actions.help(post([['help', 'on'], ['length', '24h']]));
    expect((load(event(true)) as unknown as { help: { length: string } }).help.length).toBe('24h');
    await actions.help(post([['help', 'on'], ['length', 'always']]));
    expect((load(event(true)) as unknown as { help: { always: boolean } }).help.always).toBe(true);
    await actions.help(post([]));
    expect(until()).toBeNull();
  });
  it('rejects an unknown length and is 401 signed out', async () => {
    expect(failure(await actions.help(post([['help', 'on'], ['length', '3d']])))?.status).toBe(400);
    expect(until()).toBeNull();
    await expect(actions.help(post([], null, false))).rejects.toMatchObject({ status: 401 });
  });
});
