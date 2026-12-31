import type { DatabaseSync } from 'node:sqlite';
import { roastParam } from '#lib/roastLevels.ts';
import { ROAST_JOIN } from '../roastLevels.ts';
import { processGroup, type ProcessGroup } from '#lib/processGroups.ts';
import { generalHardness, carbonateHardness, isZeroWater } from '#lib/water.ts';
import { BREWER_LABEL, brewGroup, isMachine, isSoupBrewer, brewerKindLabel, brewerListLabel, type BrewerNoun, type BrewerType, type BrewGroup } from '#lib/insightsUrl.ts';
import { bcLocalTime, daysBetween } from './time';
import { localDate as toLocalDate, brewingZone } from '#lib/localDate.ts';
import type { GearValues, ToolKind } from '#lib/gear.ts';
import { gearOfRow, loadBrewTypeOverrides, loadToolKinds, toolColumns } from '../brewGear';
import { brewBurrs, loadGrinderBurrs } from '../burrs';
import { coffeeRatings } from '../coffeeRating.ts';
import type { CurveFacts } from '../shotCurve';
import { burrLabel } from '#lib/grindOn.ts';

// Method names are "Dripper - Filter".

export function parseMethod(name: string | null, tools: string | null): { dripper: string | null; filter: string | null } {
  if (!name) return { dripper: null, filter: null };
  const i = name.indexOf(' - ');
  if (i >= 0) return { dripper: name.slice(0, i).trim(), filter: name.slice(i + 3).trim() || null };
  return { dripper: name.trim(), filter: tools?.replace(/ filters$/i, '').trim() || null };
}

// Bean Conqueror's preparation style; the brewer's gear card can override it (BQ styles custom methods Espresso).
const STYLE: Record<string, BrewerType> = { 'POUR OVER': 'pourover', ESPRESSO: 'espresso', FULL_IMMERSION: 'immersion', 'FULL IMMERSION': 'immersion', PERCOLATION: 'batch' };
export const brewerType = (style: string | null, override?: BrewerType | null): BrewerType =>
  override ?? (style ? STYLE[style.toUpperCase()] : undefined) ?? 'other';

// The brewer words for an account: one label for its whole list of brewers, and each brewer's own word and brew type (by name).
// `shown` (Stats: the brews matching the active filters) sets `label`, the word for the boards and headings; `filterLabel` is always the account's
// own word, so the Brewer filter's own label does not rename itself as you pick a brewer.
type BrewerFact = { dripper: string | null; brewerType: BrewerType };
export function brewerWords(brews: readonly BrewerFact[], shown: readonly BrewerFact[] = brews): { label: BrewerNoun; filterLabel: BrewerNoun; dripperLabel: BrewerNoun; byName: Record<string, BrewerNoun>; typeLabelByName: Record<string, string> } {
  const withBrewer = brews.filter((b) => b.dripper);
  const word = (xs: readonly BrewerFact[]) => brewerListLabel(xs.filter((b) => b.dripper).map((b) => b.brewerType));
  return {
    label: word(shown),
    filterLabel: word(brews),
    dripperLabel: word(brews.filter((b) => !isMachine(b.brewerType) && !isSoupBrewer(b.brewerType))), // the Dripper board and its filter: dripper-side brewers only
    byName: Object.fromEntries(withBrewer.map((b) => [b.dripper!, brewerKindLabel(b.brewerType)])),
    typeLabelByName: Object.fromEntries(withBrewer.map((b) => [b.dripper!, BREWER_LABEL[b.brewerType]]))
  };
}

