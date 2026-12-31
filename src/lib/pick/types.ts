export type Category = 'open' | 'backlog' | 'frozen';
export type SortGroup = Category | 'decaf';
export type SortRule = 'urgency-desc' | 'urgency-asc' | 'name' | 'category';
export type Iteration = 'asc' | 'desc' | 'evens' | 'odds' | 'random';
export type Fill = 'wrap' | 'snake' | 'shuffle' | 'cross';
export type Over20 = 'first20' | 'byHand';
export type CritMode = 'spot' | 'specific';
export type Game = 'wheel' | 'd20';

export type Kind = 'coffee' | 'brewer';

/** The rules any kind of item is played by. */
export interface GameRules {
  v: 1;
  critSuccessOn: boolean; // gold crit: 20 on the D20, a gold slice on the wheel
  critSuccessMode: CritMode; // spot = the item in the last spot; specific = the ids below
  critSuccess: number[]; // ids for 'specific' mode
  critFailOn: boolean; // black crit: 1 on the D20, a black slice
  critFailMode: CritMode; // spot = the item in #1
  critFail: number[];
  highestIsCrit: boolean; // spot success with fewer than 20 items: the last one
  fillEnds: boolean; // normal 1 and 20 take part in the fill
  iteration: Iteration;
  fill: Fill;
  repeats: boolean;
}

export interface PickRules extends GameRules {
  categories: Category[];
  includeDecaf: boolean;
  includeFrozenDecaf: boolean; // sub-option of includeDecaf
  sort: SortRule;
  categoryOrder: SortGroup[]; // all four, user order
  over20: Over20;
  excluded: number[]; // coffee ids unchecked by hand
  groupBags: boolean; // bags of one coffee (same name and roaster) are one entry; off = each bag its own
}

/** What the /coffees card shows beyond the basics. */
export interface CoffeeInfo {
  degrees: number; costPerGram: number | null; amountG: number | null; gramsLeft: number | null;
  roastDate: string | null; daysSinceRoast: number | null; drinkAfter: string | null; drinkBefore: string | null;
  status: 'open' | 'backlog' | 'archive';
  // the coffee page's origin details (null = not set)
  producer: string | null; farm: string | null; variety: string | null; region: string | null;
  elevation: string | null; harvestTime: string | null; certification: string | null; tastingNotes: string | null;
}

/** Anything a die or a wheel can pick. */
export interface PickItem { id: number; name: string; sub: string; image: string | null; fill: string | null } // sub: roaster or brand

export interface PickCoffee extends PickItem { // sub = roaster
  slug: string; roaster: string;
  category: Category; decaf: boolean; urgency: number | null;
  origin: string | null; roastLevel: string | null; processing: string | null; // the result card and the out-for-today tip
  info?: CoffeeInfo; // the rest of the /coffees card's fields
}

export type Slot = { n: number; kind: 'item'; id: number }
  | { n: number; kind: 'success' | 'fail' }
  | { n: number; kind: 'crossed' };

export interface WheelSlice { kind: 'item' | 'success' | 'fail'; id?: number; a0: number; a1: number }

export interface Held { ref?: string; name: string } // ref: a coffee id or a gear key; absent = a custom entry
export interface PickResult { id: number; via: 'normal' | 'success' | 'fail'; n?: number; pair?: Held }

export interface D20Pose { pos: [number, number, number]; quat: [number, number, number, number]; sym: number; lensAngle: number }

export interface PickToday {
  v: 1; date: string; // YYYY-MM-DD local
  out: number[]; brewed: number[];
  game: Game; board: Slot[] | null; result: PickResult | null;
  wheelAngle: number; d20Pose: D20Pose | null;
}
