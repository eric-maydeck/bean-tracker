import { describe, it, expect, beforeAll } from 'vitest';
import { isHttpError } from '@sveltejs/kit';


import { getDb } from '#lib/server/db.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { createCoffee } from '#lib/server/coffees.ts';
import { setRoasterWebsite } from '#lib/server/roasterWebsites.ts';
import { saveRecipe } from '#lib/server/recipes.ts';
import { saveGrinderBurrs } from '#lib/server/burrs.ts';
import { withDefaults } from '#lib/recipes.ts';
import { actions, load } from './+page.server';

const db = getDb();
const mk = (roaster: string, name: string) => {
  const c = createCoffee(db, { roaster, coffee_name: name, origin: 'Kenya', roast_level: 'Light', processing: 'Washed', amount_g: 250, cost: 20,
    roast_date: '2026-09-01', frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null, image_url: null });
  db.prepare(`INSERT INTO beanconqueror_beans (id, name, roaster, imported_at, coffee_id) VALUES (?, ?, ?, 'x', ?)`).run(`bean${c.id}`, name, roaster, c.id);
  return c;
};
db.exec(`INSERT INTO beanconqueror_grinders (id, name, imported_at) VALUES ('g1', 'ZP6', 'x'), ('g2', 'A4Z', 'x');
  INSERT INTO beanconqueror_methods (id, name, imported_at) VALUES ('m1', 'V60 - Cafec Abaca', 'x');`);
const brewed = mk('Sey', 'Kiambu');
const fresh = mk('Nobody Yet', 'Fresh Lot');
const today = new Date().toISOString().slice(0, 10);
for (const [i, mill] of ['g1', 'g1', 'g2'].entries())
  db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, preparation_id, mill_id, grind_setting, rating, ground_coffee_g, brew_temperature,
    water_amount_g, best_brew, imported_at) VALUES (?, ?, 'm1', ?, '5.5', 8, 15, 94, 250, ?, 'x')`).run(`${today}T08:00:0${i}.000Z`, `bean${brewed.id}`, mill, i === 0 ? 1 : 0);

db.prepare(`UPDATE beanconqueror_brews SET notes = 'try finer next' WHERE best_brew = 1`).run();
const run = (slug: string, qs = '', canSeePrivate = false) =>
  load({ params: { slug }, url: new URL(`http://x/coffees/${slug}/brew${qs}`), setHeaders: () => {}, locals: { canSeePrivate, canEdit: canSeePrivate, target: { id: 1, visible: new Set(['coffees', 'gear']) } } } as never) as Promise<any>;
// A visitor of an account whose Gear section is private.
const noGear = (slug: string, qs = '') =>
  load({ params: { slug }, url: new URL(`http://x/coffees/${slug}/brew${qs}`), setHeaders: () => {}, locals: { canSeePrivate: false, canEdit: false, target: { id: 1, visible: new Set(['coffees']) } } } as never) as Promise<any>;

describe('brew now load', () => {
  it('offers no burrs picker to an account with no burr sets', async () => {
    const d = await run(brewed.slug, '?burrs=stock');
    expect([d.options.burrs, d.burrs, d.defaults.burrs, d.gear.burrs]).toEqual([[], null, null, null]);
  });
  it('404 for an unknown slug', async () => {
    try { await run('nope'); expect.unreachable(); } catch (e) { expect(isHttpError(e, 404)).toBe(true); }
  });
  it('falls back to the default grinder for an unknown one, and passes ?why through', async () => {
    const d = await run(brewed.slug, '?grinder=nope&why=grind');
    expect(d.gear.grinder).toBe('ZP6');
    expect(d.why).toBe('grind');
    expect((await run(brewed.slug, '?grinder=a4z')).gear.grinder).toBe('A4Z');
  });
  it('lists this coffee newest first with the Best brew pinned, roaster recipe stubbed', async () => {
    const d = await run(brewed.slug);
    expect(d.thisCoffee.map((r: { best: boolean }) => r.best)).toEqual([true, false, false]);
    expect(d.neverBrewedRoaster).toBe(false);
    expect(d.roasterRecipe).toBeNull();
  });
  it('keeps notes private: stripped for anonymous, kept for admin', async () => {
    const anon = await run(brewed.slug);
    expect(JSON.stringify(anon)).not.toContain('try finer');
    expect(anon.suggestion.lastNote).toBeNull();
    expect(anon.thisCoffee.every((b: { notes: string | null }) => b.notes === null)).toBe(true);
    const admin = await run(brewed.slug, '', true);
    expect(admin.thisCoffee[0].notes).toBe('try finer next');
    expect(admin.suggestion.lastNote).toContain('try finer');
  });
  it('canSeePrivate without canEdit: notes visible, canEdit false in the data', async () => {
    const d = await (load({ params: { slug: brewed.slug }, url: new URL('http://x/'), setHeaders: () => {}, locals: { canSeePrivate: true, canEdit: false } } as never) as Promise<any>);
    expect(d.thisCoffee[0].notes).toBe('try finer next');
    expect(d.canEdit).toBe(false);
  });
  it('treats www.x.com and x.com as one site, and survives a malformed stored recipe URL', async () => {
    setRoasterWebsite(db, 'Sey', 'https://www.sey.example');
    const put = (url: string) => getSharedDb().prepare(`INSERT INTO roaster_recipes (roaster, url, title, snippet, searched_at) VALUES ('Sey', ?, 't', NULL, 'x')
      ON CONFLICT(roaster) DO UPDATE SET url = excluded.url`).run(url);
    put('https://sey.example/guide');
    expect(await run(brewed.slug)).toMatchObject({ recipeHost: 'sey.example', recipeOwn: true });
    put('not a url');
    expect(await run(brewed.slug)).toMatchObject({ recipeHost: null, recipeOwn: false });
  });
  it('flags a roaster with no brews', async () => {
    const d = await run(fresh.slug);
    expect(d.neverBrewedRoaster).toBe(true);
    expect(d.thisCoffee).toEqual([]);
  });
});

