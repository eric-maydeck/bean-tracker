import { error, fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { requireOwner } from '#lib/server/auth.ts';
import { addMark, deleteMark, marksFor, biasLine } from '#lib/server/brewNow/outcome.ts';
import { getRoasterWebsite } from '#lib/server/roasterWebsites.ts';
import { getDb } from '#lib/server/db.ts';
import { gearHidden } from '#lib/server/visibility.ts';
import { ratingScales } from '#lib/server/coffeeRating.ts';
import { accountBrewerWords, brewerWords } from '#lib/server/insights/facts.ts';
import { getRedirectSlug, getCoffeeBySlug, openCoffee, unopenCoffee } from '#lib/server/coffees.ts';
import { coffeeImage } from '#lib/coffeeImage.ts';
import { localToday } from '#lib/server/localToday.ts';
import { burrChoices } from '#lib/server/burrs.ts';
import { loadFacts } from '#lib/server/insights/facts.ts';
import { hiddenCosts } from '#lib/server/costHiding.ts';
import { loadBrewRows, loadGearClass, gearOptions, withoutGear, coffeeGearDefaults, coffeeDetails } from '#lib/server/brewNow/load.ts';
import { suggest, similarCoffees, thisCoffeeSummary, tierOf } from '#lib/server/brewNow/suggest.ts';
import { findRoasterRecipe, getRoasterRecipe } from '#lib/server/brewNow/roasterRecipe.ts';
import { getBrewDoses, getBrewRatios } from '#lib/server/brewNow/prefs.ts';
import { loadBrewRecipes, orderRecipes, suggestedRecipe, fitsDripper, brewSteps } from '#lib/server/brewNow/recipe.ts';
import { parseBrewNowView, parseBrewNowBurrs } from './brewNowUrl';

// The chosen gear and its suggestion, from the view params only: the page and ?/brewThis both derive them here.
// `hideGear`: a visitor of an account whose Gear is private gets no gear at all, in the lists or from the URL.
function derive(db: ReturnType<typeof getDb>, coffee: NonNullable<ReturnType<typeof coffeeDetails>>, url: URL, today: string, hideGear = false, noCost = false) {
  const all = loadBrewRows(db, noCost), rows = hideGear ? withoutGear(all) : all, own = rows.filter((r) => tierOf(coffee, r) === 1);
  const brewer = hideGear ? brewerWords([]) : accountBrewerWords(db);
  const recipes = loadBrewRecipes(db, hideGear);
  const base = gearOptions(rows, today);
  const doses = getBrewDoses(db), ratios = getBrewRatios(db).ratios;
  // The "other" drippers / filters are valid picks too (E6); dose and ratio must be on the user's lists (R19).
  // Pick for me can send any brewer the account has used (archived, or only on a bean with no coffee here).
  const view = parseBrewNowView(url, { grinders: base.grinders,
    drippers: [...base.drippers, ...base.otherDrippers, ...Object.keys(brewer.byName)],
    filters: [...base.filters, ...base.otherFilters], doses, ratios, recipes: recipes.map((r) => r.slug) });
  // E8: this coffee's own most used gear first; the filter is the chosen dripper's own most used.
  const gearDefaults = coffeeGearDefaults(rows, own, view.dripper);
  // A picked brewer with no brews here has no filter of its own: default to none, not another brewer's paper.
  if (view.dripper && !rows.some((r) => r.dripper === view.dripper)) gearDefaults.filter = null;
  // E9: the filter lists follow the dripper.
  const gc = loadGearClass(db);
  const { filters, otherFilters } = gearOptions(rows, today, view.dripper ?? gearDefaults.dripper, gc);
  // A filter that is in neither list for this dripper still loads, but falls back to the dripper's default.
  const filter = view.filter && [...filters, ...otherFilters, gearDefaults.filter].includes(view.filter) ? view.filter : null;
  const grinder = view.grinder ?? gearDefaults.grinder;
  // The burrs in that grinder: the URL's pick, else the starting ones. Set even with no picker, or a lone set's brews match nothing.
  const choices = hideGear ? { options: [], start: null } : burrChoices(db, grinder, loadFacts(db, noCost).brews, today);
  const burrs = choices.options.length > 1 ? choices.options.map((b) => b ?? 'stock') : [];
  const startBurrs = burrs.length ? choices.start ?? 'stock' : null;
  const pickedBurrs = parseBrewNowBurrs(url, burrs);
  const gear = { grinder, dripper: view.dripper ?? gearDefaults.dripper, filter: filter ?? gearDefaults.filter,
    ...(!hideGear && { burrs: pickedBurrs === null ? choices.start : pickedBurrs === 'stock' ? null : pickedBurrs }) };
  const chosenDR = { dose: view.dose ?? null, ratio: view.ratio ?? null };
  const brewMax = ratingScales(db).shown.brew.max; // for the text only (#335)
  const sug0 = suggest(coffee, rows, gear, gc, doses, today, ratios, chosenDR, null, brewMax);
  // The recipe the brews point to (that fits this dripper), unless one is picked; its temp / ratio feed a second pass.
  const suggested = suggestedRecipe(recipes, sug0.recipeRank, rows, gear.dripper);
  const recipe = recipes.find((r) => r.slug === view.recipe) ?? suggested;
  const pass = (asWritten: boolean) => recipe ? suggest(coffee, rows, gear, gc, doses, today, ratios, chosenDR, { id: recipe.id, name: recipe.name, slug: recipe.slug, tempC: recipe.tempC, ratios: recipe.ratios, asWritten }, brewMax) : sug0;
  let sug = pass(false);
  const from = view.from === 'recipe' && sug.switchable ? ('recipe' as const) : null; // ignored when the switch is not shown
  if (from) sug = pass(true);
  const options = { ...base, filters, otherFilters, doses, ratios, burrs };
  const defaults = { ...gearDefaults, burrs: startBurrs, dose: sug.suggestedDose, ratio: sug.suggestedRatio, recipe: suggested?.slug ?? null }; // what the URL omits
  return { brewMax, rows, own, brewer, options, defaults, view, burrs: pickedBurrs ?? startBurrs, gear, gc, sug, recipes, recipe, from, sug0, suggested };
}

// The roaster's own site as a bare host (what the search was restricted to), or null when none is on file.
const bareHost = (u: string | null): string | null => { try { return u ? new URL(u).hostname.replace(/^www\./, '') : null; } catch { return null; } }; // www.x.com = x.com
function roasterHost(db: ReturnType<typeof getDb>, roaster: string): string | null {
  return bareHost(getRoasterWebsite(db, roaster));
}

// The stored recipe link's host (null if it can't be parsed) and whether it is the roaster's own site.
function recipeHost(db: ReturnType<typeof getDb>, roaster: string) {
  const rr = getRoasterRecipe(db, roaster), host = bareHost(rr?.url ?? null), own = roasterHost(db, roaster);
  return { recipeHost: host, recipeOwn: !!host && !!own && (host === own || host.endsWith('.' + own)) };
}

export const load: PageServerLoad = ({ params, url, setHeaders, locals }) => {
  params.username; // rerun when the account in the url changes
  const db = getDb();
  const today = localToday();
  const coffee = coffeeDetails(db, params.slug, today);
  if (!coffee) {
    const current = getRedirectSlug(db, params.slug);
    if (current) {
      setHeaders({ 'cache-control': 'no-store' }); // as the coffee page: a cached 301 would loop after a rename back
      redirect(301, `/users/${params.username}/coffees/${current}/brew${url.search}`);
    }
    error(404, 'Coffee not found');
  }
  const hideGear = gearHidden(locals);
  const noCost = hiddenCosts(db).backlog && !locals.canEdit; // as on the coffee page: one facts build
  const { brewMax, rows, own, brewer, options, defaults, view, burrs, gear, gc, sug, sug0, recipes, recipe, from, suggested } = derive(db, coffee, url, today, hideGear, noCost);
  const amounts = view.amounts ?? null;
  const water = sug.dose && sug.ratio ? { total: Math.round(sug.dose * sug.ratio), mode: amounts === 'pour' ? ('pour' as const) : ('total' as const) } : null;
  const fitNote = recipe && !fitsDripper(recipe, gear.dripper)
    ? `Saved for the ${recipe.drippers.join(' or ')}${gear.dripper ? `; you picked the ${gear.dripper}` : ''}.` : null;
  // A grind that differed is still listed, without its settings.
  // With gear hidden, why the grind went uncompared stays vague too: 'burrs' would say they were swapped.
  const marks = marksFor(db, coffee.id, noCost).map((m) => (!hideGear ? m : { ...m, gear: { grinder: null, dripper: null, filter: null },
    ...(m.grindOther && { grindOther: 'grinder' as const }), diffs: m.diffs.map((d) => (d.setting === 'grind' ? { ...d, suggested: null, actual: null } : d)) }));
  const roaster = coffee.roaster.trim().toLowerCase();
  const mine = [...own].reverse(); // rows are oldest first
  // R9: brew notes are private; strip them server-side for anyone not signed in.
  const strip = <T extends { notes: string | null }>(b: T): T => (locals.canSeePrivate ? b : { ...b, notes: null });
  return {
    image: coffeeImage(getCoffeeBySlug(db, params.slug)!, ''),
    brewer, gearHidden: hideGear,
    coffee, gear, burrs, defaults, options, why: view.why, from, amounts, chosenRecipe: view.recipe ?? null, // the URL's own pick (null = following the suggestion)
    suggestedRecipe: suggested && { slug: suggested.slug, name: suggested.name },
    recipes: orderRecipes(recipes, sug0.recipeRank, rows, gear.dripper).map((r) => ({ slug: r.slug, name: r.name, fits: fitsDripper(r, gear.dripper) })),
    recipe: recipe && { slug: recipe.slug, name: recipe.name, description: recipe.description, notes: recipe.notes, timeline: recipe.timeline,
      steps: brewSteps(db, recipe.id, water), hasAmounts: recipe.hasAmounts && water !== null, fitNote },
    suggestion: locals.canSeePrivate ? sug : { ...sug, lastNote: null, rows: sug.rows.map((r) => ({ ...r, evidence: r.evidence.map(strip) })) },
    thisCoffee: [...mine.filter((r) => r.best), ...mine.filter((r) => !r.best)].map(strip), // Best brew pinned
    thisCoffeeSummary: thisCoffeeSummary(coffee, rows, gear, locals.canSeePrivate, brewMax), // notes only for canSeePrivate (R9)
    similar: similarCoffees(coffee, rows, gear, gc),
    roasterRecipe: getRoasterRecipe(db, coffee.roaster),
    neverBrewedRoaster: !rows.some((r) => r.roaster.trim().toLowerCase() === roaster),
    roasterHost: roasterHost(db, coffee.roaster),
    ...recipeHost(db, coffee.roaster),
    marks, bias: biasLine(marks), // no notes: safe for anyone
    canEdit: locals.canEdit
  };
};

export const actions: Actions = {
  // Never trusts posted values: only the gear params are read, the suggestion is re-derived here.
  brewThis: async ({ params, request, locals }) => {
    requireOwner(locals);
    const db = getDb();
    const coffee = coffeeDetails(db, params.slug, localToday());
    if (!coffee) error(404, 'Coffee not found');
    const f = await request.formData();
    const url = new URL('http://x/');
    for (const k of ['grinder', 'burrs', 'dripper', 'filter', 'dose', 'ratio', 'recipe', 'from']) { const v = f.get(k); if (typeof v === 'string' && v) url.searchParams.set(k, v); }
    const { gear, options, sug } = derive(db, coffee, url, localToday());
    addMark(db, { coffeeId: coffee.id, gear, storeBurrs: options.burrs.length > 0, suggestion: sug, now: new Date() });
    const { id } = db.prepare(`SELECT last_insert_rowid() AS id`).get() as { id: number }; // the page's Undo deletes this mark
    return { marked: true as const, markId: id };
  },
  // Cancels a pending mark (admin).
  deleteMark: async ({ request, locals }) => {
    requireOwner(locals);
    const id = Number((await request.formData()).get('id'));
    if (!Number.isInteger(id) || !deleteMark(getDb(), id)) return fail(400, { markError: 'Only a pending mark can be cancelled' });
    return { deleted: true as const };
  },
  // Opens a backlog coffee (the same server logic as On Deck / the coffee page); the page asks first, then calls brewThis.
  openCoffee: async ({ params, locals }) => {
    requireOwner(locals);
    const db = getDb();
    const coffee = coffeeDetails(db, params.slug, localToday());
    if (!coffee) error(404, 'Coffee not found');
    if (coffee.status === 'archive') return fail(400, { openError: 'This coffee is archived' });
    openCoffee(db, coffee.id);
    return { opened: true as const };
  },
  // The Undo of "marked as open" (an open coffee goes back to the backlog).
  unopenCoffee: async ({ params, locals }) => {
    requireOwner(locals);
    const db = getDb();
    const coffee = coffeeDetails(db, params.slug, localToday());
    if (!coffee) error(404, 'Coffee not found');
    unopenCoffee(db, coffee.id);
    return { unopened: true as const };
  },
  findRecipe: async ({ params, locals }) => {
    requireOwner(locals);
    const db = getDb();
    const coffee = coffeeDetails(db, params.slug, localToday());
    if (!coffee) error(404, 'Coffee not found');
    const r = await findRoasterRecipe(db, coffee.roaster, new Date());
    return 'error' in r ? fail(503, { recipeError: r.error }) : { found: true as const };
  }
};
