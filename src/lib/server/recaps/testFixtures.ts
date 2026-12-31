import type { DatabaseSync } from 'node:sqlite';
import type { BrewFact } from '#lib/server/insights/facts.ts';
import { addDays } from '#lib/server/insights/time.ts';
import type { YearCtx } from './year';

let id = 0;
export const brew = (o: Partial<BrewFact> & { at: string }): BrewFact => {
  const { at, ...rest } = o;
  return {
    id: ++id, coffeeId: 1, localTime: at, localDate: at.slice(0, 10), backfilled: false, dose: 18, rating: 8,
    roaster: 'R', origin: null, processGroup: null, roastLevel: null, decaf: false, brewer: null, brewerType: 'pourover', group: 'filter',
    waterG: 290, ratio: null, grind: null, dripper: null, filter: null, grinder: null, water: null, waterProfile: null,
    restDays: null, costPerBrew: null, brewTimeSeconds: null, bloomSeconds: null, hasNote: false, tempC: null, brewIndex: 0, ...rest
  } as unknown as BrewFact;
};
export const ctx = (brews: BrewFact[], o: Partial<YearCtx> = {}) =>
  ({ year: 2026, period: { start: '2026-01-01', end: '2026-12-31' }, today: '2027-02-01', preview: false, everyBrew: brews, bags: [], brews, scored: brews, size: 2, gearHidden: false,
    get drippers() { return brews.map((b) => b.dripper); }, ...o }) as unknown as YearCtx;
export const days = (from: string, n: number, hh = '09') => Array.from({ length: n }, (_, i) => brew({ at: `${addDays(from, i)}T${hh}:15` }));

// Three brewers on the seeded brews, half on the first: enough for the go-to brewer card and the personality gear traits.
export function seedBrewers(db: DatabaseSync, names = ['Leakcone', 'Leakflat', 'Leakwedge']): void {
  names.forEach((n, i) => db.prepare(`INSERT OR REPLACE INTO beanconqueror_methods (id, name, preparation_style, imported_at) VALUES (?, ?, 'POUR OVER', 'x')`).run(`m${i}`, n));
  db.exec(`UPDATE beanconqueror_brews SET preparation_id = CASE WHEN id % 2 = 0 THEN 'm0' WHEN id % 4 = 1 THEN 'm1' ELSE 'm2' END`);
}
