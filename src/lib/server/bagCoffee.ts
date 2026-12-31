// What a waiting Bean Conqueror bag becomes as a coffee. A bag is every bean row sharing bagKey().
import type { DatabaseSync } from 'node:sqlite';
import { wallToInstant } from '../localDate.ts';
import { suggestRest } from '../coffeeFormFill';
import { UNMATCHED_BEAN_WHERE } from './beanconqueror';
import { bagKey } from './beanConquerorLinks';
import { getDistinctFieldValues, getFillHistory, type FillHistoryRow, type NewCoffeeInput } from './coffees';
import { roasterSpeller } from '../roaster.ts';
import { getRoastNames } from './roastLevels';
import type { RoastNames } from '../roastLevels';
import { standardizeField } from './standards';

export type Stage = 'backlog' | 'open' | 'archive';
// One waiting bag as the review page lists it.
export interface ReviewBag {
  id: string;
  name: string;
  roaster: string | null;
  roastDate: string | null;
  bcCreatedAt: string | null;
  decaffeinated: boolean;
  origin: string | null; // the first component's
  portions: number; // portions of the bag that carry weight
  weightG: number | null;
  cost: number | null;
  stage: Stage;
  noCost: boolean;
  reviewed: boolean;
}

interface Part {
  id: string;
  bag: string;
  name: string;
  roaster: string | null;
  roast_date: string | null;
  custom_degree_of_roast: string | null;
  degree_of_roast: number | null;
  aromatics: string | null;
  decaffeinated: number;
  blend: string | null;
  weight_g: number | null;
  cost: number | null;
  bc_created_at: string | null;
  bc_archived: number;
  frozen_date: string | null;
  unfrozen_date: string | null;
  reviewed_at: string | null;
  first_brew: string | null;
  last_brew: string | null;
}

export interface Bag {
  parts: Part[]; // oldest first: parts[0] stands for the bag, and its id is the bag's
  roaster: string | null; // as it will be stored (roasterSpeller)
  stage: Stage;
  firstBrew: string | null;
  lastBrew: string | null;
  weightG: number | null;
  cost: number | null;
  frozen: [string | null, string | null]; // start and end, when the whole bag agrees
}

// Weight 0 marks a folded original (beanConquerorLinks.ts): it doesn't decide stage or freeze.
function toBag(parts: Part[], spell: (typed: string) => string): Bag {
  const weighted = parts.filter((p) => p.weight_g !== 0);
  const live = weighted.length ? weighted : parts;
  const brewed = parts.flatMap((p) => (p.first_brew ? [p.first_brew, p.last_brew!] : [])).sort();
  const sum = (xs: (number | null)[], places: number) => Number(xs.reduce<number>((a, x) => a + (x ?? 0), 0).toFixed(places)) || null;
  const mixed = weighted.some((p) => !p.cost) && parts.some((p) => p.cost);
  const stage = live.every((p) => p.bc_archived) ? 'archive' : brewed.length ? 'open' : 'backlog';
  const [one] = live;
  const earliest = live.every((p) => p.frozen_date && !p.unfrozen_date) ? live.map((p) => p.frozen_date!).sort()[0] : null;
  const roaster = parts[0].roaster?.trim();
  return {
    parts,
    roaster: roaster ? spell(roaster) : null,
    stage,
    firstBrew: brewed[0] ?? null,
    lastBrew: brewed.at(-1) ?? null,
    weightG: sum(parts.map((p) => p.weight_g), 1),
    cost: mixed ? null : sum(parts.map((p) => p.cost), 2),
    frozen: live.length === 1 && one.frozen_date && one.unfrozen_date ? [one.frozen_date, one.unfrozen_date] : [earliest, null]
  };
}

const accountSpeller = (db: DatabaseSync) => roasterSpeller(getDistinctFieldValues(db, 'roaster'));

// Every waiting bag, oldest first (so the oldest names a new roaster), keyed by each of its parts' ids.
export function loadBags(db: DatabaseSync, spell = accountSpeller(db)): Map<string, Bag> {
  const rows = db
    .prepare(
      `SELECT b.*, ${bagKey('b')} AS bag, r.first_brew, r.last_brew FROM beanconqueror_beans b
       LEFT JOIN (SELECT bean_id, MIN(bc_created_at) AS first_brew, MAX(bc_created_at) AS last_brew
                  FROM beanconqueror_brews GROUP BY bean_id) r ON r.bean_id = b.id
       ${UNMATCHED_BEAN_WHERE}
       ORDER BY b.bc_created_at, b.id`
    )
    .all() as unknown as Part[];
  const byId = new Map<string, Bag>();
  for (const parts of Map.groupBy(rows, (p) => p.bag).values()) {
    const bag = toBag(parts, spell);
    for (const p of parts) byId.set(p.id, bag);
  }
  return byId;
}

