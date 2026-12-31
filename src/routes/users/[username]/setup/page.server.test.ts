import { describe, it, expect, vi } from 'vitest';
import { renameSync } from 'node:fs';
import { isActionFailure } from '@sveltejs/kit';
import { getDb, getBrewingZone, setBrewingZone, getDateFormat, setDateFormat, getHouseholdSize, setHouseholdSize, getDefaultCaffeine, setDefaultCaffeine } from '#lib/server/db.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { createAccount, getAccount, heldBy, renameAccount, updateAccount } from '#lib/server/accounts.ts';
import { setVisibility } from '#lib/server/visibility.ts';
import { markStep, setupDone, startSetup } from '#lib/server/setup.ts';
import { getReviewFirst, setReviewFirst } from '#lib/server/bqUpload.ts';
import { bagZip } from '#lib/server/fixtures/beanconqueror/zipBags.ts';
import { lastImport, listImports } from '#lib/server/importBatches.ts';
import { actions, load } from './+page.server';

vi.mock('#lib/server/brewNow/outcome.ts', () => ({ linkMarks: vi.fn(() => 0) }));

vi.mock('node:fs', async (original) => {
  const actual = await original<typeof import('node:fs')>();
  return { ...actual, renameSync: vi.fn(actual.renameSync) };
});

const acct = createAccount(getSharedDb(), { username: 'wiz', role: 'user' });
const ev = (form: Record<string, string | string[]> = {}, search = '') => {
  const body = new FormData();
  for (const [k, v] of Object.entries(form)) for (const x of [v].flat()) body.append(k, x);
  return {
    params: { username: 'wiz' }, locals: { canEdit: true, account: acct }, url: new URL(`http://x/users/wiz/setup${search}`),
    request: new Request('http://x/users/wiz/setup', { method: 'POST', body })
  } as never;
};
const redirected = async (p: unknown) => { try { await p; } catch (e) { return e; } };
const reset = () => { getDb().prepare(`DELETE FROM app_meta WHERE key = 'setup_steps'`).run(); };

describe('setup load', () => {
  it('an account without setup_steps goes to coffees', () => {
    reset();
    expect(() => load(ev())).toThrow(expect.objectContaining({ status: 303, location: '/users/wiz/coffees' }));
  });
  it('a finished wizard goes to coffees', () => {
    startSetup(getDb());
    for (const s of ['privacy', 'basics', 'import', 'coffee']) getDb().prepare(`UPDATE app_meta SET value = CASE WHEN value = '' THEN ? ELSE value || ',' || ? END WHERE key = 'setup_steps'`).run(s, s);
    expect(() => load(ev())).toThrow(expect.objectContaining({ status: 303 }));
  });
  it('step comes from ?step, else the first open step', () => {
    reset(); startSetup(getDb());
    expect(load(ev({}, '')) ).toMatchObject({ step: 'privacy' });
    expect(load(ev({}, '?step=IMPORT'))).toMatchObject({ step: 'import' });
    expect(load(ev({}, '?step=nope'))).toMatchObject({ step: 'privacy' });
  });
  it('last is true only on a step with no open step after it', () => {
    reset(); startSetup(getDb());
    expect(load(ev({}, '?step=privacy'))).toMatchObject({ last: false });
    expect(load(ev({}, '?step=coffee'))).toMatchObject({ last: true });
    markStep(getDb(), 'coffee'); // only privacy, basics, import still open: import is now the last open step
    expect(load(ev({}, '?step=import'))).toMatchObject({ last: true });
    expect(load(ev({}, '?step=basics'))).toMatchObject({ last: false });
    reset(); startSetup(getDb());
    for (const s of ['basics', 'import', 'coffee'] as const) markStep(getDb(), s); // back via Finish setting up: privacy alone
    expect(load(ev({}, ''))).toMatchObject({ step: 'privacy', last: true });
  });
  it('returns the settings the steps show', () => {
    reset(); startSetup(getDb());
    setVisibility(getSharedDb(), acct.id, 'private', []);
    expect(load(ev())).toMatchObject({ visibility: 'private', sections: expect.any(Array), zone: 'UTC', passwordOnly: false });
  });
});

