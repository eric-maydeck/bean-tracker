// Which coffee on the site a Bean Conqueror bag is, if any. Pure and
// client-safe: the server suggests with it, and so does the review page.

// Beyond this many days apart, two same-roaster same-ish-name entries are
// treated as separate purchases, not a formatting-only duplicate of the
// same bag — confirmed against real data: this user's genuine repurchases
// of the same coffee are always weeks-to-months apart (one case: the same
// coffee bought 3 separate times), while true duplicates caused by
// inconsistent recording between Bean Conqueror and this site are same-day
// or off by at most a couple of days.
const LIKELY_MATCH_DATE_WINDOW_DAYS = 7;

function normalizeForMatch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // strip diacritics: "Corazón" -> "Corazon"
    .normalize('NFC') // recompose what was not stripped (kana voicing marks, Hangul)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

// Small hand-rolled edit distance — no fuzzy-matching dependency justified
// for comparing a handful of short coffee names per import.
function levenshteinDistance(a: string, b: string): number {
  const dp: number[][] = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[a.length][b.length];
}

// Both names already normalized.
// Exact-after-normalizing (accents/case/punctuation) or one name containing
// the other (a country/varietal prefix or suffix one side omits) catch most
// real duplicates outright; the similarity ratio on top only exists to
// catch a single-character typo ("Boquette"/"Boquete") that's neither.
// Deliberately does NOT try to bridge reordered/inserted words (e.g.
// "Mejorada #4732" vs "Natural Mejorada") — false negatives here just leave
// a candidate unflagged (same as today), while a looser rule risks flagging
// two genuinely different processing lots ("... Gesha Washed" vs "...
// Gesha Natural") as a likely match, which is the worse failure mode.
function namesLikelyMatch(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b || a.includes(b) || b.includes(a)) return true;
  const longest = Math.max(a.length, b.length);
  const similar = (distance: number) => 1 - distance / longest >= 0.9;
  // The distance is at least the length difference: skip the table when that alone rules it out.
  return similar(Math.abs(a.length - b.length)) && similar(levenshteinDistance(a, b));
}

export interface LikelyMatchCandidate {
  slug: string;
  coffee_name: string;
  roaster: string;
  roast_date: string | null;
  status: string;
}

function daysBetween(a: string, b: string): number {
  const msPerDay = 24 * 60 * 60 * 1000;
  return Math.abs(new Date(a).getTime() - new Date(b).getTime()) / msPerDay;
}

type Named<T> = { coffee: T; name: string }; // name normalized

// Among one roaster's coffees. Ranks a same-ish-name coffee with a real roast
// date within the window above the best real-date match found so far, but a
// missing roast date on either side (some older Bean Conqueror beans have none)
// still qualifies as a fallback — it's just outranked by any candidate we
// can actually confirm is close in time.
function closest<T extends LikelyMatchCandidate>(name: string, roastDate: string | null, candidates: Named<T>[]): T | null {
  let best: T | null = null;
  let bestScore = Infinity;
  for (const { coffee, name: coffeeName } of candidates) {
    let score = LIKELY_MATCH_DATE_WINDOW_DAYS;
    if (roastDate && coffee.roast_date) {
      score = daysBetween(roastDate, coffee.roast_date);
      if (score > LIKELY_MATCH_DATE_WINDOW_DAYS) continue;
    }
    if (score < bestScore && namesLikelyMatch(name, coffeeName)) {
      bestScore = score;
      best = coffee;
    }
  }
  return best;
}

export function findLikelyMatch<T extends LikelyMatchCandidate>(
  bean: { name: string; roaster: string | null; roastDate: string | null },
  coffees: T[]
): T | null {
  if (!bean.roaster) return null;
  const roaster = normalizeForMatch(bean.roaster);
  const candidates = coffees
    .filter((c) => normalizeForMatch(c.roaster) === roaster)
    .map((c) => ({ coffee: c, name: normalizeForMatch(c.coffee_name) }));
  return closest(normalizeForMatch(bean.name), bean.roastDate, candidates);
}

