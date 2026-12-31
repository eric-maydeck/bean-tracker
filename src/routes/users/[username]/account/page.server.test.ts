import { describe, it, expect } from 'vitest';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { createAccount, findByUsername, updateAccount } from '#lib/server/accounts.ts';
import { getDb, setBrewingZone, setDateFormat, setHouseholdSize } from '#lib/server/db.ts';
import { setCostHiding } from '#lib/server/costHiding.ts';
import { getRatingSettings, saveRatingSettings } from '#lib/server/coffeeRating.ts';
import { setVisibility } from '#lib/server/visibility.ts';
import { importBeanConquerorData } from '#lib/server/beanconqueror.ts';
import { startSetup, markStep, setupIncomplete } from '#lib/server/setup.ts';
import { load, actions } from './+page.server';

const acct = () => findByUsername(getSharedDb(), 'ovw') ?? createAccount(getSharedDb(), { username: 'ovw', role: 'owner' });
const event = (canEdit = true) =>
  ({ params: { username: 'ovw' }, locals: { canEdit, account: canEdit ? acct() : null }, url: new URL('https://beans.example/users/ovw/account') }) as never;
type Tile = { slug: string; caption: string[]; stat: string[] };
const tiles = () => (load(event()) as unknown as { tiles: Tile[] }).tiles;
const tile = (slug: string) => tiles().find((t) => t.slug === slug)!;