// In-memory facts per connection (#208). Cached values are shared across requests: never mutate them (frozen under vitest).
// Invalidated by the facts_version triggers (schema.ts: any write to a fact table, in this or the shared db) and a brewing-zone change.
// per-account: keyed by the account's connection
const caches = new WeakMap<DatabaseSync, { version: string; entries: Map<string, unknown> }>();
const deepFreeze = <T>(v: T): T => {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    if (v instanceof Map) v.forEach(deepFreeze); // a Map can't be frozen, its values can
    else { Object.freeze(v); Object.values(v).forEach(deepFreeze); }
  }
  return v;
};
export function cached<T>(db: DatabaseSync, name: string, build: () => T): T {
  if (db.isTransaction) return build(); // a rolled-back write also rolls back facts_version, so a value cached inside could be served later
  let n: number;
  try {
    n = (db.prepare(`SELECT (SELECT n FROM main.facts_version) + (SELECT n FROM shared.facts_version) AS n`).get() as { n: number }).n;
  } catch (e) { // a bare test database without the shared schema attached; anything else is a real failure
    if (!String(e).includes('no such table')) throw e;
    n = (db.prepare(`SELECT n FROM facts_version`).get() as { n: number }).n;
  }
  const version = `${n}|${brewingZone()}`;
  let c = caches.get(db);
  if (!c || c.version !== version) caches.set(db, c = { version, entries: new Map() });
  if (!c.entries.has(name)) {
    const v = build();
    c.entries.set(name, process.env.VITEST ? deepFreeze(v) : v);
  }
  return c.entries.get(name) as T;
}

// One row per brewer (method) with a brew, typed as loadFacts does (gearOfRow, brewerType, overrides). Cached (see `cached`).
export const accountBrewerFacts = (db: DatabaseSync): { dripper: string | null; brewerType: BrewerType }[] =>
  cached(db, 'brewers', () => loadBrewerFacts(db));
function loadBrewerFacts(db: DatabaseSync): { dripper: string | null; brewerType: BrewerType }[] {
  // A brew's ticked tools can change its dripper, so brews that tick tools count by (method, ticked set); the rest by method.
  const cols = `m.name AS method, m.preparation_tools AS tools, ${toolColumns()}, m.preparation_style AS style`;
  const join = 'FROM beanconqueror_brews b JOIN beanconqueror_methods m ON m.id = b.preparation_id';
  const ticks = 'EXISTS (SELECT 1 FROM beanconqueror_brew_tools bt WHERE bt.brew_uuid = b.bc_uuid)';
  const rows = db.prepare(
    `SELECT ${cols} ${join} WHERE NOT ${ticks} GROUP BY m.id
     UNION ALL SELECT DISTINCT ${cols} ${join} WHERE ${ticks}`
  ).all() as unknown as (Parameters<typeof gearOfRow>[0] & { style: string | null })[];
  const kinds = loadToolKinds(db), overrides = loadBrewTypeOverrides(db);
  return rows.map((r) => {
    const dripper = gearOfRow(r, kinds, overrides).dripper;
    return { dripper, brewerType: brewerType(r.style, dripper ? overrides.get(dripper) : null) };
  });
}
export const accountBrewerWords = (db: DatabaseSync) => brewerWords(accountBrewerFacts(db));

// Grinder RPM from BQ's grind speed. A grinder whose dial is converted (gear details: rpmConvert Yes)
// maps linearly dial -> RPM, extrapolating past the ends; otherwise the BQ value is the RPM.
export function rpmOf(speed: number | null, adjustable: boolean, fields: GearValues | null): number | null {
  if (!adjustable || !speed || speed <= 0) return null;
  if (fields?.rpmConvert !== 'Yes') return speed;
  const { dialMin, dialMax, rpmMin, rpmMax } = fields as Record<string, number>;
  return rpmMin + ((speed - dialMin) * (rpmMax - rpmMin)) / (dialMax - dialMin);
}

// A grind setting as numbers, for ordering within one grinder; malformed strings are skipped.
export function grindKey(grind: string | null): number[] | null {
  if (!grind || !/^\d+(\.\d+)*$/.test(grind.trim())) return null;
  return grind.trim().split('.').map(Number);
}
// A grind setting as one number, base-1000 per part (2.4.1 → 2.004001), so it orders like the setting.
// ponytail: settings with a part ≥ 1000 or more than 3 parts lose resolution.
export const grindValue = (grind: string | null): number | null => grindKey(grind)?.reduce((s, n, i) => s + n / 1000 ** i, 0) ?? null;