describe('dripper-aware filter default', () => {
  it('picking another dripper switches to its own most used filter', async () => {
    db.exec(`INSERT INTO beanconqueror_methods (id, name, imported_at) VALUES ('m2', 'Graycano - Sibarist Fast', 'x')`);
    for (const i of [3, 4]) db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, preparation_id, mill_id, grind_setting, rating, imported_at)
      VALUES (?, ?, 'm2', 'g1', '5.5', 8, 'x')`).run(`${today}T08:00:0${i}.000Z`, `bean${brewed.id}`);
    const d = await run(brewed.slug, '?dripper=graycano');
    expect(d.gear).toMatchObject({ dripper: 'Graycano', filter: 'Sibarist Fast' });
    expect(d.defaults.filter).toBe('Sibarist Fast');
    db.prepare(`DELETE FROM beanconqueror_brews WHERE preparation_id = 'm2'`).run();
    db.exec(`DELETE FROM beanconqueror_methods WHERE id = 'm2'`);
  });
});

describe('a brewer picked in Pick for me', () => {
  it('is accepted when only a bean with no linked coffee used it, archived or not; an unknown one falls back', async () => {
    db.exec(`INSERT INTO beanconqueror_beans (id, name, imported_at) VALUES ('loose', 'Loose', 'x');
      INSERT INTO beanconqueror_methods (id, name, bc_archived, imported_at) VALUES ('m9', 'Siphon', 1, 'x'), ('m10', 'Phin', 0, 'x');
      INSERT INTO beanconqueror_brews (bc_created_at, bean_id, preparation_id, imported_at) VALUES ('2026-01-01T08:00:00.000Z', 'loose', 'm9', 'x'),
        ('2026-01-01T08:00:01.000Z', 'loose', 'm10', 'x')`);
    for (const name of ['Siphon', 'Phin']) { // archived, not archived
      const d = await run(brewed.slug, `?dripper=${name.toLowerCase()}`);
      expect(d.gear.dripper).toBe(name);
      expect([...d.options.drippers, ...d.options.otherDrippers]).not.toContain(name);
    }
    expect((await run(brewed.slug, '?dripper=nope')).gear.dripper).toBe('V60');
    db.exec(`DELETE FROM beanconqueror_brews WHERE preparation_id IN ('m9', 'm10'); DELETE FROM beanconqueror_methods WHERE id IN ('m9', 'm10'); DELETE FROM beanconqueror_beans WHERE id = 'loose'`);
  });
  it('with no brews here it gets no default filter (not another brewer\'s paper)', async () => {
    db.exec(`INSERT INTO beanconqueror_methods (id, name, imported_at) VALUES ('s1', 'Syphon', 'x');
      INSERT INTO beanconqueror_beans (id, name, imported_at) VALUES ('loose2', 'Loose', 'x');
      INSERT INTO beanconqueror_brews (bc_created_at, bean_id, preparation_id, imported_at) VALUES ('2026-01-01T08:00:09.000Z', 'loose2', 's1', 'x')`);
    const d = await run(brewed.slug, '?dripper=syphon');
    expect([d.gear.dripper, d.gear.filter, d.defaults.filter]).toEqual(['Syphon', null, null]);
    expect([...d.options.filters, ...d.options.otherFilters]).toEqual([]); // nothing on file fits it, so a filter in the URL is dropped too
    expect((await run(brewed.slug, '?dripper=syphon&filter=cafec+abaca')).gear.filter).toBeNull();
    db.exec(`DELETE FROM beanconqueror_brews WHERE preparation_id = 's1'; DELETE FROM beanconqueror_methods WHERE id = 's1'; DELETE FROM beanconqueror_beans WHERE id = 'loose2'`);
  });
});

describe('E9/E6 filters follow the dripper', () => {
  it('lists the dripper\'s filters, the rest as other; a bogus filter falls back', async () => {
    db.exec(`INSERT INTO beanconqueror_methods (id, name, imported_at) VALUES ('m3', 'Graycano - Sibarist Fast', 'x')`);
    db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, preparation_id, mill_id, grind_setting, rating, imported_at)
      VALUES (?, ?, 'm3', 'g1', '5.5', 8, 'x')`).run(`${today}T08:00:09.000Z`, `bean${brewed.id}`);
    const gr = await run(brewed.slug, '?dripper=graycano');
    expect(gr.options.filters).toEqual(['Sibarist Fast']);
    expect(gr.options.otherFilters).toEqual([]); // Graycano stands alone: no same-class drippers, so no Other
    const v60 = await run(brewed.slug, '?dripper=v60&filter=sibarist+fast');
    expect(v60.options.filters).toEqual(['Cafec Abaca']);
    expect(v60.gear).toMatchObject({ dripper: 'V60', filter: 'Cafec Abaca' }); // a filter in neither list loads but falls back to the default
    expect((await run(brewed.slug, '?dripper=v60&filter=nope')).gear.filter).toBe('Cafec Abaca');
    expect(v60.options.drippers).toEqual(expect.arrayContaining(['V60', 'Graycano']));
    db.prepare(`DELETE FROM beanconqueror_brews WHERE preparation_id = 'm3'`).run();
    db.exec(`DELETE FROM beanconqueror_methods WHERE id = 'm3'`);
  });
});

