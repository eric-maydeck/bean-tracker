import { beforeEach, describe, expect, it } from 'vitest';
import { isActionFailure } from '@sveltejs/kit';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { createAccount, findByUsername } from '#lib/server/accounts.ts';
import { getDb } from '#lib/server/db.ts';
import { getRatingSettings } from '#lib/server/coffeeRating.ts';
import { getActiveAlerts } from '#lib/server/alerts.ts';
import { bqScaleOverrides, readScale, saveReadScales } from '#lib/server/bqScales.ts';
import { actions, load } from './+page.server';

const acct = () => findByUsername(getSharedDb(), 'rater') ?? createAccount(getSharedDb(), { username: 'rater', role: 'owner' });
const url = new URL('https://beans.example/users/x/account/ratings');
const loadAs = (canEdit: boolean, account: unknown) => load({ params: { username: 'x' }, locals: { canEdit, account }, url } as never);
type Data = { settings: ReturnType<typeof getRatingSettings>; hasBq: boolean; bq: Record<'bean' | 'brew', { inUse: { max: number; step: number }; source: string }> };
const data = () => loadAs(true, acct()) as unknown as Data;

const FIELDS = { siteOn: 'true', scale: '100', zero: 'unrated', showOnPages: '', comments: 'private', wins: 'site', shownOn: 'bq',
  sendRating: 'off', sendComment: 'off', sendZero: 'skip' };
const save = async (fields: Record<string, string | undefined> = {}, canEdit = true, actingAdmin: object | null = null) => {
  const body = new FormData();
  for (const [k, v] of Object.entries({ ...FIELDS, ...fields })) if (v !== undefined) body.append(k, v);
  return actions.default({ locals: { canEdit, account: canEdit ? acct() : null, actingAdmin }, request: new Request(url, { method: 'POST', body }) } as never);
};
const refused = async (fields: Record<string, string | undefined>) => {
  const r = await save(fields);
  expect(isActionFailure(r), JSON.stringify(fields)).toBe(true);
  const f = r as unknown as { status: number; data: { ratingsError: string } };
  expect(f.status).toBe(400);
  return f.data.ratingsError;
};
const stored = () => ({ settings: getRatingSettings(getDb()), bq: bqScaleOverrides(getDb()) });

function imported() {
  saveReadScales(getDb(), { bean: readScale(10, 1, [8]), brew: readScale(10, 0.5, [8]) });
  getDb().prepare(`INSERT OR IGNORE INTO beanconqueror_beans (id, name, rating, imported_at) VALUES ('b', 'Bean', 8, '2026-01-01')`).run();
}

beforeEach(() => {
  getDb().exec(`DELETE FROM app_meta WHERE key IN ('rating_settings', 'bq_rating_scales'); DELETE FROM beanconqueror_beans`);
});

describe('load', () => {
  it('gives the owner the settings and BQ state, and refuses visitors like the other account pages', () => {
    expect(data()).toMatchObject({ settings: { siteOn: false, scale: null }, hasBq: false, bq: { bean: { source: 'unread' } } });
    expect(() => loadAs(false, null)).toThrow(expect.objectContaining({ status: 303 }));
    expect(() => loadAs(false, acct())).toThrow(expect.objectContaining({ status: 403 }));
  });
});

describe('save', () => {
  it('tells the person when an admin viewing as them saves, once while it shows, and not for a refused or own save', async () => {
    const said = () => getActiveAlerts(getDb()).map((a) => a.message);
    const admin = { username: 'ada', displayName: 'Ada' };
    await save();
    await save({ scale: 'nope' }, true, admin);
    expect(said()).toEqual([]);
    await save({}, true, admin);
    await save({ scale: '5' }, true, admin);
    expect(said()).toEqual(['Ada changed your ratings settings.']);
  });

  it('round-trips every field', async () => {
    imported();
    expect(await save({
      scale: 'custom', min: '0', max: '6', step: '0.5', zero: 'score', showOnPages: 'false', comments: 'public', wins: 'bq', shownOn: 'own',
      sendRating: 'always', sendComment: 'replace', sendZero: 'both'
    })).toEqual({ ratingsSaved: true });
    expect(data().settings).toEqual({
      siteOn: true, scale: 'custom', custom: { min: 0, max: 6, step: 0.5 }, zeroIsScore: true,
      showOnPages: false, commentsPublic: true, wins: 'bq', shownOn: 'own',
      sendRating: 'always', sendComment: 'replace', sendZero: 'both'
    });
    await save({ showOnPages: 'true' });
    expect(data().settings).toMatchObject({ scale: '100', custom: { min: 0, max: 6, step: 0.5 }, showOnPages: true }); // custom kept
  });

  it('leaves what was not picked unpicked', async () => {
    await save({ scale: '' });
    expect(data().settings).toMatchObject({ siteOn: true, scale: null, showOnPages: null });
  });

  it('saves the settings and both BQ scales together, then removes an override', async () => {
    imported();
    await save({ beanScale: 'set', beanMax: '20', beanStep: '1', brewScale: 'set', brewMax: '50', brewStep: '0.25' });
    expect(stored()).toMatchObject({ settings: { siteOn: true }, bq: { bean: { max: 20, step: 1 }, brew: { max: 50, step: 0.25 } } });
    await save({ beanScale: 'bq' });
    expect(stored().bq).toEqual({ bean: undefined, brew: { max: 50, step: 0.25 } });
  });

  it('refuses bad or missing values with a message, changing nothing', async () => {
    imported();
    const before = stored();
    for (const k of Object.keys(FIELDS)) expect(await refused({ [k]: undefined })).toMatch(/Reload the page/);
    for (const bad of [
      { siteOn: 'yes' }, { scale: '7' }, { zero: 'x' }, { showOnPages: 'x' }, { comments: 'x' }, { wins: 'x' }, { shownOn: 'x' },
      { beanScale: 'x' }, { sendRating: 'x' }, { sendComment: 'x' }, { sendZero: 'x' }
    ]) expect(await refused(bad)).toMatch(/Reload the page/);
    expect(await refused({ scale: 'custom' })).toBe('Minimum, maximum and step must all be numbers.');
    expect(await refused({ scale: 'custom', min: '', max: '5', step: '1' })).toBe('Minimum, maximum and step must all be numbers.');
    expect(await refused({ scale: 'custom', min: '0', max: '5', step: '3' })).toBe('The step must divide the range exactly.');
    expect(await refused({ beanScale: 'set', beanMax: 'ten', beanStep: '1' })).toMatch(/maximum must be a whole number/);
    expect(await refused({ beanScale: 'set', beanMax: '10' })).toMatch(/step must be one of/);
    // One refused scale takes the settings and the other scale with it.
    expect(await refused({ beanScale: 'set', beanMax: '20', beanStep: '1', brewScale: 'set', brewMax: '5', brewStep: '2' })).toMatch(/step/);
    expect(stored()).toEqual(before);
  });

  it('refuses a BQ scale before any import, even null', async () => {
    expect(await refused({ beanScale: 'bq' })).toMatch(/Import from Bean Conqueror first/);
    expect(stored().settings.siteOn).toBe(false);
  });

  it('is 401 signed out', async () => {
    await expect(save({}, false)).rejects.toMatchObject({ status: 401 });
  });
});