// Read once per batch.
export interface BagContext {
  bags: Map<string, Bag>;
  names: RoastNames;
  history: FillHistoryRow[];
  spell: (typed: string) => string;
}
export function bagContext(db: DatabaseSync): BagContext {
  const spell = accountSpeller(db);
  return { bags: loadBags(db, spell), names: getRoastNames(db), history: getFillHistory(db), spell };
}

// Newest bag first, by Bean Conqueror's own creation time (one import shares one imported_at).
export function getReviewBags(db: DatabaseSync): ReviewBag[] {
  const origin = db.prepare(`SELECT country FROM beanconqueror_bean_origins WHERE bean_id = ? ORDER BY component_number LIMIT 1`);
  return [...new Set(loadBags(db).values())]
    .map((bag) => {
      const [first] = bag.parts;
      return {
        id: first.id,
        name: first.name,
        roaster: bag.roaster,
        roastDate: first.roast_date,
        bcCreatedAt: first.bc_created_at,
        decaffeinated: first.decaffeinated === 1,
        origin: (origin.get(first.id) as { country: string | null } | undefined)?.country ?? null,
        portions: bag.parts.filter((p) => p.weight_g !== 0).length,
        weightG: bag.weightG,
        cost: bag.cost,
        stage: bag.stage,
        noCost: bag.cost === null,
        reviewed: bag.parts.some((p) => p.reviewed_at !== null)
      };
    })
    .sort((a, b) => ((a.bcCreatedAt ?? '') < (b.bcCreatedAt ?? '') ? 1 : (a.bcCreatedAt ?? '') > (b.bcCreatedAt ?? '') ? -1 : 0));
}

// BQ's roast number to the nearest half, or its custom text when that names one of the account's levels and the number
// is blank or shows as another one. BQ writes 0 when no roast is set.
function beanRoast(bean: Part, names: RoastNames): { name: string; degrees: number } | null {
  const bq = bean.degree_of_roast ?? 0;
  const half = bq > 0 && bq <= 5 ? Math.round(bq * 2) / 2 : 0;
  const level = half ? names.find((n) => n.degrees === half) : undefined;
  const text = standardizeField('roast_level', bean.custom_degree_of_roast, names.map((n) => n.name));
  const named = !text.review && names.find((n) => n.name === text.value);
  if (named && named.shown !== level?.shown) return { name: named.name, degrees: named.shown };
  return level ? { name: level.name, degrees: level.degrees } : null;
}

// Origin, processing and the rest of the bean's details stay blank here: fillBlankCoffeeFields writes them after linking.
export function bagToCoffee(
  db: DatabaseSync,
  bagId: string,
  o: { stage: Stage; roaster: string; gift: boolean },
  now: string,
  ctx: BagContext = bagContext(db)
): NewCoffeeInput {
  const bag = ctx.bags.get(bagId)!;
  const [first] = bag.parts;
  const roast = beanRoast(first, ctx.names);
  const rest = suggestRest(o.roaster, roast, ctx.history);
  const [frozenStart, frozenEnd] = o.stage === 'backlog' || bag.frozen[1] ? bag.frozen : [null, null];
  const instant = (wall: string | null) => (wall ? wallToInstant(wall) : null);
  const opened = instant(bag.firstBrew);
  return {
    roaster: o.roaster,
    coffee_name: first.name,
    origin: null,
    processing: null,
    roast_level: roast?.name ?? null,
    roast_degrees: roast?.degrees ?? null,
    tasting_notes: standardizeField('tasting_notes', first.aromatics).value,
    amount_g: bag.weightG,
    cost: bag.cost ?? (o.gift ? 0 : null),
    roast_date: first.roast_date,
    frozen_start_date: frozenStart,
    frozen_end_date: frozenEnd,
    rest_days_low: rest?.low ?? null,
    rest_days_high: rest?.high ?? null,
    image_url: null,
    status: o.stage,
    opened_date: o.stage === 'backlog' ? null : (opened ?? (o.stage === 'open' ? now : null)),
    // With no created date either, createCoffee dates the archive now.
    moved_date: o.stage === 'archive' ? instant(bag.lastBrew ?? first.bc_created_at) : null,
    decaf: first.decaffeinated === 1,
    blend: first.blend === 'Blend'
  };
}
