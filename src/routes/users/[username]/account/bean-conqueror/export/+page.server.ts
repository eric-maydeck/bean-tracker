import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getDb } from '#lib/server/db.ts';
import { requireOwner } from '#lib/server/auth.ts';
import { me, requireAccountPage } from '#lib/server/accountPage.ts';
import { ExportError, exportView, saveChoices } from '#lib/server/bqExport.ts';

export const load: PageServerLoad = async ({ locals, url, params }) => {
  params.username; // rerun when the account in the url changes
  const account = requireAccountPage(locals, url);
  return { view: await exportView(getDb(), account.id) };
};

export const actions: Actions = {
  saveChoices: async ({ request, locals }) => {
    requireOwner(locals);
    const a = me(locals);
    const db = getDb();
    let picks: unknown = null;
    try {
      picks = JSON.parse(String((await request.formData()).get('picks')));
    } catch { /* saveChoices refuses null */ }
    try {
      return await saveChoices(db, a.id, picks);
    } catch (err) {
      if (err instanceof ExportError) return fail(400, { error: err.message });
      throw err;
    }
  }
};
