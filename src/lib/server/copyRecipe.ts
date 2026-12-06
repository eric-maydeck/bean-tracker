import { getDb } from './db';
import { listRecipes, saveRecipe } from './recipes';
import { recipeIdBySlug, recipeSlugs } from '#lib/recipeSlug.ts';
import { readFromAccount, type CopyTarget } from './copySource';
import type { CopyOutcome } from './copyCoffee';

export type RecipeConflict = { kind: 'recipe'; name: string; suggested: string };

/** Copy a recipe (name, steps, drippers, aliases; no locks) into the viewer's recipes (#231). Call inside the viewer's account. */
export function copyRecipe(viewer: CopyTarget, source: CopyTarget, slug: string, name?: string): CopyOutcome<RecipeConflict> {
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
    const from = `${wanted} (from ${source.username})`;
    let suggested = from;
    for (let n = 2; taken.has(suggested.toLowerCase()); n++) suggested = `${from} ${n}`;
    return { conflict: { kind: 'recipe', name: wanted, suggested } };
  }
  const id = saveRecipe(dst, { name: wanted, tags: r.tags, def: r.def });
  const mine = recipeSlugs(listRecipes(dst)).get(id)!;
  return { ok: true, href: `/users/${viewer.username}/recipes/${mine}` };
}
