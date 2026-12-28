import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getDb, lastImportedAt } from '#lib/server/db.ts';
import { requireOwner } from '#lib/server/auth.ts';
import {
  getUnmatchedBeanConquerorBeans,
  countUnmatchedBeanConquerorBeans,
  dismissBeanConquerorBean,
  undismissBeanConquerorBean
} from '#lib/server/beanconqueror.ts';
import { getDistinctFieldValues, getFillHistory } from '#lib/server/coffees.ts';
import { getRoasterImages } from '#lib/server/roasterImages.ts';
import { getRoastLevels } from '#lib/server/roastLevels.ts';
import { getSubscriptionOptions } from '#lib/server/subscriptions.ts';
import { handleCoffeeCreateAndLink } from '#lib/server/coffeeFormActions.ts';
import { queueFillMissing } from '#lib/server/imageFills.ts';
import { linkBeanConquerorBean, unlinkBeanConquerorBean, getLinkableCoffees, BeanLinkError } from '#lib/server/beanConquerorLinks.ts';
import { acceptWaterWarning, importWarnings, unacceptWaterWarning, waterWarnings } from '#lib/server/importWarnings.ts';
import { uploadStatus } from '#lib/server/visualizerUpload.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { getAccount, newToken, updateAccount } from '#lib/server/accounts.ts';
import { bqUpload } from '#lib/server/bqUpload.ts';
import { requireAccountPage } from '#lib/server/accountPage.ts';

// Matches the "Showing top N of M" treatment elsewhere: a real export can have a couple hundred
// unmatched beans, and rendering every one buries the rest of the page.
const UNMATCHED_BEAN_LIMIT = 20;

export const load: PageServerLoad = ({ locals, url, params }) => {
  params.username; // rerun when the account in the url changes
  const account = requireAccountPage(locals, url);
  const db = getDb();
  const owner = getAccount(getSharedDb(), account.id);
  // Without ORIGIN, adapter-node builds url.origin from the Host header, so each domain shows its own URL.
  return {
    status: uploadStatus(db), lastImportedAt: lastImportedAt(db), uploadUrl: url.origin + '/', username: owner?.username ?? null, hasUploadKey: !!owner?.uploadKeyHash,
    unmatchedBeans: { beans: getUnmatchedBeanConquerorBeans(db).slice(0, UNMATCHED_BEAN_LIMIT), total: countUnmatchedBeanConquerorBeans(db) },
    warnings: importWarnings(db),
    waterWarnings: waterWarnings(db),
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
  newUploadKey: ({ locals }) => {
    requireOwner(locals);
    if (!locals.account) return fail(400, { uploadKeyError: 'No account to attach a key to' });
    const { token, hash } = newToken();
    updateAccount(getSharedDb(), locals.account.id, { uploadKeyHash: hash });
    return { uploadKey: token };
  },
  importBeanConqueror: async ({ request, locals }) => {
    requireOwner(locals);
    const r = await bqUpload(getDb(), (await request.formData()).get('file'));
    if (!r.ok) return fail(400, { importError: r.error });
    return { success: true as const, changes: r.changes };
  },
  create: async ({ request, locals }) => {
    requireOwner(locals);
    // The Create modal from "Not yet tracked" sends beanconqueror_id: link it too.
    const db = getDb();
    const result = handleCoffeeCreateAndLink(db, await request.formData());
    void queueFillMissing(db); // a new image → its backdrop fill, in the background
    return result;
  },
  linkBeanConqueror: async ({ request, locals }) => {
    requireOwner(locals);
    const formData = await request.formData();
    const beanId = formData.get('beanId');
    const coffeeId = Number(formData.get('coffeeId'));
    if (typeof beanId !== 'string' || !beanId) {
      return fail(400, { error: 'Missing bean id' });
    }
    if (!Number.isInteger(coffeeId) || coffeeId <= 0) {
      return fail(400, { error: 'Choose a coffee to link' });
    }
    try {
      linkBeanConquerorBean(getDb(), beanId, coffeeId);
    } catch (err) {
      if (err instanceof BeanLinkError) return fail(400, { error: err.message });
      throw err;
    }
    return { success: true as const };
  },
  dismissBeanConqueror: async ({ request, locals }) => {
    requireOwner(locals);
    const id = (await request.formData()).get('id');
    if (typeof id !== 'string' || !id) {
      return fail(400, { error: 'Missing bean id' });
    }
    dismissBeanConquerorBean(getDb(), id);
    return { success: true as const };
  },
  acceptWaterWarning: async ({ request, locals }) => {
    requireOwner(locals);
    const id = (await request.formData()).get('id');
    if (typeof id !== 'string' || !id) return fail(400, { error: 'Missing water id' });
    acceptWaterWarning(getDb(), id);
    return { success: true as const };
  },
  unacceptWaterWarning: async ({ request, locals }) => {
    requireOwner(locals);
    const id = (await request.formData()).get('id');
    if (typeof id !== 'string' || !id) return fail(400, { error: 'Missing water id' });
    unacceptWaterWarning(getDb(), id);
    return { success: true as const };
  },
  undismissBeanConqueror: async ({ request, locals }) => {
    requireOwner(locals);
    const id = (await request.formData()).get('id');
    if (typeof id !== 'string' || !id) return fail(400, { error: 'Missing bean id' });
    undismissBeanConquerorBean(getDb(), id);
    return { success: true as const };
  },
  unlinkBeanConqueror: async ({ request, locals }) => {
    requireOwner(locals);
    const coffeeId = Number((await request.formData()).get('coffeeId'));
    if (!Number.isInteger(coffeeId) || !unlinkBeanConquerorBean(getDb(), coffeeId)) return fail(400, { error: 'Nothing to unlink' });
    return { success: true as const };
  }
};