describe('setup load links', () => {
  it('links done steps and those before the current one, never the current', () => {
    reset(); startSetup(getDb());
    expect(load(ev({}, '?step=coffee'))).toMatchObject({ links: { 1: '/users/wiz/setup?step=signin', 2: '/users/wiz/setup?step=name', 3: '/users/wiz/setup?step=privacy', 4: '/users/wiz/setup?step=basics', 5: '/users/wiz/setup?step=import' }, back: '/users/wiz/setup?step=import' });
    const first = load(ev({}, '')) as { links: object; back: unknown };
    expect(first.links).toEqual({ 1: '/users/wiz/setup?step=signin', 2: '/users/wiz/setup?step=name', 6: '/users/wiz/setup?step=coffee' }); // coffee was opened above expect(first.back).toBe('/users/wiz/setup?step=name');
    markStep(getDb(), 'coffee');
    expect((load(ev({}, '?step=basics')) as { links: object }).links).toEqual({ 1: '/users/wiz/setup?step=signin', 2: '/users/wiz/setup?step=name', 3: '/users/wiz/setup?step=privacy', 6: '/users/wiz/setup?step=coffee' }); // coffee is done
  });
});

describe('setup actions', () => {
  it('refuse on an account that is not in the wizard', async () => {
    reset();
    for (const a of ['privacy', 'name', 'basics', 'import', 'create', 'skip'] as const)
      expect(await redirected(actions[a]!(ev({ step: 'import', visibility: 'private' })))).toMatchObject({ status: 303, location: '/users/wiz/coffees' });
    expect(setupDone(getDb())).toBeNull();
  });
  it('name renames and sets the display name, holding nothing', async () => {
    reset(); startSetup(getDb());
    const e = await redirected(actions.name(ev({ username: ' Wiz-New ', displayName: 'Wizzy' })));
    expect(e).toMatchObject({ status: 303, location: '/users/wiz-new/setup?step=privacy' });
    expect(getAccount(getSharedDb(), acct.id)).toMatchObject({ username: 'wiz-new', displayName: 'Wizzy' });
    expect(heldBy(getSharedDb(), 'wiz')).toBeNull();
    expect(setupDone(getDb())).toEqual([]); // not a wizard step
    renameAccount(getSharedDb(), acct.id, 'wiz', { hold: false });
  });
  it('name with a taken or bad username is 400 and changes nothing', async () => {
    reset(); startSetup(getDb());
    createAccount(getSharedDb(), { username: 'taken-one', role: 'user' });
    updateAccount(getSharedDb(), acct.id, { displayName: null });
    for (const username of ['taken-one', 'x']) {
      const r = await actions.name(ev({ username, displayName: 'Nope' }));
      expect(isActionFailure(r) && r.status).toBe(400);
    }
    expect(getAccount(getSharedDb(), acct.id)).toMatchObject({ username: 'wiz', displayName: null });
  });
  it('load: step=name is step 2 and leaves progress alone; privacy goes back to it', () => {
    reset(); startSetup(getDb());
    expect(load(ev({}, '?step=name'))).toMatchObject({ step: 'name', n: 2, username: 'wiz', back: '/users/wiz/setup?step=signin' });
    expect(load(ev({}, '?step=privacy'))).toMatchObject({ back: '/users/wiz/setup?step=name', links: { 2: '/users/wiz/setup?step=name' } });
    expect(load(ev({}, '?step=signin'))).toMatchObject({ step: 'signin', n: 1, back: null, discordLinked: false, hasPassword: false, discord: null });
    expect(load(ev({}, '?step=name&discord=linked'))).toMatchObject({ back: '/users/wiz/setup?step=signin', discord: 'linked' });
    expect(load(ev({}, '?step=name&discord=evil'))).toMatchObject({ discord: null });
    expect(setupDone(getDb())).toEqual([]);
  });
  it('an opened step stays a link after going back; the current one never is', () => {
    reset(); startSetup(getDb());
    load(ev({}, '?step=import')); // opens import
    const d = load(ev({}, '?step=privacy')) as { links: Record<number, string> };
    expect(d.links[5]).toBe('/users/wiz/setup?step=import');
    expect(d.links[3]).toBeUndefined();
    expect(d.links[4]).toBeUndefined(); // basics was never opened
  });
  describe('password', () => {
    const sid = () => Number(getSharedDb().prepare(`INSERT INTO sessions (token_hash, account_id, created_at, expires_at, last_seen_at, method) VALUES (?, ?, ?, ?, ?, 'discord')`)
      .run(`h${Math.random()}`, acct.id, Date.now(), Date.now() + 1e6, Date.now()).lastInsertRowid);
    const pw = (form: Record<string, string>) => {
      const e = ev(form) as unknown as { locals: object; getClientAddress: () => string };
      e.locals = { ...e.locals, sessionId: sid() };
      e.getClientAddress = () => '9.9.9.9';
      return e as never;
    };
    const hash = () => getAccount(getSharedDb(), acct.id)!.passwordHash;
    it('sets the password the way the security page does', async () => {
      reset(); startSetup(getDb());
      updateAccount(getSharedDb(), acct.id, { passwordHash: null });
      expect(await actions.password(pw({ password: 'Quiet-Heron-Pours-7', confirm: 'Quiet-Heron-Pours-7' }))).toMatchObject({ passwordSet: true });
      expect(hash()).toBeTruthy();
    });
    it('a short password or a mismatch is 400 and saves nothing', async () => {
      reset(); startSetup(getDb());
      updateAccount(getSharedDb(), acct.id, { passwordHash: null });
      for (const f of [{ password: 'short', confirm: 'short' }, { password: 'Quiet-Heron-Pours-7', confirm: 'a-different-one' }]) {
        const r = await actions.password(pw(f));
        expect(isActionFailure(r) && r.status).toBe(400);
        if (f.password === 'short') expect(r).toMatchObject({ data: { pwError: 'Use at least 12 characters' } });
      }
      expect(hash()).toBeNull();
    });
    it('is refused for an account that is not in the wizard', async () => {
      reset();
      expect(await redirected(actions.password(pw({ password: 'Quiet-Heron-Pours-7', confirm: 'Quiet-Heron-Pours-7' })))).toMatchObject({ status: 303 });
      expect(hash()).toBeNull();
    });
  });
  it('privacy saves, marks the step, and moves on', async () => {
    reset(); startSetup(getDb());
    const e = await redirected(actions.privacy(ev({ visibility: 'public', section: 'stats' })));
    expect(e).toMatchObject({ status: 303, location: '/users/wiz/setup?step=basics' });
    expect(getAccount(getSharedDb(), acct.id)).toMatchObject({ visibility: 'public', publicSections: 'stats' });
    expect(setupDone(getDb())).toEqual(['privacy']);
  });
  it('privacy rejects a forged section or Public with none, saving nothing', async () => {
    reset(); startSetup(getDb());
    setVisibility(getSharedDb(), acct.id, 'public', ['stats']);
    for (const form of [{ visibility: 'private', section: 'bogus' }, { visibility: 'public', section: [] }, { visibility: 'weird', section: [] }]) {
      const r = await actions.privacy(ev(form));
      expect(isActionFailure(r) && r.status).toBe(400);
    }
    expect(setupDone(getDb())).toEqual([]);
    expect(getAccount(getSharedDb(), acct.id)).toMatchObject({ visibility: 'public', publicSections: 'stats' }); // unchanged by the failures
  });
  it('basics saves all four settings and moves on', async () => {
    reset(); startSetup(getDb());
    const e = await redirected(actions.basics(ev({ zone: 'America/Chicago', dateFormat: 'eu', householdSize: '4', defaultCaffeine: 'decaf' })));
    expect(e).toMatchObject({ location: '/users/wiz/setup?step=import' }); // the next open step after this one
    const db = getDb();
    expect([getBrewingZone(db), getDateFormat(db), getHouseholdSize(db), getDefaultCaffeine(db)]).toEqual(['America/Chicago', 'eu', 4, 'decaf']);
    expect(setupDone(db)).toEqual(['basics']);
  });
  it.each([
    ['zone', { zone: 'Mars/Base' }],
    ['dateFormat', { dateFormat: 'nope' }],
    ['householdSize', { householdSize: '0' }],
    ['householdSize', { householdSize: 'abc' }],
    ['defaultCaffeine', { defaultCaffeine: 'nope' }]
  ])('basics with a bad %s is 400 and saves nothing', async (_f, bad) => {
    reset(); startSetup(getDb());
    const db = getDb();
    setBrewingZone(db, 'UTC'); setDateFormat(db, 'iso12'); setHouseholdSize(db, 2); setDefaultCaffeine(db, 'all');
    const r = await actions.basics(ev({ zone: 'America/Chicago', dateFormat: 'us', householdSize: '5', defaultCaffeine: 'decaf', ...bad }));
    expect(isActionFailure(r) && r.status).toBe(400);
    expect([getBrewingZone(db), getDateFormat(db), getHouseholdSize(db), getDefaultCaffeine(db)]).toEqual(['UTC', 'iso12', 2, 'all']);
    expect(setupDone(db)).toEqual([]);
  });
  it('load returns the current basics', () => {
    reset(); startSetup(getDb());
    const db = getDb();
    setDateFormat(db, 'us'); setHouseholdSize(db, 3); setDefaultCaffeine(db, 'all');
    expect(load(ev())).toMatchObject({ dateFormat: 'us', householdSize: 3, defaultCaffeine: 'all' });
  });
  it('skip finishes import and coffee without saving, leaves privacy and basics open, and goes to the step after', async () => {
    reset(); startSetup(getDb());
    expect(await redirected(actions.skip(ev({ step: 'privacy' })))).toMatchObject({ status: 303, location: '/users/wiz/setup?step=basics' });
    expect(setupDone(getDb())).toEqual([]);
    expect(await redirected(actions.skip(ev({ step: 'import' })))).toMatchObject({ status: 303, location: '/users/wiz/setup?step=coffee' });
    expect(setupDone(getDb())).toEqual(['import']);
    expect(getDb().prepare(`SELECT COUNT(*) n FROM beanconqueror_brews`).get()).toEqual({ n: 0 });
    const r = await actions.skip(ev({ step: 'nope' }));
    expect(isActionFailure(r) && r.status).toBe(400);
  });
  it('the last step lands on coffees', async () => {
    reset(); startSetup(getDb());
    for (const s of ['privacy', 'basics', 'import']) await redirected(actions.skip(ev({ step: s })));
    expect(await redirected(actions.skip(ev({ step: 'coffee' })))).toMatchObject({ location: '/users/wiz/coffees' });
    expect(setupDone(getDb())).toEqual(['import', 'coffee']);
    expect(load(ev())).toMatchObject({ step: 'privacy' }); // privacy and basics are still open: /setup lands on the first
  });
  it('create makes a coffee and goes on', async () => {
    reset(); startSetup(getDb());
    getDb().prepare(`DELETE FROM coffees`).run();
    const form = { roaster: 'Onyx', coffee_name: 'Geometry', roast_level: 'Light', origin: 'Ethiopia', processing: 'Washed', roast_date: '2026-11-01' };
    const e = await redirected(actions.create(ev(form)));
    const r = getDb().prepare(`SELECT COUNT(*) n FROM coffees`).get() as { n: number };
    expect(r.n).toBe(1);
    expect(e).toMatchObject({ status: 303, location: '/users/wiz/coffees' }); // last step: nothing after it
    expect(setupDone(getDb())).toEqual(['coffee']);
  });
  it('import marks the step only on success', async () => {
    reset(); startSetup(getDb());
    const r = await actions.import(ev());
    expect(isActionFailure(r) && r.status).toBe(400);
    expect(setupDone(getDb())).toEqual([]);
  });
});

