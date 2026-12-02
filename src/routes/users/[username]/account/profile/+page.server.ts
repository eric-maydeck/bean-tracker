import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { isRecentSignIn } from '#lib/server/sessions.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { InvalidSettingError } from '#lib/server/db.ts';
import { setDisplayName } from '#lib/server/adminHelp.ts';
import { getAccount, renameAccount } from '#lib/server/accounts.ts';
import { me, requireAccountPage } from '#lib/server/accountPage.ts';

export const load: PageServerLoad = ({ locals, url, params }) => {
  params.username; // rerun when the account in the url changes
  const account = requireAccountPage(locals, url);
  return { displayName: getAccount(getSharedDb(), account.id)?.displayName ?? '' };
};

export const actions: Actions = {
  displayName: async ({ request, locals }) => {
    const a = me(locals);
    try {
      setDisplayName(getSharedDb(), a.id, String((await request.formData()).get('displayName') ?? ''));
    } catch (e) {
      if (e instanceof InvalidSettingError) return fail(400, { nameError: 'Up to 40 characters' });
      throw e;
    }
    return { nameSaved: true as const };
  },
  rename: async ({ request, locals }) => {
    const a = me(locals);
    if (!isRecentSignIn(getSharedDb(), locals.sessionId)) return fail(400, { renameError: 'For your security, sign in again to do this.' });
    const name = String((await request.formData()).get('username') ?? '').trim().toLowerCase();
    const problem = renameAccount(getSharedDb(), a.id, name);
    if (problem) return fail(400, { renameError: problem });
    redirect(303, `/users/${name}/account/profile`);
  }
};
