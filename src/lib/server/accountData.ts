// The readable files in the account download (#160). `db` is the account.db snapshot the zip carries, so they agree with
// it: plain tables only, no shared defaults, and values as stored (grams, Celsius).
import type { DatabaseSync } from 'node:sqlite';
import { csvCell } from './audit.ts';
import { bcLocalTime } from './insights/time.ts';
import { subscriptionOf } from './subscriptions.ts';

type Value = string | number | null;
type Row = Record<string, Value>;

const rows = (db: DatabaseSync, sql: string) => db.prepare(sql).all() as Row[];
// Byte order mark and CRLF: what Excel needs to read UTF-8 names.
const csv = (headings: string[], body: Value[][]) => '\uFEFF' + [headings, ...body].map((r) => r.map(csvCell).join(',') + '\r\n').join('');
const yesNo = (v: Value) => (v ? 'yes' : 'no');

/** `home` is the account's site path (/users/<username>), for each coffee's page link. */
export function coffeesCsv(db: DatabaseSync, home: string): string {
  // The account's own list, all 11 steps: a kept half-step name must still find its number.
  const degrees = new Map(rows(db, 'SELECT roast_level, degrees_of_roast FROM roast_levels').map((r) => [r.roast_level, r.degrees_of_roast]));
  const columns: [string, (c: Row) => Value][] = [
    ['Roaster', (c) => c.roaster],
    ['Coffee', (c) => c.coffee_name],
    ['Status', (c) => c.status],
    ['Origin', (c) => c.origin],
    ['Roast level', (c) => c.roast_level],
    ['Roast degree', (c) => degrees.get(c.roast_level as string) ?? null],
    ['Processing', (c) => c.processing],
    ['Decaf', (c) => yesNo(c.decaf)],
    ['Blend', (c) => yesNo(c.blend)],
    ['Bag size (g)', (c) => c.amount_g],
    ['Cost', (c) => c.cost],
    ['Subscription', (c) => subscriptionOf(db, c.subscription_id as number | null)],
    ['Roast date', (c) => c.roast_date],
    ['Frozen from', (c) => c.frozen_start_date],
    ['Frozen until', (c) => c.frozen_end_date],
    ['Rest days (from)', (c) => c.rest_days_low],
    ['Rest days (to)', (c) => c.rest_days_high],
    ['Opened', (c) => c.opened_date],
    ['Archived or moved', (c) => c.moved_date],
    ['Producer', (c) => c.producer],
    ['Farm', (c) => c.farm],
    ['Variety', (c) => c.variety],
    ['Region', (c) => c.region],
    ['Elevation', (c) => c.elevation],
    ['Harvest', (c) => c.harvest_time],
    ['Certification', (c) => c.certification],
    ['Tasting notes', (c) => c.tasting_notes],
    ['Rating (out of 10)', (c) => c.rating],
    ['Comment', (c) => c.rating_comment],
    ['Image address', (c) => c.image_url],
    ['Product address', (c) => c.product_url],
    ['Added', (c) => c.created_at],
    ['Last updated', (c) => c.updated_at],
    ['Page', (c) => (c.slug ? `${home}/coffees/${c.slug}` : null)]
  ];
  return csv(columns.map(([h]) => h), rows(db, 'SELECT * FROM coffees ORDER BY id').map((c) => columns.map(([, get]) => get(c))));
}

/** Dated in the brewing zone, so call inside the account's context. */
export function brewsCsv(db: DatabaseSync): string {
  const columns: [string, string][] = [
    ['Date and time', 'b.bc_created_at'],
    ['Coffee', 'c.coffee_name'],
    ['Roaster', 'COALESCE(c.roaster, bn.roaster)'],
    ['Bean', 'bn.name'],
    ['Method', 'm.name'],
    ['Tools', 'b.preparation_tools'],
    ['Grinder', 'g.name'],
    ['Grind', 'b.grind_setting'],
    ['Dose (g)', 'b.ground_coffee_g'],
    ['Water (g)', 'b.water_amount_g'],
    ['Water profile', 'COALESCE(w.name, b.water)'],
    ['Temperature (C)', 'b.brew_temperature'],
    ['Brew time (s)', 'b.brew_time'],
    ['Bloom (s)', 'b.bloom_time'],
    ['Beverage (g)', 'b.beverage_quantity'],
    ['TDS (%)', 'b.tds_percent'],
    ['Extraction (%)', 'b.extraction_yield_percent'],
    ['Rating', 'b.rating'],
    ['Notes', 'b.notes']
  ];
  const brews = rows(db, `SELECT ${columns.map(([, sql], i) => `${sql} AS c${i}`).join(', ')} FROM beanconqueror_brews b
    LEFT JOIN beanconqueror_beans bn ON bn.id = b.bean_id LEFT JOIN coffees c ON c.id = bn.coffee_id
    LEFT JOIN beanconqueror_methods m ON m.id = b.preparation_id LEFT JOIN beanconqueror_grinders g ON g.id = b.mill_id
    LEFT JOIN beanconqueror_waters w ON w.id = b.water_id ORDER BY b.bc_created_at, b.id`);
  return csv(columns.map(([h]) => h), brews.map((b) => columns.map((_, i) =>
    i === 0 ? bcLocalTime(b.c0 as string).replace('T', ' ') : b[`c${i}`])));
}

// data.json key -> table. Nothing else goes in: app_meta, user_kv and alerts are the site's own.
const TABLES = {
  coffees: 'coffees', beans: 'beanconqueror_beans', beanOrigins: 'beanconqueror_bean_origins', brews: 'beanconqueror_brews',
  brewTools: 'beanconqueror_brew_tools', methods: 'beanconqueror_methods', methodTools: 'beanconqueror_method_tools',
  grinders: 'beanconqueror_grinders', waters: 'beanconqueror_waters', recipes: 'recipes', subscriptions: 'subscriptions',
  gear: 'gear_details', gearNotOwned: 'gear_disowned', brewerTypes: 'brewer_types', toolKinds: 'tool_kinds',
  burrSets: 'grinder_burr_sets', burrDefaults: 'grinder_burr_defaults'
};

/** `sharedGear`: shared.db, for the owner's export only. The owner's gear cards are saved there (curationDb); the
 *  account file's own row wins on the same kind + name. */
export function dataJson(db: DatabaseSync, sharedGear?: DatabaseSync): string {
  const has = db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`);
  const tables = Object.entries(TABLES).map(([key, t]) => [key, has.get(t) ? rows(db, `SELECT * FROM ${t}`) : []]);
  const data: Record<string, unknown> = Object.fromEntries(tables);
  if (sharedGear) {
    const own = data.gear as Row[];
    const both = [...rows(sharedGear, 'SELECT * FROM gear_details'), ...own];
    data.gear = [...new Map(both.map((r) => [`${r.kind}\0${r.name}`, r])).values()];
  }
  return JSON.stringify({ exportedAt: new Date().toISOString(), ...data }, null, 1);
}

export const DATA_README = [
  'Your Bean Tracker data. Passwords and sign-in details are not included.',
  '',
  'Beanconqueror.zip  your latest BQ export (only there once one has been kept at an import)',
  'account.db         your database (SQLite)',
  'brews.csv          one row per brew, for a spreadsheet',
  'coffees.csv        one row per coffee, for a spreadsheet',
  'data.json          coffees, brews, beans, recipes, gear, water and subscriptions as JSON',
  'images/            your pictures',
  '',
  'Weights are in grams, temperatures in Celsius, dates are year-month-day.',
  'Ratings are out of 10 in coffees.csv and data.json.',
  ''
].join('\r\n');