describe('dose / ratio overrides (R19)', () => {
  it('validates against the saved lists, reports the suggestion as the default, and follows into the water', async () => {
    const base = await run(brewed.slug);
    expect(base.defaults).toMatchObject({ dose: base.suggestion.suggestedDose, ratio: base.suggestion.suggestedRatio });
    const { doses, ratios } = base.options, dose = doses[doses.length - 1], ratio = ratios[0];
    const ok = await run(brewed.slug, `?dose=${dose}&ratio=${ratio}`);
    expect(ok.suggestion).toMatchObject({ dose, ratio });
    expect(ok.suggestion.rows.find((r: { setting: string }) => r.setting === 'dose').value).toBe(`${dose}g · ${Math.round(dose * ratio)}g water`);
    expect((await run(brewed.slug, '?dose=19')).suggestion.dose).toBe(base.suggestion.dose);
  });
});

describe('?/openCoffee', () => {
  const open = (canEdit: boolean, slug: string) => actions.openCoffee({ params: { slug }, locals: { canEdit } } as never) as Promise<any>;
  it('401s without admin; opens a backlog coffee; page data shows its status', async () => {
    expect((await run(fresh.slug)).coffee.status).toBe('backlog');
    await expect(open(false, fresh.slug)).rejects.toMatchObject({ status: 401 });
    expect(await open(true, fresh.slug)).toEqual({ opened: true });
    expect((await run(fresh.slug)).coffee.status).toBe('open');
    expect(await open(true, fresh.slug)).toEqual({ opened: true }); // already open: nothing changes
    try { await open(true, 'nope'); expect.unreachable(); } catch (e) { expect(isHttpError(e, 404)).toBe(true); }
  });
});

describe('?/unopenCoffee', () => {
  const act = (name: 'openCoffee' | 'unopenCoffee', canEdit: boolean, slug: string) => actions[name]({ params: { slug }, locals: { canEdit } } as never) as Promise<any>;
  it('401s without admin; an admin sends an open coffee back to the backlog', async () => {
    await act('openCoffee', true, fresh.slug);
    await expect(act('unopenCoffee', false, fresh.slug)).rejects.toMatchObject({ status: 401 });
    expect((await run(fresh.slug)).coffee.status).toBe('open');
    expect(await act('unopenCoffee', true, fresh.slug)).toEqual({ unopened: true });
    expect((await run(fresh.slug)).coffee.status).toBe('backlog');
  });
});

describe('this coffee summary', () => {
  it('has bullets for everyone, with note bullets only for the admin', async () => {
    const anon = await run(brewed.slug), admin = await run(brewed.slug, '', true);
    expect(anon.thisCoffeeSummary.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(anon.thisCoffeeSummary)).not.toContain('try finer');
    expect(admin.thisCoffeeSummary.join(' ')).toContain('try finer next');
    expect(admin.thisCoffeeSummary.length).toBeLessThanOrEqual(5);
  });
});

