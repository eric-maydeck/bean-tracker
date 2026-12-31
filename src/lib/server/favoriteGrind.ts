import type { DatabaseSync } from 'node:sqlite';
import { gearOfRow, loadToolKinds, toolColumns, type ToolKind } from './brewGear';
import { loadFacts } from './insights/facts.ts';
import { bcLocalTime } from './insights/time';

// The coffee page's "Favorite grind": per grinder used on a coffee's brews, the highest-rated brew's setting (ties: the
// latest brew), and a better-rated brew on that grinder from another bag of the same roaster + name (trimmed,
// case-insensitive), when there is one. Archived brews count, as everywhere else (insights/facts.ts).
// A grinder that has used two or more burr sets gets one entry per set (`on`, facts.ts grindOn); a brew with two ticked is in none.
export type GrindBrew = { setting: string | null; rating: number; dripper: string | null; filter: string | null; date: string };
export type OtherBag = GrindBrew & { slug: string; roastDate: string | null };
export type FavoriteGrind = { grinder: string; on: string; brews: number; best: GrindBrew | null; other: OtherBag | null };

type Row = { id: number; mill: string; grinder: string | null; setting: string | null; rating: number | null; method: string | null; tools: string | null; ticked: string | null; mtools: string | null; at: string; slug: string; roastDate: string | null };

const BREWS = `SELECT b.id, b.mill_id AS mill, g.name AS grinder, b.grind_setting AS setting, b.rating, m.name AS method, m.preparation_tools AS tools, ${toolColumns()},
    b.bc_created_at AS at, c.slug, c.roast_date AS roastDate
  FROM beanconqueror_brews b
  JOIN beanconqueror_beans bean ON bean.id = b.bean_id
  JOIN coffees c ON c.id = bean.coffee_id
  LEFT JOIN beanconqueror_grinders g ON g.id = b.mill_id
  LEFT JOIN beanconqueror_methods m ON m.id = b.preparation_id
  WHERE b.mill_id IS NOT NULL AND `;

const brewOf = (r: Row, kinds: Map<string, ToolKind>): GrindBrew => {
  const { dripper, filter } = gearOfRow(r, kinds);
  return { setting: r.setting, rating: r.rating!, dripper, filter, date: bcLocalTime(r.at).slice(0, 10) };
};
// Highest rating; the latest brew breaks a tie.
const better = (a: Row, b: Row) => b.rating! > a.rating! || (b.rating === a.rating && b.at > a.at);
const bestOf = (rows: Row[]) => rows.reduce<Row | null>((m, r) => (r.rating! > 0 && (!m || better(m, r)) ? r : m), null);

// `noCost`: as the best brew reads the facts, so the two share one cached build.
export function favoriteGrind(db: DatabaseSync, coffeeId: number, noCost = false): FavoriteGrind[] {
  const mine = db.prepare(`${BREWS} c.id = ?`).all(coffeeId) as Row[];
  const others = db
    .prepare(
      `${BREWS} c.id != ? AND lower(trim(c.roaster)) = (SELECT lower(trim(roaster)) FROM coffees WHERE id = ?)
        AND lower(trim(c.coffee_name)) = (SELECT lower(trim(coffee_name)) FROM coffees WHERE id = ?) AND b.rating > 0`
    )
    .all(coffeeId, coffeeId, coffeeId) as Row[];
  const out: FavoriteGrind[] = [];
  const kinds = loadToolKinds(db);
  const grindOn = new Map(loadFacts(db, noCost).brews.map((b) => [b.id, b.grindOn]));
  const onOf = (r: Row) => (r.grinder === null ? 'Unknown grinder' : grindOn.get(r.id) ?? null); // null: two sets ticked
  for (const mill of new Set(mine.map((r) => r.mill))) {
    const ofMill = mine.filter((r) => r.mill === mill);
    for (const on of new Set(ofMill.map(onOf))) {
      if (on === null) continue;
      const rows = ofMill.filter((r) => onOf(r) === on);
      const best = bestOf(rows);
      const rival = bestOf(others.filter((r) => r.mill === mill && onOf(r) === on));
      const beaten = rival && (!best || rival.rating! > best.rating!);
      out.push({
        grinder: rows[0].grinder ?? 'Unknown grinder',
        on,
        brews: rows.length,
        best: best && brewOf(best, kinds),
        other: beaten ? { ...brewOf(rival, kinds), slug: rival.slug, roastDate: rival.roastDate } : null
      });
    }
  }
  // Grinders A to Z, a grinder's sets best first (unrated last), so the first entry with a best is the top grinder's top set.
  return out.sort((a, b) => a.grinder.localeCompare(b.grinder) || (b.best?.rating ?? 0) - (a.best?.rating ?? 0) || a.on.localeCompare(b.on));
}
