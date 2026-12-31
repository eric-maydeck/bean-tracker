import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad, RequestEvent } from './$types';
import { getDb, getHouseholdSize, setHouseholdSize, InvalidHouseholdSizeError, getDefaultCaffeine, setDefaultCaffeine } from '#lib/server/db.ts';
import { requireOwner } from '#lib/server/auth.ts';
import { editBrewList, getBrewDoses, getBrewRatios } from '#lib/server/brewNow/prefs.ts';
import { listRecipes } from '#lib/server/recipes.ts';
import { requireAccountPage, saveSetting } from '#lib/server/accountPage.ts';
import { getRoastCard, saveRoastLevels } from '#lib/server/roastLevels.ts';
import { DEFAULT_ROAST_LEVELS, type HalfSteps } from '#lib/roastLevels.ts';

export const load: PageServerLoad = ({ locals, url, params }) => {
  params.username; // rerun when the account in the url changes
  requireAccountPage(locals, url);
  const db = getDb();
  return { doses: getBrewDoses(db), ratios: getBrewRatios(db), householdSize: getHouseholdSize(db), defaultCaffeine: getDefaultCaffeine(db), recipeCount: listRecipes(db).length, roast: getRoastCard(db) };
};

export const actions: Actions = {
  updateHouseholdSize: async ({ request, locals }) => {
    requireOwner(locals);
    const n = Number((await request.formData()).get('householdSize'));
    try {
      setHouseholdSize(getDb(), n);
    } catch (err) {
      if (err instanceof InvalidHouseholdSizeError) {
        return fail(400, { error: 'Household size must be a whole number from 1 to 20' });
      }
      throw err;
    }
    return { success: true as const };
  },
  saveRoastLevels: async ({ request, locals }) => {
    requireOwner(locals);
    const f = await request.formData();
    const names = new Map<number, string>();
    for (const { degrees_of_roast: step } of DEFAULT_ROAST_LEVELS) {
      const name = f.get(`name-${step}`);
      if (typeof name === 'string') names.set(step, name);
    }
    const roastError = saveRoastLevels(getDb(), names, String(f.get('half') ?? '') as HalfSteps);
    return roastError ? fail(400, { roastError }) : { roastSaved: true as const };
  },
  setDefaultCaffeine: (e) => saveSetting(e, 'defaultCaffeine', setDefaultCaffeine),
  addDose: (e) => editList(e, 'doses', 'add'),
  removeDose: (e) => editList(e, 'doses', 'remove'),
  addRatio: (e) => editList(e, 'ratios', 'add'),
  removeRatio: (e) => editList(e, 'ratios', 'remove')
};

async function editList({ request, locals }: RequestEvent, name: 'doses' | 'ratios', op: 'add' | 'remove') {
  requireOwner(locals);
  const error = editBrewList(getDb(), name, op, String((await request.formData()).get('value') ?? ''));
  return error ? fail(400, { listError: error, list: name }) : { listSaved: true as const };
}
