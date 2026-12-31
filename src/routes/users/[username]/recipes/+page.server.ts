import { error, fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getDb } from '#lib/server/db.ts';
import { requireOwner } from '#lib/server/auth.ts';
import {
  MIN_GROUP, RecipeError, recipeBrewTimes, brewCount, brewsFor, deleteRecipe, discoverGroups, dismissStructure, getNoteWords, setNoteWords, listDrippers, listRecipes, lockedDrippers, matchedBy, saveRecipe,
  smallGroupCount, undismissStructure
} from '#lib/server/recipes.ts';
import { describeRecipe, flowNote, parseRecipeInput, parseRecipeDef, recipeTimeline, withoutDrippers } from '#lib/recipes.ts';
import { recipeSteps, tempNotesLine } from '#lib/recipeSteps.ts';
import { describeReading, type PourReading } from '#lib/pours.ts';
import { parseNoteWords } from '#lib/agitation.ts';
import { parseRecipesView } from '#lib/recipesView.ts';
import { recipeIdBySlug, recipeSlugs } from '#lib/recipeSlug.ts';
import { getBacklogCoffees, getOpenCoffees } from '#lib/server/coffees.ts';
import { loadBrewRows } from '#lib/server/brewNow/load.ts';
import { coffeeImage } from '#lib/coffeeImage.ts';
import { gearHidden } from '#lib/server/visibility.ts';
import { hiddenCosts } from '#lib/server/costHiding.ts';
import { withComputedFields } from '#lib/server/urgency.ts';
import { localTodayDate } from '#lib/server/localToday.ts';