// A brew's or bag's roast as filters and URLs carry it: the number of the step it shows as (#349).
export const roastKey = (x: { roastShown: number | null }): string | null => (x.roastShown == null ? null : roastParam(x.roastShown));
// The same for a level known only by its shown name (boards and groups are keyed by name).
export const roastKeyOf = (xs: readonly { roastLevel: string | null; roastShown: number | null }[], level: string): string | null => {
  const x = xs.find((o) => o.roastLevel === level);
  return x ? roastKey(x) : null;
};

// Days off roast at the brew, minus freezer days before it (an open freeze
// runs to the brew).
export function restDays(roastDate: string | null, frozenStart: string | null, frozenEnd: string | null, brewDate: string): number | null {
  if (!roastDate) return null;
  let rest = daysBetween(roastDate, brewDate);
  if (frozenStart && frozenStart < brewDate) {
    const end = frozenEnd && frozenEnd < brewDate ? frozenEnd : brewDate;
    rest -= Math.max(0, daysBetween(frozenStart, end));
  }
  return rest;
}

// Rest-day buckets (days since roast, freezer-net): Rating by wait, and the On hand age profile.
export const WAIT_BUCKETS: readonly { label: string; max: number }[] = [
  { label: '0–14', max: 14 }, { label: '15–30', max: 30 }, { label: '31–60', max: 60 }, { label: '61–90', max: 90 }, { label: '90+', max: Infinity }
];
// The bucket index of a rest in days; null for no rest or a negative one.
export const waitBucket = (days: number | null): number | null =>
  days === null || days < 0 ? null : WAIT_BUCKETS.findIndex((b) => days <= b.max);

// Where a rest sits against the roaster's suggested window (urgency.ts, shared with the Coffees page's Rest state filter).
export { windowState, type WindowState } from '../urgency';

export const costPerBrew = (dose: number | null, cost: number | null, amountG: number | null): number | null =>
  dose && cost && amountG ? (dose * cost) / amountG : null;

// Bean Conqueror stores times as TEXT seconds, 0 when not entered.
export function seconds(text: string | null): number | null {
  const n = Number(text);
  return text && Number.isFinite(n) && n > 0 ? n : null;
}

