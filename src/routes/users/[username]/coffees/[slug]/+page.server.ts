import { error, fail, redirect } from '@sveltejs/kit';
import type { DatabaseSync } from 'node:sqlite';
import type { Actions, PageServerLoad } from './$types';
import { getDb, getDateFormat, isOwner } from '#lib/server/db.ts';
import { leavingLink } from '#lib/server/goLink.ts';
import { gearHidden } from '#lib/server/visibility.ts';
import { accountBrewerWords, brewerWords } from '#lib/server/insights/facts.ts';
import { localToday, localTodayDate } from '#lib/server/localToday.ts';
import { getCoffeeBySlug, getDistinctFieldValues, getFillHistory, getRedirectSlug } from '#lib/server/coffees.ts';
import { getSubscriptionOptions, subscriptionOf } from '#lib/server/subscriptions.ts';
import { getRoasterWebsite } from '#lib/server/roasterWebsites.ts';
import { creditFor } from '#lib/imageCredit.ts';
import { getRoasterImages } from '#lib/server/roasterImages.ts';
import { getRoastLevels } from '#lib/server/roastLevels.ts';
import { buildShareUrl } from '#lib/beanConquerorShare.ts';
import { withComputedFields } from '#lib/server/urgency.ts';
import { hiddenCosts, withoutCoffeeCosts } from '#lib/server/costHiding.ts';
import { requireOwner } from '#lib/server/auth.ts';
import { handleCoffeeCreate } from '#lib/server/coffeeFormActions.ts';
import { queueFillMissing } from '#lib/server/imageFills.ts';
import { getLinkedBean, unlinkBeanConquerorBean } from '#lib/server/beanConquerorLinks.ts';
import { coffeeLike } from '#lib/server/insights/likeGroup.ts';
import { ordinal } from '#lib/server/insights/milestones.ts';
import { bestBrew } from '#lib/server/bestBrew.ts';
import { formatDay, DEFAULT_DATE_FORMAT } from '#lib/localDate.ts';
import { favoriteGrind } from '#lib/server/favoriteGrind.ts';
import { parseLikeView } from '#lib/insightsUrl.ts';
import {
  canSeeComments, coffeeRatings, getRatingSettings, parseRatingInput, ratingForm, ratingScales, rawRatings,
  restoreCoffeeRating, saveCoffeeRating, type RawRating
} from '#lib/server/coffeeRating.ts';
import { bqRatingText, COMMENT_MAX, RATING_MAX, ratingInputValue, siteRatingText } from '#lib/rating.ts';

// The Rating tile (#335): only what this viewer may see. Null: nothing to show and no way to rate.
function ratingTile(db: DatabaseSync, id: number, locals: App.Locals) {
  const s = getRatingSettings(db);
  const form = locals.canEdit ? ratingForm(db) : null;
  const shown = s.showOnPages ?? s.siteOn;
  if (!form && !shown) return null;
  const r = coffeeRatings(db, [id]).get(id)!;
  const scales = ratingScales(db, s).shown;
  const part = (value: number, source: 'site' | 'bq') =>
    source === 'site'
      ? { text: siteRatingText(value, scales.site), max: scales.site.max, source }
      : { text: bqRatingText(value, scales.bean.max), max: scales.bean.max, source };
  const main = r.rating ? part(r.rating.value, r.rating.source) : null;
  const other = r.rating?.other != null ? part(r.rating.other, r.rating.source === 'site' ? 'bq' : 'site') : null;
  const viewer = { canSeePrivate: locals.canSeePrivate, visible: locals.target?.visible };
  const comment = r.comment && canSeeComments(db, viewer) ? r.comment.value : null;
  if (!form && !main && !comment) return null;
  const raw = form && rawRatings(db, [id]).get(id)!;
  return {
    main,
    other,
    comment,
    // Which side has a second comment behind the one shown.
    otherComment: !locals.canEdit || r.comment?.other == null ? null : r.comment.source === 'site' ? ('bq' as const) : ('site' as const),
    hiddenFromVisitors: locals.canEdit && !shown,
    form: form && raw && { ...form, value: ratingInputValue(raw.rating, form), comment: raw.comment ?? '' }
  };
}

// A rating as the page posts it back for Undo, or null when it isn't one that could have been stored.
function postedRating(text: FormDataEntryValue | null): RawRating | null {
  let v: Partial<Record<keyof RawRating, unknown>> | null = null;
  try {
    v = JSON.parse(String(text));
  } catch {
    return null;
  }
  const { rating, comment } = v ?? {};
  const okRating = rating === null || (typeof rating === 'number' && rating >= 0 && rating <= RATING_MAX);
  const okComment = comment === null || (typeof comment === 'string' && comment.length <= COMMENT_MAX);
  return okRating && okComment ? { rating, comment } as RawRating : null;
}