// The page for /recipes and /recipes/<name-slug> (the latter scrolls to, highlights and previews that recipe).
export function _loadRecipes({ locals, url, params }: { locals: App.Locals; url: URL; params: { username: string } }, slug?: string) {
  params.username; // rerun when the account in the url changes
  // Public read; structures found in brews, hidden ones and note words are the admin's workbench.
  const admin = locals.canEdit;
  const db = getDb();
  const view = parseRecipesView(url.searchParams);
  if (!admin) {
    delete view.view;
    if (view.brews && 'key' in view.brews) delete view.brews;
  }

  const stats = new Map(
    (
      db
        .prepare(
          `SELECT x.recipe_id id,
                  SUM(x.how = 'logged') logged, SUM(x.how = 'match') matched, SUM(x.how = 'modified') modified,
                  AVG(CASE WHEN b.rating > 0 THEN b.rating END) avg, COUNT(*) n
           FROM brew_recipe_matches x JOIN beanconqueror_brews b ON b.id = x.brew_id GROUP BY x.recipe_id`
        )
        .all() as { id: number; logged: number; matched: number; modified: number; avg: number | null; n: number }[]
    ).map((r) => [r.id, r])
  );
  const hideGear = gearHidden(locals);
  const saved = listRecipes(db);
  const tied = new Set(hideGear ? saved.filter((r) => r.def.drippers.length).map((r) => r.id) : []);
  const all = hideGear ? saved.map((r) => ({ ...r, def: withoutDrippers(r.def) })) : saved;
  const slugs = recipeSlugs(all);
  const times = recipeBrewTimes(db);
  const focusId = slug === undefined ? null : recipeIdBySlug(all, slug);
  if (slug !== undefined && focusId === null) error(404, 'No such recipe');
  const recipes = all
    .map((recipe) => {
      const s = stats.get(recipe.id);
      return {
        recipe,
        slug: slugs.get(recipe.id)!,
        gearHidden: tied.has(recipe.id),
        brewTime: times.get(recipe.id) ?? null,
        description: describeRecipe(recipe.def),
        steps: recipeSteps(recipe.def),
        tempNotes: tempNotesLine(recipe.def),
        flowNote: flowNote(recipe.def.drippers),
        timeline: recipeTimeline(recipe.def),
        counts: { logged: s?.logged ?? 0, match: s?.matched ?? 0, modified: s?.modified ?? 0 },
        avgRating: s?.avg ?? null,
        n: s?.n ?? 0
      };
    })
    .sort((a, b) => b.n - a.n || a.recipe.name.localeCompare(b.recipe.name));

  const t = db
    .prepare(
      `SELECT COUNT(CASE WHEN r.pour_count > 0 THEN 1 END) read,
              COUNT(CASE WHEN r.pour_count > 0 AND r.low_confidence = 1 THEN 1 END) low
       FROM brew_pour_readings r`
    )
    .get() as { read: number; low: number };
  const notesOnly = (
    db
      .prepare(
        `SELECT COUNT(*) n FROM brew_recipe_matches x JOIN beanconqueror_brews b ON b.id = x.brew_id
         LEFT JOIN brew_pour_readings r ON r.bc_uuid = b.bc_uuid
         WHERE x.how = 'logged' AND COALESCE(r.pour_count, 0) = 0`
      )
      .get() as { n: number }
  ).n;

  let hidden: { key: string; description: string; count: number; matchedBy: { name: string; count: number }[] }[] | null = null;
  if (admin && view.view === 'hidden') {
    hidden = (
      db
        .prepare(
          `SELECT d.structure_key key, COUNT(r.bc_uuid) count, MIN(r.reading) reading
           FROM dismissed_structures d LEFT JOIN brew_pour_readings r ON r.structure_key = d.structure_key
           GROUP BY d.structure_key ORDER BY count DESC, d.structure_key`
        )
        .all() as { key: string; count: number; reading: string | null }[]
    ).map((h) => ({
      key: h.key,
      count: h.count,
      description: h.reading ? describeReading(JSON.parse(h.reading) as PourReading) : h.key,
      matchedBy: matchedBy(db, h.key)
    }));
  }

  const groups = admin ? discoverGroups(db) : [];
  // A ?brews=s<key> that isn't listed as a group (too small, dismissed, matched by a recipe) still opens, in its own panel.
  let unlisted: { key: string; description: string; count: number } | null = null;
  const item = view.brews;
  if (item && 'key' in item && !groups.some((g) => g.key === item.key)) {
    const row = db
      .prepare(`SELECT reading FROM brew_pour_readings WHERE structure_key = ? AND pour_count > 0 LIMIT 1`)
      .get(item.key) as { reading: string } | undefined;
    if (row)
      unlisted = {
        key: item.key,
        description: describeReading(JSON.parse(row.reading) as PourReading),
        count: brewCount(db, item)
      };
  }

  // ?brewnow=<recipe slug>: the open coffees to brew it with (an unknown slug is ignored; none while the Coffees section is hidden from the viewer). Counts only, never brew notes.
  let brewNow: {
    slug: string; name: string; description: string; gearHidden: boolean; timeline: ReturnType<typeof recipeTimeline>;
    coffees: { slug: string; name: string; roaster: string; image: ReturnType<typeof coffeeImage>; brews: number; avg: number | null; best: boolean; status: string; gramsLeft: number | null; id: number; urgency: number | null }[];
  } | null = null;
  const pick = view.brewnow && (locals.target?.visible.has('coffees') ?? true) ? recipes.find((r) => r.slug === view.brewnow) : undefined;
  if (pick) {
    const key = (roaster: string, name: string) => `${roaster.trim().toLowerCase()}\n${name.trim().toLowerCase()}`;
    const mine = new Map<string, { n: number; rated: number[]; best: boolean }>();
    for (const b of loadBrewRows(db, hiddenCosts(db).stats)) { // the cached facts other pages build
      if (b.recipeId !== pick.recipe.id) continue;
      const m = mine.get(key(b.roaster, b.coffeeName)) ?? { n: 0, rated: [], best: false };
      m.n++;
      if (b.rating) m.rated.push(b.rating);
      m.best ||= b.best;
      mine.set(key(b.roaster, b.coffeeName), m);
    }
    const coffees = (view.bnstatus === 'backlog' ? getBacklogCoffees(db) : getOpenCoffees(db)).map((raw) => {
      const c = withComputedFields(raw, localTodayDate());
      const m = mine.get(key(c.roaster, c.coffee_name));
      return {
        slug: c.slug, name: c.coffee_name, roaster: c.roaster, image: coffeeImage(c, ''), brews: m?.n ?? 0,
        avg: m?.rated.length ? m.rated.reduce((a, b) => a + b, 0) / m.rated.length : null, best: m?.best ?? false, status: c.status, gramsLeft: c.grams_left ?? null, id: c.id,
        urgency: typeof c.urgency_rating === 'number' ? c.urgency_rating : null // /coffees' own rating ('Done' has none)
      };
    }).sort((a, b) => b.brews - a.brews || a.name.localeCompare(b.name));
    brewNow = { slug: pick.slug, name: pick.recipe.name, description: pick.description, gearHidden: pick.gearHidden, timeline: pick.timeline, coffees };
  }

  return {
    recipes,
    brewNow,
    focusId,
    groups,
    drippers: admin ? listDrippers(db) : [], // only the editor reads these two
    locked: admin ? lockedDrippers(db) : [],
    unlisted,
    minGroup: MIN_GROUP,
    brewsTotal: view.brews ? brewCount(db, view.brews) : 0,
    smallGroups: admin ? smallGroupCount(db) : 0,
    hiddenCount: admin ? (db.prepare(`SELECT COUNT(*) n FROM dismissed_structures`).get() as { n: number }).n : 0,
    hidden,
    brews: view.brews ? brewsFor(db, view.brews, view.order).map((b) => (hideGear ? { ...b, dripper: null, gear: null } : b)) : null,
    view,
    noteWords: admin ? getNoteWords(db) : [],
    totals: { read: t.read, lowConfidence: t.low, notesOnly }
  };
}

