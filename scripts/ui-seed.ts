// Builds the throwaway data dir (shared.db plus the owner's account.db) the UI layout checks run against. Never real data:
// it refuses any path outside .ui-test/. The owner comes from ADMIN_PASSWORD_HASH and OWNER_USERNAME (getSharedDb creates it).
// Usage: npx vite-node --config scripts/vite-node.config.mjs scripts/ui-seed.ts .ui-test/main
import { rmSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { setBrewerType } from '../src/lib/server/brewGear.ts';
import { getDb, setBrewingZone, withAccount, withOwner } from '../src/lib/server/db.ts';
import { getSharedDb } from '../src/lib/server/sharedDb.ts';
import { createAccount } from '../src/lib/server/accounts.ts';
import { setVisibility } from '../src/lib/server/visibility.ts';
import { createCoffee, type NewCoffeeInput } from '../src/lib/server/coffees.ts';
import { setUserKv } from '../src/lib/server/userKv.ts';
import { DEFAULT_RULES } from '../src/lib/pick/rules.ts';
import { createSubscription } from '../src/lib/server/subscriptions.ts';
import { setRoasterImage } from '../src/lib/server/roasterImages.ts';
import { bcTimestamp } from '../src/lib/server/beanConquerorJson.ts';
import { FLOW_STEP_MS, compactFlow } from '../src/lib/server/bcFlow.ts';
import { readStale } from '../src/lib/server/pourReadings.ts';
import { dismissStructure, rematchBrews, saveRecipe } from '../src/lib/server/recipes.ts';
import { draftFromReadings } from '../src/lib/recipes.ts';
import type { PourReading } from '../src/lib/pours.ts';

const path = process.argv[2] ?? '';
if (!resolve(path).startsWith(resolve('.ui-test') + sep)) {
  console.error('ui-seed: path must be under .ui-test/ (got "' + path + '")');
  process.exit(1);
}
rmSync(path, { recursive: true, force: true });
process.env.DATA_DIR = path;
rmSync('.ui-test/screenshots', { recursive: true, force: true });
mkdirSync('.ui-test', { recursive: true });

// Dates count back from the local "now", as the app does (insights/time.ts): bc_created_at is local
// wall time with a fake 'Z' (bcTimestamp). UTC "now" put every brew a day late from 18:00 local.
const day = 24 * 60 * 60 * 1000;
// the local offset, fixed at seed time (wall clock as fake UTC: no DST jumps). The clock keeps
// ticking, so same-day brews of one bean keep distinct timestamps (a unique index).
const toLocal = Date.parse(bcTimestamp(Date.now() / 1000)) - Date.now();
const isoDaysAgo = (n: number) => new Date(Date.now() + toLocal - n * day).toISOString();
const daysAgo = (n: number) => isoDaysAgo(n).slice(0, 10);

const LONG_ROASTER = 'The Extraordinarily Long-Named Specialty Roasting Collective of Portland';
const LONG_NAME = 'Finca El Paraíso Lychee Double Anaerobic Thermal Shock Gesha Lot 42 Competition Reserve';

withOwner(() => {
const db = getDb();
setBrewingZone(db, 'America/Denver'); // the states were drawn in America/Denver; the seed's dates assume it

function coffee(over: Partial<NewCoffeeInput> & Pick<NewCoffeeInput, 'roaster' | 'coffee_name'>) {
  return createCoffee(db, {
    origin: 'Ethiopia',
    roast_level: 'Light',
    processing: 'Washed',
    amount_g: 250,
    cost: 22,
    roast_date: daysAgo(10),
    frozen_start_date: null,
    frozen_end_date: null,
    rest_days_low: 7,
    rest_days_high: 21,
    image_url: null,
    ...over
  });
}

// Status coverage: backlog, frozen backlog, open, archive, so every status
// action button (Open, Freeze, Thaw, Unopen, Archive, Restore, Delete) shows up somewhere.
const long = coffee({ roaster: LONG_ROASTER, coffee_name: LONG_NAME, status: 'open', roast_date: daysAgo(12),
  origin: 'Colombia', processing: 'Double Anaerobic Thermal Shock Natural' });
const decaf = coffee({ roaster: 'Onyx', coffee_name: 'Swiss Water Decaf Colombia Huila', decaf: true, roast_date: daysAgo(5),
  cost: 0 }); // the seed's free bag (Over time names it: "1 free bag not in $/g")
const sey = coffee({ roaster: 'Sey', coffee_name: 'Kenya Kiambu Karindundu AA', roast_date: daysAgo(20) });
coffee({ roaster: 'Sey', coffee_name: 'Kenya Kiambu Karindundu AA', roast_date: daysAgo(20) });
const frozen = coffee({ roaster: 'Moonwake', coffee_name: 'Ethiopia Bensa Bombe', roast_date: daysAgo(40),
  frozen_start_date: daysAgo(30) });
// Moonwake has no image of its own: its cards show only the roaster default.
// A data: URI so the check never needs the network.
setRoasterImage(getSharedDb(), 'Moonwake', 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#6b4f3a"/></svg>'));
coffee({ roaster: 'Hydrangea', coffee_name: 'Colombia Pink Bourbon', status: 'archive', roast_date: daysAgo(90) });
const linked = coffee({ roaster: 'The Picky Chemist', coffee_name: 'El Dorado Double Ferment Gesha', status: 'open',
  roast_date: daysAgo(15) });
// 4:1, so the UI checks can see it isn't cropped (object-fit: contain). The
// worker never fetches data: URIs, so its fill is seeded below.
const WIDE = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="40"><rect width="160" height="40" fill="#f2c14e"/></svg>');
const wide = coffee({ roaster: 'Flower Child', coffee_name: 'Rwanda Gitega Natural', roast_date: daysAgo(9), image_url: WIDE,
  image_source_url: 'https://www.shop.flowerchildcoffee.com/products/rwanda-gitega-natural' });
getSharedDb().prepare(`INSERT INTO image_fills (url, fill, banner) VALUES (?, ?, '#3b2a1a')`).run(WIDE, '#f2c14e');
// Open + linked, so "grams left" shows: "2kg (2kg left)", "999g (999g left)", "1.5kg (1.2kg left)".
const GRAMS_NAMES = {
  big: 'Ethiopia Guji Hambela Natural Bulk Bag',
  under: 'Colombia Inmaculada Sudan Rume Washed',
  part: 'Costa Rica Las Lajas Black Honey Catuai'
};
const grams = {
  big: coffee({ roaster: 'Black & White Coffee Roasters', coffee_name: GRAMS_NAMES.big, status: 'open', amount_g: 2000 }),
  under: coffee({ roaster: 'Prodigal Coffee', coffee_name: GRAMS_NAMES.under, status: 'open', amount_g: 999 }),
  part: coffee({ roaster: 'Passenger Coffee', coffee_name: GRAMS_NAMES.part, status: 'open', amount_g: 1500 })
};

const longPlan = createSubscription(db, { roaster_service: 'A Very Long Subscription Service Name That Keeps Going', subscription_name:
  'Explorer Series: Two Rotating Single Origins Every Other Week', price: 44.5, bag_count: 2, amount_per_bag_g: 250, renewal_day: 15,
  subscription_url: 'https://www.averylongsubscriptionservice.example.com/pages/subscriptions/explorer-series-two-rotating-single-origins' });
createSubscription(db, { roaster_service: 'Ceto', subscription_name: 'Paused Monthly', price: 22, bag_count: 1, amount_per_bag_g: 250,
  renewal_day: 9, subscription_url: 'https://ceto.coffee/products/subscription', paused: 1 });
const seyPlan = createSubscription(db, { roaster_service: 'Sey', subscription_name: null, price: 30, bag_count: 1, amount_per_bag_g: 250,
  renewal_day: 1 });
const link = db.prepare(`UPDATE coffees SET subscription_id = ? WHERE id = ?`);
link.run(seyPlan, sey.id);
link.run(longPlan, long.id);

const now = new Date().toISOString();
const bean = db.prepare(
  `INSERT INTO beanconqueror_beans (id, name, roaster, roast_date, weight_g, cost, decaffeinated, bc_created_at, imported_at)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
);
bean.run('bean-linked', 'El Dorado Double Ferment Gesha', 'The Picky Chemist', daysAgo(15), 250, 30, 0, isoDaysAgo(14), now);
bean.run('bean-twin-1', 'Kenya Kiambu Karindundu AA', 'Sey', daysAgo(20), 250, 24, 0, isoDaysAgo(19), now);
bean.run('bean-twin-2', 'Kenya Kiambu Karindundu AA', 'Sey', daysAgo(20), 250, 24, 0, isoDaysAgo(18), now);
bean.run('bean-likely', 'Rwanda Gitega Natural Anaerobic', 'Flower Child', daysAgo(9), 250, 21, 0, isoDaysAgo(8), now);
bean.run('bean-long', `${LONG_NAME} (second bag)`, LONG_ROASTER, daysAgo(3), 250, 40, 0, isoDaysAgo(2), now);
bean.run('bean-decaf', 'Mountain Water Decaf Peru Cajamarca Organic Fair Trade', null, null, 340, 0, 1, isoDaysAgo(1), now);
// A bag frozen in 3 portions (one row in Not yet tracked). Oldest, so the capped list's rows don't move.
for (const n of [1, 2, 3]) {
  bean.run(`bean-frozen-${n}`, 'Burundi Kayanza Frozen Portions', 'Heart', daysAgo(40), 46.7, 10, 0, isoDaysAgo(30), now);
  db.prepare(`UPDATE beanconqueror_beans SET frozen_group_id = 'seed-bag' WHERE id = ?`).run(`bean-frozen-${n}`);
}
// createDb made this DB with the column already present, so no backfill ran
// and the import's auto-link doesn't apply here: link the one bean explicitly.
// The twins stay unlinked (they show up in Stats → Not yet tracked).
db.prepare(`UPDATE beanconqueror_beans SET coffee_id = ? WHERE id = 'bean-linked'`).run(linked.id);
for (const [key, c] of Object.entries(grams)) {
  bean.run(`bean-${key}`, GRAMS_NAMES[key as keyof typeof grams], null, daysAgo(10), null, null, 0, isoDaysAgo(9), now);
  db.prepare(`UPDATE beanconqueror_beans SET coffee_id = ? WHERE id = ?`).run(c.id, `bean-${key}`);
}
db.prepare(
  `INSERT INTO beanconqueror_bean_origins (bean_id, component_number, country, processing) VALUES (?, 1, ?, ?)`
).run('bean-long', 'Colombia', 'Double Anaerobic Thermal Shock Natural');
db.prepare(`INSERT INTO beanconqueror_methods (id, preparation_method, name, imported_at) VALUES ('m1', 'V60', 'V60', ?)`).run(now);
db.prepare(`UPDATE beanconqueror_methods SET preparation_style = 'POUR OVER' WHERE id = 'm1'`).run();
db.prepare(`INSERT INTO beanconqueror_methods (id, preparation_method, name, preparation_style, imported_at)
  VALUES ('m2', 'CUSTOM_PREPARATION', 'OXO Rapid Brewer', 'ESPRESSO', ?)`).run(now);
setBrewerType(db, 'OXO Rapid Brewer', 'soup'); // BQ styles it ESPRESSO; the filter is a ticked tool (the owner's data after #184)
db.prepare(`INSERT INTO beanconqueror_method_tools (uuid, method_id, name) VALUES ('tool-oxo-aeropress', 'm2', 'Aeropress')`).run();
db.prepare(`INSERT INTO beanconqueror_grinders (id, name, imported_at) VALUES ('g1', 'ZP6 Special', ?)`).run(now);
const brew = db.prepare(
  `INSERT INTO beanconqueror_brews (bc_created_at, bean_id, preparation_id, mill_id, ground_coffee_g, brew_temperature,
     water_amount_g, rating, bean_age_days, imported_at) VALUES (?, ?, 'm1', 'g1', 15, 93, 250, ?, ?, ?)`
);
// bc_created_at is read as wall time (its digits), so write the clock time as-is, whatever the machine's zone.
const atLocal = (n: number, h: number, m: number) => `${daysAgo(n)}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`;
for (let i = 0; i < 8; i++) brew.run(isoDaysAgo(i + 1), 'bean-linked', 6 + (i % 4), 14 - i, now);
// The last is at 04:01, just past the clock records' day start (on the hour counts as typed in later): an unlinked bean always holds Early bird, whatever time the seed runs.
for (let i = 0; i < 3; i++) brew.run(i === 2 ? atLocal(4, 4, 1) : isoDaysAgo(i + 2), 'bean-twin-1', 7, 18 + i, now);
for (let i = 0; i < 2; i++) brew.run(isoDaysAgo(i + 1), 'bean-likely', 8, 7 + i, now);
// Ratings 7-10 (one 10); the first brew is at 05:40 and the second at 23:10 local, for the clock records.
for (let i = 0; i < 20; i++) {
  brew.run(i === 0 ? atLocal(1, 5, 40) : i === 1 ? atLocal(2, 23, 10) : isoDaysAgo(i + 1), 'bean-part', i === 2 ? 10 : 7 + (i % 3), 9, now);
} // 20 × 15g = 300g, plus 60g of soup below; brews 1-24 then get flow-brew dose/water (~378g), see the recipes seed
// Soup: 3 brews of 20g in 100g water.
const soup = db.prepare(
  `INSERT INTO beanconqueror_brews (bc_created_at, bean_id, preparation_id, mill_id, ground_coffee_g, brew_temperature,
     water_amount_g, rating, imported_at) VALUES (?, 'bean-part', 'm2', 'g1', 20, 93, 100, 8, ?)`
);
for (let i = 0; i < 3; i++) soup.run(isoDaysAgo(i + 1), now);
for (const { id } of db.prepare(`SELECT id FROM beanconqueror_brews WHERE preparation_id = 'm2'`).all() as { id: number }[]) {
  db.prepare(`UPDATE beanconqueror_brews SET bc_uuid = ? WHERE id = ?`).run(`brew-soup-${id}`, id);
  db.prepare(`INSERT INTO beanconqueror_brew_tools (brew_uuid, tool_uuid) VALUES (?, 'tool-oxo-aeropress')`).run(`brew-soup-${id}`);
}
// One decaf brew, through a bean linked to the decaf coffee.
bean.run('bean-decaf-linked', 'Swiss Water Decaf Colombia Huila', 'Onyx', daysAgo(5), 250, 22, 1, isoDaysAgo(4), now);
db.prepare(`UPDATE beanconqueror_beans SET coffee_id = ? WHERE id = 'bean-decaf-linked'`).run(decaf.id);
brew.run(isoDaysAgo(3), 'bean-decaf-linked', 8, 2, now);
// Invented bags rated as a whole (a bean rating, no rated brew): the boards' "rated as a whole" fallback.
for (const [i, [name, rating, roaster]] of [['Whole Rated Ethiopia Guji', 5.5, 'Whole Co'], ['Whole Rated Kenya Nyeri', 5, 'The Whole Bean Roasting Collective Co.']].entries()) {
  const c = coffee({ roaster: roaster as string, coffee_name: name as string, origin: i ? 'Kenya' : 'Ethiopia', status: 'open', roast_date: daysAgo(9) });
  bean.run(`bean-whole-${i}`, name, roaster, daysAgo(9), 250, 20, 0, isoDaysAgo(8), now);
  db.prepare(`UPDATE beanconqueror_beans SET coffee_id = ?, rating = ? WHERE id = ?`).run(c.id, rating, `bean-whole-${i}`);
  brew.run(isoDaysAgo(2 + i), `bean-whole-${i}`, null, 7, now);
}
// Insights tab: 3 coffees bought twice (6 archived bags), 6 days each, two cups a day, 25-60 days ago
// (72 brews), with planted effects: second cup +0.5, noted brews −0.15 (too early to tell), second bag of a pair higher,
// Origami days swing ±1.5 (the wildcard, solid over the 2 drippers compared). First cups before 9 am.
db.prepare(`INSERT INTO beanconqueror_methods (id, preparation_method, name, preparation_style, imported_at)
  VALUES ('m3', 'ORIGAMI', 'Origami', 'POUR OVER', ?)`).run(now);
const timed = db.prepare(
  `INSERT INTO beanconqueror_brews (bc_created_at, bean_id, preparation_id, mill_id, ground_coffee_g, brew_temperature,
     water_amount_g, rating, notes, imported_at) VALUES (?, ?, ?, 'g1', 15, 93, 250, ?, ?, ?)`
);
const PAIRS = [['Kurasu', 'Kenya Gichathaini AA', 'Kenya'], ['Luna', 'Ethiopia Hambela Alaka', 'Ethiopia'], ['Rogue Wave', 'Colombia La Palma Skipper', 'Colombia']];
// "Skipper": a keyword-colored coffee name (src/lib/nameColor.ts), checked by the `skip-name-color` tests.

// A1 B1 C1 A2 B2 C2: with the Origami swings, second bags rate 0.5, 0.6 and 0.8 above their first.
const BASE = [7.0, 6.8, 7.2, 8.5, 6.4, 8.5];
const ROAST = [7, 12, 9, 15, 10, 13]; // days roasted before the bag's first brew, so rest days vary
let skipSlug = '';
for (let k = 0; k < 6; k++) {
  const [roaster, name, origin] = PAIRS[k % 3];
  const first = 60 - k * 6;
  const c = coffee({ roaster, coffee_name: name, origin, status: 'archive', roast_date: daysAgo(first + ROAST[k]) });
  if (k === 2) skipSlug = c.slug;
  bean.run(`bean-hl-${k}`, name, roaster, daysAgo(first + ROAST[k]), 250, 22, 0, isoDaysAgo(first), now);
  db.prepare(`UPDATE beanconqueror_beans SET coffee_id = ? WHERE id = ?`).run(c.id, `bean-hl-${k}`);
  for (let j = 0; j < 6; j++) {
    const origami = j % 2 === 1, swing = origami ? ((j + k) % 4 === 1 ? 1.5 : -1.5) : 0;
    for (const cup of [0, 1]) {
      const noted = (j + cup) % 2 === 0;
      const rating = Math.min(9.9, +(BASE[k] + 0.5 * cup - (noted ? 0.15 : 0) + swing).toFixed(2)); // no seeded 10s
      timed.run(cup ? atLocal(first - j, 14, 10) : atLocal(first - j, 8, 20), `bean-hl-${k}`, origami ? 'm3' : 'm1', rating,
        noted ? 'A touch sour' : null, now);
    }
  }
}
// A small origin for the zoomed-map checks (insights-map-zoom-tip): Rwanda, two brews (Medium: outside the Washed · Light filter insights-leaderboards-cut expects empty).
{
  const c = coffee({ roaster: 'Flower Child', coffee_name: 'Rwanda Nyamasheke Washed', origin: 'Rwanda', roast_level: 'Medium', status: 'archive', roast_date: daysAgo(80) });
  bean.run('bean-rw', 'Rwanda Nyamasheke Washed', 'Flower Child', daysAgo(80), 250, 22, 0, isoDaysAgo(70), now);
  db.prepare(`UPDATE beanconqueror_beans SET coffee_id = ? WHERE id = ?`).run(c.id, 'bean-rw');
  for (const d of [70, 69]) timed.run(atLocal(d, 8, 20), 'bean-rw', 'm1', 7.5, null, now);
}
// Rated only before the 2026-06-01 Current-ratings cutoff (insights-overview-rated-before-calibration): Calibrated counts none of them, All of them (enough for Habits' Rating).
{
  const c = coffee({ roaster: 'Early Co', coffee_name: 'Early Rated Peru', origin: 'Peru', status: 'archive', roast_date: '2026-04-25' });
  bean.run('bean-early', 'Early Rated Peru', 'Early Co', '2026-04-25', 250, 20, 0, '2026-05-01T00:00:00.000Z', now);
  db.prepare(`UPDATE beanconqueror_beans SET coffee_id = ? WHERE id = ?`).run(c.id, 'bean-early');
  // No dose, water, temperature or grinder: the lab tabs have nothing to read from these, only the rating counts.
  const early = db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, preparation_id, rating, imported_at) VALUES (?, 'bean-early', 'm1', 7, ?)`);
  for (let d = 10; d < 30; d++) early.run(`2026-05-${d}T08:00:00.000Z`, now);
}
// Brewing lab: 8 archived bags × 32 rated brews, one a day from 132 − 10k days ago (all after the
// 2026-06-01 Current-ratings cutoff, spread over 3+ months for the eras charts), every lab variable
// varied so each chart has solid bands (≥ 3 paired bags, ≥ 30 brews) and pale ones (95+ °C, ZP6, brew #1–9).
// Planted: 91–92 °C +0.4 vs the same bag, Lab Water B +0.3, Origami −0.3. 4 Light + 4 Ultralight,
// Natural / Washed alternating, 2 origins and 2 roasters: every breakdown has rows of ≥ 3 bags.
db.prepare(`INSERT INTO beanconqueror_grinders (id, name, imported_at) VALUES ('g2', 'A4Z (Femobook)', ?)`).run(now);
const water = db.prepare(`INSERT INTO beanconqueror_waters (id, name, calcium, magnesium, sodium, potassium, chloride, sulfate, imported_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
// GH (2.497 Ca + 4.118 Mg): A 74 ppm (60–90), B 124 ppm (90+), C 26 ppm (0–30): three GH bands. Ca/K
// stay non-zero on enough recipes (Mg:Ca: A, C; Mg:K: A, B) for the ratio cards to have 2+ values.
water.run('w1', 'Lab Water A', 10, 12, 0, 8, 30, 20, now);
water.run('w2', 'Lab Water B', 0, 30, 0, 6, 40, 10, now);
water.run('w3', 'Lab Water C', 4, 4, 5, 0, 25, 30, now);
water.run('w4', 'Unfilled water', null, null, null, null, null, null, now); // #198: Account data warning, used by no brew
const method = db.prepare(`INSERT INTO beanconqueror_methods (id, preparation_method, name, preparation_style, imported_at)
  VALUES (?, 'CUSTOM_PREPARATION', ?, 'POUR OVER', ?)`);
method.run('m4', 'V60 - Cafec Abaca', now);
method.run('m5', 'V60 - Sibarist Fast', now);
method.run('m6', 'Origami - Cafec Abaca', now);
// Four more drippers (used by 8 extra brews on the last lab bag, below): the Dripper board has 6 groups, so its Show all appears.
['Kalita', 'Chemex', 'Clever', 'Switch'].forEach((d, i) => method.run(`m${7 + i}`, `${d} - Cafec Abaca`, now));
// Switch (m10) is archived in Bean Conqueror: the Gear trophy case's Retired shelf.
db.prepare(`UPDATE beanconqueror_methods SET bc_archived = 1 WHERE id = 'm10'`).run();
const labBrew = db.prepare(
  `INSERT INTO beanconqueror_brews (bc_created_at, bean_id, preparation_id, mill_id, water_id, ground_coffee_g, brew_temperature,
     water_amount_g, brew_time, bloom_time, grind_setting, rating, imported_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
);
const LAB = [['Light', 'Natural'], ['Light', 'Washed'], ['Ultralight', 'Natural'], ['Ultralight', 'Washed']] as const;
const TEMPS = [91, 92, 94, 88], DOSES = [15, 17, 19], WATERS = ['w1', 'w2', 'w3'], METHODS = ['m4', 'm5', 'm6'];
const TIMES = ['150', '180', '210', '240'], BLOOMS = ['30', '45'];
const labSlugs: string[] = [];
for (let k = 0; k < 8; k++) {
  const [roast_level, processing] = LAB[k % 4];
  const first = 132 - 10 * k;
  const name = `Lab Bag ${k + 1}`;
  const c = coffee({ roaster: k < 4 ? 'Lab Roasters' : 'Other Lab', coffee_name: name, roast_level, processing,
    origin: k % 2 ? 'Kenya' : 'Ethiopia', status: 'archive', roast_date: daysAgo(first + 10) });
  labSlugs.push(c.slug);
  bean.run(`bean-lab-${k}`, name, 'Lab', daysAgo(first + 10), 250, 22, 0, isoDaysAgo(first), now);
  db.prepare(`UPDATE beanconqueror_beans SET coffee_id = ? WHERE id = ?`).run(c.id, `bean-lab-${k}`);
  // Origin details for the Varieties / Producers boards: Lab Farmer A..C own two bags each, D one, Solo (k=7) one no other
  // bag has; Kenya (odd k) regions include a 40+ character top level for the tip's ellipsis.
  db.prepare(`UPDATE coffees SET producer = ?, variety = ?, region = ? WHERE id = ?`).run(
    k === 7 ? 'Lab Farmer Solo' : `Lab Farmer ${'ABCD'[k >> 1]}`, k < 4 ? 'SL28, SL34' : 'Batian',
    k === 7 ? "Kangema, Murang'a Highlands Smallholder Cooperative Zone" : k % 2 ? 'Nyeri' : 'Guji', c.id);
  for (let j = 0; j < 32; j++) {
    const temp = k < 2 && j === 31 ? 96 : TEMPS[j % 4];
    const dose = DOSES[j % 3], w = WATERS[(j + k) % 3], m = METHODS[(j + 2 * k) % 3], zp6 = k === 7 && j % 4 === 0;
    const rating = 7 + (k % 3) * 0.3 + (temp === 91 || temp === 92 ? 0.4 : 0) + (w === 'w2' ? 0.3 : 0) - (m === 'm6' ? 0.3 : 0) + ((j * 7) % 5) * 0.1 - 0.2;
    labBrew.run(atLocal(first - j, 8, 15), `bean-lab-${k}`, m, zp6 ? 'g1' : 'g2', w, dose, temp, dose * (15 + ((j >> 1) % 4)),
      TIMES[(j >> 2) % 4], BLOOMS[j % 2], zp6 ? String(5 + (j % 3) * 0.5) : `1.${6 - Math.floor(j / 8)}.0`, +Math.min(9.9, rating).toFixed(1), now);
  }
}
for (let j = 32; j < 40; j++) // after the bag's 32 brews (the last four a month before: each new dripper has a gap), on the water it already uses
  labBrew.run(atLocal(132 - 70 - j + (j >= 36 ? 28 : 0), 9, 15), 'bean-lab-7', `m${7 + (j % 4)}`, 'g2', WATERS[j % 3], 15, 92, 240, '150', '30', '1.4.0', 6.4 + 0.5 * (j % 4), now);
// Grind speed: g2 is adjustable; its lab brews alternate 750 / 1250 RPM, so every lab bag has both (Gear speeds board and heatmap).
db.prepare(`UPDATE beanconqueror_grinders SET has_adjustable_speed = 1 WHERE id = 'g2'`).run();
db.prepare(`UPDATE beanconqueror_brews SET grind_speed_rpm = CASE WHEN id % 2 THEN 750 ELSE 1250 END WHERE mill_id = 'g2' AND bean_id LIKE 'bean-lab-%'`).run();
// Like-with-like dial-in (Part 4): 18 archived bags, 7 rated brews each, daily from `first` days ago. Two roasters
// × two (roast, process) groups, 9 bags each. Only Light / Ultralight: the mixed-roast nudge needs exactly two levels. Ultralight / Washed bags are right on brew 1; Light / Natural bags (same average, so the mixed-roast nudge stays hidden) start
// low (three 5s) and settle on brew 4, so dial-in by roast and by process both show a spread and some bags are
// rescued. Slow bags brew on the Origami (their swings widen it, keeping the wildcard finding solid), fast ones on
// the V60 (flat ratings). 'Dial Co' rates 1 point above 'Cup Co' everywhere, so likeRoaster has a gap to find.
for (let k = 0; k < 18; k++) {
  const slow = k >= 9, roaster = k % 2 ? 'Cup Co' : 'Dial Co', up = roaster === 'Dial Co' ? 0.5 : -0.5;
  const [roast_level, processing] = slow ? (['Light', 'Natural'] as const) : (['Ultralight', 'Washed'] as const);
  const first = k === 13 ? 30 : 100 - 5 * k, name = `Dial Bag ${k + 1}`; // bag 14 is Cup Co's third in the 1m window: first 35 would leave one brew on its edge, gone once a CI run crosses midnight
  const c = coffee({ roaster, coffee_name: name, roast_level, processing, origin: 'Ethiopia', status: 'archive', roast_date: daysAgo(first + 10) });
  bean.run(`bean-dial-${k}`, name, roaster, daysAgo(first + 10), 250, 22, 0, isoDaysAgo(first), now);
  db.prepare(`UPDATE beanconqueror_beans SET coffee_id = ? WHERE id = ?`).run(c.id, `bean-dial-${k}`);
  db.prepare(`UPDATE coffees SET producer = ?, variety = ?, region = ? WHERE id = ?`).run(
    ['Tamiru Tadesse Tesema', 'Ture Waji', 'Haider Aba Mecha'][k % 3], ['Gesha 1931', 'Landrace', 'Gesha, Pink Bourbon', '74158'][k % 4],
    ['Hambela, Guji', 'Gedeb, Gedeo', 'Sidama'][k % 3], c.id);
  for (let j = 0; j < 7; j++) timed.run(atLocal(first - j, 8, 30), `bean-dial-${k}`, slow ? 'm3' : 'm1', (slow ? (j < 3 ? 5 : 9) : 7.3) + up, null, now);
}
// Thin prior year (recaps): 2 bags, 2 roasters, 20 brews on 8 June days of last local year, 07:00-21:00. Makes /recaps/<Y-1>
// public and gives the thin case. Pushes dataStart back a year (range=all spans it).
const priorYear = Number(daysAgo(0).slice(0, 4)) - 1;
[['Prior Roasters', 'Ethiopia Yore Natural', 'Ethiopia'], ['Yesteryear Coffee', 'Colombia Old Crop', 'Colombia']].forEach(([roaster, name, origin], k) => {
  const c = coffee({ roaster, coffee_name: name, origin, status: 'archive', roast_date: `${priorYear}-05-25` });
  bean.run(`bean-prior-${k}`, name, roaster, `${priorYear}-05-25`, 250, 22, 0, `${priorYear}-06-01T08:00:00.000Z`, now);
  db.prepare(`UPDATE beanconqueror_beans SET coffee_id = ? WHERE id = ?`).run(c.id, `bean-prior-${k}`);
  for (let j = 0; j < 10; j++) { // 4 days for one bag, 4 for the other, 2-3 brews a day
    const d = String(2 + 3 * (j % 4) + k).padStart(2, '0'), h = 7 + Math.round((j * 14) / 9);
    timed.run(`${priorYear}-06-${d}T${String(h).padStart(2, '0')}:${String(10 + j).padStart(2, '0')}:00.000Z`, `bean-prior-${k}`, k ? 'm3' : 'm1', null, null, now); // unrated: the rated-brew lab/sweet-spot states stay as they were
  }
});
// Gear showcase: stored details for a dripper (many fields + photo on a backdrop) and a grinder (two fields), and a grinder
// with a 2-line name and no rated brew (one unrated brew on the unlinked decaf bean, so no coffee page's brew count moves).
const GEAR_IMG = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="40"><rect width="160" height="40" fill="#7fb7a4"/></svg>');
getSharedDb().prepare(`INSERT INTO image_fills (url, fill, banner) VALUES (?, ?, '')`).run(GEAR_IMG, '#7fb7a4');
// Owner curation (roaster images, gear details) lives in shared.db, where the app's owner writes go (curationDb).
const gearRow = getSharedDb().prepare(`INSERT INTO main.gear_details (kind, name, fields, image_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`);
gearRow.run('dripper', 'V60', JSON.stringify({ brand: 'Hario', model: 'V60-02', cost: 24, website: 'https://www.hario.com/v60', shape: 'Conical',
  coneAngle: 60, material: 'Ceramic' }), GEAR_IMG, '2026-09-01T12:00:00.000Z', '2026-10-10T12:00:00.000Z');
gearRow.run('grinder', 'ZP6 Special', JSON.stringify({ brand: 'Timemore', burrSize: 64 }), null, '2026-09-02T12:00:00.000Z', '2026-09-02T12:00:00.000Z');
db.prepare(`INSERT INTO beanconqueror_grinders (id, name, imported_at) VALUES ('g3', 'Comandante C40 MK4', ?)`).run(now);
db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, preparation_id, mill_id, ground_coffee_g, brew_temperature,
  water_amount_g, rating, imported_at) VALUES (?, 'bean-decaf', 'm1', 'g3', 15, 93, 250, NULL, ?)`).run(isoDaysAgo(3), now);
db.prepare(`INSERT INTO app_meta (key, value) VALUES ('beanconqueror_last_imported_at', ?)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(now);

// Account page + recipes: 24 brews (ids 1-24) with real flows from the fixtures (10 bbs, 10 bbj, 3 4sy, 1 bbf), each with its
// fixture's logged water / dose / time so the readings are confident; one orphan flow waits for its brew ("waiting").
const fixture = (n: string) =>
  compactFlow(JSON.parse(readFileSync(new URL(`../src/lib/server/fixtures/bcflow/${n}.json`, import.meta.url), 'utf8')))!;
const LOGGED = { bbs: [295.3, 18, '117'], bbj: [244.7, 15.8, '96'], bbf: [324, 18, '130'], '4sy': [303.3, 18.1, '88'] } as const;
// ids 1-10 bbs, 11-20 bbj (each group needs MIN_GROUP = 10 brews), 21-23 4sy (the recipe's), 24 bbf (dismissed). Brews 1-24 are
// the first linked / twin / likely / Costa Rica brews, none in the Brewing lab's or Dial-in's data.
const PLAN = [...Array(10).fill('bbs'), ...Array(10).fill('bbj'), '4sy', '4sy', '4sy', 'bbf'] as ('bbs' | 'bbj' | '4sy' | 'bbf')[];
const FLOW_UUIDS = PLAN.map((_, i) => `aaaaaaaa-0000-4000-8000-${String(i + 1).padStart(12, '0')}`);
const flow = db.prepare(`INSERT INTO beanconqueror_brew_flows (bc_uuid, format, step_ms, points, weights, uploaded_at) VALUES (?, 1, ${FLOW_STEP_MS}, ?, ?, ?)`);
PLAN.forEach((tag, i) => {
  const [water, dose, time] = LOGGED[tag];
  db.prepare(`UPDATE beanconqueror_brews SET bc_uuid = ?, has_flow_profile = 1, water_amount_g = ?, ground_coffee_g = ?, brew_time = ? WHERE id = ?`)
    .run(FLOW_UUIDS[i], water, dose, time, i + 1);
  const w = fixture(tag).w;
  flow.run(FLOW_UUIDS[i], w.length, JSON.stringify(w), now);
});
// Two of the bbs brews carry the user's tag in their notes (only where the seed left them empty).
db.prepare(`UPDATE beanconqueror_brews SET notes = 'BBS.' WHERE id IN (1, 2) AND notes IS NULL`).run();
flow.run('bbbbbbbb-0000-4000-8000-000000000009', 3, '[0,1,2]', now);
db.prepare(`INSERT INTO app_meta (key, value) VALUES ('visualizer_last_upload_at', ?)`).run(now);
// Recipes: "Seed equal pours" from the 4sy readings (its 3 brews then match it), and the bbf structure dismissed.
readStale(db, -1);
const readingOf = (i: number) => JSON.parse((db.prepare(`SELECT reading FROM brew_pour_readings WHERE bc_uuid = ?`).get(FLOW_UUIDS[i]) as { reading: string }).reading) as PourReading;
const keyOf = (i: number) => (db.prepare(`SELECT structure_key k FROM brew_pour_readings WHERE bc_uuid = ?`).get(FLOW_UUIDS[i]) as { k: string }).k;
const equalDef = draftFromReadings([20, 21, 22].map(readingOf), [null, null, null]);
for (const p of equalDef.pours.slice(0, 2)) p.length = { kind: 'time', targetS: 20, maxS: 30 }; // timed steps: the cards draw bloom bands
equalDef.tempC = 93;
equalDef.notes = 'Rinse the filter';
if (equalDef.pours.length > 3) equalDef.pours[2].length = { kind: 'low' }; // a low-water step: the cards show Low with its tip
const recipeId = saveRecipe(db, { name: 'Seed equal pours', tags: [], def: equalDef });
dismissStructure(db, keyOf(23));
rematchBrews(db);
// Pours tab: two more recipes, logged by a tag in the notes of lab bags 0-5 (roast Light / process Natural, Washed / roaster
// Lab Roasters each reach 3+ bags): per bag two brews of each, high vs low agitation, in the 15-30 day rest band. A tag-logged
// brew needs no reading, so the account page's flow counts stay as they were (its "with notes only" count does not).
const baseDef = draftFromReadings([20, 21, 22].map(readingOf), [null, null, null]);
const loggedRecipe = (name: string, tag: string, agitation: 'high' | 'low') => saveRecipe(db, { name, tags: [tag], def: {
  ...baseDef, pourCount: { min: 9, max: 9 }, pours: Array.from({ length: 9 }, (_, i) => ({ ...baseDef.pours[Math.min(i, baseDef.pours.length - 1)], bloom: i === 0, agitation })) } });
const TAGS = ['seedhigh', 'seedlow'];
// Each logged brew's note also carries a flavor word (two words, 12 brews each, 6 bags): the Pours tab's Words block renders.
const NOTES = ['seedhigh bright', 'seedhigh sweet', 'seedlow bright', 'seedlow sweet'];
loggedRecipe('Seed high agitation', TAGS[0], 'high');
loggedRecipe('Seed low agitation', TAGS[1], 'low');
for (let k = 0; k < 6; k++) {
  const ids = (db.prepare(`SELECT id FROM beanconqueror_brews WHERE bean_id = ? ORDER BY bc_created_at`).all(`bean-lab-${k}`) as { id: number }[]).map((r) => r.id);
  ids.slice(10, 14).forEach((id, i) => db.prepare(`UPDATE beanconqueror_brews SET notes = ? WHERE id = ? AND notes IS NULL`).run(NOTES[i], id));
}
rematchBrews(db);

// Brew now: one coffee with two bags (clones) and 13 brews on two grinders incl. a Best brew and an isolated dripper (Origami),
// plus a coffee from a roaster nobody has brewed.
const BN = { roaster: 'Brew Roasters', coffee_name: 'Brew Seed Ethiopia Guji', origin: 'Ethiopia', processing: 'Natural' };
const bnBags = [coffee({ ...BN, status: 'open', roast_date: daysAgo(25) }), coffee({ ...BN, status: 'open', roast_date: daysAgo(12) })];
bnBags.forEach((c, i) => {
  bean.run(`bean-bn-${i}`, BN.coffee_name, BN.roaster, daysAgo(i ? 12 : 25), 250, 22, 0, isoDaysAgo(i ? 11 : 24), now);
  db.prepare(`UPDATE beanconqueror_beans SET coffee_id = ? WHERE id = ?`).run(c.id, `bean-bn-${i}`);
});
const bnBrew = db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, preparation_id, mill_id, grind_setting, ground_coffee_g,
  brew_temperature, water_amount_g, rating, best_brew, notes, imported_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
for (let j = 0; j < 6; j++) // bag 1 on the ZP6: finer each brew, ratings rise
  bnBrew.run(atLocal(24 - j, 8, 5), 'bean-bn-0', 'm1', 'g1', String(6 - Math.floor(j / 2) * 0.5), 15, 93, 250, 6 + j * 0.5, 0, null, now);
for (let j = 0; j < 4; j++) // bag 2 on the A4Z
  bnBrew.run(atLocal(11 - j, 8, 10), 'bean-bn-1', 'm4', 'g2', `1.${Math.max(5 - j, 3)}.0`, 18, 92, 270, 7 + j * 0.4, j === 3 ? 1 : 0, j === 3 ? 'Try a touch finer next' : null, now);
for (let j = 0; j < 3; j++) // Origami brews (no gear_details row, so isolated)
  bnBrew.run(atLocal(6 - j, 9, 0), 'bean-bn-1', 'm3', 'g2', '1.3.0', 15, 90, 250, 7.5 - j * 0.5, 0, null, now);
// The first three of those A4Z brews carry the "seedlow" tag: logged with "Seed low agitation" (ratio 1:16.8 against their 1:16.7),
// so Brew now's Your brews / As written switch shows for it.
db.prepare(`UPDATE beanconqueror_brews SET notes = 'seedlow' WHERE bean_id = 'bean-bn-1' AND preparation_id = 'm4' AND mill_id = 'g2' AND notes IS NULL AND rating IS NOT NULL`).run();
rematchBrews(db);
// One unrated brew with a second filter on the Origami (brew-now-filter-keeps-dripper picks it: filters follow the dripper).
db.prepare(`INSERT INTO beanconqueror_methods (id, preparation_method, name, preparation_style, imported_at)
  VALUES ('m12', 'CUSTOM_PREPARATION', 'Origami - Sibarist Fast', 'POUR OVER', ?)`).run(now);
bnBrew.run(atLocal(9, 9, 30), 'bean-bn-1', 'm12', 'g2', '1.3.0', 15, 90, 250, null, 0, null, now);
// A method of its own (no other brews) with tools: one brew ticks a catalog filter and a non-catalog tool beside it (an Accessory card, Switch base),
// another ticks two catalog filters (the /gear two-filters line). Unrated, so rated stats stay as they were.
db.prepare(`INSERT INTO beanconqueror_methods (id, preparation_method, name, preparation_style, imported_at)
  VALUES ('m20', 'CUSTOM_PREPARATION', 'Seed Wave', 'POUR OVER', ?)`).run(now);
db.prepare(`INSERT INTO beanconqueror_method_tools (uuid, method_id, name) VALUES ('tool-abaca', 'm20', 'Abaca'), ('tool-abaca-plus', 'm20', 'Abaca+'), ('tool-base', 'm20', 'Switch base')`).run();
bnBrew.run(atLocal(40, 9, 0), 'bean-bn-1', 'm20', 'g2', '1.3.0', 15, 90, 250, null, 0, null, now);
bnBrew.run(atLocal(41, 9, 0), 'bean-bn-1', 'm20', 'g2', '1.3.0', 15, 90, 250, null, 0, null, now);
const waveIds = (db.prepare(`SELECT id FROM beanconqueror_brews WHERE preparation_id = 'm20' ORDER BY id`).all() as { id: number }[]).map((r) => r.id);
db.prepare(`UPDATE beanconqueror_brews SET bc_uuid = 'brew-wave-1' WHERE id = ?`).run(waveIds[0]);
db.prepare(`UPDATE beanconqueror_brews SET bc_uuid = 'brew-wave-2' WHERE id = ?`).run(waveIds[1]);
db.prepare(`INSERT INTO beanconqueror_brew_tools (brew_uuid, tool_uuid) VALUES ('brew-wave-1', 'tool-abaca'), ('brew-wave-1', 'tool-base'), ('brew-wave-2', 'tool-abaca'), ('brew-wave-2', 'tool-abaca-plus')`).run();
// A third grinder with a brew on a linked bag but no grind setting: pickable, with no grind data.
bnBrew.run(atLocal(2, 8, 0), 'bean-bn-1', 'm4', 'g3', null, 15, 93, 250, 7, 0, null, now);
// Brew now marks on bag 2: one linked to the first Origami brew (grind and temp changed), one pending after the last brew.
const bnMark = db.prepare(`INSERT INTO brew_now_marks (coffee_id, marked_at, marked_local, grinder, dripper, filter, suggestion, brew_id, status)
  VALUES (?, ?, ?, 'A4Z (Femobook)', 'Origami', NULL, ?, ?, ?)`);
const gabi = db.prepare(`SELECT id, bc_created_at FROM beanconqueror_brews WHERE preparation_id = 'm3' AND mill_id = 'g2' AND bean_id = 'bean-bn-1' ORDER BY bc_created_at LIMIT 1`).get() as { id: number; bc_created_at: string };
const bnSug = (grind: string, temp: string) => JSON.stringify({ grind, temp: `${temp} °C`, dose: '15 g', recipe: null, water: null });
bnMark.run(bnBags[1].id, now, atLocal(7, 8, 0).slice(0, 16), bnSug('1.4.0', '93'), gabi.id, 'linked');
bnMark.run(bnBags[1].id, now, atLocal(1, 8, 0).slice(0, 16), bnSug('1.2.0', '92'), null, 'pending');
const bnNew = coffee({ roaster: 'Nobody Brewed Roasters', coffee_name: 'Brew Seed Fresh Lot', origin: 'Kenya', processing: 'Washed', status: 'backlog' });
// Origin details on this one bag (others have none); one long value must wrap inside its stat and field.
db.prepare(`UPDATE coffees SET producer = ?, farm = ?, variety = ?, region = ?, elevation = ?, harvest_time = ?, certification = ?, tasting_notes = ?, bean_base_id = ? WHERE id = ?`).run(
  'Ana Maria Gutierrez', 'Finca La Esperanza de los Altos de Huila, Cooperativa Norte', 'SL28, SL34', 'Nyeri', '1,900 - 2,100 masl', 'Nov 2025', 'Organic', 'Peach, Jasmine, Black Tea, A Long Run Of Tasting Notes That Must Wrap Inside Its Stat', 'bb1', bnNew.id);
// The long-named coffee also carries 20 tasting notes (the coffee page banner must hold them all, wrapped).
db.prepare(`UPDATE coffees SET tasting_notes = ? WHERE id = ?`).run(
  'Peach, Jasmine, Black Tea, Bergamot, Honey, Apricot, Blueberry, Milk Chocolate, Cacao Nib, Caramel, Brown Sugar, Almond, Hazelnut, Orange Zest, Lemongrass, Rose, Cherry, Plum, Vanilla, Cardamom', long.id);
// A stored roaster recipe (long unbroken title and snippet) for the never-brewed roaster.
getSharedDb().prepare(`INSERT INTO roaster_recipes (roaster, url, title, snippet, searched_at) VALUES (?, ?, ?, ?, ?)`).run(
  'Nobody Brewed Roasters', 'https://example.com/brew-guide', 'Brew guide: ' + 'Pour-over-recipe-with-a-very-long-title-'.repeat(3),
  '15 g coffee to 250 g water at 93 C. ' + 'Pour in three stages, then swirl and let it drain. '.repeat(5).slice(0, 240), now);

// Espresso (#185): a portafilter method on its own grinder (decimal dial, so no grind warnings), six shots on the unlinked decaf bag
// (no coffee page's brew count moves) with dose / yield / grind, some with time, first drip and temperature, one with a weight curve;
// plus one brew on the soup brewer (m2, full immersion styled ESPRESSO, set to Soup by brew type). The curve shot has pressure too (#190).
db.prepare(`INSERT INTO beanconqueror_methods (id, preparation_method, name, preparation_style, imported_at) VALUES ('m30', 'PORTAFILTER', 'Harbor Twin', 'ESPRESSO', ?)`).run(now);
db.prepare(`INSERT INTO beanconqueror_grinders (id, name, imported_at) VALUES ('g4', 'Corvid 55', ?)`).run(now);
const espBrew = db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, preparation_id, mill_id, grind_setting, ground_coffee_g, brew_temperature,
  brew_time, first_drip_time, beverage_quantity, coffee_type, bc_uuid, has_flow_profile, imported_at) VALUES (?, 'bean-decaf', 'm30', 'g4', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
[[3.2, 18, 99, 28, 6, 54, 'espresso'], [3.4, 18.5, 99, 25, 5, 51.2, 'espresso'], [3, 19, null, null, null, 57, null], [3.2, 18, null, null, null, 36, null],
  [3.6, 18.5, 96, 32, 7, 55, null], [3.2, 18, 99, 27, 6, 52.5, 'espresso']].forEach(([grind, dose, temp, time, drip, out, type], j) => {
  const hasFlow = j === 0;
  espBrew.run(atLocal(4 + j * 2, 7, 30), String(grind), dose, temp, time == null ? null : String(time), drip == null ? null : String(drip), out, type,
    hasFlow ? 'bbbbbbbb-0000-4000-8000-0000000000e1' : null, hasFlow ? 1 : 0, now);
});
// The weight curve: nothing for 6 s, then 54 g by 28 s (a 1:3 shot), four samples a second, in BQ's "<second>.<index>" labels.
// Pressure (#190): a 3bar pre-infusion, up to 9bar by 9s, down to 7.5bar by 26s, off by 29s.
const espBar = (t: number) => t < 1 ? 3 * t : t < 6 ? 3 : t < 9 ? 3 + (t - 6) * 2 : t < 26 ? 9 - ((t - 9) * 1.5) / 17 : Math.max(0, 7.5 - (t - 26) * 2.5);
const espFlow = compactFlow({
  weight: Array.from({ length: 29 * 4 }, (_, k) => ({
    brew_time: `${Math.floor(k / 4)}.${k % 4}`, actual_smoothed_weight: Math.round(Math.max(0, (k / 4 - 6) / 22) ** 1.1 * 540) / 10 })),
  pressureFlow: Array.from({ length: 29 * 4 + 1 }, (_, k) => ({ brew_time: `${Math.floor(k / 4)}.${k % 4}`, actual_pressure: espBar(k / 4) }))
})!;
flow.run('bbbbbbbb-0000-4000-8000-0000000000e1', espFlow.w.length, JSON.stringify(espFlow.w), now);
db.prepare(`UPDATE beanconqueror_brew_flows SET pressure = ? WHERE bc_uuid = 'bbbbbbbb-0000-4000-8000-0000000000e1'`).run(JSON.stringify(espFlow.p));
// Harbor Twin's method tools (#187): a basket, a portafilter, a calibrated tamper, two puck papers (top and bottom: guessed as Filters, like any "paper") and an unguessable name (Halo).
// One shot ticks all of them (both papers, ticked on a shot: not counted as a double filter), one only the basket and portafilter, one only Halo; the other three tick nothing.
db.prepare(`INSERT INTO beanconqueror_method_tools (uuid, method_id, name) VALUES ('tool-ims', 'm30', 'IMS 18g'), ('tool-pf', 'm30', 'Bottomless PF'),
  ('tool-tamp', 'm30', 'Calibrated tamp'), ('tool-paper-top', 'm30', 'Puck paper'), ('tool-paper-bottom', 'm30', 'Puck paper bottom'), ('tool-halo', 'm30', 'Halo')`).run();
const shotIds = (db.prepare(`SELECT id FROM beanconqueror_brews WHERE preparation_id = 'm30' ORDER BY bc_created_at, id`).all() as { id: number }[]).map((r) => r.id);
const tick = db.prepare(`INSERT INTO beanconqueror_brew_tools (brew_uuid, tool_uuid) VALUES (?, ?)`);
shotIds.slice(0, 3).forEach((id, j) => {
  db.prepare(`UPDATE beanconqueror_brews SET bc_uuid = COALESCE(bc_uuid, ?) WHERE id = ?`).run(`brew-shot-${j}`, id);
  const uuid = (db.prepare(`SELECT bc_uuid FROM beanconqueror_brews WHERE id = ?`).get(id) as { bc_uuid: string }).bc_uuid;
  for (const t of j === 0 ? ['ims', 'pf', 'tamp', 'paper-top', 'paper-bottom', 'halo'] : j === 1 ? ['ims', 'pf', 'paper-top'] : ['halo']) tick.run(uuid, `tool-${t}`);
});
db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, preparation_id, mill_id, grind_setting, ground_coffee_g, water_amount_g, rating, imported_at)
  VALUES (?, 'bean-decaf', 'm2', 'g4', '3.0', 18, 120, NULL, ?)`).run(atLocal(5, 16, 40), now);

// A second espresso machine (PR 3 of #188: the Machine and Basket boards need more than one row): three shots on the same grinder and decaf bag,
// the first two ticking a second basket.
db.prepare(`INSERT INTO beanconqueror_methods (id, preparation_method, name, preparation_style, imported_at) VALUES ('m31', 'PORTAFILTER', 'Corvid Duo', 'ESPRESSO', ?)`).run(now);
db.prepare(`INSERT INTO beanconqueror_method_tools (uuid, method_id, name) VALUES ('tool-vst', 'm31', 'VST 20g')`).run();
[[3.1, 20, 54], [3.3, 20, 52], [3.2, 19.5, 50]].forEach(([grind, dose, out], j) => {
  const uuid = `brew-duo-${j}`;
  db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, preparation_id, mill_id, grind_setting, ground_coffee_g, beverage_quantity, bc_uuid, imported_at)
    VALUES (?, 'bean-decaf', 'm31', 'g4', ?, ?, ?, ?, ?)`).run(atLocal(5 + j * 2, 8, 15), String(grind), dose, out, uuid, now);
  if (j < 2) tick.run(uuid, 'tool-vst');
});

