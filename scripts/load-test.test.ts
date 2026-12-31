import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { levelSeconds, percentile, takeOffline } from './load-test.ts';

it('percentile: nearest rank, any order, empty is NaN', () => {
  const xs = Array.from({ length: 100 }, (_, i) => 100 - i);
  expect([percentile(xs, 50), percentile(xs, 95), percentile([7], 95)]).toEqual([50, 95, 7]);
  expect(percentile([], 95)).toBeNaN();
});

it('levelSeconds: about 100 opens, within 12 to 30 s', () => {
  expect([5, 20, 100].map((u) => levelSeconds(u, 5))).toEqual([30, 25, 12]);
});

it('takeOffline: every remote image points at loopback, other values stay', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE coffees (image_url TEXT);
    INSERT INTO coffees VALUES ('https://roaster.example/a.jpg'), ('http://roaster.example/b.jpg'), ('data:image/png;base64,x'), (''), (NULL)`);
  takeOffline(db);
  expect(db.prepare(`SELECT image_url u FROM coffees`).all().map((r) => r.u)).toEqual(
    ['https://127.0.0.1/roaster.example/a.jpg', 'https://127.0.0.1/roaster.example/b.jpg', 'data:image/png;base64,x', '', null]);
});