export const load: PageServerLoad = (event) => _loadRecipes(event)

const text = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === 'string' ? v : '';
};

export const actions: Actions = {
  saveRecipe: async ({ request, locals }) => {
    requireOwner(locals);
    const f = await request.formData();
    let json: unknown;
    try {
      json = JSON.parse(text(f, 'definition'));
    } catch {
      return fail(400, { error: 'Invalid recipe' });
    }
    const input = parseRecipeInput(text(f, 'name'), text(f, 'tags'));
    if ('error' in input) return fail(400, { error: input.error });
    const parsed = parseRecipeDef(json);
    if ('error' in parsed) return fail(400, { error: parsed.error });
    const idText = text(f, 'id');
    const id = idText ? Number(idText) : undefined;
    if (id !== undefined && !Number.isInteger(id)) return fail(400, { error: 'Invalid recipe' });
    try {
      let locks: Record<string, boolean> | undefined;
      try {
        locks = JSON.parse(text(f, 'locks') || '{}');
      } catch {
        return fail(400, { error: 'Invalid recipe' });
      }
      const db = getDb();
      const saved = saveRecipe(db, { id, name: input.name, tags: input.tags, def: parsed.def, locks });
      return { saved, slug: recipeSlugs(listRecipes(db)).get(saved) };
    } catch (e) {
      if (e instanceof RecipeError) return fail(400, { error: e.message });
      throw e;
    }
  },
  deleteRecipe: async ({ request, locals }) => {
    requireOwner(locals);
    const id = Number(text(await request.formData(), 'id'));
    if (!Number.isInteger(id)) return fail(400, { error: 'Invalid recipe' });
    deleteRecipe(getDb(), id);
    return { deleted: id };
  },
  dismiss: async ({ request, locals }) => {
    requireOwner(locals);
    const key = text(await request.formData(), 'key');
    if (!key) return fail(400, { error: 'Invalid structure' });
    dismissStructure(getDb(), key);
    return { dismissed: key };
  },
  saveNoteWords: async ({ request, locals }) => {
    requireOwner(locals);
    const f = await request.formData();
    const agit = f.getAll('agitation');
    const parsed = parseNoteWords(f.getAll('word').map((w, i) => ({ word: w, agitation: agit[i] })));
    if ('error' in parsed) return fail(400, { noteWordsError: parsed.error });
    setNoteWords(getDb(), parsed.words);
    return { noteWordsSaved: true };
  },
  undismiss: async ({ request, locals }) => {
    requireOwner(locals);
    const key = text(await request.formData(), 'key');
    if (!key) return fail(400, { error: 'Invalid structure' });
    const db = getDb();
    undismissStructure(db, key);
    return { undismissed: key, now: matchedBy(db, key) };
  }
};