// Every open recap year counts as seen and alerted, so the admin "recap is ready" banner and inbox alert stay out of the layout states
// (save.spec.ts deletes the keys to test them).
for (const { y } of db.prepare(`SELECT DISTINCT substr(bc_created_at, 1, 4) AS y FROM beanconqueror_brews WHERE bc_created_at IS NOT NULL`).all() as { y: string }[])
  if (Number(y) < priorYear + 1) for (const k of ['recap_seen', 'recap_alert']) db.prepare(`INSERT OR IGNORE INTO app_meta (key, value) VALUES (?, '1')`).run(`${k}_${y}`); // no banner, no inbox alert

// A saved Pick for me rules profile for the shared-link state (a visitor opens ?profile=Shared+Rules): sorted by name, crit fail off.
setUserKv(db, 'admin', 'pick.profiles', { 'Shared Rules': { ...DEFAULT_RULES, sort: 'name', critFailOn: false }, 'Other Rules': { ...DEFAULT_RULES, sort: 'urgency-asc' } });

// A second account with one coffee of its own: the nav search on its pages must find this, never the owner's coffees.
const other = createAccount(getSharedDb(), { username: 'otheruser', role: 'user' });
const otherCoffee = withAccount(other.id, () => createCoffee(getDb(), { roaster: 'Elsewhere', coffee_name: 'Zanzibar Other Account Lot', origin: 'Tanzania', roast_level: 'Light', processing: 'Washed',
  amount_g: 250, cost: 20, roast_date: daysAgo(10), frozen_start_date: null, frozen_end_date: null, rest_days_low: 7, rest_days_high: 21, image_url: null, status: 'open' }));
