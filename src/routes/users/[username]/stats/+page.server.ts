import { redirect } from '@sveltejs/kit';
import { at, R } from '#lib/paths.ts';
import type { PageServerLoad } from './$types';
import { gearRedirect } from '#lib/gearUrl.ts';
import { getGearDetails } from '#lib/server/gearDetails.ts';
import { hiddenCosts, withoutGearCosts } from '#lib/server/costHiding.ts';
import { trophyCase, gearArchive, gearPanel } from '#lib/server/insights/trophies.ts';
import { recapTiles } from '#lib/server/recaps/recap.ts';
import { getDb, getDateFormat, getHouseholdSize, getDefaultCaffeine, lastImportedAt } from '#lib/server/db.ts';
import { loadFacts, loadFactsNoGear, brewerWords, groupsOf, burrNames } from '#lib/server/insights/facts.ts';
import {
  localToday, periodBounds, previousPeriod, comparePeriod, compareFits, trackedDays, daysBetween, byFits, inPeriod, yearsSince, type Period
} from '#lib/server/insights/time.ts';
import { RATINGS_SETTLED_FROM, roastMix } from '#lib/server/insights/ratings.ts';
import { overviewTiles, roasterFirsts, groupAverages, compareTiles, perPerson, consumption, gramsOnHand, loggedGrams, tileDelta, rightNow, paceDelta, recent, TILE_KIND } from '#lib/server/insights/overview.ts';
import { BREW_KEY, boardSeries, cutBoards, fieldCoverage, hiddenRows, leaderboards, pageFilters, smallHidden } from '#lib/server/insights/leaderboards.ts';
import { habits } from '#lib/server/insights/habits.ts';
import { consumptionTab } from '#lib/server/insights/consumption.ts';
import { spendTab } from '#lib/server/insights/spend.ts';
import { onHandTab } from '#lib/server/insights/onHand.ts';
import { getSubscriptions } from '#lib/server/subscriptions.ts';
import { recordsTab } from '#lib/server/insights/records.ts';
import { milestonesTab } from '#lib/server/insights/milestones.ts';
import { recentExtra } from '#lib/server/insights/recentTips.ts';
import { canSeeComments } from '#lib/server/coffeeRating.ts';
import { gearHidden } from '#lib/server/visibility.ts';
import { formatDay, DEFAULT_DATE_FORMAT } from '#lib/localDate.ts';
import { dialInIds, onceDialed } from '#lib/server/insights/dialed.ts';
import { insightsTab } from '#lib/server/insights/insightGenerators.ts';
import { getRoastLevels } from '#lib/server/roastLevels.ts';
import { loadPourFacts, poursTab } from '#lib/server/insights/pours.ts';
import { setupIncomplete } from '#lib/server/setup.ts';
import { enoughRated } from '#lib/sample.ts';
import { labOptions, withDoseBands, matchesBrew, exceptOwn, matchesCoffee, ratedIn, bothCaffeineKinds, sweetSpotsTab, brewingTab, mostUsedOn, waterTab, gearTab } from '#lib/server/insights/lab.ts';
import { BOARDS, RANGES, BYS, LAB_TABS, EXACT_PARAM, VIEW_BOARDS, boardAvg, parseInsightsUrl, pourType, withoutCostView, withDefaults, compareOptions, isCustom, ratingsMenuOn, activeBrewFilters } from '#lib/insightsUrl.ts';

