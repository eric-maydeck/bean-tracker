import type { LayoutServerLoad } from './$types';
import { requireAccountPage } from '#lib/server/accountPage.ts';
import { getDb } from '#lib/server/db.ts';
import { openSteps, setupIncomplete, stepLabel } from '#lib/server/setup.ts';

// The "Finish setting up" banner shows on the overview and every subpage while a new account's setup has open steps.
export const load: LayoutServerLoad = ({ locals, url, params }) => {
  params.username; // rerun when the account in the url changes
  requireAccountPage(locals, url);
  const db = getDb();
  return { setupIncomplete: setupIncomplete(db), stillOpen: openSteps(db).map(stepLabel) };
};
