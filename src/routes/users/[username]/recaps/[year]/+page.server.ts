import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { getDb } from '#lib/server/db.ts';
import { localToday } from '#lib/server/localToday.ts';
import { parseRecapUrl, parseYear } from '#lib/recapsUrl.ts';
import { recap } from '#lib/server/recaps/recap.ts';
import { gearHidden } from '#lib/server/visibility.ts';

// Public for opened years (a year opens Jan 1 after it); the current year only as an admin's ?preview=1.
export const load: PageServerLoad = ({ params, url, locals }) => {
  params.username; // rerun when the account in the url changes
  const year = parseYear(params.year);
  if (year === null) error(404, 'Not found');
  const db = getDb();
  const today = localToday();
  const state = parseRecapUrl(url.searchParams);
  const preview = !!(state.preview && locals.canSeePrivate && year === Number(today.slice(0, 4)));
  if (!preview && today < `${year + 1}-01-01`) error(404, 'Not found'); // a year without brews 404s below (recap is null)
  const r = recap(db, year, { today, preview, hideGear: gearHidden(locals) });
  if (!r) error(404, 'Not found');
  return { recap: r, state, canEdit: locals.canEdit };
};