// Public, like /stats.
// Everything is computed from the URL, so toggles just navigate (goto).
export const load: PageServerLoad = ({ url, locals, params }) => {
  params.username; // rerun when the account in the url changes
  // The gear showcase moved to /gear: its old tab=gear&card/gear/retired addresses go there for good.
  const gone = gearRedirect(url);
  if (gone) redirect(308, at(`/users/${params.username}`, gone));
  const db = getDb();
  // "Hide costs in stats": the facts carry no price, so no tab computes a money figure; the money tiles, Spend tab and links go too.
  const hideCosts = hiddenCosts(db).stats;
  const hideGear = gearHidden(locals); // then the facts carry no gear name or grind setting, so no tab can show one (#326)
  const { brews: loaded, bags: everyBag } = (hideGear ? loadFactsNoGear : loadFacts)(db, hideCosts);
  const everyBrew = withDoseBands(loaded); // the Dose filter's bands are per group
  const householdSize = getHouseholdSize(db);
  const today = localToday();
  const dataStart = everyBrew[0]?.localDate ?? null;
  const years = yearsSince(dataStart, today);
  const brewYears = [...new Set(everyBrew.map((b) => Number(b.localDate.slice(0, 4))))];
  const fits = compareFits(dataStart, today);
  const fitsBy = byFits(dataStart, today);
  // The lab's picker values come from the data. Parsed with them on every tab (O(n)), so a non-lab tab
  // keeps the lab picks in `explicit` and switching back restores them.
  const opts = labOptions(everyBrew, everyBag);
  const parsed = parseInsightsUrl(url.searchParams, years, brewYears, fits, householdSize, fitsBy, today, {
    bags: opts.bags.map((b) => b.slug), roasts: opts.roasts, processes: opts.processes, origins: opts.origins, roasters: opts.roasters,
    grinders: opts.grinders.map((g) => g.slug), burrs: opts.burrs.map((g) => g.slug), machines: opts.machines.map((g) => g.slug), soupbrewers: opts.soupbrewers.map((g) => g.slug), baskets: opts.baskets.map((g) => g.slug),
    drippers: opts.drippers, filters: opts.filters, waters: opts.waters, doses: opts.doses, temps: opts.temps, types: opts.types
  });
  // Old links (dripper=<name>, Records' brewer=<type>) open under today's names: the address bar says type= / brewer=.
  // 307, not 308: whether brewer=soup is a type depends on the brewer list, so no browser may cache it.
  // A brewer=/dripper= name that is now a machine or soup brewer moves to machine= / soupbrewer=.
  const q = url.searchParams, asked = (q.get('brewer') ?? q.get('dripper'))?.toLowerCase();
  const isAsked = (g: { slug: string; name: string }) => g.slug === asked || g.name.toLowerCase() === asked;
  const movedTo = asked && !parsed.brewer ? (['machine', 'soupbrewer'] as const).find((k) => opts[`${k}s`].some(isAsked)) : undefined;
  const oldBrewer = q.has('dripper') || movedTo !== undefined || (q.has('brewer') && !q.has('type') && parsed.type !== undefined);
  if (oldBrewer) {
    const to = new URLSearchParams(q);
    to.delete('dripper'); to.delete('brewer');
    if (movedTo) to.set(movedTo, opts[`${movedTo}s`].find(isAsked)!.slug);
    if (parsed.brewer) to.set('brewer', parsed.brewer);
    if (parsed.type) to.set('type', parsed.type);
    redirect(307, at(`/users/${params.username}`, `${R.stats}?${to}`));
  }
  // No pour-over or immersion brews: no Pours tab, and an explicit tab=pours falls back like an unknown tab.
  const pours = everyBrew.some((b) => pourType(b.brewerType));
  const explicit = hideCosts ? withoutCostView(parsed) : parsed;
  if (!pours && explicit.tab === 'pours') delete explicit.tab;
  const s = withDefaults(explicit);
  // The Caffeine filter with no `caffeine` param is the account's default (also for signed-out visitors: the data owner's pick).
  const defaultCaffeine = getDefaultCaffeine(db);
  const caffeine = s.caffeine ?? defaultCaffeine;
  // The Recaps group's flag (recapsTab) comes from the root layout; tab=recaps itself always renders (an empty state says why).
  const canEdit = !!locals?.canEdit, canSeePrivate = !!locals?.canSeePrivate;
  const lab = (LAB_TABS as readonly string[]).includes(s.tab) ? opts : null;
  const period = periodBounds(s.range, today);
  // Once dialed (dialed.ts): rating views get the brews with each bag's dial-in ratings nulled; positions are
  // over the whole history, so this runs before any Period. Dial-in views, Milestones and counts use `brews`.
  const dialIn = dialInIds(everyBrew);
  // The Coffees filter (spec Part 3): brews and bags filtered once, before every tab loader (compare windows
  // too, since they read the same arrays). Picker options above come from the unfiltered data. Caffeine:
  // Decaf keeps only decaf; the default nulls decaf brews' ratings (like onceDialed) so rating views skip
  // them while counts, grams and cost keep them; All filters nothing.
  const coffees = { roast: s.roast, process: s.process, origin: s.origin, roaster: s.roaster };
  const matches = matchesCoffee(coffees);
  const pool = caffeine === 'decaf' ? everyBrew.filter((b) => b.decaf)
    : caffeine === 'all' ? everyBrew : everyBrew.map((b) => (b.decaf ? { ...b, rating: null } : b));
  // The brew filters narrow brews after the coffee filters and after `dialIn`, so a brew keeps its
  // whole-bag position. `whole` is what whole-bag figures read (on hand, time to clear, Net, What-if, settle).
  // The URL carries gear as slugs; brews carry names.
  const bf = activeBrewFilters(s);
  for (const [k, list] of [['grinder', opts.grinders], ['burrs', opts.burrs], ['machine', opts.machines], ['soupbrewer', opts.soupbrewers], ['basket', opts.baskets]] as const)
    if (bf[k]) bf[k] = list.find((g) => g.slug === bf[k])!.name; // the parser kept only listed slugs
  // The burr set the grind charts show (all time, no other filter): the most rated of the Burrs and Grinder picks,
  // else of the most used grinder.
  const grinder = lab && (lab.grinders.find((g) => g.slug === s.grinder) ?? (bf.burrs ? undefined : lab.grinders[0]))?.name;
  const grindOn = lab ? mostUsedOn(everyBrew.filter((b) => (!grinder || b.grinder === grinder) && (!bf.burrs || burrNames(b).includes(bf.burrs)))) : null;
  const whole = pool.filter(matches);
  // The Brew group switch: the groups in the period under the other brew filters (the Dose filter belongs to one group). The
  // pick, else the group with most brews. A Dose band of another group is dropped.
  const groups = groupsOf(whole.filter(matchesBrew({ ...bf, brewDose: undefined })).filter((b) => inPeriod(b.localDate, period)));
  // A Dose band with no group= belongs to the one present group that has it (a link made before the switch).
  const owners = !s.group && bf.brewDose ? groups.filter((g) => opts.dosesBy[g]?.includes(bf.brewDose!)) : [];
  const group = groups.includes(s.group!) ? s.group! : owners.length === 1 ? owners[0] : groups[0] ?? 'filter';
  if (bf.brewDose && !opts.dosesBy[group]?.includes(bf.brewDose)) { delete bf.brewDose; delete s.brewDose; delete explicit.brewDose; }
  const brews = whole.filter(matchesBrew(bf));
  const bags = everyBag.filter((b) => (caffeine !== 'decaf' || b.decaf) && matches(b));
  const scored = s.dial === 'all' ? brews : onceDialed(brews, dialIn);
  // The Caffeine board splits caffeinated from decaf, so it ignores the Caffeine filter: every brew, decaf's ratings kept,
  // under the other filters.
  const ownBrews = everyBrew.filter(matches).filter(matchesBrew(bf));
  const cafBrews = s.dial === 'all' ? ownBrews : onceDialed(ownBrews, dialIn);
  const cafBags = everyBag.filter(matches);
  const wholeScored = s.dial === 'all' ? whole : onceDialed(whole, dialIn); // records' whole-bag figures
  const labCtx = { period, ratings: s.ratings };
  const size = s.people === 'person' ? householdSize : 1;
  // The parser already dropped a compare this range doesn't offer.
  const prev = comparePeriod(s.range, period, s.compare, dataStart, today);
  // Leaderboards only on its tab; the overview tiles are cheap and always computed.
  const boards = s.tab === 'leaderboards' ? leaderboards(scored, bags, period, prev, s.rank, s.ratings, explicit.avg, size, BOARDS.filter((b) => b !== 'caffeine')) : null;
  if (boards) boards.caffeine = leaderboards(cafBrews, cafBags, period, prev, s.rank, s.ratings, explicit.avg, size, ['caffeine']).caffeine;
  // One kind with rated brews would only be an overall-ratings card: the board is left out of the page (user, 2026-11-05).
  // Done on the returned copy so the cut/hidden bookkeeping below still sees the board as computed.
  const pageBoards = boards && !bothCaffeineKinds(cafBrews, period, s.ratings) ? { ...boards, caffeine: [] } : boards;
  const h = boards && ratingsMenuOn(s) ? hiddenRows(boards, scored, brews, bags, period, s.rank, s.ratings) : null;
  const rated = (xs: typeof brews, r: typeof s.ratings) => ratedIn(xs, period, r).length;
  const noMoney = <T,>(t: T): T => {
    if (!hideCosts || !t) return t;
    const c = { ...t } as Record<string, unknown>;
    delete c.spend; delete c.costPerBrew;
    return c as T;
  };
  const firsts = roasterFirsts(everyBrew);
  const tiles = noMoney(perPerson(overviewTiles(scored, bags, period, s.ratings, today, dataStart, firsts), size));
  const days = (w: Period) => trackedDays(w, dataStart, today);
  // Same-length compares (a number) pace only when a window is partly tracked: calendar-month
  // windows differ by a day or two, which isn't worth a "vs … at that pace" on every total.
  const untracked = (w: Period) => days(w) < daysBetween(w.start!, w.end) + 1;
  const pace = typeof s.compare !== 'number' || (!!prev && (untracked(period) || untracked(prev)));
  const cmp = prev && compareTiles(
    tiles, perPerson(overviewTiles(scored, bags, prev, s.ratings, prev.end, dataStart, firsts), size), days(period), days(prev), pace
  );
  const groupAvgs = groupAverages(scored, period);
  const groupAvgsPrev = groupAvgs && prev ? groupAverages(scored, prev, 1) : null;
  const now = rightNow(bags, whole, period, size);
  const nowPrev = prev && rightNow(bags, whole, prev, size);
  const ctx = { period, prev, size, dataStart, today, pace };
  // Measured from household grams (consumption divides by `size` itself).
  const onHand = gramsOnHand(bags, whole);
  // Time to clear is about the bags: the unfiltered rate; the per day/week/month rates narrow.
  const { daysToClear, clearBy } = consumption(whole, period, dataStart, today, onHand, size);
  const use = { ...consumption(brews, period, dataStart, today, onHand, size), daysToClear, clearBy };
  const usePrev = prev && consumption(brews, prev, dataStart, today, onHand, size);
  // Insights compare against the Compare window, else the previous period (null for all time).
  const before = prev ?? previousPeriod(s.range, period);
  // Custom range… opens on the same-length window before the period when it's tracked,
  // else everything before it, else first brew → today (all time, or nothing earlier).
  const customDefault =
    [previousPeriod(s.range, period), comparePeriod(s.range, period, 'before', dataStart, today)].find(
      (w) => w && dataStart && w.start! >= dataStart
    ) ?? { start: dataStart ?? today, end: today };
  // A custom Period has its own menus (the preset ones don't cover it).
  const menuRanges = [...RANGES, ...years.map(String), ...(isCustom(s.range) ? [s.range] : [])];
  // Pours: the readings load only on the Pours and Insights tabs (findings), from every brew so dial-in and the filters stay the page's.
  let poursData: ReturnType<typeof poursTab> = null;
  let pourCtx: NonNullable<Parameters<typeof insightsTab>[0]['pours']> | undefined;
  if (pours && (s.tab === 'pours' || s.tab === 'insights')) {
    // With gear whatever the viewer: the dripper decides whether pour speed counts. No name leaves here; poursTab gets `scored`.
    const { facts, recipes } = loadPourFacts(db, loadFacts(db, hideCosts).brews.filter((b) => pourType(b.brewerType)));
    const calibrated = s.ratings === 'current';
    poursData = poursTab(ratedIn(scored, period, s.ratings), facts, recipes, calibrated ? { allRows: ratedIn(scored, period, 'all') } : {});
    if (s.tab === 'insights') {
      pourCtx = { facts, tab: poursData, veryLight: new Set(getRoastLevels(db).filter((r) => r.degrees_of_roast <= 1.5).map((r) => r.roast_level)) };
      poursData = null;
    }
  }
  // Habits' Rating measure and Consumption's Rating trend need 10 counted rated brews; below that the view isn't offered
  // and a link to it shows the Brews / Unit view.
  const ratedNow = ratedIn(scored, period, s.ratings).length;
  const ratingOn = enoughRated(ratedNow);
  // Overview keeps its Rated tile while any rated brew exists under All.
  const ratedAll = rated(scored, 'all');
  if (!ratingOn) { if (s.measure === 'rating') s.measure = 'brews'; if (s.trend === 'rating') delete s.trend; }
  const onHandData = s.tab === 'onhand' ? onHandTab(whole, bags, { period, size, dataStart, today, filters: pageFilters({ ...coffees, caffeine }, everyBag) }) : null;
  if (onHandData && hideCosts) for (const k of ['tiedUp', 'avgBagCost']) delete (onHandData.tiles as Record<string, unknown>)[k];
  return {
    // The account's word for its brewers: `label` (boards, headings) from the brews matching the filters, `filterLabel` (the Brewer filter) from every brew.
    brewer: brewerWords(everyBrew, brews),
    lastImportedAt: lastImportedAt(db),
    hideCosts,
    explicit,
    ratingOn,
    ratedNow,
    ratedAll,
    defaultCaffeine,
    // What applied on this tab, and the pickers' values (from the unfiltered data, every tab).
    brewFilters: bf,
    brewOptions: { types: opts.types, grinders: opts.grinders, burrs: opts.burrs, machines: opts.machines, soupbrewers: opts.soupbrewers, baskets: opts.baskets, drippers: opts.drippers, filters: opts.filters, waters: opts.waters, doses: opts.dosesBy[group] ?? [], dosesBy: opts.dosesBy, temps: opts.temps },
    groups, group,
    // The Dripper, Burrs, Machine, Soup brewer and Basket boards a person has any brew for (every brew, whatever the filters).
    gearBoards: (['dripper', 'burrs', 'machine', 'soupbrewer', 'basket'] as const).filter((b) => everyBrew.some((x) => BREW_KEY[b](x))),
    coffeeFilters: pageFilters({ ...coffees, caffeine }, everyBag),
    householdSize,
    years,
    // Every range's menu, so a Period change can keep or drop the compare (keepCompare).
    compareMenus: Object.fromEntries(
      menuRanges.map((r) => [r, compareOptions(r, years, brewYears, fits)])
    ),
    tileKinds: noMoney(TILE_KIND),
    settledFrom: RATINGS_SETTLED_FROM,
    dataStart,
    today,
    customDefault,
    // Period › Custom range… opens on the current period (a future calendar-year end clamps to today).
    periodDefault: { start: period.start ?? dataStart ?? today, end: period.end < today ? period.end : today },
    period,
    previousPeriod: prev,
    byMenus: Object.fromEntries(menuRanges.map((r) => [r, BYS.filter((b) => fitsBy(r, b))])),
    boards: pageBoards,
    boardCoverage: boards ? fieldCoverage(scored, bags, period, s.rank) : null,
    // Over time: the small boards switched to it (views=water-time) and Caffeine, which always is; the others cost nothing.
    boardSeries: boards
      ? Object.fromEntries(([...VIEW_BOARDS.filter((b) => s.views?.[b]), 'caffeine'] as const).map((b) => [b,
          boardSeries(b === 'caffeine' ? cafBrews : scored, b === 'caffeine' ? cafBags : bags, { period, dataStart, today }, b, boards[b].map((r) => r.key), s.rank, s.ratings, boardAvg(b, explicit.avg), size)]))
      : null,
    boardsSmall: boards ? smallHidden(boards, scored, bags, period, s.rank, s.ratings, explicit.avg) : {},
    boardsCut: h ? h.cut : boards ? cutBoards(boards, scored, bags, period, s.rank, s.ratings, explicit.avg) : [],
    habits: s.tab === 'habits' ? habits(scored, { ...ctx, measure: s.measure, ratings: s.ratings, agg: s.agg }) : null,
    consumptionTab:
      s.tab === 'consumption'
        ? consumptionTab(brews, bags, { ...ctx, whole, unit: s.unit, agg: s.agg, by: s.by, trend: s.trend, scored, ratings: s.ratings, sameLength: typeof s.compare === 'number' })
        : null,
    onHand: onHandData,
    spend: s.tab === 'spend'
      ? spendTab(scored, whole, bags, {
          period, prev, sameLength: typeof s.compare === 'number', pace, size, dataStart, today, by: s.by, ratings: s.ratings,
          plans: getSubscriptions(db).map((p) => ({ id: p.id, name: [p.roaster_service, p.subscription_name].filter(Boolean).join(' · '), roaster: p.roaster_service, price: p.price, paused: !!p.paused }))
        })
      : null,
    records: s.tab === 'records' ? recordsTab(scored, bags, { group, noCost: hideCosts, unscored: brews, wholeUnscored: whole, whole: wholeScored, period, prev, ratings: s.ratings, size, today }) : null,
    milestones:
      s.tab === 'milestones' ? milestonesTab(brews, bags, { period, prev, ratings: s.ratings, kinds: s.kinds, today, gearKeys: new Map((hideGear ? [] : trophyCase(everyBrew, gearArchive(db), today)).map((t) => [`${t.kind}\0${t.name}`, t.key])) }) : null,
    insights:
      s.tab === 'insights'
        ? insightsTab(
            {
              brews: scored.filter((b) => inPeriod(b.localDate, period)),
              allBrews: brews.filter((b) => inPeriod(b.localDate, period)),
              wholeBrews: whole.filter((b) => inPeriod(b.localDate, period)),
              brewFilters: bf,
              dialIn,
              bags,
              prevBrews: before && scored.filter((b) => inPeriod(b.localDate, before)),
              ratings: s.ratings,
              today,
              householdSize,
              onHandG: onHand,
              logged: loggedGrams(whole),
              period: { from: period.start ?? dataStart ?? today, to: period.end },
              dataStart: dataStart ?? today,
              pours: pourCtx,
              gearHidden: hideGear
            },
            s.theme
          )
        : null,
    // The mixed-roast nudge, where the Ratings menu shows (a Roast filter leaves one level: null).
    // The See all note, where the Ratings menu shows: what avg=raw, ratings=all, dial=all would add on this tab.
    // brews: in-period rated brews the Ratings/Brews settings leave out (decaf's nulled ratings aren't counted).
    hidden: ratingsMenuOn(s)
      ? {
          rows: h?.rows ?? {}, rowsBy: h?.by ?? {},
          brews: rated(brews, 'all') - rated(scored, s.ratings),
          // Which setting actually hid them: Calibrated (ratings) first, then Once dialed.
          why: [rated(brews, 'all') > rated(brews, s.ratings) && 'ratings', rated(brews, s.ratings) > rated(scored, s.ratings) && 'dial'].filter(Boolean) as ('ratings' | 'dial')[]
        }
      : null,
    roastMix: ratingsMenuOn(s) && s.rank !== 'like' ? roastMix(scored.filter((b) => inPeriod(b.localDate, period)), s.ratings) : null,
    lab,
    coffeeOptions: { roasts: opts.roasts, processes: opts.processes, origins: opts.origins, roasters: opts.roasters },
    grindOn,
    sweetSpots: s.tab === 'sweetspots'
      ? sweetSpotsTab(scored, bags, { ...labCtx, group: groups.length >= 2 ? group : undefined, grindOn, filters: coffees, all: (s.dial === 'all' ? pool : onceDialed(pool, dialIn)).filter(matchesBrew(bf)) })
      : null,
    brewing: s.tab === 'brewing'
      ? brewingTab(scored, { ...labCtx, group, all: brews, whole, bags, brewFilters: bf, grindOn, exact: Object.fromEntries(Object.entries(EXACT_PARAM).map(([v, k]) => [v, s[k] === 'exact'])),
          by: { temp: s.tempBy, ratio: s.ratioBy, dose: s.doseBy, time: s.timeBy, bloom: s.bloomBy, grind: s.grindBy } })
      : null,
    pours: poursData,
    statsPours: pours, // the page's own value overrides the layout's
    water: s.tab === 'water' ? waterTab(scored, bags, labCtx) : null,
    gearHidden: hideGear,
    gear: s.tab === 'gear' && !hideGear ? gearTab(scored, bags, {
        ...labCtx, speedBy: s.speedBy,
        // A usage chart ignores its own kind's filter.
        usage: (k) => { const xs = whole.filter(matchesBrew(exceptOwn(bf, k))); return s.dial === 'all' ? xs : onceDialed(xs, dialIn); }
      }) : null,
    // The Your gear panel: the same all-time call as /gear, so it agrees with that page whatever the Period.
    gearPanel: s.tab === 'gear' && !hideGear ? gearPanel(trophyCase(everyBrew, gearArchive(db), today, { ratings: 'current', scored: onceDialed(everyBrew, dialIn) }, withoutGearCosts(getGearDetails(db), hideCosts))) : null,
    recaps: s.tab === 'recaps' && (locals?.target?.visible.has('recaps') ?? true) ? recapTiles(db, today, canSeePrivate, period, hideGear) : null,
    // The last-brews and finished-bags lists show every coffee and its rating, whatever the Caffeine filter says.
    recent: s.tab === 'overview' ? recent(ownBrews, cafBags, 50, { all: everyBrew, dialIn, day: (d) => formatDay(d, canEdit ? getDateFormat(db) : DEFAULT_DATE_FORMAT), extra: (b, g) => recentExtra(db, b, g, canSeeComments(db, { canSeePrivate, visible: locals?.target?.visible })) }) : null,
    rightNow: now,
    firstRun: canEdit && everyBrew.length === 0, // no brews at all, whatever the period
    wizard: setupIncomplete(db),
    rightNowDeltas: nowPrev && {
      finished: paceDelta(now.finished, nowPrev.finished, days(period), days(prev!), pace),
      finishedG: paceDelta(now.finishedG, nowPrev.finishedG, days(period), days(prev!), pace)
    },
    tiles,
    deltas: cmp ? noMoney(cmp.deltas) : null,
    groupAvgs,
    groupAvgsPrev,
    scaled: cmp ? cmp.scaled : false,
    consumption: use,
    consumptionDeltas: usePrev && {
      perDay: tileDelta(use.perDay, usePrev.perDay),
      perWeek: tileDelta(use.perWeek, usePrev.perWeek),
      perMonth: tileDelta(use.perMonth, usePrev.perMonth)
    }
  };
};