describe('setup import: review or automatic', () => {
  const importEvent = async (review: boolean, id = `bag-${review}`) => {
    const body = new FormData();
    body.set('file', await bagZip([{ id }]));
    if (review) body.set('review', 'on');
    return { params: { username: 'wiz' }, locals: { canEdit: true, account: acct }, request: new Request('http://x/users/wiz/setup', { method: 'POST', body }) } as never;
  };

  it('ticked: saves the choice and goes to the review page with from=setup', async () => {
    reset(); startSetup(getDb());
    expect(load(ev())).toMatchObject({ reviewFirst: true });
    const e = await redirected(actions.import(await importEvent(true)));
    expect(e).toMatchObject({ status: 303, location: '/users/wiz/account/bean-conqueror/review?from=setup' });
    expect(setupDone(getDb())).toEqual(['import']);
  });

  it('ticked, and the export could not be kept: still goes to review, which is told', async () => {
    reset(); startSetup(getDb());
    vi.mocked(renameSync).mockImplementationOnce(() => { throw new Error('disk full'); });
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    const e = await redirected(actions.import(await importEvent(true, 'unkept')));
    expect(e).toMatchObject({ status: 303, location: '/users/wiz/account/bean-conqueror/review?from=setup' });
    expect(lastImport(getDb())).toMatchObject({ keptFailed: true });
  });

  it('under "view as" the import records the admin, not the account', async () => {
    reset(); startSetup(getDb());
    const admin = createAccount(getSharedDb(), { username: 'viewer', role: 'admin' });
    const event = (await importEvent(false, 'viewed')) as unknown as { locals: App.Locals };
    event.locals.actingAdmin = admin;
    await actions.import(event as never);
    expect(listImports(getDb())[0].actor).toBe('viewer');
  });

  it('unticked: creates, stays and returns the next step', async () => {
    reset(); startSetup(getDb());
    setReviewFirst(getDb(), true);
    expect(await actions.import(await importEvent(false))).toMatchObject({ auto: { created: 1 }, next: '/users/wiz/setup?step=coffee' });
    expect(getReviewFirst(getDb())).toBe(false);
  });
});
