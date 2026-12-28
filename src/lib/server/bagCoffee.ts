// What a waiting Bean Conqueror bag becomes as a coffee. A bag is every bean row sharing bagKey().
import type { DatabaseSync } from 'node:sqlite';
import { wallToInstant } from '../localDate.ts';
import { suggestRest } from '../coffeeFormFill';
import { getUnmatchedBeanConquerorBeans, UNMATCHED_BEAN_WHERE, type UnmatchedBean } from './beanconqueror';
import { bagKey } from './beanConquerorLinks';
import { getDistinctFieldValues, getFillHistory, type FillHistoryRow, type NewCoffeeInput } from './coffees';
import { normalizeRoaster } from './productFill';
import { getRoastLevels } from './roastLevels';
import { standardizeField } from './standards';

export type Stage = 'backlog' | 'open' | 'archive';
export interface ReviewBag extends UnmatchedBean {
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

// The account's spelling of a roaster, else the first one seen here.
function roasterSpeller(db: DatabaseSync): (typed: string) => string {
  const key = (name: string) => {
    // Accents don't tell roasters apart. normalizeRoaster keeps only a-z, so a name with any other letter is compared as typed.
    const plain = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    return (/[^\P{L}a-z]/u.test(plain) ? '' : normalizeRoaster(plain)) || `=${name.trim().toLowerCase()}`;
  };
  const exact = new Set(getDistinctFieldValues(db, 'roaster'));
  const byKey = new Map<string, string>();
  const add = (name: string) => {
    exact.add(name);
    if (!byKey.has(key(name))) byKey.set(key(name), name);
  };
  for (const name of exact) add(name);
  return (typed) => {
    if (exact.has(typed)) return typed;
    const known = byKey.get(key(typed));
    if (known !== undefined) return known;
    add(typed);
    return typed;
  };
}

// Every waiting bag, oldest first (so the oldest names a new roaster), keyed by each of its parts' ids.
export function loadBags(db: DatabaseSync, spell = roasterSpeller(db)): Map<string, Bag> {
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
  levels: Set<string>;
  history: FillHistoryRow[];
  spell: (typed: string) => string;
}
export function bagContext(db: DatabaseSync): BagContext {
  const spell = roasterSpeller(db);
  return { bags: loadBags(db, spell), levels: new Set(getRoastLevels(db).map((l) => l.roast_level)), history: getFillHistory(db), spell };
}

export function getReviewBags(db: DatabaseSync): ReviewBag[] {
  const bags = loadBags(db);
  return getUnmatchedBeanConquerorBeans(db).map((b) => {
    const bag = bags.get(b.id)!;
    const { roaster, stage, weightG, cost } = bag;
    return { ...b, roaster, weightG, cost, stage, noCost: bag.cost === null, reviewed: bag.parts.some((p) => p.reviewed_at !== null) };
  });
}

// Origin, processing and the product link stay blank here: fillBlankCoffeeFields writes them after linking.
export function bagToCoffee(
  db: DatabaseSync,
  bagId: string,
  o: { stage: Stage; roaster: string; gift: boolean },
  now: string,
  ctx: BagContext = bagContext(db)
): NewCoffeeInput {
  const bag = ctx.bags.get(bagId)!;
  const [first] = bag.parts;
  const level = standardizeField('roast_level', first.custom_degree_of_roast);
  const roastLevel = !level.review && level.value && ctx.levels.has(level.value) ? level.value : null;
  const rest = suggestRest(o.roaster, roastLevel, ctx.history);
  const [frozenStart, frozenEnd] = o.stage === 'backlog' || bag.frozen[1] ? bag.frozen : [null, null];
  const instant = (wall: string | null) => (wall ? wallToInstant(wall) : null);
  const opened = instant(bag.firstBrew);
  return {
    roaster: o.roaster,
    coffee_name: first.name,
    origin: null,
    processing: null,
    roast_level: roastLevel,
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