export interface WaterProfile {
  calcium: number | null; magnesium: number | null; sodium: number | null; potassium: number | null;
  chloride: number | null; sulfate: number | null; gh: number; kh: number;
  zero?: true; // #198: a blank distilled/RO water, every figure 0 and real
}
// Any new gear field here must also be blanked in loadFactsNoGear.
export interface BrewFact {
  id: number;
  coffeeId: number | null;
  localTime: string; // 'YYYY-MM-DDTHH:mm', Mountain Time
  localDate: string; // 'YYYY-MM-DD'
  backfilled: boolean; // stored on a whole hour (mm:ss 00:00): typed in later; hour charts skip it
  dose: number | null;
  rating: number | null;
  dialRating?: number | null; // Once dialed (onceDialed): a dial-in brew's rating, its `rating` nulled; bagSizes counts it
  roaster: string | null;
  origin: string | null;
  producer?: string | null; // origin details (optional: test factories omit them)
  variety?: string | null;
  region?: string | null;
  processGroup: ProcessGroup;
  roastLevel: string | null; // the account's shown name
  roastShown: number | null; // the step it shows as
  roastDegrees: number | null; // exact, on BQ's 0-5 scale
  decaf: boolean;
  brewer: string | null; // full method name, e.g. "V60 - Cafec Abaca"
  brewerType: BrewerType;
  group: BrewGroup; // brewGroup(brewerType)
  waterG: number | null; // water_amount_g; null when not entered
  ratio: number | null; // water / dose; espresso yield / dose; soup yield / dose when weighed, else water / dose
  yieldG?: number | null; // beverage_quantity > 0 (optional: test factories omit the shot facts)
  preinfusionSeconds?: number | null; // bloom_time, espresso and soup only
  firstDripSeconds?: number | null; // espresso only
  profile?: string | null;
  tds?: number | null;
  ey?: number | null; // extraction_yield_percent > 0
  volumeG?: number | null; // waterG ?? yieldG
  grind: string | null; // grind_setting, trimmed
  rpm?: number | null; // grinder RPM (adjustable grinders only); optional so test factories compile
  dripper: string | null;
  filter: string | null;
  filters?: string[]; // every ticked filter; `filter` is the one when exactly one (optional: test factories omit them)
  tools?: Partial<Record<ToolKind, string[]>>; // every ticked non-filter tool by kind
  burrs?: string[]; // the brew's burr sets: ticked, else the grinder's default that day; empty = stock or no grinder
  grinder: string | null;
  // The name a grind setting compares under (#189): the grinder, split by burr set once it has used two or more. Null: no
  // grinder, or two sets ticked. Read it through grindOf.
  grindOn?: string | null;
  water: string | null;
  waterProfile: WaterProfile | null;
  restDays: number | null;
  costPerBrew: number | null;
  brewTimeSeconds: number | null;
  bloomSeconds: number | null; // null for espresso and soup (see preinfusionSeconds)
  hasNote: boolean; // notes non-blank
  doseBand?: string | null; // the Dose filter's band slug for this brew's group (withDoseBands); unset = the fixed bands
  tempC: number | null; // brew_temperature, °C; null when not entered
  brewIndex: number; // 1-based position within its bag, by time; 0 when no bag
  curve?: CurveFacts | null; // espresso and soup with an uploaded flow (optional: test factories omit it)
  bqBean?: { name: string; roaster: string | null } | null; // the BQ bean, only when it isn't linked to a coffee (Recent shows it)
}
export interface BagFact {
  id: number;
  status: 'backlog' | 'open' | 'archive';
  purchaseDate: string | null; // = roast date
  cost: number | null;
  amountG: number | null;
  roaster: string;
  name: string;
  slug: string | null;
  processing: string | null; // raw label, for process-group links
  origin: string | null;
  producer?: string | null;
  variety?: string | null;
  region?: string | null;
  processGroup: ProcessGroup;
  roastLevel: string | null;
  roastShown: number | null;
  roastDegrees: number | null;
  decaf: boolean;
  frozenStart?: string | null; // freezer span, for rest days of a bag nobody brewed yet
  frozenEnd?: string | null;
  restLow?: number | null; // the roaster's suggested rest window, days
  restHigh?: number | null;
  openedDate?: string | null; // local date the bag was opened (moved to open), when recorded
  firstBrew: string | null; // local dates
  lastBrew: string | null;
  bagRating: number | null; // the coffee's rating (coffeeRating.ts; can be a real 0), else null
  subscriptionId: number | null; // the plan this bag came from, when linked
}

interface BrewRow {
  id: number; bc_created_at: string; dose: number | null; rating: number | null; brew_time: string | null; bloom_time: string | null;
  method: string | null; tools: string | null; ticked: string | null; mtools: string | null; grinder: string | null; water: string | null; water_id: string | null;
  calcium: number | null; magnesium: number | null; sodium: number | null; potassium: number | null; chloride: number | null; sulfate: number | null; notes: string | null;
  water_note: string | null; stored_gh: number | null; stored_kh: number | null;
  coffee_id: number | null; roaster: string | null; origin: string | null; producer: string | null; variety: string | null; region: string | null; processing: string | null; roast_level: string | null; roast_shown: number | null; roast_degrees: number | null;
  decaf: number | null; roast_date: string | null; frozen_start_date: string | null; frozen_end_date: string | null;
  cost: number | null; amount_g: number | null; water_amount_g: number | null; grind_setting: string | null; style: string | null;
  brew_temperature: number | null; grind_speed_rpm: number | null; has_adjustable_speed: number | null; gear_fields: string | null;
  beverage_quantity: number | null; first_drip_time: string | null; profile: string | null; tds_percent: number | null; extraction_yield_percent: number | null;
  bean_name: string | null; bean_roaster: string | null; curve: string | null;
}

interface BagRow {
  id: number; status: BagFact['status']; roaster: string; coffee_name: string; slug: string | null; origin: string | null; producer: string | null; variety: string | null; region: string | null; processing: string | null;
  roast_level: string | null; roast_shown: number | null; roast_degrees: number | null; decaf: number; roast_date: string | null; cost: number | null; amount_g: number | null;
  frozen_start_date: string | null; frozen_end_date: string | null;
  rest_days_low: number | null; rest_days_high: number | null; opened_date: string | null; subscription_id: number | null;
}

