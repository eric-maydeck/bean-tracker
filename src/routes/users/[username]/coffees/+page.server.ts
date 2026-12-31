import { getSubscriptionOptions } from '#lib/server/subscriptions.ts';
import type { Actions, PageServerLoad } from './$types';
import { getDb } from '#lib/server/db.ts';
import { localTodayDate } from '#lib/server/localToday.ts';
import { getBacklogCoffees, getOpenCoffees, getArchivedCoffees, getDistinctFieldValues } from '#lib/server/coffees.ts';
import { getRoasterImages } from '#lib/server/roasterImages.ts';
import { getRoastLevels, getRoastNames } from '#lib/server/roastLevels.ts';
import { withComputedFields } from '#lib/server/urgency.ts';
import { hiddenCosts, withoutCoffeeCosts } from '#lib/server/costHiding.ts';
import { requireOwner } from '#lib/server/auth.ts';
import { handleCoffeeCreate } from '#lib/server/coffeeFormActions.ts';
import { setupIncomplete } from '#lib/server/setup.ts';
import { queueFillMissing } from '#lib/server/imageFills.ts';

export const load: PageServerLoad = ({ locals, params }) => {
  params.username; // rerun when the account in the url changes
  const db = getDb();
  const today = localTodayDate();
  const hideCosts = hiddenCosts(db).backlog;
  const rows = (list: Parameters<typeof withComputedFields>[0][]) =>
    list.map((c) => withComputedFields(c, today)).map((c) => (hideCosts ? withoutCoffeeCosts(c, locals.canEdit) : c));
  const backlog = rows(getBacklogCoffees(db));
  const open = rows(getOpenCoffees(db));
  const archive = rows(getArchivedCoffees(db));
  const roastLevels = getRoastLevels(db);
  return {
    hideCosts,
    backlog,
    open,
    archive,
    roastLevels,
    roastNames: getRoastNames(db),
    wizard: setupIncomplete(db),
    subscriptions: locals.canEdit ? getSubscriptionOptions(db) : [],
    plans: getSubscriptionOptions(db).map(({ id, label }) => ({ id, label })), // public: the Subscription filter
    roasters: getDistinctFieldValues(db, 'roaster'),
    origins: getDistinctFieldValues(db, 'origin'),
    processingMethods: getDistinctFieldValues(db, 'processing'),
    roasterImages: getRoasterImages(db)
  };
};

export const actions: Actions = {
  create: async ({ request, locals }) => {
    requireOwner(locals);
    const db = getDb();
    const result = handleCoffeeCreate(db, await request.formData());
    void queueFillMissing(db); // a new image → its backdrop fill, in the background
    return result;
  }
};