describe('?/brewThis', () => {
  const post = (slug: string, canEdit: boolean, fields: Record<string, string> = {}) =>
    actions.brewThis({ params: { slug }, locals: { canEdit }, request: new Request('http://x', { method: 'POST', body: new URLSearchParams(fields) }) } as never);
  it('401s without admin and stores nothing', async () => {
    await expect(post(brewed.slug, false)).rejects.toMatchObject({ status: 401 });
    expect((await run(brewed.slug)).marks).toEqual([]);
  });
  it('re-derives the suggestion from the posted gear, ignoring posted values', async () => {
    expect(await post(brewed.slug, true, { grinder: 'A4Z', grind: '99', suggestion: 'x' })).toMatchObject({ marked: true, markId: expect.any(Number) });
    const d = await run(brewed.slug);
    expect(d.marks).toHaveLength(1);
    expect(d.marks[0]).toMatchObject({ status: 'pending', gear: { grinder: 'A4Z' } });
    expect(JSON.stringify(d.marks)).not.toContain('99');
    expect(JSON.stringify(d.marks)).not.toContain('try finer');
  });
});

describe('?/deleteMark', () => {
  const del = (canEdit: boolean, id: string) =>
    actions.deleteMark({ locals: { canEdit }, request: new Request('http://x', { method: 'POST', body: new URLSearchParams({ id }) }) } as never) as Promise<any>;
  it('401s without admin; deletes a pending mark; refuses an unknown or non-pending one', async () => {
    const id = (await run(brewed.slug)).marks[0].id;
    await expect(del(false, String(id))).rejects.toMatchObject({ status: 401 });
    expect(await del(true, String(id))).toEqual({ deleted: true });
    expect((await run(brewed.slug)).marks).toEqual([]);
    expect(await del(true, String(id))).toMatchObject({ status: 400 });
    expect(await del(true, 'x')).toMatchObject({ status: 400 });
  });
});

