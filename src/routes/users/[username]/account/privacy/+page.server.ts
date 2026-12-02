import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { getAccount } from '#lib/server/accounts.ts';
import { getDb } from '#lib/server/db.ts';
import { getCostHiding, setCostHiding } from '#lib/server/costHiding.ts';
import { HELP_LENGTHS, HELP_ALWAYS, helpActive, currentHelpLength, setHelpWindow, type HelpLength } from '#lib/server/adminHelp.ts';
import { SECTIONS, setVisibility } from '#lib/server/visibility.ts';
import type { Section } from '#lib/server/accountRoute.ts';
import { me, requireAccountPage } from '#lib/server/accountPage.ts';

export const load: PageServerLoad = ({ locals, url, params }) => {
  params.username; // rerun when the account in the url changes
  const account = requireAccountPage(locals, url);
  const a = getAccount(getSharedDb(), account.id);
  const helpUntil = a && helpActive(a) ? a.helpUntil : null;
  return {
    visibility: a?.visibility ?? 'private',
    publicSections: (a?.publicSections ?? '').split(',').filter(Boolean),
    costs: getCostHiding(getDb()),
    help: { until: helpUntil, always: helpUntil === HELP_ALWAYS, length: helpUntil === null ? ('24h' as HelpLength) : currentHelpLength(helpUntil) }
  };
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
  },
  costs: async ({ request, locals }) => {
    me(locals);
    const f = await request.formData();
    setCostHiding(getDb(), { all: f.has('all'), backlog: f.has('backlog'), stats: f.has('stats') });
    return { costsSaved: true as const };
  },
  // `help` present = on, with `length`; absent = off.
  help: async ({ request, locals }) => {
    const a = me(locals);
    const f = await request.formData();
    const length = f.has('help') ? String(f.get('length')) : null;
    if (length !== null && !HELP_LENGTHS.includes(length as HelpLength)) return fail(400, { helpError: 'Could not save help' });
    setHelpWindow(getSharedDb(), a.id, length as HelpLength | null);
    return { helpSaved: true as const };
  }
};
