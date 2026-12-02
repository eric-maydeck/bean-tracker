import type { Actions, PageServerLoad } from './$types';
import { getDb, getBrewingZone, setBrewingZone, getDisplayZone, setDisplayZone, getDateFormat, setDateFormat } from '#lib/server/db.ts';
import { zoneOptions } from '#lib/timeZones.ts';
import { requireAccountPage, saveSetting } from '#lib/server/accountPage.ts';

export const load: PageServerLoad = ({ locals, url, params }) => {
  params.username; // rerun when the account in the url changes
  requireAccountPage(locals, url);
  const db = getDb();
  return {
    settings: { brewingZone: getBrewingZone(db), displayZone: getDisplayZone(db), dateFormat: getDateFormat(db) },
    zones: zoneOptions(getBrewingZone(db), getDisplayZone(db)) // a stored zone Node doesn't list still shows
  };
};

export const actions: Actions = {
  setBrewingZone: (e) => saveSetting(e, 'brewingZone', setBrewingZone),
  setDisplayZone: (e) => saveSetting(e, 'displayZone', setDisplayZone),
  setDateFormat: (e) => saveSetting(e, 'dateFormat', setDateFormat)
};