export const load: PageServerLoad = ({ params, url, setHeaders, locals }) => {
  params.username; // rerun when the account in the url changes
  const db = getDb();
  const coffee = getCoffeeBySlug(db, params.slug);
  if (!coffee) {
    const current = getRedirectSlug(db, params.slug);
    if (current) {
      // no-store: a browser-cached 301 would loop if the coffee is later
      // renamed back to this slug (renaming back is allowed).
      setHeaders({ 'cache-control': 'no-store' });
      redirect(301, `/users/${params.username}/coffees/${current}`);
    }
    error(404, 'Coffee not found');
  }
  const likeView = parseLikeView(url.searchParams);
  const hideCosts = hiddenCosts(db).backlog;
  const noCost = hideCosts && !locals.canEdit; // one facts build for everything below
  const r = coffeeLike(db, coffee.id, likeView, noCost);
  const like = r && 'like' in r ? r.like : null;
  const linked = getLinkedBean(db, coffee.id);
  const roastLevels = getRoastLevels(db);
  const computed = withComputedFields(coffee, localTodayDate());
  const credit = creditFor(coffee, getRoasterWebsite(db, coffee.roaster), coffee.roaster_image_url ?? null);
  const ownerPage = !!locals.target && isOwner(locals.target.id);
  const hideGear = gearHidden(locals); // no gear name or grind setting for this visitor (#318)
  return {
    // #242: links that open the "You're leaving" dialog instead of going straight out (null = straight out).
    leaving: { product: leavingLink(db, ownerPage, coffee.product_url), credit: leavingLink(db, ownerPage, credit?.href) },
    gearHidden: hideGear,
    rating: ratingTile(db, coffee.id, locals),
    brewer: hideGear ? brewerWords([]) : accountBrewerWords(db), // the Dripper / Machine / Brewer words the favorite-grind tips use
    hideCosts,
    today: localToday(), // the server's day: the freshness words match between the render and the browser
    coffee: hideCosts ? withoutCoffeeCosts(computed, locals.canEdit) : computed,
    credit,
    roastLevels,
    // Built here, not in the browser: protobufjs's runtime codegen needs eval, which the CSP blocks.
    bqShareUrl: buildShareUrl(hideCosts && !locals.canEdit ? { ...coffee, cost: null } : coffee, roastLevels),
    roasters: getDistinctFieldValues(db, 'roaster'),
    origins: getDistinctFieldValues(db, 'origin'),
    processingMethods: getDistinctFieldValues(db, 'processing'),
    roasterImages: getRoasterImages(db),
    beanConqueror: linked,
    favoriteGrind: hideGear ? [] : favoriteGrind(db, coffee.id, noCost),
    bestBrew: !linked ? null : bestBrew(db, coffee.id, coffee.coffee_name, noCost, (d) => formatDay(d, locals.canEdit ? getDateFormat(db) : DEFAULT_DATE_FORMAT), {
      gear: !hideGear,
      notes: locals.canSeePrivate || !!locals.target?.visible.has('stats'),
      recipe: locals.canSeePrivate || !!locals.target?.visible.has('recipes')
    }, ratingScales(db).shown.brew.max),
    like: like && { ...like, place: `${ordinal(like.rank)} of ${like.of}` },
    noLike: r && !('like' in r) ? r : null,
    likeView,
    restHistory: locals.canEdit ? getFillHistory(db) : [],
    subscriptions: locals.canEdit ? getSubscriptionOptions(db) : [],
    subscription: subscriptionOf(db, coffee.subscription_id)
  };
};

export const actions: Actions = {
  create: async ({ request, locals }) => {
    requireOwner(locals);
    const db = getDb();
    const result = handleCoffeeCreate(db, await request.formData());
    void queueFillMissing(db); // a new image → its backdrop fill, in the background
    return result;
  },
  rate: async ({ params, request, locals }) => {
    requireOwner(locals);
    const db = getDb();
    const data = await request.formData();
    const field = (name: string) => {
      const v = data.get(name);
      return typeof v === 'string' ? v : undefined;
    };
    const coffee = getCoffeeBySlug(db, params.slug);
    if (!coffee) error(404, 'Coffee not found');
    db.exec('BEGIN');
    try {
      const input = { rating: field('rating'), comment: field('comment'), scale: field('scale') };
      const next = parseRatingInput(db, input, rawRatings(db, [coffee.id]).get(coffee.id)!);
      const result = 'error' in next ? fail(400, { error: next.error }) : saveCoffeeRating(db, coffee.id, next.ok);
      db.exec('COMMIT');
      return result;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  },
  restoreRating: async ({ params, request, locals }) => {
    requireOwner(locals);
    const db = getDb();
    const data = await request.formData();
    const before = postedRating(data.get('before'));
    const after = postedRating(data.get('after'));
    const coffee = getCoffeeBySlug(db, params.slug);
    if (!coffee) error(404, 'Coffee not found');
    if (!before || !after) return fail(400, { error: 'Could not undo that.' });
    if (!restoreCoffeeRating(db, coffee.id, before, after)) return fail(409, { error: "This rating changed since, so it can't be undone." });
    return { success: true as const };
  },
  unlinkBeanConqueror: async ({ params, locals }) => {
    requireOwner(locals);
    const db = getDb();
    const coffee = getCoffeeBySlug(db, params.slug);
    if (!coffee || !unlinkBeanConquerorBean(db, coffee.id)) {
      return fail(400, { unlinkError: 'This coffee has no Bean Conqueror bean to unlink' });
    }
    return { success: true as const };
  }
};