describe('account overview load', () => {
  it('guards like the subpages', () => {
    expect(() => load(event(false))).toThrow(expect.objectContaining({ status: 303 }));
  });

  it('has the eight tiles in menu order', () => {
    expect(tiles().map((t) => t.slug)).toEqual(['profile', 'privacy', 'security', 'time', 'brewing', 'ratings', 'bean-conqueror', 'data']);
  });

  it('profile: the display name, else the username (no @); the stat is when the account was made', () => {
    expect(tile('profile').caption).toEqual(['ovw']);
    updateAccount(getSharedDb(), acct().id, { displayName: 'Pat' });
    expect(tile('profile').caption).toEqual(['Pat']);
    updateAccount(getSharedDb(), acct().id, { displayName: 'ovw' });
    expect(tile('profile').caption).toEqual(['ovw']);
    expect(tile('profile').stat).toEqual([expect.stringMatching(/^Member since \S+/)]);
  });

  it('privacy: Private or Public (plus what costs are hidden); the stat counts visible sections', () => {
    expect(tile('privacy')).toMatchObject({ caption: ['Private'], stat: ['Only you can see it'] });
    setVisibility(getSharedDb(), acct().id, 'public', ['coffees', 'stats', 'gear']);
    expect(tile('privacy')).toMatchObject({ caption: ['Public'], stat: ['3 of 7 sections visible'] });
    const db = getDb();
    setCostHiding(db, { all: true, backlog: true, stats: false });
    expect(tile('privacy').caption).toEqual(['Public', 'Costs hidden in backlog']);
    setCostHiding(db, { all: true, backlog: false, stats: true });
    expect(tile('privacy').caption).toEqual(['Public', 'Costs hidden in stats']);
    setCostHiding(db, { all: true, backlog: true, stats: true });
    expect(tile('privacy').caption).toEqual(['Public', 'Costs hidden']);
    setCostHiding(db, { all: false, backlog: true, stats: true });
    expect(tile('privacy').caption).toEqual(['Public']);
  });

  it('security: the sign-in methods; the stat counts signed-in devices', () => {
    updateAccount(getSharedDb(), acct().id, { discordId: 'd1', passwordHash: 'x' });
    expect(tile('security')).toMatchObject({ caption: ['Discord', 'Password'], stat: ['0 devices signed in'] });
    const add = getSharedDb().prepare(
      `INSERT INTO sessions (token_hash, account_id, created_at, expires_at, last_seen_at, method, needs_totp_setup) VALUES (?, ?, 1, ?, 1, 'password', 0)`
    );
    add.run('a', acct().id, Date.now() + 1e9);
    expect(tile('security').stat).toEqual(['1 device signed in']);
    add.run('b', acct().id, Date.now() + 1e9);
    expect(tile('security').stat).toEqual(['2 devices signed in']);
  });

  it('time: the brewing zone; the stat shows today in the date format', () => {
    setBrewingZone(getDb(), 'America/Denver');
    setDateFormat(getDb(), 'eu');
    expect(tile('time').caption).toEqual(['America/Denver']);
    expect(tile('time').stat).toEqual([expect.stringMatching(/^Dates show as \d{2}\/\d{2}\/\d{4}$/)]);
  });

  it('brewing: the household; the stat counts doses, ratios and recipes', () => {
    setHouseholdSize(getDb(), 3);
    expect(tile('brewing').caption).toEqual(['Household of 3']);
    expect(tile('brewing').stat).toEqual([expect.stringMatching(/^\d+ doses?$/), expect.stringMatching(/^\d+ ratios?$/), expect.stringMatching(/^\d+ recipes?$/)]);
  });

  it('ratings: off, or on with the site scale; the stat says whether coffee pages show them', () => {
    expect(tile('ratings')).toMatchObject({ caption: ['Off'], stat: ['Not on coffee pages'] });
    saveRatingSettings(getDb(), { ...getRatingSettings(getDb()), siteOn: true });
    expect(tile('ratings')).toMatchObject({ caption: ['On, 1-10 in steps of 0.5'], stat: ['Shown on coffee pages'] });
    saveRatingSettings(getDb(), { ...getRatingSettings(getDb()), scale: '100', showOnPages: false });
    expect(tile('ratings')).toMatchObject({ caption: ['On, 1-100 in steps of 1'], stat: ['Not on coffee pages'] });
  });

  it('bean conqueror: no upload yet and no stat; then beans to match, or all matched', () => {
    expect(tile('bean-conqueror')).toMatchObject({ caption: ['No upload yet'], stat: [] });
    importBeanConquerorData(getDb(), {
      beans: [{ id: 'b1', name: 'New Bean', roaster: 'Roaster A', roastDate: '2026-06-01', roastType: null, degreeOfRoast: null, customDegreeOfRoast: null, blend: null, weightG: 200, cost: 18, aromatics: null, cuppingPoints: null, decaffeinated: false, url: null, eanArticleNumber: null, notes: null, rating: null, bcCreatedAt: null, bcArchived: false, frozenGroupId: null, frozenDate: null, unfrozenDate: null }],
      beanOrigins: [], methods: [], grinders: [], brews: []
    });
    expect(tile('bean-conqueror').stat).toEqual(['1 bean to match']);
  });

  it('dismissSetup is owner only and hides the setup nudge', async () => {
    acct();
    startSetup(getDb());
    await expect(Promise.resolve().then(() => actions.dismissSetup({ locals: { canEdit: false, account: null }, request: new Request('https://x/'), params: { username: 'ovw' } } as never))).rejects.toBeTruthy();
    expect(setupIncomplete(getDb())).toBe(true);
    const r = await Promise.resolve().then(() => actions.dismissSetup({ locals: { canEdit: true, account: acct() }, request: new Request('https://x/', { headers: { referer: 'https://beans.example/users/ovw/account/time' } }), params: { username: 'ovw' } } as never)).catch((e) => e);
    expect(r).toMatchObject({ status: 303, location: '/users/ovw/account/time' });
    expect(setupIncomplete(getDb())).toBe(false);
  });
  it('dismissSetup never redirects off the account pages', async () => {
    const r = await Promise.resolve().then(() => actions.dismissSetup({ locals: { canEdit: true, account: acct() }, request: new Request('https://x/', { headers: { referer: 'https://evil.example/elsewhere' } }), params: { username: 'ovw' } } as never)).catch((e) => e);
    expect(r).toMatchObject({ status: 303, location: '/users/ovw/account' });
  });
});
