import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { getAccount } from '#lib/server/accounts.ts';
import { SECTIONS, setVisibility } from '#lib/server/visibility.ts';
import type { Section } from '#lib/server/accountRoute.ts';
import { me, requireAccountPage } from '#lib/server/accountPage.ts';

export const load: PageServerLoad = ({ locals, url, params }) => {
  params.username; // rerun when the account in the url changes
  const account = requireAccountPage(locals, url);
  const a = getAccount(getSharedDb(), account.id);
  return { visibility: a?.visibility ?? 'private', publicSections: (a?.publicSections ?? '').split(',').filter(Boolean) };
};

export const actions: Actions = {
    visibility: async ({ request, locals }) => {
    const a = me(locals);
    const f = await request.formData();
    const v = String(f.get('visibility'));
    const sections = f.getAll('section').map(String);
    if ((v !== 'public' && v !== 'private') || sections.some((s) => !SECTIONS.includes(s as Section))) return fail(400, { visError: 'Could not save visibility' });
    setVisibility(getSharedDb(), a.id, v, sections as Section[]);
    return { visSaved: true as const };
  }
};
