import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { isRecentSignIn } from '#lib/server/sessions.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { renameAccount } from '#lib/server/accounts.ts';
import { me, requireAccountPage } from '#lib/server/accountPage.ts';

export const load: PageServerLoad = ({ locals, url, params }) => {
  params.username; // rerun when the account in the url changes
  requireAccountPage(locals, url);
  return {};
};

export const actions: Actions = {
  rename: async ({ request, locals }) => {
    const a = me(locals);
    if (!isRecentSignIn(getSharedDb(), locals.sessionId)) return fail(400, { renameError: 'For your security, sign in again to do this.' });
    const name = String((await request.formData()).get('username') ?? '').trim().toLowerCase();
    const problem = renameAccount(getSharedDb(), a.id, name);
    if (problem) return fail(400, { renameError: problem });
    redirect(303, `/users/${name}/account/profile`);
  }
};
