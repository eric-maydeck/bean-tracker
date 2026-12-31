import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.ts';
import { localToday } from '#lib/server/localToday.ts';
import { parseRecapUrl, parseYear, POSTER_ID, SLIDE_ID } from '#lib/recapsUrl.ts';
import { isKnownSlide, recap } from '#lib/server/recaps/recap.ts';
import { cachedCard, cardPng, cardSvg } from '#lib/server/recaps/card.ts';
import { THEME_VERSION } from '#lib/server/recaps/select.ts';
import { dataStamp } from '#lib/server/recaps/year.ts';
import { gearHidden } from '#lib/server/visibility.ts';

// Same availability as the page; never freezes a year's ids.
export const GET: RequestHandler = async ({ params, url, locals }) => {
  if (locals?.noAccount) error(404, locals.noAccount); // unavailable account; endpoints skip the layout's 404
  if (locals?.sectionBlocked) error(403, 'This section is private'); // endpoints skip the layout load, so each checks the hook's flag
  const year = parseYear(params.year);
  if (year === null) error(404, 'Not found');
  const db = getDb();
  const today = localToday();
  const state = parseRecapUrl(url.searchParams);
  const preview = !!(state.preview && locals.canSeePrivate && year === Number(today.slice(0, 4)));
  if (!preview && today < `${year + 1}-01-01`) error(404, 'Not found');
  if (!SLIDE_ID.test(params.slide) || !isKnownSlide(params.slide)) error(404, 'Not found'); // before any recap is built
  const hideGear = gearHidden(locals);
  // The cache is checked before the recap is built: a file exists only for a slide that was valid at this stamp, and a public request never reads the preview ('p') stamp.
  const png = await cachedCard({ year, slide: params.slide, stamp: `${dataStamp(db)}-t${THEME_VERSION}${preview ? 'p' : ''}`, ...(hideGear && { noGear: true as const }) }, async () => {
    const r = recap(db, year, { today, preview, freeze: false, hideGear });
    if (!r) error(404, 'Not found');
    const s = r.slides.find((x) => x.id === params.slide);
    const total = r.slides.find((x) => x.id === 'total');
    const card = params.slide === 'cover' ? { big: r.cover.title, label: `${total?.big ?? r.slides.length} brews`, tone: r.cover.tone, cover: true as const }
      : params.slide === POSTER_ID ? { big: r.poster.title, label: `${r.slides.length} things your brewing said`, tone: r.cover.tone }
      : s ? { ...s.card, tone: s.tone ?? r.cover.tone } : null;
    if (!card) error(404, 'Not found');
    return cardPng(await cardSvg({ ...card, year }));
  });
  return new Response(new Uint8Array(png), { headers: { 'content-type': 'image/png', 'cache-control': locals.canSeePrivate ? 'private, no-store' : 'public, max-age=3600' } });
};
