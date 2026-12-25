import type { PageServerLoad } from './$types';
import { getDb } from '#lib/server/db.ts';
import { localToday, localTodayDate } from '#lib/server/localToday.ts';
import { getNonArchivedCoffees } from '#lib/server/coffees.ts';
import { hiddenCosts } from '#lib/server/costHiding.ts';
import { getRoastLevels } from '#lib/server/roastLevels.ts';
import { getUserKv } from '#lib/server/userKv.ts';
import { getSharedProfile } from '#lib/server/pickShared.ts';
import { pickBrewers } from '#lib/server/pickBrewers.ts';
import { decodeRulesLink, parseDefaultRules, parseProfile, parseRulesCode } from './pickUrl';
import { buildPickCoffees } from './pickData';
import type { PickRules } from '#lib/pick/types.ts';

export const load: PageServerLoad = ({ locals, url, params }) => {
  params.username; // rerun when the account in the url changes
  const db = getDb();
  const today = localTodayDate();
  // Stored rules and today's state are the signed-in user's; visitors get nulls.
  const kv = (key: string) => (locals.canEdit ? getUserKv(db, 'admin', key) : null);
  // A shared link names one of the owner's profiles ('admin' until there are per-user paths; anyone may read that one) or asks for the default rules.
  const asked = parseProfile(url.searchParams);
  const kind = url.searchParams.get('pick')?.toLowerCase() === 'brewer' ? 'brewer' : 'coffee';
  const noGear = !locals.target?.visible.has('gear'); // then nothing about brewers is sent, their profiles included
  const hiddenProfile = kind === 'brewer' && noGear;
  // Typed as coffee rules until the page takes both kinds; with pick=brewer they are BrewerRules.
  const found = asked && !hiddenProfile ? (getSharedProfile(db, 'admin', asked, kind) as { name: string; rules: PickRules } | null) : null;
  const code = asked ? undefined : parseRulesCode(url.searchParams);
  const decoded = code ? decodeRulesLink(code) : null; // untrusted: checked and validated like stored rules
  const shared = asked
    ? hiddenProfile ? null : (found ?? { name: asked, missing: true as const })
    : code
      ? decoded ? { ...decoded, code: code as string } : { unreadable: true as const }
      : parseDefaultRules(url.searchParams) ? { defaults: true as const } : null;
  const hideCosts = hiddenCosts(db).backlog;
  const coffees = getNonArchivedCoffees(db).map((c) => (hideCosts ? { ...c, cost: null } : c));
  return {
    hideCosts,
    pick: {
      coffees: buildPickCoffees(coffees, today, new Map(getRoastLevels(db).map((r) => [r.roast_level, r.degrees_of_roast]))),
      today: localToday(),
      rulesLast: kv('pick.rules.last'),
      profiles: kv('pick.profiles'),
      savedRules: kv('pick.rules.saved'), // the pre-profiles single copy, migrated to a profile "Saved"
      todayState: kv('pick.today'),
      selectedProfile: kv('pick.profile.selected'),
      brewer: {
        items: noGear ? [] : pickBrewers(db),
        hidden: noGear,
        rulesLast: kv('pick.brewer.rules.last'),
        profiles: kv('pick.brewer.profiles'),
        todayState: kv('pick.brewer.today'),
        selectedProfile: kv('pick.brewer.profile.selected')
      },
      shared
    }
  };
};