// Every brew joined to its bean's coffee, method and water, plus every bag, cached per connection (see `cached`).
// noCost ("Hide costs in stats"): no bag price and no cost per brew, so no tab can compute or show a money figure.
// `coffeeId`: only that coffee's brews and its bag (the coffee page's best brew); unset = the whole account.
export function loadFacts(db: DatabaseSync, noCost = false, coffeeId?: number): { brews: BrewFact[]; bags: BagFact[] } {
  const all = cached(db, `facts:${noCost ? 1 : 0}`, () => buildFacts(db, noCost));
  if (coffeeId === undefined) return all;
  // brewIndex and first/last brew are per coffee, so the slice equals a direct query for that coffee.
  return { brews: all.brews.filter((b) => b.coffeeId === coffeeId), bags: all.bags.filter((b) => b.id === coffeeId) };
}
// The same without gear, for a visitor who may not see it (#326). brewerType and group were worked out before blanking.
export function loadFactsNoGear(db: DatabaseSync, noCost = false): { brews: BrewFact[]; bags: BagFact[] } {
  return cached(db, `facts-nogear:${noCost ? 1 : 0}`, () => {
    const { brews, bags } = loadFacts(db, noCost);
    return {
      brews: brews.map((b): BrewFact => ({
        ...b, brewer: null, dripper: null, filter: null, filters: [], tools: {}, burrs: [], grinder: null, grindOn: null, grind: null, rpm: null, profile: null
      })),
      bags
    };
  });
}
function buildFacts(db: DatabaseSync, noCost: boolean): { brews: BrewFact[]; bags: BagFact[] } {
  const rows = db
    .prepare(
      `SELECT b.id, b.bc_created_at, b.ground_coffee_g AS dose, b.rating, b.brew_time, b.bloom_time, b.brew_temperature,
              m.name AS method, m.preparation_tools AS tools, ${toolColumns()}, g.name AS grinder,
              COALESCE(w.name, b.water) AS water, w.id AS water_id,
              w.calcium, w.magnesium, w.sodium, w.potassium, w.chloride, w.sulfate,
              w.note AS water_note, w.stored_gh, w.stored_kh,
              c.id AS coffee_id, c.roaster, c.origin, c.producer, c.variety, c.region, c.processing, rn.name AS roast_level, rn.shown AS roast_shown, c.roast_degrees, c.decaf, c.roast_date,
              c.frozen_start_date, c.frozen_end_date, c.cost, c.amount_g,
              b.water_amount_g, b.grind_setting, b.notes, m.preparation_style AS style,
              b.grind_speed_rpm, g.has_adjustable_speed, gd.fields AS gear_fields,
              b.beverage_quantity, b.first_drip_time, b.profile, b.tds_percent, b.extraction_yield_percent,
              bean.name AS bean_name, bean.roaster AS bean_roaster, pr.curve
       FROM beanconqueror_brews b
       LEFT JOIN beanconqueror_beans bean ON bean.id = b.bean_id
       LEFT JOIN coffees c ON c.id = bean.coffee_id
       ${ROAST_JOIN}
       LEFT JOIN beanconqueror_methods m ON m.id = b.preparation_id
       LEFT JOIN beanconqueror_grinders g ON g.id = b.mill_id
       LEFT JOIN gear_details gd ON gd.kind = 'grinder' AND gd.name = g.name
       LEFT JOIN beanconqueror_waters w ON w.id = b.water_id
       LEFT JOIN brew_pour_readings pr ON pr.bc_uuid = b.bc_uuid
       ORDER BY b.bc_created_at, b.id`
    )
    .all() as unknown as BrewRow[];

  const kinds = loadToolKinds(db);
  const overrides = loadBrewTypeOverrides(db);
  const grinderBurrs = loadGrinderBurrs(db, kinds);
  const brews = rows.map((r): BrewFact => {
    // bc_created_at is local wall time despite its trailing 'Z' (see bcLocalTime).
    const localTime = bcLocalTime(r.bc_created_at);
    const localDate = localTime.slice(0, 10);
    const waterG = r.water_amount_g && r.water_amount_g > 0 ? r.water_amount_g : null;
    const gear = gearOfRow(r, kinds, overrides);
    const type = brewerType(r.style, gear.dripper ? overrides.get(gear.dripper) : null);
    const group = brewGroup(type);
    const yieldG = r.beverage_quantity && r.beverage_quantity > 0 ? r.beverage_quantity : null;
    const shot = group !== 'filter';
    const dose = r.dose && r.dose > 0 ? r.dose : null;
    const over = group === 'espresso' ? yieldG : group === 'soup' ? (yieldG ?? waterG) : waterG;
    return {
      id: r.id,
      coffeeId: r.coffee_id,
      localTime,
      localDate,
      backfilled: r.bc_created_at.slice(14, 19) === '00:00',
      dose: r.dose,
      rating: r.rating,
      roaster: r.roaster,
      origin: r.origin,
      producer: r.producer,
      variety: r.variety,
      region: r.region,
      processGroup: processGroup(r.processing),
      roastLevel: r.roast_level,
      roastShown: r.roast_shown,
      roastDegrees: r.roast_degrees,
      decaf: r.decaf === 1,
      brewer: r.method,
      brewerType: type,
      group,
      waterG,
      ratio: over && dose ? over / dose : null,
      yieldG,
      preinfusionSeconds: shot ? seconds(r.bloom_time) : null,
      firstDripSeconds: group === 'espresso' ? seconds(r.first_drip_time) : null,
      profile: r.profile?.trim() || null,
      tds: r.tds_percent && r.tds_percent > 0 ? r.tds_percent : null,
      ey: r.extraction_yield_percent && r.extraction_yield_percent > 0 ? r.extraction_yield_percent : null,
      volumeG: waterG ?? yieldG,
      grind: r.grind_setting?.trim() || null,
      rpm: rpmOf(r.grind_speed_rpm, r.has_adjustable_speed === 1, r.gear_fields ? JSON.parse(r.gear_fields) : null),
      ...gear,
      burrs: brewBurrs(gear.tools.burrs ?? [], r.grinder, localDate, grinderBurrs),
      grinder: r.grinder,
      water: r.water,
      waterProfile: !r.water_id ? null
        : isZeroWater(r.water, r.water_note) && ![r.calcium, r.magnesium, r.sodium, r.potassium, r.chloride, r.sulfate, r.stored_gh, r.stored_kh].some(Boolean)
        ? { calcium: 0, magnesium: 0, sodium: 0, potassium: 0, chloride: 0, sulfate: 0, gh: 0, kh: 0, zero: true }
        : {
            calcium: r.calcium, magnesium: r.magnesium, sodium: r.sodium, potassium: r.potassium,
            chloride: r.chloride, sulfate: r.sulfate, gh: generalHardness(r), kh: carbonateHardness(r)
          },
      restDays: restDays(r.roast_date, r.frozen_start_date, r.frozen_end_date, localDate),
      costPerBrew: noCost ? null : costPerBrew(r.dose, r.cost, r.amount_g),
      brewTimeSeconds: seconds(r.brew_time),
      bloomSeconds: shot ? null : seconds(r.bloom_time),
      hasNote: !!r.notes?.trim(),
      tempC: tempC(r.brew_temperature),
      curve: r.curve ? JSON.parse(r.curve) : null,
      bqBean: r.coffee_id === null && r.bean_name ? { name: r.bean_name, roaster: r.bean_roaster?.trim() || null } : null,
      brewIndex: 0
    };
  });
  const seen = new Map<number, number>();
  for (const b of brews) if (b.coffeeId !== null) b.brewIndex = seen.set(b.coffeeId, (seen.get(b.coffeeId) ?? 0) + 1).get(b.coffeeId)!;

  const used = new Map<string, Set<string>>(); // grinder -> the burrs it has ever used, '' = stock
  for (const b of brews) {
    if (b.grinder === null) continue;
    const s = used.get(b.grinder) ?? new Set<string>();
    used.set(b.grinder, s);
    for (const set of b.burrs!.length ? b.burrs! : ['']) s.add(set);
  }
  for (const b of brews) {
    const [set, second] = b.burrs!;
    b.grindOn = b.grinder === null || used.get(b.grinder)!.size < 2 ? b.grinder
      : second ? null : burrLabel(b.grinder, set ?? null);
  }

  const span = new Map<number, { first: string; last: string }>();
  for (const b of brews) {
    if (b.coffeeId === null) continue;
    const s = span.get(b.coffeeId);
    if (s) s.last = b.localDate;
    else span.set(b.coffeeId, { first: b.localDate, last: b.localDate });
  }

  const bagRows = db
    .prepare(`SELECT id, status, roaster, coffee_name, slug, origin, producer, variety, region, processing, rn.name AS roast_level, rn.shown AS roast_shown, roast_degrees, decaf, roast_date, cost, amount_g, frozen_start_date, frozen_end_date,
            rest_days_low, rest_days_high, opened_date, subscription_id FROM coffees c ${ROAST_JOIN}`)
    .all() as unknown as BagRow[];
  const ratings = coffeeRatings(db);
  const bags = bagRows.map((r): BagFact => ({
    id: r.id,
    status: r.status,
    purchaseDate: r.roast_date,
    cost: noCost ? null : r.cost,
    amountG: r.amount_g,
    roaster: r.roaster,
    name: r.coffee_name,
    slug: r.slug,
    processing: r.processing,
    origin: r.origin,
    producer: r.producer,
    variety: r.variety,
    region: r.region,
    processGroup: processGroup(r.processing),
    roastLevel: r.roast_level,
    roastShown: r.roast_shown,
    roastDegrees: r.roast_degrees,
    decaf: r.decaf === 1,
    frozenStart: r.frozen_start_date,
    frozenEnd: r.frozen_end_date,
    restLow: r.rest_days_low,
    restHigh: r.rest_days_high,
    openedDate: r.opened_date && toLocalDate(r.opened_date),
    firstBrew: span.get(r.id)?.first ?? null,
    lastBrew: span.get(r.id)?.last ?? null,
    bagRating: ratings.get(r.id)?.rating?.value ?? null,
    subscriptionId: r.subscription_id
  }));

  return { brews, bags };
}

