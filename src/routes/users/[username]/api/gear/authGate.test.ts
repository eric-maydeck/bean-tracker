import { describe, it, expect, beforeAll } from 'vitest';
import { DELETE, POST } from './+server';
import { getDb, withAccount } from '#lib/server/db.ts';
import { loadFacts } from '#lib/server/insights/facts.ts';
import { loadBrewTypeOverrides, loadToolKinds } from '#lib/server/brewGear.ts';
import { burrCard, getGearDetails, loadDisowned, saveGearDetails } from '#lib/server/gearDetails.ts';
import { burrSetNames, loadGrinderBurrs } from '#lib/server/burrs.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';

// Account 1 (the test account) is a non-owner here, so its gear edits land in its own db.
beforeAll(() => {
  getSharedDb().prepare(`INSERT OR IGNORE INTO accounts (id, username, role, created_at) VALUES (99, 'owner', 'owner', 0)`).run();
});


// Admin-only save of a piece of gear's details; refused before the body is read.
const call = (body: unknown, canEdit = true) =>
  POST({
    request: new Request('http://localhost/api/gear', {
      method: 'POST',
      body: body === undefined ? undefined : JSON.stringify(body)
    }),
    locals: { canEdit }
  } as Parameters<typeof POST>[0]);

describe('POST /api/gear', () => {
  it('400s an unknown toolKind', async () => {
    const res = await call({ kind: 'basket', name: 'B1', values: {}, image_url: '', toolKind: 'grinder' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Unknown tool kind' });
  });

  it('rejects an unauthenticated request with a 401 before touching the request body', async () => {
    await expect(call(undefined, false)).rejects.toMatchObject({ status: 401 });
  });

  it('400s a bad kind, a blank name, bad values and a non-web image address', async () => {
    const ok = { kind: 'grinder', name: 'Niche Zero', values: {}, image_url: '' };
    for (const [body, error] of [
      [undefined, 'Unknown kind'],
      [{ ...ok, kind: 'toaster' }, 'Unknown kind'],
      [{ ...ok, name: '  ' }, 'Name is required'],
      [{ ...ok, name: 'x'.repeat(201) }, 'Name is too long (200 characters at most)'],
      [{ ...ok, values: [] }, 'Details must be an object'],
      [{ ...ok, image_url: 'javascript:x' }, "That image isn't a web address"]
    ] as const) {
      const res = await call(body);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error });
    }
  });

  it('400s an unknown toolKind; a valid one moves the card to that kind', async () => {
    const ok = { kind: 'filter', name: 'Switch base', values: { brand: 'Hario' }, image_url: '' };
    const bad = await call({ ...ok, toolKind: 'bogus' });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: 'Unknown tool kind' });
    expect((await call({ ...ok, toolKind: 'accessory' })).status).toBe(200);
    expect(getGearDetails(getDb()).map((d) => [d.kind, d.name])).toEqual([['accessory', 'Switch base']]);
  });

  it('owned: absent leaves it, false and true set it (kept through a Kind switch), a non-boolean is a 400', async () => {
    const ok = { kind: 'filter', name: 'Own test', values: {}, image_url: '' };
    const mine = () => [...loadDisowned(getDb())];
    const bad = await call({ ...ok, owned: 'no' });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: 'Owned must be true or false' });
    expect((await call({ ...ok, owned: false })).status).toBe(200);
    expect(mine()).toEqual(['tool\0Own test']);
    await call(ok);
    expect(mine()).toEqual(['tool\0Own test']);
    await call({ ...ok, owned: false, toolKind: 'accessory' });
    expect(mine()).toEqual(['tool\0Own test']);
    await call({ ...ok, kind: 'accessory', owned: true });
    expect(mine()).toEqual([]);
  });

  it('a changed Brew type on a dripper clears its readings; an unchanged one keeps them', async () => {
    const db = getDb();
    db.prepare(`INSERT INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES ('m1', 'Kalita', 'POUR_OVER', 'x')`).run();
    db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bc_uuid, preparation_id, imported_at) VALUES ('2026-01-01T00:00:00Z', 'u1', 'm1', 'x')`).run();
    db.prepare(`INSERT INTO brew_pour_readings (bc_uuid, detector_version, flow_uploaded_at, pattern, pour_count, bloom_count, swirl_count, low_confidence, immersion, reading, read_at) VALUES ('u1', 1, 'x', '', 0, 0, 0, 0, 0, '{}', 'x')`).run();
    const n = () => (db.prepare(`SELECT COUNT(*) n FROM brew_pour_readings`).get() as { n: number }).n;
    const save = (brewType: string) => call({ kind: 'dripper', name: 'Kalita', values: { brewType }, image_url: '' });
    await save('Pour-over'); // set from nothing: a change
    expect(n()).toBe(0);
    db.prepare(`INSERT INTO brew_pour_readings (bc_uuid, detector_version, flow_uploaded_at, pattern, pour_count, bloom_count, swirl_count, low_confidence, immersion, reading, read_at) VALUES ('u1', 1, 'x', '', 0, 0, 0, 0, 0, '{}', 'x')`).run();
    await save('Pour-over');
    expect(n()).toBe(1);
  });

  it('a dripper whose only setting is Brew type shows it on the card, and a later save from that card keeps it', async () => {
    const card = () => getGearDetails(getDb()).find((d) => d.kind === 'dripper' && d.name === 'Solo Brewer')?.values;
    await call({ kind: 'dripper', name: 'Solo Brewer', values: { brewType: 'Soup' }, image_url: '' });
    expect(card()).toEqual({ brewType: 'Soup' });
    await call({ kind: 'dripper', name: 'Solo Brewer', values: { ...card(), material: 'steel' }, image_url: '' });
    expect(card()).toEqual({ material: 'steel', brewType: 'Soup' });
    expect(loadBrewTypeOverrides(getDb()).get('Solo Brewer')).toBe('soup');
  });

  it('Brew type is per account: the owner setting Soup leaves another account on the same brewer at espresso; blank removes it', async () => {
    const seed = () => {
      const db = getDb();
      db.prepare(`INSERT INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES ('mo', 'OXO Rapid Brewer', 'ESPRESSO', 'x')`).run();
      db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bc_uuid, preparation_id, imported_at) VALUES ('2026-02-01T00:00:00Z', 'uo', 'mo', 'x')`).run();
    };
    const types = () => loadFacts(getDb()).brews.slice(-1).map((b) => b.brewerType);
    seed();
    const save = (brewType: string) => call({ kind: 'dripper', name: 'OXO Rapid Brewer', values: { brewType, material: 'plastic' }, image_url: '' });
    await withAccount(99, async () => {
      seed();
      await save('Soup');
      expect(types()).toEqual(['soup']);
    });
    expect(types()).toEqual(['espresso']); // account 1 keeps BQ's style
    const shared = getSharedDb().prepare(`SELECT fields FROM gear_details WHERE kind = 'dripper' AND name = 'OXO Rapid Brewer'`).get() as { fields: string };
    expect(JSON.parse(shared.fields)).toEqual({ material: 'plastic' });
    expect(getGearDetails(getDb()).find((d) => d.name === 'OXO Rapid Brewer')?.values).toEqual({ material: 'plastic' });
    await withAccount(99, async () => {
      expect(getGearDetails(getDb()).find((d) => d.name === 'OXO Rapid Brewer')?.values).toEqual({ material: 'plastic', brewType: 'Soup' });
      await save('');
      expect(loadBrewTypeOverrides(getDb()).size).toBe(0);
    });
  });
});

