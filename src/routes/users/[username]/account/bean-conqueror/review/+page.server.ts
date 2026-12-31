import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getDb, currentAccountId } from '#lib/server/db.ts';
import { requireOwner } from '#lib/server/auth.ts';
import { requireAccountPage } from '#lib/server/accountPage.ts';
import { aboveMaxNotes } from '#lib/server/bqScales.ts';
import { dismissBeanConquerorBean, undismissBeanConquerorBean } from '#lib/server/beanconqueror.ts';
import { getReviewBags } from '#lib/server/bagCoffee.ts';
import { BagBatchError, commitBags, parseBagRows } from '#lib/server/bagBatch.ts';
import { lastCoffeeBatch, lastImport } from '#lib/server/importBatches.ts';
import { assertUnderLimit, forgetSize, OverLimitError } from '#lib/server/accountSize.ts';
import { getDistinctFieldValues, getFillHistory, getMatchCoffees } from '#lib/server/coffees.ts';
import { getRoasterImages } from '#lib/server/roasterImages.ts';
import { getRoastLevels } from '#lib/server/roastLevels.ts';
import { getSubscriptionOptions } from '#lib/server/subscriptions.ts';
import { getLinkableCoffees } from '#lib/server/beanConquerorLinks.ts';
import { bagPrefill, handleCoffeeCreateAndLink } from '#lib/server/coffeeFormActions.ts';
import { queueFillMissing } from '#lib/server/imageFills.ts';
import { ratingForm } from '#lib/server/coffeeRating.ts';
import { openAfter, setupDone, stepUrl } from '#lib/server/setup.ts';
import { parseReview } from '#lib/reviewUrl.ts';

export const load: PageServerLoad = ({ locals, url, params }) => {
  params.username; // rerun when the account in the url changes
  requireAccountPage(locals, url);
  const db = getDb();
  // From the setup wizard: where its Next goes, `last` when that leaves the wizard (the button says Finish).
  let next: { url: string; last: boolean } | null = null;
  if (parseReview(url.searchParams).from === 'setup' && setupDone(db) !== null) {
    const step = openAfter(db, 'import');
    next = { url: stepUrl(params.username, step), last: !step };
  }
  const rating = locals.canEdit ? ratingForm(db) : null;
  return {
    rating: rating && { ...rating, value: '', comment: '' },
    bags: getReviewBags(db),
    coffees: getMatchCoffees(db),
    lastImport: lastImport(db),
    aboveMax: aboveMaxNotes(db),
    lastBatch: lastCoffeeBatch(db),
    next,
    linkableCoffees: getLinkableCoffees(db),
    roastLevels: getRoastLevels(db),
    roasters: getDistinctFieldValues(db, 'roaster'),
    origins: getDistinctFieldValues(db, 'origin'),
    processingMethods: getDistinctFieldValues(db, 'processing'),
    roasterImages: getRoasterImages(db),
    restHistory: getFillHistory(db),
    subscriptions: getSubscriptionOptions(db)
  };
};

export const actions: Actions = {
  createBags: async ({ request, locals }) => {
    requireOwner(locals);
    const db = getDb();
    let raw: unknown = null;
    try {
      raw = JSON.parse(String((await request.formData()).get('rows')));
    } catch { /* parseBagRows refuses null */ }
    try {
      assertUnderLimit(currentAccountId());
      const result = commitBags(db, parseBagRows(raw));
      forgetSize(currentAccountId());
      void queueFillMissing(db);
      return result;
    } catch (err) {
      if (err instanceof BagBatchError || err instanceof OverLimitError) return fail(400, { error: err.message });
      throw err;
    }
  },
  bagPrefill: async ({ request, locals }) => {
    requireOwner(locals);
    return bagPrefill(getDb(), await request.formData());
  },
  create: async ({ request, locals }) => {
    requireOwner(locals);
    // The Create modal on a bag sends beanconqueror_id: link it too.
    const db = getDb();
    const result = handleCoffeeCreateAndLink(db, await request.formData());
    void queueFillMissing(db); // a new image → its backdrop fill, in the background
    return result;
  },
  dismissBeanConqueror: async ({ request, locals }) => {
    requireOwner(locals);
    const id = (await request.formData()).get('id');
    if (typeof id !== 'string' || !id) return fail(400, { error: 'Missing bean id' });
    dismissBeanConquerorBean(getDb(), id);
    return { success: true as const };
  },
  undismissBeanConqueror: async ({ request, locals }) => {
    requireOwner(locals);
    const id = (await request.formData()).get('id');
    if (typeof id !== 'string' || !id) return fail(400, { error: 'Missing bean id' });
    undismissBeanConquerorBean(getDb(), id);
    return { success: true as const };
  }
};