describe('recipe-aware brew now', () => {
  const pour = { bloom: false, grams: null, share: 0.5, speed: 'fast', rateGps: null, agitation: null, tool: null, swirlAfter: false, startS: null, durationS: null, length: null };
  const def = (o: Record<string, unknown> = {}) => withDefaults({ v: 1, pours: [{ ...pour, bloom: true }, pour], pourCount: { min: 2, max: 2 }, ratio: { targets: [16], tol: 0.5 }, ...o });
  const slugOf = (d: { recipes: { slug: string }[] }, i: number) => d.recipes[i].slug;
  it('no recipes in the db: no recipe, empty picker', async () => {
    const d = await run(brewed.slug);
    expect(d.recipe).toBeNull();
    expect(d.recipes).toEqual([]);
    expect(d.defaults.recipe).toBeNull();
  });
  it('loads the suggested recipe, the picked one, and falls back on an unknown one', async () => {
    const a = saveRecipe(db, { name: 'Alpha', tags: [], def: def({ tempC: 91, drippers: ['V60'] }) });
    saveRecipe(db, { name: 'Beta', tags: [], def: def({ tempC: 96, drippers: ['V60'], ratio: { targets: [15], tol: 0.5 } }) });
    saveRecipe(db, { name: 'Gamma', tags: [], def: def({ drippers: ['Orea'] }) });
    db.prepare(`INSERT INTO brew_recipe_matches (brew_id, recipe_id, how) SELECT id, ?, 'logged' FROM beanconqueror_brews WHERE bean_id = ?`).run(a, `bean${brewed.id}`);
    const bare = await run(brewed.slug);
    expect(bare.recipe.slug).toBe(bare.defaults.recipe);
    expect(bare.recipe).toMatchObject({ name: 'Alpha', hasAmounts: true, fitNote: null });
    expect(bare.recipes.map((r: { name: string; fits: boolean }) => [r.name, r.fits])).toEqual([['Alpha', true], ['Beta', true], ['Gamma', false]]);
    const other = await run(brewed.slug, `?recipe=${slugOf(bare, 1)}`);
    expect(other.recipe.name).toBe('Beta');
    expect(other.chosenRecipe).toBe(slugOf(bare, 1)); // the URL's pick, so the page can keep it
    expect(other.suggestedRecipe).toEqual({ slug: bare.recipe.slug, name: 'Alpha' }); // for the hint
    expect(bare.chosenRecipe).toBeNull();
    expect((await run(brewed.slug, `?recipe=${bare.recipe.slug}`)).chosenRecipe).toBe(bare.recipe.slug); // even when it equals the suggestion
    expect((await run(brewed.slug, '?recipe=gone')).chosenRecipe).toBeNull();
    expect(other.suggestion).not.toEqual(bare.suggestion);
    const gone = await run(brewed.slug, '?recipe=gone');
    expect(gone.recipe.slug).toBe(bare.defaults.recipe);
    const orea = await run(brewed.slug, `?recipe=${slugOf(bare, 2)}`);
    expect(orea.recipe).toMatchObject({ name: 'Gamma', fitNote: 'Saved for the Orea; you picked the V60.' });
  });
  it('a chosen recipe keeps its slug when the dripper changes, with a fit note', async () => {
    const bare = await run(brewed.slug);
    db.exec(`INSERT INTO beanconqueror_methods (id, name, imported_at) VALUES ('m9', 'Graycano - Sibarist Fast', 'x')`);
    db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, preparation_id, mill_id, grind_setting, rating, imported_at)
      VALUES (?, ?, 'm9', 'g1', '5.5', 8, 'x')`).run(`${today}T08:00:20.000Z`, `bean${brewed.id}`);
    const d = await run(brewed.slug, `?recipe=${bare.recipe.slug}&dripper=graycano`);
    expect(d.recipe.slug).toBe(bare.recipe.slug);
    expect(d.recipe.fitNote).toBe('Saved for the V60; you picked the Graycano.');
    db.prepare(`DELETE FROM beanconqueror_brews WHERE preparation_id = 'm9'`).run();
    db.exec(`DELETE FROM beanconqueror_methods WHERE id = 'm9'`);
  });
  it('step amounts: running totals by default, per pour with amounts=pour', async () => {
    const dflt = await run(brewed.slug), pr = await run(brewed.slug, '?amounts=pour');
    expect(dflt.amounts).toBeNull();
    expect(pr.amounts).toBe('pour');
    expect(dflt.recipe.steps.every((s: { text: string }) => /to \d+g/.test(s.text))).toBe(true);
    expect(pr.recipe.steps.every((s: { text: string }) => /pour|bloom/.test(s.text) && !/to \d+g/.test(s.text) && /\d+g/.test(s.text))).toBe(true);
  });
  it('signed out: no notes anywhere, same recipe data', async () => {
    const anon = await run(brewed.slug), admin = await run(brewed.slug, '', true);
    expect(admin.thisCoffee.some((b: { notes: string | null }) => b.notes !== null)).toBe(true); // the fixture does carry a note
    expect(anon.thisCoffee.every((b: { notes: string | null }) => b.notes === null)).toBe(true);
    expect(anon.suggestion.rows.flatMap((r: { evidence: { notes: string | null }[] }) => r.evidence).every((b: { notes: string | null }) => b.notes === null)).toBe(true);
    expect(anon.suggestion.lastNote).toBeNull();
    expect(anon.recipe).toEqual(admin.recipe);
  });
  it('a recipe name over 22 characters sits behind Other, never next to "No saved recipes yet"', async () => {
    saveRecipe(db, { name: 'A recipe with a very long name', tags: [], def: def() });
    const d = await run(brewed.slug);
    expect(d.recipes.length).toBeGreaterThan(0);
    expect(d.recipes.some((r: { name: string }) => r.name.length > 22)).toBe(true);
    db.prepare(`DELETE FROM recipes WHERE name = 'A recipe with a very long name'`).run();
  });
  it('brewThis with from=recipe stores the recipe temp where the switch is available', async () => {
    const r = saveRecipe(db, { name: 'Written', tags: [], def: def({ tempC: 97, drippers: ['V60'] }) });
    db.prepare(`DELETE FROM brew_recipe_matches`).run();
    db.prepare(`INSERT INTO brew_recipe_matches (brew_id, recipe_id, how) SELECT id, ?, 'logged' FROM beanconqueror_brews WHERE bean_id = ?`).run(r, `bean${brewed.id}`);
    const slug = (await run(brewed.slug)).recipes.find((x: { name: string }) => x.name === 'Written').slug;
    expect((await run(brewed.slug, `?recipe=${slug}`)).suggestion.switchable).toBe(true);
    const mark = async (from: string) => {
      db.exec(`DELETE FROM brew_now_marks`);
      await actions.brewThis({ params: { slug: brewed.slug }, locals: { canEdit: true },
        request: new Request('http://x', { method: 'POST', body: new URLSearchParams({ recipe: slug, ...(from && { from }) }) }) } as never);
      return JSON.parse((db.prepare(`SELECT suggestion FROM brew_now_marks`).get() as { suggestion: string }).suggestion).temp as string;
    };
    expect(await mark('recipe')).toContain('97');
    expect(await mark('')).not.toContain('97');
    db.exec(`DELETE FROM brew_now_marks`);
    db.prepare(`DELETE FROM brew_recipe_matches`).run();
    db.prepare(`DELETE FROM recipes WHERE id = ?`).run(r);
  });
  it('brewThis stores the posted recipe name in the mark', async () => {
    const bare = await run(brewed.slug);
    await actions.brewThis({ params: { slug: brewed.slug }, locals: { canEdit: true },
      request: new Request('http://x', { method: 'POST', body: new URLSearchParams({ recipe: slugOf(bare, 1), from: 'recipe' }) }) } as never);
    const mark = db.prepare(`SELECT suggestion FROM brew_now_marks ORDER BY id DESC LIMIT 1`).get() as { suggestion: string };
    expect(JSON.parse(mark.suggestion).recipe).toBe('Beta');
    db.exec(`DELETE FROM brew_now_marks`);
  });
});

describe('a visitor when Gear is private', () => {
  const GEAR = /Secret|ZP6|A4Z|V60|Cafec/;
  const names = ['Secret Mill', 'Secret Cone', 'Secret Paper'];
  const setup = () => {
    const other = mk('Sey', 'Gear Elsewhere'); // same roaster: its brews feed the suggestion, the other grinders and Similar coffees
    db.exec(`INSERT INTO beanconqueror_grinders (id, name, imported_at) VALUES ('gs', 'Secret Mill', 'x');
      INSERT INTO beanconqueror_methods (id, name, imported_at) VALUES ('ms', 'Secret Cone - Secret Paper', 'x')`);
    for (let i = 0; i < 6; i++) db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, preparation_id, mill_id, grind_setting, rating, ground_coffee_g,
      brew_temperature, water_amount_g, imported_at) VALUES (?, ?, 'ms', 'gs', ?, 9, 18, 90, 300, 'x')`).run(`${today}T09:00:0${i}.000Z`, `bean${other.id}`, `${i + 3}`);
    saveRecipe(db, { name: 'For elsewhere', tags: [], def: withDefaults({ v: 1, drippers: ['Secret Cone'] } as never) });
    db.prepare(`INSERT INTO brew_now_marks (coffee_id, marked_at, marked_local, grinder, dripper, filter, suggestion) VALUES (?, 'x', '2026-01-01T08:00', 'Secret Mill', 'Secret Cone', 'Secret Paper', '{}')`).run(brewed.id);
    return other;
  };
  let other: ReturnType<typeof setup>;
  beforeAll(() => { other = setup(); });
  const recipeSlug = async () => (await run(brewed.slug)).recipes.find((r: { name: string }) => r.name === 'For elsewhere').slug;

  it('names no gear and no grind setting, this coffee\'s own brews included', async () => {
    const d = await noGear(brewed.slug, `?why=temp&recipe=${await recipeSlug()}`);
    expect(d.gearHidden).toBe(true);
    expect(JSON.stringify(d)).not.toMatch(GEAR);
    expect(d.gear).toEqual({ grinder: null, dripper: null, filter: null });
    expect(d.options).toMatchObject({ grinders: [], drippers: [], otherDrippers: [], filters: [], otherFilters: [] });
    expect(d.brewer.byName).toEqual({});
    expect(d.thisCoffee.length).toBeGreaterThan(0);
    for (const b of d.thisCoffee) expect(b).toMatchObject({ grinder: null, dripper: null, filter: null, grind: null, grindNum: null });
    expect(d.thisCoffeeSummary.join()).toMatch(/Best brew: .*rated/);
    expect(d.thisCoffeeSummary.join()).not.toMatch(/no grind logged/); // it was logged, just not shown
    expect(d.suggestion.rows.find((r: { setting: string }) => r.setting === 'grind')).toMatchObject({ value: null, evidence: [], reference: [] });
    expect(d.suggestion.otherGrinders).toEqual([]);
    expect(d.recipe).toMatchObject({ name: 'For elsewhere', fitNote: null }); // a note would say the recipe is for some brewer
    expect(d.recipes.every((r: { fits: boolean }) => r.fits)).toBe(true);
  });
  it('sends no grind setting with a past try, but says that it differed', async () => {
    const brew = (await run(brewed.slug, '', true)).thisCoffee.find((b: { grind: string | null; coffeeId: number }) => b.grind && b.coffeeId === brewed.id);
    const id = db.prepare(`INSERT INTO brew_now_marks (coffee_id, marked_at, marked_local, grinder, suggestion, status, brew_id) VALUES (?, 'x', '2026-01-02T08:00', 'ZP6', '{"grind":"99.9"}', 'linked', ?)`).run(brewed.id, brew.id).lastInsertRowid;
    const grindOf = (d: { marks: { id: number; diffs: { setting: string }[] }[] }) => d.marks.find((m) => m.id === Number(id))!.diffs.find((x) => x.setting === 'grind');
    expect(grindOf(await run(brewed.slug))).toMatchObject({ suggested: '99.9', actual: brew.grind });
    expect(grindOf(await noGear(brewed.slug))).toEqual({ setting: 'grind', suggested: null, actual: null });
    db.prepare(`DELETE FROM brew_now_marks WHERE id = ?`).run(id);
  });
  it('names no gear on a coffee with no brews, and still suggests a dose', async () => {
    const d = await noGear(fresh.slug);
    expect(JSON.stringify(d)).not.toMatch(GEAR);
    expect(d.gear).toEqual({ grinder: null, dripper: null, filter: null });
    expect(d.suggestion.dose).not.toBeNull();
    expect(d.similar.every((s: { grindRange: unknown }) => s.grindRange === null)).toBe(true); // settings of an unnamed grinder say nothing
    const evidence = d.suggestion.rows.flatMap((r: { evidence: unknown[] }) => r.evidence);
    expect(evidence.length).toBeGreaterThan(0);
    for (const b of evidence) expect(b).toMatchObject({ grind: null, grindNum: null, gearHidden: true }); // a setting's notation can give its grinder away
  });
  it('answers the same for a hidden item in the URL as for one that does not exist', async () => {
    for (const [i, k] of ['grinder', 'dripper', 'filter'].entries())
      expect(await noGear(brewed.slug, `?${k}=${encodeURIComponent(names[i])}`)).toEqual(await noGear(brewed.slug, `?${k}=nope`));
    expect(await noGear(brewed.slug, '?grinder=a4z')).toEqual(await noGear(brewed.slug, '?grinder=nope')); // this coffee's own gear too
  });
  it('changes nothing for a visitor when Gear is public, or for the owner', async () => {
    for (const d of [await run(other.slug), await run(other.slug, '', true)]) {
      expect(d.gearHidden).toBe(false);
      expect(d.options.grinders).toEqual(expect.arrayContaining(['ZP6', 'A4Z', 'Secret Mill']));
      expect(d.brewer.byName).toHaveProperty('Secret Cone');
    }
    expect((await run(brewed.slug, '?grinder=secret+mill')).gear.grinder).toBe('Secret Mill');
  });
});