export interface MatchBag {
  id: string;
  name: string;
  roaster: string | null;
  roastDate: string | null;
  bcCreatedAt: string | null;
}

export interface MatchCoffee {
  id: number;
  slug: string;
  roaster: string;
  coffee_name: string;
  roast_date: string | null;
  status: string;
  created_at: string;
  has_bag: boolean;
}

export type BagMatch =
  | { kind: 'new' }
  | { kind: 'link'; coffeeId: number; strong: boolean; competing: boolean }
  | { kind: 'have'; coffeeId: number | null }; // null = twin of another waiting bag

const older = (a: MatchBag, b: MatchBag) => (a.bcCreatedAt ?? '').localeCompare(b.bcCreatedAt ?? '') || a.id.localeCompare(b.id);

export const suggestionOf = (match: BagMatch): number | null => (match.kind === 'link' ? match.coffeeId : null);

export function classifyBags(bags: MatchBag[], coffees: MatchCoffee[]): Map<string, BagMatch> {
  // ponytail: quadratic within one roaster (about 350 ms for 1,327 bags and coffees
  // all under one); index by name if that ever matters.
  const byRoaster = new Map<string, { free: Named<MatchCoffee>[]; taken: Named<MatchCoffee>[] }>();
  for (const coffee of coffees) {
    const roaster = normalizeForMatch(coffee.roaster);
    let group = byRoaster.get(roaster);
    if (!group) byRoaster.set(roaster, (group = { free: [], taken: [] }));
    // "Already have it" needs both dates, so an undated tracked coffee never counts.
    if (!coffee.has_bag) group.free.push({ coffee, name: normalizeForMatch(coffee.coffee_name) });
    else if (coffee.roast_date) group.taken.push({ coffee, name: normalizeForMatch(coffee.coffee_name) });
  }

  const out = new Map<string, BagMatch>();
  const winners = new Map<number, { match: BagMatch & { kind: 'link' }; gap: number }>();
  const newBags = new Set<string>(); // roaster, name and roast date of each dated new bag
  // Oldest first: a tie stays with the earlier bag, and a twin sees its elder.
  for (const bag of [...bags].sort(older)) {
    if (!bag.roaster) {
      out.set(bag.id, { kind: 'new' });
      continue;
    }
    const roaster = normalizeForMatch(bag.roaster);
    const name = normalizeForMatch(bag.name);
    const group = byRoaster.get(roaster);

    const free = group && closest(name, bag.roastDate, group.free);
    if (free) {
      const dated = !!(bag.roastDate && free.roast_date);
      const gap = dated ? daysBetween(bag.roastDate!, free.roast_date!) : Infinity;
      const match = { kind: 'link' as const, coffeeId: free.id, strong: dated, competing: false };
      const winner = winners.get(free.id);
      if (winner && gap >= winner.gap) match.competing = true;
      else {
        if (winner) winner.match.competing = true;
        winners.set(free.id, { match, gap });
      }
      out.set(bag.id, match);
      continue;
    }

    const taken = group && bag.roastDate ? closest(name, bag.roastDate, group.taken) : null;
    if (taken) {
      out.set(bag.id, { kind: 'have', coffeeId: taken.id });
      continue;
    }

    // Only emoji or punctuation normalizes to nothing, which says nothing about sameness.
    const twinKey = roaster && name && bag.roastDate ? JSON.stringify([roaster, name, bag.roastDate]) : null;
    if (twinKey && newBags.has(twinKey)) {
      out.set(bag.id, { kind: 'have', coffeeId: null });
      continue;
    }
    if (twinKey) newBags.add(twinKey);
    out.set(bag.id, { kind: 'new' });
  }
  return out;
}

export const needsDecision = (m: BagMatch, roaster: string | null): boolean =>
  !roaster || m.kind === 'have' || (m.kind === 'link' && (!m.strong || m.competing));
