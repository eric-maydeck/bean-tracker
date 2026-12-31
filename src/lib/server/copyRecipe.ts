import { getDb } from './db';
import { listRecipes, saveRecipe } from './recipes';
import { recipeIdBySlug, recipeSlugs } from '#lib/recipeSlug.ts';
import { withoutDrippers } from '#lib/recipes.ts';
import { readFromAccount, type CopyTarget, type copySource } from './copySource';
import type { CopyOutcome } from './copyCoffee';

const MAX_RECIPE_NAME = 40;
export type RecipeConflict = { kind: 'recipe'; name: string; suggested: string };

/** Copy a recipe (name, steps, drippers unless the source's gear is hidden, aliases; no locks) into the viewer's recipes (#231). Call inside the viewer's account. */
export function copyRecipe(viewer: CopyTarget, source: NonNullable<ReturnType<typeof copySource>>, slug: string, name?: string): CopyOutcome<RecipeConflict> {
  const dst = getDb();
  const r = readFromAccount(source.id, () => {
    const rs = listRecipes(getDb());
    const id = recipeIdBySlug(rs, slug);
    return id == null ? null : rs.find((x) => x.id === id)!;
  });
  if (!r) return null;

  const taken = new Set(listRecipes(dst).map((x) => x.name.toLowerCase())); // the table's NOCASE
  const wanted = name?.trim() || r.name;
  if (taken.has(wanted.toLowerCase())) {
    // the name part gives way so the whole suggestion fits the 40-character limit
    const fit = (tail: string) => `${wanted.slice(0, MAX_RECIPE_NAME - tail.length).trimEnd()}${tail}`;
    let suggested = fit(` (from ${source.username})`);
    for (let n = 2; taken.has(suggested.toLowerCase()); n++) suggested = fit(` (from ${source.username}) ${n}`);
    return { conflict: { kind: 'recipe', name: wanted, suggested } };
  }
  const id = saveRecipe(dst, { name: wanted, tags: r.tags, def: source.gearHidden ? withoutDrippers(r.def) : r.def });
  const mine = recipeSlugs(listRecipes(dst)).get(id)!;
  return { ok: true, href: `/users/${viewer.username}/recipes/${mine}` };
}