describe('burr sets', () => {
  const slug = () => coffee.slug;
  let coffee: ReturnType<typeof mk>;
  beforeAll(() => {
    coffee = mk('Burr Co', 'Set Test');
    db.exec(`INSERT INTO beanconqueror_grinders (id, name, imported_at) VALUES ('g3', 'Twin', 'x'), ('g4', 'Loose', 'x'), ('g5', 'Solo', 'x');
      INSERT INTO beanconqueror_methods (id, name, imported_at) VALUES ('mb', 'V60 - Cafec Abaca', 'x')`);
    let n = 0;
    const brew = (mill: string, grind: string, set: string | null, minute: number) => {
      const uuid = `burr${++n}`;
      db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, preparation_id, mill_id, grind_setting, rating, ground_coffee_g, bc_uuid, imported_at)
        VALUES (?, ?, 'mb', ?, ?, 8, 15, ?, 'x')`).run(`${today}T00:${String(minute).padStart(2, '0')}:00.000Z`, `bean${coffee.id}`, mill, grind, uuid);
      if (!set) return;
      db.prepare(`INSERT OR IGNORE INTO beanconqueror_method_tools (uuid, method_id, name) VALUES (?, 'mb', ?)`).run(set, set);
      db.prepare(`INSERT OR IGNORE INTO tool_kinds (name, kind, updated_at) VALUES (?, 'burrs', 'x')`).run(set);
      db.prepare(`INSERT INTO beanconqueror_brew_tools (brew_uuid, tool_uuid) VALUES (?, ?)`).run(uuid, set);
    };
    // Twin: two sets, B used last. Loose: a set and stock burrs. Solo: one set, its default. Twin is the coffee's usual grinder.
    for (const m of [1, 2, 3]) brew('g3', '3.0', 'Invented Set A', m);
    for (const m of [4, 5, 6]) brew('g3', '8.0', 'Invented Set B', m);
    brew('g4', '4.0', 'Invented Set C', 0);
    brew('g4', '6.0', null, 0);
    brew('g5', '7.0', null, 0);
    // saved long before the brews, so they don't move the picker's start
    saveGrinderBurrs(db, 'Twin', { sets: ['Invented Set A', 'Invented Set B'], history: [{ burrs: 'Invented Set A', from: null }] }, new Date(0));
    saveGrinderBurrs(db, 'Solo', { sets: ['Invented Set D'], history: [{ burrs: 'Invented Set D', from: null }] }, new Date(0));
  });
  const grind = (d: any) => d.suggestion.rows.find((r: { setting: string }) => r.setting === 'grind').value;
  const post = (fields: Record<string, string>) =>
    actions.brewThis({ params: { slug: slug() }, locals: { canEdit: true }, request: new Request('http://x', { method: 'POST', body: new URLSearchParams(fields) }) } as never);
  const stored = () => db.prepare(`SELECT burrs FROM brew_now_marks ORDER BY id DESC LIMIT 1`).get()!.burrs;

  it('starts on the last set used and suggests a different grind for each, from the URL', async () => {
    const d = await run(slug(), '?grinder=Twin');
    expect(d.options.burrs).toEqual(['Invented Set A', 'Invented Set B']);
    expect([d.burrs, d.defaults.burrs, d.gear.burrs]).toEqual(['Invented Set B', 'Invented Set B', 'Invented Set B']);
    expect(grind(d)).toBe('8.0');
    const other = await run(slug(), '?grinder=Twin&burrs=invented+set+a');
    expect([other.burrs, other.defaults.burrs, other.gear.burrs]).toEqual(['Invented Set A', 'Invented Set B', 'Invented Set A']);
    expect(grind(other)).toBe('3.0');
  });
  it("ignores a removed set's name and another grinder's set", async () => {
    expect((await run(slug(), '?grinder=Twin&burrs=Gone')).burrs).toBe('Invented Set B');
    const d = await run(slug(), '?grinder=Loose&burrs=Invented+Set+A');
    expect(d.options.burrs).toEqual(['Invented Set C', 'stock']);
    expect(d.burrs).toBe(d.defaults.burrs);
    expect(d.gear.burrs).not.toBe('Invented Set A');
    const stock = await run(slug(), '?grinder=Loose&burrs=stock');
    expect([stock.burrs, stock.gear.burrs, grind(stock)]).toEqual(['stock', null, '6.0']);
  });
  it('reads a grinder\'s only set, with no picker', async () => {
    const d = await run(slug(), '?grinder=Solo');
    expect([d.options.burrs, d.burrs, d.defaults.burrs, d.gear.burrs]).toEqual([[], null, null, 'Invented Set D']);
    expect(grind(d)).toBe('7.0');
  });
  it('?/brewThis stores the picked burrs, and only a set the picker offers', async () => {
    await post({ grinder: 'Twin', burrs: 'Invented Set A' });
    expect(stored()).toBe('Invented Set A');
    await post({ grinder: 'Twin', burrs: 'Made Up' });
    expect(stored()).toBe('Invented Set B'); // the starting set
    await post({ grinder: 'Loose', burrs: 'stock' });
    expect(stored()).toBe('');
    await post({ grinder: 'Solo', burrs: 'Made Up' });
    expect(stored()).toBeNull();
  });
  it("doesn't tell a visitor who may not see the gear that the burrs were swapped", async () => {
    db.exec(`DELETE FROM brew_now_marks`);
    const { id } = db.prepare(`SELECT id FROM beanconqueror_brews WHERE bc_uuid = 'burr4'`).get() as { id: number }; // on set B
    db.prepare(`INSERT INTO brew_now_marks (coffee_id, marked_at, marked_local, grinder, burrs, suggestion, brew_id, status)
      VALUES (?, 'x', ?, 'Twin', 'Invented Set A', '{"grind":"3.0"}', ?, 'linked')`).run(coffee.id, `${today}T00:00`, id);
    expect((await run(slug())).marks[0].grindOther).toBe('burrs');
    const d = await noGear(slug());
    expect(d.marks[0].grindOther).toBe('grinder');
    expect(d.marks[0].diffs.map((x: { setting: string }) => x.setting)).not.toContain('grind');
    expect(JSON.stringify(d.marks)).not.toContain('"burrs"');
    expect(JSON.stringify(d)).not.toContain('Invented Set');
  });
  it('gives a visitor who may not see the gear no burr name anywhere, marks included', async () => {
    const d = await noGear(slug(), '?grinder=Twin&burrs=Invented+Set+A');
    expect(d.marks.length).toBeGreaterThan(0);
    expect([d.options.burrs, d.burrs, d.defaults.burrs, d.gear.burrs]).toEqual([[], null, null, undefined]);
    expect(JSON.stringify(d)).not.toContain('Invented Set');
  });
});

describe('brew now on another scale (#335)', () => {
  it('writes its text on the brew maximum in use and leaves the stored ratings alone', async () => {
    db.prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES ('rating_settings', ?)`).run(JSON.stringify({ siteOn: true, scale: '100', shownOn: 'site' }));
    // With saved recipes every synopsis has two sentences already and none states the ratings.
    db.exec('DELETE FROM brew_recipe_matches; DELETE FROM recipes');
    try {
      const d = await run(brewed.slug);
      expect(d.thisCoffeeSummary.slice(0, 2).join(' ')).toContain('rated, 80 Best brew:');
      const synopses = d.suggestion.rows.flatMap((r: { synopsis: string[] }) => r.synopsis).join(' ');
      expect(synopses).toContain('rated 80');
      expect(synopses).not.toMatch(/rated 8\b/);
      expect(d.thisCoffee[0].rating).toBe(8);
    } finally {
      db.prepare(`DELETE FROM app_meta WHERE key = 'rating_settings'`).run();
    }
  });
});
