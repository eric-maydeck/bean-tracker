import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { getDb, withAccount } from './db';
import { getSharedDb } from './sharedDb';
import { createAccount } from './accounts';
import { compactFlow } from './bcFlow';
import { saveShot } from './visualizerUpload';
import { listRecipes, lockedDrippers, saveRecipe } from './recipes';
import { recipeSlugs } from '#lib/recipeSlug.ts';
import { draftFromReadings } from '#lib/recipes.ts';
import type { PourReading } from '#lib/pours.ts';
import { copyRecipe } from './copyRecipe';

let S: { id: number; username: string }, V: { id: number; username: string };
beforeAll(() => {
  const s = getSharedDb();
  S = { id: createAccount(s, { username: 'cr-src', role: 'user' }).id, username: 'cr-src' };
  V = { id: createAccount(s, { username: 'cr-viewer', role: 'user' }).id, username: 'cr-viewer' };
});
const asSource = <T>(fn: () => T) => withAccount(S.id, fn);
const asViewer = <T>(fn: () => T) => withAccount(V.id, fn);

const FLOW = compactFlow(JSON.parse(readFileSync(new URL('./fixtures/bcflow/bbs.json', import.meta.url), 'utf8')))!;
let seq = 0;
/** Adds a brew with a flow in the current account; returns the def drafted from it. */
function addBrew() {
  const db = getDb();
  const uuid = `00000000-0000-4000-8000-${String(++seq + 900).padStart(12, '0')}`;
  db.prepare(
    `INSERT INTO beanconqueror_brews (bc_created_at, bc_uuid, water_amount_g, ground_coffee_g, brew_time, notes, rating, preparation_id, has_flow_profile, imported_at)
     VALUES ('2026-02-01T08:30:00Z', ?, 295.3, 18, '117', NULL, 0, NULL, 1, 'x')`
  ).run(uuid);
  saveShot(db, { uuid, flow: FLOW });
  const r = JSON.parse((db.prepare(`SELECT reading FROM brew_pour_readings WHERE bc_uuid = ?`).get(uuid) as { reading: string }).reading) as PourReading;
  return draftFromReadings([r], [null]);
}
const defOf = () => asSource(() => addBrew());
const copy = (slug: string, name?: string, gearHidden = false) => asViewer(() => copyRecipe(V, { ...S, gearHidden }, slug, name));
const slugOf = (name: string) => asSource(() => {
  const rs = listRecipes(getDb());
  return recipeSlugs(rs).get(rs.find((r) => r.name === name)!.id)!;
});
const names = () => asViewer(() => listRecipes(getDb()).map((r) => r.name));

describe('copyRecipe', () => {
  it('trims a long name so the suggestion fits 40 characters', () => {
    const long = 'L'.repeat(38);
    asSource(() => saveRecipe(getDb(), { name: long, tags: [], def: defOf() }));
    copy(slugOf(long));
    const out = copy(slugOf(long)) as { conflict: { suggested: string } };
    expect(out.conflict.suggested).toBe(`${'L'.repeat(40 - ' (from cr-src)'.length)} (from cr-src)`);
    expect(out.conflict.suggested.length).toBe(40);
  });

  it('copies name, steps, drippers and aliases, not locks', () => {
    const def = { ...defOf(), drippers: ['V60'] };
    asSource(() => saveRecipe(getDb(), { name: 'Hoff', tags: ['hoff'], def, locks: { V60: true } }));
    const out = copy(slugOf('Hoff')) as { ok: true; href: string };
    expect(out.ok).toBe(true);
    const r = asViewer(() => listRecipes(getDb()).find((x) => x.name === 'Hoff')!);
    expect(r.def).toEqual(def);
    expect(r.tags).toEqual(['hoff']);
    expect(asViewer(() => lockedDrippers(getDb()))).toEqual([]);
    const slug = asViewer(() => recipeSlugs(listRecipes(getDb())).get(r.id)!);
    expect(out.href).toBe(`/users/cr-viewer/recipes/${slug}`);
  });

  it('leaves the brewers out when the source\'s gear is hidden', () => {
    const def = { ...defOf(), drippers: ['V60'] };
    asSource(() => saveRecipe(getDb(), { name: 'Shy', tags: ['shy'], def }));
    expect(copy(slugOf('Shy'), undefined, true)).toMatchObject({ ok: true });
    const r = asViewer(() => listRecipes(getDb()).find((x) => x.name === 'Shy')!);
    expect(r.def).toEqual({ ...def, drippers: [] });
    expect(r.tags).toEqual(['shy']);
  });

  it('asks on a name clash, then suffixes', () => {
    const def = defOf();
    asSource(() => saveRecipe(getDb(), { name: 'Hoffmann', tags: [], def }));
    asViewer(() => saveRecipe(getDb(), { name: 'hoffmann', tags: [], def }));
    const before = names().length;
    expect(copy(slugOf('Hoffmann'))).toEqual({ conflict: { kind: 'recipe', name: 'Hoffmann', suggested: 'Hoffmann (from cr-src)' } });
    expect(names()).toHaveLength(before);
    asViewer(() => saveRecipe(getDb(), { name: 'Hoffmann (from cr-src)', tags: [], def }));
    expect(copy(slugOf('Hoffmann'))).toMatchObject({ conflict: { suggested: 'Hoffmann (from cr-src) 2' } });
  });

  it('saves under the chosen name, and asks again if that is taken', () => {
    const def = defOf();
    asSource(() => saveRecipe(getDb(), { name: 'Named', tags: [], def }));
    expect(copy(slugOf('Named'), ' My Hoff ')).toMatchObject({ ok: true });
    expect(names()).toContain('My Hoff');
    expect(copy(slugOf('Named'), 'my hoff')).toMatchObject({ conflict: { name: 'my hoff', suggested: 'my hoff (from cr-src)' } });
  });

  it("rematches the visitor's brews", () => {
    // earlier copies would claim the brew first
    const def = asViewer(() => { getDb().prepare('DELETE FROM recipes').run(); return addBrew(); });
    asSource(() => saveRecipe(getDb(), { name: 'Match', tags: [], def }));
    copy(slugOf('Match'));
    const n = asViewer(() => (getDb().prepare(`SELECT COUNT(*) n FROM brew_recipe_matches x JOIN recipes r ON r.id = x.recipe_id WHERE r.name = 'Match'`).get() as { n: number }).n);
    expect(n).toBeGreaterThan(0);
  });

  it('unknown slug is null', () => {
    expect(copy('nope')).toBeNull();
  });
});