// A stored brew temperature in °C. 150-212 is read as °F (one decimal); anything else above 100, or ≤ 0, is null.
// ponytail: interim rule until #270 adds an account unit setting.
export function tempC(t: number | null): number | null {
  if (!t || t <= 0) return null;
  if (t >= 150 && t <= 212) return Math.round(((t - 32) * 5 / 9) * 10) / 10;
  return t > 100 ? null : t;
}

export const grindOf = (b: BrewFact): string | null => (b.grindOn === undefined ? b.grinder : b.grindOn);
// The names a brew answers to under the Burrs filter: its sets, or "<grinder> stock burrs" where that grinder is split.
export const burrNames = (b: BrewFact): string[] => {
  if (b.burrs?.length) return b.burrs;
  const on = grindOf(b);
  return on !== null && on !== b.grinder ? [on] : [];
};
// The burrs to show beside the grinder, only where it has two or more sets.
export const burrsOf = (b: BrewFact): string | null =>
  b.grinder === null || grindOf(b) === b.grinder ? null : b.burrs?.join(', ') || 'Stock burrs';

// Groups with at least one brew, most brews first; ties in filter, espresso, soup order.
export function groupsOf(brews: readonly Pick<BrewFact, 'group'>[]): BrewGroup[] {
  const n: Record<BrewGroup, number> = { filter: 0, espresso: 0, soup: 0 };
  for (const b of brews) n[b.group]++;
  return (Object.keys(n) as BrewGroup[]).filter((g) => n[g] > 0).sort((a, b) => n[b] - n[a]);
}

// Runs `run` once per group present (groupsOf order) on that group's brews.
export function byGroup<T>(brews: readonly BrewFact[], run: (brews: BrewFact[], group: BrewGroup) => T): { group: BrewGroup; result: T }[] {
  const parts: Record<BrewGroup, BrewFact[]> = { filter: [], espresso: [], soup: [] };
  for (const b of brews) parts[b.group].push(b);
  return groupsOf(brews).map((group) => ({ group, result: run(parts[group], group) }));
}
