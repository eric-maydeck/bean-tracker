import { describe, it, expect } from 'vitest';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { createAccount, findByUsername, updateAccount } from '#lib/server/accounts.ts';
import { getDb, setBrewingZone, setDateFormat, setHouseholdSize } from '#lib/server/db.ts';
import { setCostHiding } from '#lib/server/costHiding.ts';
import { setVisibility } from '#lib/server/visibility.ts';
import { importBeanConquerorData } from '#lib/server/beanconqueror.ts';
import { load } from './+page.server';

const acct = () => findByUsername(getSharedDb(), 'ovw') ?? createAccount(getSharedDb(), { username: 'ovw', role: 'owner' });
const event = (canEdit = true) =>
  ({ params: { username: 'ovw' }, locals: { canEdit, account: canEdit ? acct() : null }, url: new URL('https://beans.example/users/ovw/account') }) as never;
type Tile = { slug: string; caption: string[]; flag: string | null };
const tiles = () => (load(event()) as unknown as { tiles: Tile[] }).tiles;
const tile = (slug: string) => tiles().find((t) => t.slug === slug)!;

describe('account overview load', () => {
  it('guards like the subpages', () => {
    expect(() => load(event(false))).toThrow(expect.objectContaining({ status: 303 }));
  });

  it('has the six tiles in menu order', () => {
    expect(tiles().map((t) => t.slug)).toEqual(['profile', 'privacy', 'security', 'time', 'brewing', 'bean-conqueror']);
  });

  it('profile: the display name then the username, no @; just the username when there is no display name', () => {
    expect(tile('profile').caption).toEqual(['ovw']);
    updateAccount(getSharedDb(), acct().id, { displayName: 'Pat' });
    expect(tile('profile').caption).toEqual(['Pat', 'ovw']);
    updateAccount(getSharedDb(), acct().id, { displayName: 'ovw' });
    expect(tile('profile').caption).toEqual(['ovw']);
  });

  it('privacy: Private, or Public with the section count; the cost flag names what is hidden', () => {
    expect(tile('privacy')).toMatchObject({ caption: ['Private'], flag: null });
    setVisibility(getSharedDb(), acct().id, 'public', ['coffees', 'stats', 'gear']);
    expect(tile('privacy').caption).toEqual(['Public', '3 of 7 sections']);
    const db = getDb();
    setCostHiding(db, { all: true, backlog: true, stats: false });
    expect(tile('privacy').flag).toBe('Costs hidden in backlog');
    setCostHiding(db, { all: true, backlog: false, stats: true });
    expect(tile('privacy').flag).toBe('Costs hidden in stats');
    setCostHiding(db, { all: true, backlog: true, stats: true });
    expect(tile('privacy').flag).toBe('Costs hidden');
    setCostHiding(db, { all: false, backlog: true, stats: true });
    expect(tile('privacy').flag).toBeNull();
  });

  it('security: the sign-in methods; a flag once more than one device is signed in', () => {
    updateAccount(getSharedDb(), acct().id, { discordId: 'd1', passwordHash: 'x' });
    expect(tile('security')).toMatchObject({ caption: ['Discord', 'Password'], flag: null });
    const add = getSharedDb().prepare(
      `INSERT INTO sessions (token_hash, account_id, created_at, expires_at, last_seen_at, method, needs_totp_setup) VALUES (?, ?, 1, ?, 1, 'password', 0)`
    );
    for (const h of ['a', 'b']) add.run(h, acct().id, Date.now() + 1e9);
    expect(tile('security').flag).toBe('2 devices signed in');
  });

  it('time: the brewing zone and today in the date format', () => {
    setBrewingZone(getDb(), 'America/Denver');
    setDateFormat(getDb(), 'eu');
    const c = tile('time').caption;
    expect(c[0]).toBe('America/Denver');
    expect(c[1]).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
  });

  it('brewing: household, doses, ratios and recipes', () => {
    setHouseholdSize(getDb(), 3);
    const c = tile('brewing').caption;
    expect(c[0]).toBe('Household of 3');
    expect(c.slice(1)).toEqual([expect.stringMatching(/^\d+ doses?$/), expect.stringMatching(/^\d+ ratios?$/), expect.stringMatching(/^\d+ recipes?$/)]);
  });

  it('bean conqueror: no upload yet, and a flag only while beans wait to be matched', () => {
    expect(tile('bean-conqueror')).toMatchObject({ caption: ['No upload yet'], flag: null });
    importBeanConquerorData(getDb(), {
      beans: [{ id: 'b1', name: 'New Bean', roaster: 'Roaster A', roastDate: '2026-06-01', roastType: null, degreeOfRoast: null, customDegreeOfRoast: null, blend: null, weightG: 200, cost: 18, aromatics: null, cuppingPoints: null, decaffeinated: false, url: null, eanArticleNumber: null, notes: null, rating: null, bcCreatedAt: null, bcArchived: false }],
      beanOrigins: [], methods: [], grinders: [], brews: []
    });
    expect(tile('bean-conqueror').flag).toBe('1 bean to match');
  });
});