describe('burr sets (#189)', () => {
  const hist = (burrs: string) => [{ burrs, from: null }];
  const grinder = (name: string, extra: Record<string, unknown>) => call({ kind: 'grinder', name, values: {}, image_url: '', ...extra });
  const del = async (body: unknown, canEdit = true) => DELETE({
    request: new Request('http://localhost/api/gear', { method: 'DELETE', body: JSON.stringify(body) }), locals: { canEdit }
  } as Parameters<typeof DELETE>[0]);
  const rows = () => {
    const db = getDb();
    return JSON.stringify([
      db.prepare(`SELECT * FROM tool_kinds ORDER BY name`).all(), db.prepare(`SELECT * FROM main.gear_details ORDER BY kind, name`).all(),
      db.prepare(`SELECT * FROM grinder_burr_sets ORDER BY grinder, burrs`).all(), db.prepare(`SELECT * FROM grinder_burr_defaults ORDER BY grinder, from_date`).all()
    ]);
  };
  const card = (kind: string, name: string) => getGearDetails(getDb()).find((d) => d.kind === kind && d.name === name);
  // Grinder 'Ticker' has 'Ticked burrs' ticked on a brew; 'Paper X' is a ticked filter; 'Listed X' is only listed.
  beforeAll(() => {
    getDb().exec(`INSERT INTO beanconqueror_methods (id, name, imported_at) VALUES ('mb', 'Cone', 'x');
      INSERT INTO beanconqueror_grinders (id, name, imported_at) VALUES ('gt', 'Ticker', 'x');
      INSERT INTO beanconqueror_method_tools (uuid, method_id, name) VALUES ('tb', 'mb', 'Ticked burrs'), ('px', 'mb', 'Paper X'), ('lx', 'mb', 'Listed X');
      INSERT INTO beanconqueror_brews (bc_created_at, bc_uuid, mill_id, preparation_id, imported_at) VALUES ('2026-01-01T00:00:00Z', 'bt', 'gt', 'mb', 'x');
      INSERT INTO beanconqueror_brew_tools (brew_uuid, tool_uuid) VALUES ('bt', 'tb'), ('bt', 'px')`);
  });

  it('newSets creates the kind, the card and the grinder rows; the same POST again changes nothing', async () => {
    const body = { burrs: { sets: ['Hand set'], history: hist('Hand set') }, newSets: [{ name: ' Hand set ', values: { burrSize: '64' } }] };
    expect(await (await grinder('Mill 1', body)).json()).toEqual({ ok: true });
    expect(loadToolKinds(getDb()).get('Hand set')).toBe('burrs');
    expect(card('burrs', 'Hand set')?.values).toEqual({ burrSize: 64 });
    expect(loadGrinderBurrs(getDb()).get('Mill 1')).toEqual({ sets: ['Hand set'], history: hist('Hand set'), ticked: [] });
    const before = rows().replace(/"updated_at":"[^"]*"/g, '');
    await grinder('Mill 1', body);
    expect(rows().replace(/"updated_at":"[^"]*"/g, '')).toBe(before);
    await grinder('Mill 2', { burrs: { sets: ['Hand set'], history: [] }, newSets: [{ name: 'Hand set', values: {} }] });
    expect(card('burrs', 'Hand set')?.values).toEqual({ burrSize: 64 });
  });

  it('400s without writing: another kind of tool, an unknown set, a dropped tick, bad shapes', async () => {
    const before = rows();
    const none = { sets: [], history: [] };
    const set = (name: string) => ({ burrs: { sets: [name], history: [] }, newSets: [{ name, values: {} }] });
    for (const [extra, error] of [
      [set('Paper X'), '"Paper X" is already a filter'],
      [set('Listed X'), '"Listed X" is already a filter'],
      [{ burrs: { sets: ['Paper X'], history: [] } }, '"Paper X" is already a filter'],
      [{ burrs: { sets: ['Nope'], history: [] } }, '"Nope" isn\'t a burr set'],
      [{ burrs: 'x' }, "Couldn't read the burr sets"],
      [{ burrs: none, newSets: 'x' }, "Couldn't read the burr sets"],
      [{ burrs: none, newSets: [{ name: 'Loose', values: {} }] }, "Couldn't read the burr sets"],
      [{ burrs: set('x').burrs, newSets: [null] }, 'Name is required'],
      [set('x'.repeat(201)), "Couldn't read the burr sets"],
      [{ burrs: { sets: ['Fresh'], history: [] }, newSets: [{ name: 'Fresh', values: { burrSize: 1 } }] }, 'Burr size must be 10–150mm'],
      [{ restore: [] }, "Couldn't read the burr sets"],
      [{ restore: { 'Mill 1': { sets: 'x' } } }, "Couldn't read the burr sets"],
      [{ restore: { ' ': none } }, "Couldn't read the burr sets"]
    ] as const) {
      const res = await grinder('Mill 1', extra);
      expect([res.status, await res.json()]).toEqual([400, { error }]);
    }
    const dropped = await grinder('Ticker', { burrs: none });
    expect(await dropped.json()).toEqual({ error: '"Ticked burrs" is ticked on brews with this grinder' });
    const filter = await call({ kind: 'filter', name: 'F', values: {}, burrs: none });
    expect([filter.status, (await filter.json()).error]).toEqual([400, 'Only a grinder holds burr sets']);
    expect(rows()).toBe(before);
  });

  it('a grinder saved without burrs keeps its rows', async () => {
    await grinder('Mill 1', { values: { brand: 'Acme' } });
    expect(loadGrinderBurrs(getDb()).get('Mill 1')?.sets).toEqual(['Hand set']);
  });

  it('saving a guessed burr stores its kind, and its Filter card moves with it', async () => {
    getDb().prepare(`INSERT INTO main.gear_details (kind, name, fields, created_at, updated_at) VALUES ('filter', 'Ticked burrs', '{"brand":"Old"}', 'x', 'x')`).run();
    await call({ kind: 'burrs', name: 'Ticked burrs', values: { brand: 'Acme' }, image_url: '', toolKind: 'burrs' });
    expect(getDb().prepare(`SELECT kind FROM tool_kinds WHERE name = 'Ticked burrs'`).get()).toEqual({ kind: 'burrs' });
    expect(card('filter', 'Ticked burrs')).toBeUndefined();
    expect(card('burrs', 'Ticked burrs')?.values).toEqual({ brand: 'Acme' });
  });

  it('a set switched to another kind comes off its grinders; restore puts it back', async () => {
    const image = 'https://x.test/hand.png';
    await call({ kind: 'burrs', name: 'Hand set', values: { burrSize: 64 }, image_url: image });
    const had = loadGrinderBurrs(getDb());
    const res = await (await call({ kind: 'burrs', name: 'Hand set', values: { burrSize: 64 }, image_url: image, toolKind: 'accessory' })).json();
    expect(res).toEqual({ ok: true, restore: { 'Mill 1': { sets: ['Hand set'], history: hist('Hand set') }, 'Mill 2': { sets: ['Hand set'], history: [] } } });
    expect(loadGrinderBurrs(getDb()).has('Mill 1')).toBe(false);
    await call({ kind: 'burrs', name: 'Hand set', toolKind: 'burrs', values: { burrSize: 64 }, image_url: image, restore: res.restore });
    expect(loadGrinderBurrs(getDb())).toEqual(had);
    expect(card('burrs', 'Hand set')).toMatchObject({ values: { burrSize: 64 }, imageUrl: image });
    expect(card('accessory', 'Hand set')).toBeUndefined();
  });

  it('DELETE: owner only, removable only; clears kind, card, grinder rows and ownership; restore undoes it', async () => {
    await expect(del({ kind: 'burrs', name: 'Hand set' }, false)).rejects.toMatchObject({ status: 401 });
    for (const body of [null, { kind: 'filter', name: 'Hand set' }, { kind: 'burrs', name: 'Ticked burrs' }, { kind: 'burrs', name: 'Nope' }]) {
      expect((await del(body)).status).toBe(400);
    }
    await call({ kind: 'burrs', name: 'Hand set', values: { brand: 'Acme' }, image_url: '', owned: false });
    const had = loadGrinderBurrs(getDb());
    const res = await (await del({ kind: 'burrs', name: 'Hand set' })).json();
    expect(res.ok).toBe(true);
    expect(rows()).not.toContain('Hand set');
    expect([...loadDisowned(getDb())]).not.toContain('tool\0Hand set');
    await call({ kind: 'burrs', name: 'Hand set', values: { brand: 'Acme' }, image_url: '', restore: res.restore });
    expect(loadGrinderBurrs(getDb())).toEqual(had);
    expect(loadToolKinds(getDb()).get('Hand set')).toBe('burrs');
  });

  // A card already under `kind`, then the same name added as a burr set.
  const image = 'https://x.test/old.png';
  const old = (name: string, kind = 'accessory') => saveGearDetails(getDb(), { kind: kind as 'accessory', name, values: { brand: 'Acme', type: 'Scale' }, imageUrl: image });
  const add = (name: string, values: Record<string, unknown>) =>
    grinder('Adder', { burrs: { sets: [name], history: [] }, newSets: [{ name, values }] });

  it('adding a set keeps the card it has under another kind, image included', async () => {
    old('Was accessory');
    await add('Was accessory', {});
    expect(card('burrs', 'Was accessory')).toMatchObject({ values: { brand: 'Acme' }, imageUrl: image });
    expect(card('accessory', 'Was accessory')).toBeUndefined();
    old('Also accessory');
    await add('Also accessory', { burrSize: 64 });
    expect(card('burrs', 'Also accessory')).toMatchObject({ values: { brand: 'Acme', burrSize: 64 }, imageUrl: image });
    expect(card('burrs', 'Also accessory')?.values).not.toHaveProperty('type');
  });

  it('a retry after the kind was stored but not the card stores the values', async () => {
    const kind = (name: string) => getDb().prepare(`INSERT INTO tool_kinds (name, kind, updated_at) VALUES (?, 'burrs', 'x')`).run(name);
    kind('Half set');
    await add('Half set', { burrSize: 64 });
    expect(card('burrs', 'Half set')?.values).toEqual({ burrSize: 64 });
    kind('Unmoved set');
    old('Unmoved set');
    await add('Unmoved set', { burrSize: 64 });
    expect(card('burrs', 'Unmoved set')).toMatchObject({ values: { brand: 'Acme', burrSize: 64 }, imageUrl: image });
  });

  it('a set new to the account puts the typed values on its burrs card, and no other card moves over it', async () => {
    saveGearDetails(getDb(), { kind: 'burrs', name: 'Carded', values: { brand: 'Kept', burrSize: 98 }, imageUrl: null });
    old('Carded');
    await add('Carded', { burrSize: 64 });
    expect(card('burrs', 'Carded')?.values).toEqual({ brand: 'Kept', burrSize: 64 });
    expect(card('accessory', 'Carded')?.imageUrl).toBe(image);
    expect(loadToolKinds(getDb()).get('Carded')).toBe('burrs');
  });

  it('a set the account already has keeps its card as it is', async () => {
    getDb().prepare(`INSERT INTO tool_kinds (name, kind, updated_at) VALUES ('Had', 'burrs', 'x')`).run();
    saveGearDetails(getDb(), { kind: 'burrs', name: 'Had', values: { burrSize: 98 }, imageUrl: null });
    await add('Had', { burrSize: 64 });
    expect(card('burrs', 'Had')?.values).toEqual({ burrSize: 98 });
  });

  // The card is written before the kind, so a failed save can be run again.
  it.each(['gear_details', 'tool_kinds'])('a retry after a failed write to %s stores the typed values', async (table) => {
    const name = `Retry ${table}`;
    old(name);
    const what = table === 'gear_details' ? 'UPDATE OF fields' : 'INSERT';
    if (table === 'gear_details') saveGearDetails(getDb(), { kind: 'burrs', name, values: { brand: 'Acme' }, imageUrl: image });
    getDb().exec(`CREATE TEMP TRIGGER fail BEFORE ${what} ON main.${table} BEGIN SELECT RAISE(ABORT, 'no'); END`);
    await expect(add(name, { burrSize: 64 })).rejects.toThrow('no');
    getDb().exec(`DROP TRIGGER fail`);
    await add(name, { burrSize: 64 });
    expect(card('burrs', name)).toMatchObject({ values: { brand: 'Acme', burrSize: 64 }, imageUrl: image });
  });

  // A set with its own card and another under Accessory, each with a photo.
  const twoCards = (name: string) => {
    saveGearDetails(getDb(), { kind: 'burrs', name, values: { burrSize: 98 }, imageUrl: 'https://x.test/burr.png' });
    old(name);
  };
  const burrCardNow = (name: string) => expect(card('burrs', name)).toMatchObject({ values: { burrSize: 98 }, imageUrl: 'https://x.test/burr.png' });
  const otherCardNow = (name: string) => expect(card('accessory', name)).toMatchObject({ values: { brand: 'Acme', type: 'Scale' }, imageUrl: image });
  const saveSet = (name: string, extra: Record<string, unknown> = {}) =>
    call({ kind: 'burrs', name, values: { burrSize: 98 }, image_url: 'https://x.test/burr.png', ...extra });

  it.each([{}, { toolKind: 'burrs' }])('saving a set with both cards keeps both (%j)', async (extra) => {
    const name = `Two cards ${JSON.stringify(extra)}`;
    twoCards(name);
    expect((await saveSet(name, extra)).status).toBe(200);
    burrCardNow(name);
    otherCardNow(name);
    expect(loadToolKinds(getDb()).get(name)).toBe('burrs');
  });

  it('switching between Burr set and a kind that already has a card keeps both cards', async () => {
    twoCards('Switcher');
    await saveSet('Switcher', { toolKind: 'accessory' });
    expect(loadToolKinds(getDb()).get('Switcher')).toBe('accessory');
    burrCardNow('Switcher');
    otherCardNow('Switcher');
    await call({ kind: 'accessory', name: 'Switcher', values: { brand: 'Acme', type: 'Scale' }, image_url: image, toolKind: 'burrs' });
    expect(loadToolKinds(getDb()).get('Switcher')).toBe('burrs');
    burrCardNow('Switcher');
    otherCardNow('Switcher');
  });

  it('a switch onto a kind with its own card puts the typed values on that card and keeps its photo', async () => {
    const typed = 'https://x.test/typed.png';
    twoCards('Retyped');
    await call({ kind: 'burrs', name: 'Retyped', values: { brand: 'New', burrSize: 80 }, image_url: typed, toolKind: 'accessory' });
    expect(card('accessory', 'Retyped')).toMatchObject({ values: { brand: 'New', type: 'Scale', burrSize: 80 }, imageUrl: image });
    burrCardNow('Retyped');
    expect(card('burrs', 'Retyped')?.values).toEqual({ burrSize: 98 });
    saveGearDetails(getDb(), { kind: 'burrs', name: 'No photo', values: { burrSize: 98 }, imageUrl: null });
    await call({ kind: 'accessory', name: 'No photo', values: { brand: 'New' }, image_url: typed, toolKind: 'burrs' });
    expect(card('burrs', 'No photo')).toMatchObject({ values: { burrSize: 98, brand: 'New' }, imageUrl: typed });
  });

  // Account 1 is a non-owner here; 99 is the owner.
  const sharedCards = (name: string) => getSharedDb().prepare(`SELECT kind, fields, image_url AS image FROM gear_details WHERE name = ?`).all(name).map((r) => ({ ...r }));
  const ownCards = (name: string) => getDb().prepare(`SELECT kind FROM main.gear_details WHERE name = ?`).all(name);

  it('a non-owner adding and removing a set over a shared card touches only their own db', async () => {
    saveGearDetails(getSharedDb(), { kind: 'burrs', name: 'Shared set', values: { burrSize: 98 }, imageUrl: image });
    const shared = sharedCards('Shared set');
    await add('Shared set', {});
    expect(ownCards('Shared set')).toEqual([]); // nothing typed, nothing written
    expect(card('burrs', 'Shared set')?.values).toEqual({ burrSize: 98 });
    expect(loadGrinderBurrs(getDb()).get('Adder')?.sets).toEqual(['Shared set']);
    expect((await del({ kind: 'burrs', name: 'Shared set' })).status).toBe(200);
    expect(loadToolKinds(getDb()).get('Shared set')).toBeUndefined();
    expect(sharedCards('Shared set')).toEqual(shared);
  });

  it('a non-owner switching a shared set away and back sees their newest values', async () => {
    saveGearDetails(getSharedDb(), { kind: 'burrs', name: 'Round trip', values: { burrSize: 98 }, imageUrl: image });
    const shared = sharedCards('Round trip');
    const mine = 'https://x.test/mine.png';
    await call({ kind: 'burrs', name: 'Round trip', values: { burrSize: 98, brand: 'Mine' }, image_url: mine });
    await call({ kind: 'burrs', name: 'Round trip', values: { brand: 'Mine' }, image_url: mine, toolKind: 'accessory' });
    await call({ kind: 'accessory', name: 'Round trip', values: { brand: 'Newest' }, image_url: mine, toolKind: 'burrs' });
    expect(card('burrs', 'Round trip')).toMatchObject({ values: { brand: 'Newest' }, imageUrl: mine });
    expect(sharedCards('Round trip')).toEqual(shared);
  });

  it('the owner\'s set goes to the shared card; its kind, sets and default stay in their own db', async () => {
    await withAccount(99, async () => {
      await grinder('Owner mill', { burrs: { sets: ['Owner set'], history: hist('Owner set') }, newSets: [{ name: 'Owner set', values: { burrSize: 64 } }] });
      await call({ kind: 'burrs', name: 'Owner set', values: { burrSize: 80 }, image_url: '' });
      expect(sharedCards('Owner set')).toEqual([{ kind: 'burrs', fields: '{"burrSize":80}', image: null }]);
      expect(ownCards('Owner set')).toEqual([]);
      expect(loadToolKinds(getDb()).get('Owner set')).toBe('burrs');
      expect(loadGrinderBurrs(getDb()).get('Owner mill')).toEqual({ sets: ['Owner set'], history: hist('Owner set'), ticked: [] });
    });
    expect(loadToolKinds(getDb()).get('Owner set')).toBeUndefined();
    expect(loadGrinderBurrs(getDb()).has('Owner mill')).toBe(false);
  });

  it('the owner removing a set leaves the shared card other accounts see; Undo and adding it again work', async () => {
    getDb().prepare(`INSERT INTO tool_kinds (name, kind, updated_at) VALUES ('Zed', 'burrs', 'x')`).run();
    const zed = () => grinder('Zed mill', { burrs: { sets: ['Zed'], history: hist('Zed') }, newSets: [{ name: 'Zed', values: { burrSize: 64 } }] });
    await withAccount(99, async () => {
      await zed();
      await call({ kind: 'burrs', name: 'Zed', values: { brand: 'Acme' }, image_url: image });
    });
    const shared = sharedCards('Zed'), theirs = card('burrs', 'Zed');
    expect(theirs).toMatchObject({ values: { brand: 'Acme' }, imageUrl: image });
    await withAccount(99, async () => {
      const gone = () => {
        expect(burrSetNames(getDb())).not.toContain('Zed');
        expect(loadGrinderBurrs(getDb()).has('Zed mill')).toBe(false);
        expect(loadToolKinds(getDb()).has('Zed')).toBe(false);
      };
      const { restore } = await (await del({ kind: 'burrs', name: 'Zed' })).json();
      gone();
      expect(sharedCards('Zed')).toEqual(shared);
      expect((await call({ kind: 'burrs', name: 'Zed', values: { brand: 'Acme' }, image_url: image, restore })).status).toBe(200);
      expect(loadGrinderBurrs(getDb()).get('Zed mill')?.sets).toEqual(['Zed']);
      await del({ kind: 'burrs', name: 'Zed' });
      gone();
      expect((await zed()).status).toBe(200);
      expect(burrSetNames(getDb())).toContain('Zed');
      await del({ kind: 'burrs', name: 'Zed' });
    });
    // The re-add's typed size went on top of the owner's card.
    expect(card('burrs', 'Zed')).toMatchObject({ values: { ...theirs!.values, burrSize: 64 }, imageUrl: image });
  });

  it('a non-owner removing a set with their own card over a shared one deletes only their own', async () => {
    saveGearDetails(getSharedDb(), { kind: 'burrs', name: 'Both', values: { burrSize: 98 }, imageUrl: image });
    const shared = sharedCards('Both');
    await add('Both', {});
    await call({ kind: 'burrs', name: 'Both', values: { brand: 'Mine' }, image_url: '' });
    expect(ownCards('Both')).toHaveLength(1);
    expect((await del({ kind: 'burrs', name: 'Both' })).status).toBe(200);
    expect(ownCards('Both')).toEqual([]);
    expect(sharedCards('Both')).toEqual(shared);
  });

  it('a member adding a name with a shared card gets their own copy with the typed values', async () => {
    saveGearDetails(getSharedDb(), { kind: 'burrs', name: 'Copy', values: { brand: 'Theirs', burrSize: 102 }, imageUrl: image });
    const shared = sharedCards('Copy');
    await add('Copy', { burrSize: 98 });
    expect(card('burrs', 'Copy')).toMatchObject({ own: 1, values: { brand: 'Theirs', burrSize: 98 }, imageUrl: image });
    expect(sharedCards('Copy')).toEqual(shared);
  });

  it('the owner removing a set and adding it again with new details updates its card, photo and brand kept', async () => {
    await withAccount(99, async () => {
      const x = (burrSize: number) => grinder('X mill', { burrs: { sets: ['X'], history: hist('X') }, newSets: [{ name: 'X', values: { burrSize } }] });
      await x(102);
      await call({ kind: 'burrs', name: 'X', values: { brand: 'Acme', burrSize: 102 }, image_url: image });
      expect((await del({ kind: 'burrs', name: 'X' })).status).toBe(200);
      expect((await x(98)).status).toBe(200);
      expect(card('burrs', 'X')).toMatchObject({ values: { brand: 'Acme', burrSize: 98 }, imageUrl: image });
    });
  });

  // What the form posts for a set whose fields were prefilled from the grinder.
  const readd = (name: string, prefill: unknown, values: Record<string, unknown> = {}) =>
    grinder('P mill', { burrs: { sets: [name], history: [] }, newSets: [{ name, values, prefill }] });
  const grinders48 = { burrSize: 48, burrType: 'Conical' };

  it('the owner re-adding a set changes only the fields they edited, not the untouched prefills', async () => {
    await withAccount(99, async () => {
      await grinder('P mill', { burrs: { sets: ['Pre'], history: [] }, newSets: [{ name: 'Pre', values: {} }] });
      await call({ kind: 'burrs', name: 'Pre', values: { brand: 'Acme', burrSize: 98, burrType: 'Flat' }, image_url: image });
      const shared = sharedCards('Pre');
      await del({ kind: 'burrs', name: 'Pre' });
      expect((await readd('Pre', grinders48)).status).toBe(200);
      expect(sharedCards('Pre')).toEqual(shared);
      await del({ kind: 'burrs', name: 'Pre' });
      await readd('Pre', { burrType: 'Conical' }, { burrSize: 80 });
      expect(card('burrs', 'Pre')).toMatchObject({ values: { brand: 'Acme', burrSize: 80, burrType: 'Flat' }, imageUrl: image });
    });
  });

  it('a member adding a shared set with only prefills sees the shared values and writes no card', async () => {
    saveGearDetails(getSharedDb(), { kind: 'burrs', name: 'Pre shared', values: { burrSize: 98, burrType: 'Flat' }, imageUrl: image });
    const shared = sharedCards('Pre shared');
    expect((await readd('Pre shared', grinders48)).status).toBe(200);
    expect(card('burrs', 'Pre shared')?.values).toEqual({ burrSize: 98, burrType: 'Flat' });
    expect(ownCards('Pre shared')).toEqual([]);
    expect(sharedCards('Pre shared')).toEqual(shared);
  });

  it('a set with no card gets the prefilled fields, and a bad prefill is refused', async () => {
    const bad = await readd('Pre new', { burrSize: 'x' });
    const badValues = await readd('Pre new', {}, { burrSize: 'x' });
    expect([bad.status, await bad.json()]).toEqual([400, await badValues.json()]);
    expect(card('burrs', 'Pre new')).toBeUndefined();
    await readd('Pre new', grinders48);
    expect(card('burrs', 'Pre new')?.values).toEqual(grinders48);
  });

  // The member's own card under Filter (from before burr sets), then the owner saves a burr card of that name.
  const mine = 'https://x.test/mine.png';
  const filterUnderShared = (name: string) => {
    saveGearDetails(getDb(), { kind: 'filter', name, values: { brand: 'Mine' }, imageUrl: mine });
    saveGearDetails(getSharedDb(), { kind: 'burrs', name, values: { brand: 'Theirs', burrSize: 98 }, imageUrl: image });
    return sharedCards(name);
  };
  const shown = (name: string) => burrCard(getGearDetails(getDb()), name);

  it('a member\'s Filter card beats the owner\'s burr card, shown and after a save', async () => {
    const shared = filterUnderShared('SSP 64 MP');
    expect(shown('SSP 64 MP')).toMatchObject({ values: { brand: 'Mine' }, imageUrl: mine });
    await call({ kind: 'burrs', name: 'SSP 64 MP', values: { brand: 'Mine', burrSize: 64 }, image_url: mine, toolKind: 'burrs' });
    expect(shown('SSP 64 MP')).toMatchObject({ values: { brand: 'Mine', burrSize: 64 }, imageUrl: mine });
    expect(ownCards('SSP 64 MP').map((r) => ({ ...r }))).toEqual([{ kind: 'burrs' }]);
    expect(sharedCards('SSP 64 MP')).toEqual(shared);
  });

  it.each([
    ['Named bare', {}, { brand: 'Mine' }],
    ['Named typed', { burrSize: 64 }, { brand: 'Mine', burrSize: 64 }]
  ])('adding by name keeps a member\'s Filter card over the owner\'s burr card (%s)', async (name, typed, values) => {
    const shared = filterUnderShared(name);
    expect((await add(name, typed)).status).toBe(200);
    expect(shown(name)).toMatchObject({ kind: 'burrs', values, imageUrl: mine });
    expect(ownCards(name)).toHaveLength(1);
    expect(sharedCards(name)).toEqual(shared);
  });
});
