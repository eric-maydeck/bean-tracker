import { describe, it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { schema } from './schema.ts';
import { brewsCsv, coffeesCsv, DATA_README, dataJson } from './accountData.ts';

const fresh = () => {
  const db = new DatabaseSync(':memory:');
  db.exec(schema.replaceAll('main.', ''));
  return db;
};
const coffee = (db: DatabaseSync, name: string) =>
  Number(db.prepare(`INSERT INTO coffees (roaster, coffee_name, roast_level, roast_degrees, slug, created_at, updated_at) VALUES ('R', ?, 'Light', 2.5, 's-' || ?, 'x', 'x')`).run(name, name).lastInsertRowid);
const brew = (db: DatabaseSync, notes: string | null, beanId: string | null = null) =>
  db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, notes, imported_at) VALUES ('2026-01-02T08:30:00.000Z', ?, ?, 'x')`).run(beanId, notes);

/** Minimal RFC 4180 reader, enough to prove a cell round-trips. */
function parse(text: string): string[][] {
  const rows: string[][] = [[]];
  for (const m of text.replace(/^\uFEFF/, '').matchAll(/("(?:[^"]|"")*"|[^",\r\n]*)(,|\r\n)/g)) {
    rows.at(-1)!.push(m[1].startsWith('"') ? m[1].slice(1, -1).replaceAll('""', '"') : m[1]);
    if (m[2] === '\r\n') rows.push([]);
  }
  return rows.slice(0, -1);
}
const records = (text: string) => {
  const [head, ...rows] = parse(text);
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
};

describe('account data files', () => {
  it('csv survives excel', () => {
    const db = fresh();
    const name = 'Café "Ñandú", 🇪🇹';
    coffee(db, name);
    brew(db, '=1+1');
    const csv = coffeesCsv(db, '/users/tester');
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv.endsWith('\r\n')).toBe(true);
    expect(records(csv)[0]).toMatchObject({ Coffee: name, 'Roast degree': '2.5', Page: `/users/tester/coffees/s-${name}` });
    expect(records(brewsCsv(db))[0].Notes).toBe(`'=1+1`);
  });

  it('coffees.csv has a column for every visible coffees column', () => {
    const db = fresh();
    const cols = (db.prepare(`SELECT name FROM pragma_table_info('coffees')`).all() as { name: string }[]).map((c) => c.name);
    const hidden = ['id', 'slug', 'bean_base_id', 'image_source_url', 'drank']; // drank shows as Status
    expect(parse(coffeesCsv(db, ''))[0].length).toBe(cols.length - hidden.length + 1); // + page; roast_degrees shows as Roast degree
  });

  it("has the shown roast name and the exact number, and the account's 11 levels", () => {
    const db = fresh();
    coffee(db, 'C');
    db.exec(`UPDATE coffees SET roast_degrees = 1.5, roast_level = 'stale';
      UPDATE roast_levels SET roast_level = 'My Two' WHERE degrees_of_roast = 2;
      INSERT INTO app_meta (key, value) VALUES ('roast_half_steps', 'up')`);
    expect(records(coffeesCsv(db, ''))[0]).toMatchObject({ 'Roast level': 'My Two', 'Roast degree': '1.5' });
    const levels = JSON.parse(dataJson(db)).roastLevels;
    expect(levels).toHaveLength(11);
    expect(levels).toContainEqual({ degrees_of_roast: 2, roast_level: 'My Two' });
  });

  it('rating and comment are in the download, on 10', () => {
    const db = fresh();
    const id = coffee(db, 'Rated');
    db.prepare(`UPDATE coffees SET rating = 8.5, rating_comment = 'Juicy, again' WHERE id = ?`).run(id);
    const csv = coffeesCsv(db, '');
    const head = parse(csv)[0];
    expect(head.slice(head.indexOf('Tasting notes') + 1, head.indexOf('Tasting notes') + 3)).toEqual(['Rating (out of 10)', 'Comment']);
    expect(records(csv)[0]).toMatchObject({ 'Rating (out of 10)': '8.5', Comment: 'Juicy, again' });
    expect(JSON.parse(dataJson(db)).coffees[0]).toMatchObject({ rating: 8.5, rating_comment: 'Juicy, again' });
    expect(DATA_README).toContain('Ratings are out of 10');
  });

  it('every brew and coffee has a row', () => {
    const db = fresh();
    const id = coffee(db, 'Used');
    coffee(db, 'Unused');
    db.prepare(`INSERT INTO beanconqueror_beans (id, name, roaster, coffee_id, imported_at) VALUES ('b', 'Bean', 'BR', ?, 'x')`).run(id);
    brew(db, 'linked', 'b');
    brew(db, 'no bean');
    expect(records(coffeesCsv(db, '')).map((r) => r.Coffee)).toEqual(['Used', 'Unused']);
    expect(records(brewsCsv(db)).map((r) => [r.Coffee, r.Roaster, r.Bean, r.Notes])).toEqual([['Used', 'R', 'Bean', 'linked'], ['', '', '', 'no bean']]);
  });

  it('data.json holds no settings or credentials', () => {
    const db = fresh();
    coffee(db, 'C');
    db.prepare(`INSERT INTO app_meta (key, value) VALUES ('upload_key', 'token')`).run();
    db.prepare(`INSERT INTO user_kv VALUES ('1', 'password', '"totp"', 'x')`).run();
    const text = dataJson(db);
    const data = JSON.parse(text);
    expect(Object.keys(data)).toEqual(['exportedAt', 'coffees', 'beans', 'beanOrigins', 'brews', 'brewTools', 'methods', 'methodTools', 'grinders', 'waters',
      'recipes', 'subscriptions', 'gear', 'gearNotOwned', 'brewerTypes', 'toolKinds', 'burrSets', 'burrDefaults', 'roastLevels']);
    expect(data.coffees[0].coffee_name).toBe('C');
    for (const bad of ['password', 'totp', 'token', 'upload_key']) expect(text).not.toContain(bad);
  });
});
