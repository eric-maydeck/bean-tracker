import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { requireOwner } from '#lib/server/auth.ts';
import { requireAccountPage } from '#lib/server/accountPage.ts';
import { getDb } from '#lib/server/db.ts';
import { alertPerson } from '#lib/server/viewAs.ts';
import { applyRatingSettings, getRatingSettings, ratingScales, type RatingSettings } from '#lib/server/coffeeRating.ts';
import { aboveMaxNotes, bqOwnScales, getBqScales, type RatingKind } from '#lib/server/bqScales.ts';
import type { BqScale } from '#lib/rating.ts';

export const load: PageServerLoad = ({ locals, url, params }) => {
  params.username; // rerun when the account in the url changes
  requireAccountPage(locals, url);
  const db = getDb();
  const settings = getRatingSettings(db);
  const bq = getBqScales(db);
  return {
    settings,
    hasBq: ratingScales(db, settings).hasBq,
    bq,
    bqOwn: bqOwnScales(db),
    aboveMax: { bean: aboveMaxNotes(db, 'bean'), brew: aboveMaxNotes(db, 'brew') }
  };
};

const RELOAD = 'Something was missing or not recognized. Reload the page and try again.';

export const actions: Actions = {
  default: async ({ request, locals }) => {
    requireOwner(locals);
    const f = await request.formData();
    const db = getDb();
    const current = getRatingSettings(db);
    let ok = true;
    // A posted choice out of `allowed`, or none at all, spoils the whole save.
    const one = <T>(name: string, allowed: Record<string, T>): T => {
      const v = String(f.get(name));
      if (f.has(name) && Object.hasOwn(allowed, v)) return allowed[v];
      ok = false;
      return undefined as T;
    };
    const num = (name: string) => (String(f.get(name) ?? '').trim() ? Number(f.get(name)) : NaN);

    const scale = one<RatingSettings['scale']>('scale', { '': null, bq: 'bq', '10': '10', '5': '5', '100': '100', custom: 'custom' });
    const settings: RatingSettings = {
      siteOn: one('siteOn', { true: true, false: false }),
      scale,
      custom: scale === 'custom' ? { min: num('min'), max: num('max'), step: num('step') } : current.custom,
      zeroIsScore: one('zero', { score: true, unrated: false }),
      showOnPages: one<boolean | null>('showOnPages', { '': null, true: true, false: false }),
      commentsPublic: one('comments', { public: true, private: false }),
      wins: one<RatingSettings['wins']>('wins', { site: 'site', bq: 'bq' }),
      shownOn: one<RatingSettings['shownOn']>('shownOn', { bq: 'bq', site: 'site', own: 'own' }),
      sendRating: one<RatingSettings['sendRating']>('sendRating', { off: 'off', blank: 'blank', always: 'always' }),
      sendComment: one<RatingSettings['sendComment']>('sendComment', { off: 'off', append: 'append', replace: 'replace' }),
      sendZero: one<RatingSettings['sendZero']>('sendZero', { skip: 'skip', lowest: 'lowest', note: 'note', both: 'both' })
    };
    // A BQ scale not posted is left alone: before any import even "Use BQ's" is refused.
    const bq: Partial<Record<RatingKind, BqScale | null>> = {};
    for (const kind of ['bean', 'brew'] as const) {
      if (!f.has(`${kind}Scale`)) continue;
      const set = one(`${kind}Scale`, { set: true, bq: false });
      bq[kind] = set ? { max: num(`${kind}Max`), step: num(`${kind}Step`) } : null;
    }
    const refused = ok ? applyRatingSettings(db, settings, bq) : RELOAD;
    if (refused) return fail(400, { ratingsError: refused });
    if (locals.actingAdmin) alertPerson(db, locals.actingAdmin, 'changed your ratings settings.');
    return { ratingsSaved: true as const };
  }
};