// Its Pick and Coffees pages are Public and its Gear is not, with a brewer of its own that must never reach a signed-out Pick page.
setVisibility(getSharedDb(), other.id, 'public', ['coffees', 'pick']);
withAccount(other.id, () => {
  getDb().prepare(`INSERT INTO beanconqueror_methods (id, preparation_method, name, preparation_style, imported_at) VALUES ('o1', 'CUSTOM_PREPARATION', 'Hushbrewer', 'POUR OVER', ?)`).run(now);
  getDb().prepare(`INSERT INTO beanconqueror_brews (bc_created_at, preparation_id, ground_coffee_g, imported_at) VALUES (?, 'o1', 15, ?)`).run(isoDaysAgo(2), now);
});

// One rated shot with a curve on its coffee, for Best brew's shot chart (#190): no count of the owner's moves.
withAccount(other.id, () => {
  const o = getDb();
  o.prepare(`INSERT INTO beanconqueror_beans (id, name, imported_at, coffee_id) VALUES ('o-bean', 'Zanzibar', ?, ?)`).run(now, otherCoffee.id);
  o.prepare(`INSERT INTO beanconqueror_methods (id, preparation_method, name, preparation_style, imported_at) VALUES ('o2', 'PORTAFILTER', 'Harbor Twin', 'ESPRESSO', ?)`).run(now);
  o.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, preparation_id, ground_coffee_g, beverage_quantity, brew_time, rating, bc_uuid, has_flow_profile, imported_at)
    VALUES (?, 'o-bean', 'o2', 18, 54, '28', 8.5, 'bbbbbbbb-0000-4000-8000-0000000000e2', 1, ?)`).run(atLocal(3, 7, 30), now);
  o.prepare(`INSERT INTO beanconqueror_brew_flows (bc_uuid, format, step_ms, points, weights, pressure, uploaded_at) VALUES ('bbbbbbbb-0000-4000-8000-0000000000e2', 1, ${FLOW_STEP_MS}, ?, ?, ?, ?)`)
    .run(espFlow.w.length, JSON.stringify(espFlow.w), JSON.stringify(espFlow.p), now);
  readStale(o, -1);
});

// A public account whose Gear section is private (#326): rated brews on brewers and grinders all named Hush…, which no
// signed-out page may show.
const gearless = createAccount(getSharedDb(), { username: 'gearless', role: 'user' });
setVisibility(getSharedDb(), gearless.id, 'public', ['coffees', 'stats', 'recaps', 'recipes']);
withAccount(gearless.id, () => {
  const g = getDb();
  const method = g.prepare(`INSERT INTO beanconqueror_methods (id, preparation_method, name, preparation_style, imported_at) VALUES (?, 'CUSTOM_PREPARATION', ?, ?, ?)`);
  const brewers = [['h1', 'Hush Cone', 'POUR OVER'], ['h2', 'Hush Flat', 'POUR OVER'], ['h3', 'Hush Steep', 'FULL_IMMERSION']];
  for (const [id, name, style] of brewers) method.run(id, name, style, now);
  g.prepare(`INSERT INTO beanconqueror_grinders (id, name, imported_at) VALUES ('hg1', 'Hush Mill', ?), ('hg2', 'Hush Burr', ?)`).run(now, now);
  const gBean = g.prepare(`INSERT INTO beanconqueror_beans (id, name, imported_at, coffee_id) VALUES (?, ?, ?, ?)`);
  const gBrew = g.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, preparation_id, mill_id, grind_setting, ground_coffee_g,
    water_amount_g, brew_temperature, brew_time, rating, imported_at) VALUES (?, ?, ?, ?, ?, 15, 250, ?, '180', ?, ?)`);
  // Six bags, three last year (for its recap) and three recent: seven brews each, enough for the dial-in charts.
  ([['Northwind Roasting', 'Ethiopia Guji', 'Ethiopia', 'Light', 'Washed'], ['Northwind Roasting', 'Kenya Nyeri', 'Kenya', 'Medium', 'Washed'],
    ['Lantern Coffee', 'Colombia Huila', 'Colombia', 'Light', 'Natural'], ['Lantern Coffee', 'Peru Cusco', 'Peru', 'Medium', 'Honey'],
    ['Fieldhouse', 'Rwanda Huye', 'Rwanda', 'Light', 'Washed'], ['Fieldhouse', 'Guatemala Antigua', 'Guatemala', 'Medium', 'Natural']] as const)
    .forEach(([roaster, name, origin, roast_level, processing], i) => {
      const last = i < 3;
      const roasted = last ? `${priorYear}-0${i * 3 + 2}-01` : daysAgo(70 - (i - 3) * 20);
      const c = createCoffee(g, { roaster, coffee_name: name, origin, roast_level, processing, amount_g: 250, cost: 20, roast_date: roasted,
        frozen_start_date: null, frozen_end_date: null, rest_days_low: 7, rest_days_high: 21, image_url: null, status: last ? 'archive' : 'open' });
      gBean.run(`h-bean-${i}`, name, now, c.id);
      for (let k = 0; k < 7; k++) {
        const at = last ? `${priorYear}-0${i * 3 + 2}-${10 + k * 3}T08:05:00.000Z` : atLocal(58 - (i - 3) * 20 - k * 2, 8, 5);
        gBrew.run(at, `h-bean-${i}`, brewers[(i + k) % 3][0], k % 2 ? 'hg2' : 'hg1', String(20 + (k % 4)), 92 + (k % 3), 6 + ((i + k) % 4), now);
      }
    });
  saveRecipe(g, { name: 'Gearless pours', tags: [], def: { ...equalDef, drippers: ['Hush Cone'] } });
});

writeFileSync('.ui-test/seed.json', JSON.stringify({
  slugs: { long: long.slug, linked: linked.slug, frozen: frozen.slug, wide: wide.slug, decaf: decaf.slug, lab: labSlugs[0], labTwo: labSlugs[7], sey: sey.slug, brew: bnBags[1].slug, brewNew: bnNew.slug, big: grams.big.slug,
    under: grams.under.slug, part: grams.part.slug, skip: skipSlug, shot: otherCoffee.slug },
  shotDay: daysAgo(4), // the owner's shot with a curve, in Recent
  recipes: { bbsKey: keyOf(0), bbjKey: keyOf(10), bbfKey: keyOf(23), recipeId },
  names: { long: LONG_NAME, everyAction: 'Ethiopia Bensa Bombe', ...GRAMS_NAMES }
}));
db.close();
});
console.log(`ui-seed: wrote ${path}`);
