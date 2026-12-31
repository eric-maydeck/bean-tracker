import { describe, it, expect } from 'vitest';
import { suggest, dosePlan, thisCoffeeSummary, tierOf, grindStep, similarCoffees, type Gear, type RecipeChoice } from './suggest';
import type { BrewRow, CoffeeDetails, GearClass } from './load';
import { burrLabel } from '#lib/grindOn.ts';

let id = 0;
const brew = (o: Partial<BrewRow> = {}): BrewRow => ({
  id: ++id, coffeeId: 1, slug: 's1', roaster: 'Sey', coffeeName: 'Kiambu', origin: 'Kenya', processGroup: 'Washed', roastLevel: 'Light',
  localTime: '2026-10-01T08:00', restDays: 10, grinder: 'ZP6', grind: '5.5', grindNum: 5.005, dripper: 'V60', filter: 'Cafec Abaca',
  tempC: 94, dose: 15, waterG: 250, water: 'Third Wave', recipeId: 1, recipeName: 'Rec One', rating: 7, best: false, notes: null,
  decaf: false, grinderArchived: false, grinderGone: false, dripperArchived: false, filterArchived: false, ...o
});
const target: CoffeeDetails = { id: 1, slug: 's1', roaster: 'Sey', coffeeName: 'Kiambu', roastDate: null, restDays: 10, gramsLeft: 100,
  processing: 'Washed', origin: 'Kenya', roastLevel: 'Light', decaf: false, status: 'open' };
const gc: GearClass = {
  dripper: (n) => (n === 'V60' || n === 'CT62' ? 'cone' : (n ?? '')),
  filter: (n) => (n === 'Sibarist Fast' ? n : !n ? '' : 'any')
};
const gear: Gear = { grinder: 'ZP6', dripper: 'V60', filter: 'Cafec Abaca' };
const run = (rows: BrewRow[], g: Gear = gear, t = target, doses = [15, 18, 20]) => suggest(t, rows, g, gc, doses, '2026-10-28');
const get = (s: ReturnType<typeof run>, k: string) => s.rows.find((r) => r.setting === k)!;

describe('tiers', () => {
  it('clone is 1; same roaster + origin/process 2; same roaster otherwise 3; other roaster same pg+roast 4; rest 5', () => {
    expect(tierOf(target, brew({ roaster: ' sey ', coffeeName: 'KIAMBU', coffeeId: 2 }))).toBe(1);
    expect(tierOf(target, brew({ coffeeName: 'Other' }))).toBe(2);
    expect(tierOf(target, brew({ coffeeName: 'Other', origin: 'Peru', processGroup: 'Natural' }))).toBe(3);
    expect(tierOf(target, brew({ roaster: 'Tim', coffeeName: 'X', origin: 'Peru' }))).toBe(4);
    expect(tierOf({ ...target, processing: 'Washed', roastLevel: 'Light/Medium' }, brew({ roaster: 'Tim', coffeeName: 'X', roastLevel: 'Light/Medium' }))).toBe(4);
    expect(tierOf(target, brew({ roaster: 'Tim', coffeeName: 'X', roastLevel: 'Dark' }))).toBe(5);
  });
  it('decaf is a similarity key for tier 4', () => {
    expect(tierOf(target, brew({ roaster: 'Tim', coffeeName: 'X', decaf: true }))).toBe(5);
    expect(tierOf({ ...target, decaf: true }, brew({ roaster: 'Tim', coffeeName: 'X', decaf: true }))).toBe(4);
  });
  const clones = (temps: number[]) => temps.map((tempC) => brew({ tempC }));
  it('tier 1 beats tier 2 when it has 3 brews', () => {
    const s = run([brew({ tempC: 92, coffeeId: 2, coffeeName: 'Other' }), ...clones([95, 95, 95])]);
    expect(get(s, 'temp')).toMatchObject({ tier: 1, value: '95°C', confidence: 'high', reason: 'Median 95°C of 3 brews, this coffee' });
    expect(s.basis).toBe('Based on 3 brews of this coffee.');
    expect(s.basisCoffees).toEqual([{ slug: 's1', name: 'Kiambu', roaster: 'Sey', brews: 3 }]);
  });
  it('a thin tier pools down at half weight; the reason names the mix; confidence follows the winning tier', () => {
    const s = run([brew({ tempC: 95 }), brew({ tempC: 90, coffeeId: 2, coffeeName: 'Other' }), brew({ tempC: 90, coffeeId: 2, coffeeName: 'Other' }),
      brew({ tempC: 80, coffeeId: 3, roaster: 'Tim', coffeeName: 'T' })]);
    const t = get(s, 'temp');
    expect(t).toMatchObject({ tier: 1, confidence: 'moderate', reason: 'Median 90°C of 3 brews, 1 this coffee + 2 same roaster, alike' });
    expect(t.evidence).toHaveLength(3);
  });
  it('decaf brews weigh double in the same-roaster tiers and half when they differ', () => {
    const rows = [brew({ coffeeName: 'A', coffeeId: 2, tempC: 90, decaf: true }), brew({ coffeeName: 'B', coffeeId: 3, tempC: 96 }), brew({ coffeeName: 'C', coffeeId: 4, tempC: 96 })];
    expect(get(run(rows, gear, { ...target, decaf: true }), 'temp').value).toBe('90°C');
    expect(get(run(rows), 'temp').value).toBe('96°C');
  });
  it('confidence labels: low for similar coffees, guess for the rest', () => {
    const sim = [1, 2, 3].map((i) => brew({ roaster: 'Tim', coffeeName: `X${i}`, coffeeId: 10 + i }));
    expect(get(run(sim), 'temp').confidence).toBe('low');
    expect(get(run([brew({ roaster: 'Tim', coffeeName: 'Y', roastLevel: 'Dark' })]), 'temp').confidence).toBe('guess');
  });
  it('temps follow the process group: same process counts double, and the synopsis says how they differ', () => {
    const rows = [brew({ coffeeName: 'A', coffeeId: 2, tempC: 92, processGroup: 'Natural' }), brew({ coffeeName: 'B', coffeeId: 3, tempC: 95 }), brew({ coffeeName: 'C', coffeeId: 4, tempC: 95 })];
    const t = get(run(rows, gear, { ...target, processing: 'Natural' }), 'temp');
    expect(t.value).toBe('92°C');
    expect(t.synopsis.join(' ')).toMatch(/Your natural coffees ran about 3°C cooler than washed ones/);
  });
});

describe('grind', () => {
  it('both lists of other grinders keep one no longer owned, flagged; one only archived stays out of On your other grinders', () => {
    const rows = [brew(), brew({ grinder: 'A4Z', grind: '1.4.5' }), brew({ grinder: 'Old', grind: '20', grinderArchived: true }),
      brew({ grinder: 'Sold', grind: '30', grinderArchived: true, grinderGone: true })];
    const flags = (l: { grinder: string; gone?: boolean }[]) => Object.fromEntries(l.map((x) => [x.grinder, !!x.gone]));
    expect(flags(run(rows).otherGrinders)).toEqual({ A4Z: false, Sold: true });
    expect(flags(get(run(rows, { ...gear, grinder: 'Nope' }), 'grind').reference!)).toEqual({ ZP6: false, A4Z: false, Old: false, Sold: true });
  });
  it('uses only the chosen grinder; no rows → null with reference, other rows filled', () => {
    const s = run([brew({ grinder: 'A4Z', grind: '1.4.5' }), brew({ grinder: 'A4Z', grind: '1.5.0', rating: 9 })]);
    const g = get(s, 'grind');
    expect(g).toMatchObject({ value: null, reason: 'No data on this grinder yet', tier: null });
    expect(g.reference).toEqual([{ grinder: 'A4Z', grind: expect.stringMatching(/^1\.\d\.\d$/), gone: false }]);
    expect(get(s, 'temp').value).toBe('94°C');
  });
  it('a grinder with brews but none on this dripper says so; no brews at all keeps the old copy', () => {
    const rows = [brew(), brew({ grinder: 'A4Z', dripper: 'Graycano' })];
    expect(get(run(rows, { ...gear, dripper: 'Graycano', filter: 'Cafec Abaca' }), 'grind')).toMatchObject({ value: null, reason: 'No Graycano brews on this grinder yet' });
    expect(get(run(rows, { ...gear, grinder: 'Nope' }), 'grind').reason).toBe('No data on this grinder yet');
  });
  it('a missing grind counts as a guess in the footer confidence', () => {
    const rows = [1, 2, 3].map(() => brew());
    expect(run(rows).confidence).toBe('high');
    expect(run(rows, { ...gear, grinder: 'Nope' }).confidence).toBe('guess');
  });
  const series = (ratings: number[], best = -1) => ratings.map((rating, i) =>
    brew({ grind: (6.5 - i * 0.2).toFixed(1), rating, best: i === best, localTime: `2026-10-0${i + 1}T08:00` }));
  it('rising ratings as grind goes lower, best at the lowest → a range down to one step past it', () => {
    const rows = series([5, 6, 7, 8, 9], 4);
    expect(grindStep(rows, 'ZP6')).toBeCloseTo(0.2);
    const g = get(run(rows), 'grind');
    expect(g.value).toBe('5.5–5.7');
    expect(g.reason).toBe('Best at 5.7; down to 5.5 for more sweetness');
    expect(g.reason.length).toBeLessThanOrEqual(60);
    expect(g.synopsis.join(' ')).toMatch(/over-extraction/);
  });
  it('ratings rising with coarser grinds → best up to one step coarser, with the clarity reason', () => {
    const rows = [5, 6, 7, 8, 9].map((rating, i) => brew({ grind: (1.2 + i * 0.1).toFixed(1), rating, best: i === 4, localTime: `2026-10-0${i + 1}T08:00` }));
    const g = get(run(rows), 'grind');
    expect(g.value).toBe('1.6–1.7');
    expect(g.reason).toBe('Best at 1.6; up to 1.7 for more clarity');
    expect(g.synopsis.join(' ')).toMatch(/under-extraction/);
  });
  it('a larger suggested dose than the evidence says so, and brews with a near dose count more', () => {
    const rows = [brew({ dose: 15, grind: '5.0' }), brew({ dose: 15, grind: '5.0' }), brew({ dose: 21, grind: '6.0' }), brew({ dose: 21, grind: '6.0' })];
    const big = run(rows.slice(0, 2), gear, target, [20]);
    expect(get(big, 'dose').value).toMatch(/^20g/);
    expect(get(big, 'grind').synopsis.join(' ')).toMatch(/larger doses usually need a coarser grind/);
    expect(get(run(rows, gear, target, [20]), 'grind').value).toBe('6.0');
  });
  it('flat ratings → the best brew itself', () => {
    expect(get(run(series([7, 7, 7, 7, 7], 2)), 'grind').value).toBe('6.1');
  });
  it('grindStep: 1.0→1.1→1.3 is 0.2 (median of 0.1, 0.2 rounds up); no moves → 0.1', () => {
    const bag = ['1.0', '1.1', '1.3'].map((grind, i) => brew({ grind, localTime: `2026-10-0${i + 1}T08:00` }));
    expect(grindStep(bag, 'ZP6')).toBe(0.2);
    expect(grindStep([brew(), brew()], 'ZP6')).toBe(0.1);
  });
});

describe('thin data (focus 1)', () => {
  it('no tier 1-3 brews → every row has a value, guess', () => {
    const s = run([brew({ roaster: 'X', coffeeName: 'Y', origin: 'Peru', processGroup: 'Natural' })]);
    expect(s.rows.every((r) => r.value !== null && r.tier === 5)).toBe(true);
    expect(s.confidence).toBe('guess');
    expect(s.basis).toBe('Based on 1 brew of other coffees.');
  });
});

describe('gear (focus 2)', () => {
  const mixed = [brew({ dripper: 'Gabi Master A', filter: 'Cafec Abaca', tempC: 90 }), brew({ tempC: 96 }),
    brew({ dripper: 'Graycano', filter: 'Sibarist Fast', tempC: 88 }), brew({ dripper: 'CT62', tempC: 93 })];
  it('Gabi uses only Gabi brews', () => {
    const s = run(mixed, { ...gear, dripper: 'Gabi Master A' });
    expect(s.rows.filter((r) => r.setting !== 'dose' && r.setting !== 'ratio').flatMap((r) => r.evidence).every((b) => b.dripper === 'Gabi Master A')).toBe(true);
    expect(get(s, 'temp').value).toBe('90°C');
  });
  it('Graycano + Sibarist Fast: only that pair', () => {
    const s = run(mixed, { ...gear, dripper: 'Graycano', filter: 'Sibarist Fast' });
    expect(s.rows.filter((r) => r.setting !== 'dose' && r.setting !== 'ratio').flatMap((r) => r.evidence).every((b) => b.dripper === 'Graycano' && b.filter === 'Sibarist Fast')).toBe(true);
  });
  it('V60 + Cafec Abaca pools CT62', () => {
    const ev = get(run(mixed), 'temp').evidence;
    expect(ev.map((b) => b.dripper).sort()).toEqual(['CT62', 'V60']);
  });
  it('gear with brews but none with a temp → temp is null, no other-gear evidence', () => {
    const rows = [brew({ dripper: 'Gabi Master A', tempC: null }), brew({ tempC: 96 })];
    const s = run(rows, { ...gear, dripper: 'Gabi Master A' });
    expect(get(s, 'temp')).toMatchObject({ value: null, evidence: [] });
    expect(get(s, 'temp').reason).toMatch(/on this gear/);
  });
  it('integer-notation grinder with no moves → step 1', () => {
    expect(grindStep([brew({ grind: '5' }), brew({ grind: '5' })], 'ZP6')).toBe(1);
  });
  it('no brews on the gear → general suggestion marked guess', () => {
    const t = get(run(mixed, { ...gear, dripper: 'ORB', filter: null }), 'temp');
    expect(t.confidence).toBe('guess');
    expect(t.reason).toMatch(/No brews on this gear/);
    expect(t.value).not.toBeNull();
  });
});

describe('junk grinds (focus 3)', () => {
  it('no NaN', () => {
    const s = run([brew({ grind: '' }), brew({ grind: 'fine', grindNum: null }), brew({ grind: null }), brew({ grind: '6.0' })]);
    expect(JSON.stringify(s)).not.toMatch(/NaN/);
    expect(run([brew({ grind: 'fine' })]).rows[0].value).toBeNull();
  });
});

describe('dose (focus 4)', () => {
  const dose = (gramsLeft: number | null) => get(run([brew({ dose: 17.6 })], gear, { ...target, gramsLeft }), 'dose');
  it('null grams → no grams in the reason', () => expect(dose(null).reason).not.toMatch(/\d+ ?g\b|left/));
  it('zero grams → no negative number', () => expect(dose(0).reason).not.toMatch(/-\d/));
  it('the value carries the water for the ratio: 18g · 252g water', () => expect(dose(null).value).toBe('18g · 252g water'));
  it('36g left, 18g dose → enough for one more brew; an exact fit says so', () => {
    expect(dose(36)).toMatchObject({ value: '18g · 252g water', reason: '18g leaves 18g, enough for 1 more brew' });
    expect(dose(18).reason).toBe('18g uses the bag exactly');
    expect(dose(40).reason).toBe('18g leaves 22g, enough for 1 more brew');
  });
  it('a short bag shows what is left, never more; an empty bag keeps the dose', () => {
    expect(dose(12)).toMatchObject({ value: '12g · 168g water', reason: 'Use the rest of the bag' });
    expect(dose(12.4).value).toMatch(/^12\.4g/);
    expect(dose(0)).toMatchObject({ value: '18g · 252g water', reason: 'The bag is empty' });
  });
  it('dosePlan on the suggestion: the rest of the bag split into the preferred doses', () => {
    expect(run([brew({ dose: 17.6 })], gear, { ...target, gramsLeft: 67.4 }).dosePlan).toEqual({ leftAfter: 49.4, brews: [15, 15, 18], leftover: 1.4 });
    expect(run([brew({ dose: 17.6 })], gear, { ...target, gramsLeft: null }).dosePlan).toBeNull();
    expect(run([brew({ dose: 17.6 })], gear, { ...target, gramsLeft: 12 }).dosePlan).toBeNull();
  });
});

describe('dosePlan', () => {
  it('least grams wasted, then fewest brews', () => {
    expect(dosePlan(49.4, [15, 18, 20])).toEqual({ leftAfter: 49.4, brews: [15, 15, 18], leftover: 1.4 });
    expect(dosePlan(40, [15, 18, 20])).toEqual({ leftAfter: 40, brews: [20, 20], leftover: 0 });
    expect(dosePlan(36, [15, 18, 20])).toEqual({ leftAfter: 36, brews: [18, 18], leftover: 0 });
  });
  it('exact fit with one brew, nothing fits, zero and no doses', () => {
    expect(dosePlan(18, [15, 18, 20])).toMatchObject({ brews: [18], leftover: 0 });
    expect(dosePlan(10, [15, 18, 20])).toEqual({ leftAfter: 10, brews: [], leftover: 10 });
    expect(dosePlan(0, [15])).toEqual({ leftAfter: 0, brews: [], leftover: 0 });
    expect(dosePlan(30, [])).toEqual({ leftAfter: 30, brews: [], leftover: 30 });
  });
});

describe('ratio and overrides (E3)', () => {
  const rb = [brew({ dose: 18, waterG: 288 }), brew({ dose: 18, waterG: 288 }), brew({ dose: 18, waterG: 290 })];
  const withRatios = (chosen = { dose: null as number | null, ratio: null as number | null }) =>
    suggest(target, rb, gear, gc, [15, 18, 20], '2026-10-28', [15, 16, 17], chosen);
  it('suggests the nearest ratio on the user list and shows dose × ratio as water', () => {
    const s = withRatios();
    expect(get(s, 'ratio')).toMatchObject({ value: '1:16', reason: expect.stringMatching(/^Median 1:16/) });
    expect(get(s, 'dose').value).toBe('18g · 288g water');
    expect([s.suggestedDose, s.suggestedRatio]).toEqual([18, 16]);
  });
  it('a chosen dose / ratio replaces the pair, the water follows, and the suggestion stays reported', () => {
    const s = withRatios({ dose: 20, ratio: 17 });
    expect(get(s, 'dose')).toMatchObject({ value: '20g · 340g water', reason: 'Your choice; suggested 18g' });
    expect(get(s, 'ratio')).toMatchObject({ value: '1:17', reason: 'Your choice; suggested 1:16' });
    expect([s.dose, s.ratio, s.suggestedDose, s.suggestedRatio]).toEqual([20, 17, 18, 16]);
  });
  it('a choice with no evidence still shows', () => {
    const s = suggest(target, [brew({ dose: null })], gear, gc, [15, 18], '2026-10-28', [16], { dose: 15, ratio: 16 });
    expect(get(s, 'dose').value).toBe('15g · 240g water');
  });
});

describe('weights', () => {
  it('low ratings stay as evidence; a 9 outweighs a 4 at equal age', () => {
    const lo = brew({ rating: 4, tempC: 90 }), hi = brew({ rating: 9, tempC: 96 });
    const t = get(run([lo, hi]), 'temp');
    expect(t.evidence).toEqual([hi, lo]);
    expect(t.value).toBe('96°C');
  });
});

describe('similarCoffees', () => {
  it('excludes tier 1, caps at 6, same roaster first', () => {
    const rows = [brew({ coffeeId: 1 }), brew({ coffeeId: 90, roaster: 'Tim', coffeeName: 'T', rating: 10 }),
      ...Array.from({ length: 8 }, (_, i) => brew({ coffeeId: 10 + i, coffeeName: `C${i}`, slug: `c${i}`, rating: 5 }))];
    const out = similarCoffees(target, rows, gear, gc);
    expect(out).toHaveLength(6);
    expect(out.every((c) => c.slug !== 's1')).toBe(true);
    expect(out.every((c) => c.tier === 2)).toBe(true);
    expect(similarCoffees(target, rows.slice(0, 2), gear, gc)[0]).toMatchObject({ tier: 4, roaster: 'Tim', avgRating: 10, brews: 1, tempRange: [94, 94] });
  });
});

describe('thisCoffeeSummary (E7)', () => {
  const rows = [['1.4.5', 6], ['1.5.5', 8], ['1.6.0', 9], ['1.6.5', 8], ['1.7.5', 5]].map(([grind, rating], i) =>
    brew({ grind: grind as string, rating: rating as number, best: i === 2, notes: i === 4 ? 'too sour, try finer' : null, localTime: `2026-10-0${i + 1}T08:00` }));
  it('best brew, trend and the drop-off; notes only on request', () => {
    const s = thisCoffeeSummary(target, rows, gear, false);
    expect(s).toContain('Best brew: ZP6 at 1.6.0, 94°C, rated 9');
    expect(s).toContain('Ratings dropped above grind setting 1.6.5');
    expect(s.join(' ')).not.toContain('sour');
    expect(s.length).toBeLessThanOrEqual(5);
    expect(thisCoffeeSummary(target, rows, gear, true).join(' ')).toContain('too sour, try finer');
    expect(thisCoffeeSummary(target, [], gear, true)).toEqual([]);
  });
});

describe('dose and ratio ignore the gear picked (round 5 E1)', () => {
  const rows = [brew({ dose: 18, waterG: 288 }), brew({ dose: 18, waterG: 288 }), brew({ dose: 20, waterG: 340, filter: 'Cafec T90' }),
    brew({ dose: 20, waterG: 340, filter: 'Cafec T90' }), brew({ dose: 18, waterG: 288, filter: 'Sibarist Fast' })];
  const at = (filter: string) => suggest(target, rows, { ...gear, filter }, gc, [15, 18, 20], '2026-10-28', [16, 17]);
  it('the same coffee gives the same dose and ratio rows for any filter', () => {
    const a = at('Cafec Abaca'), b = at('Cafec T90'), c = at('Sibarist Fast');
    for (const o of [b, c]) {
      expect(o.suggestedDose).toBe(a.suggestedDose);
      expect(o.suggestedRatio).toBe(a.suggestedRatio);
      expect(get(o, 'dose')).toMatchObject({ value: get(a, 'dose').value, reason: get(a, 'dose').reason });
    }
  });
  it('dose and ratio synopses do not mention other drippers or grinders; grind and temp still do', () => {
    const mixed = [...rows, brew({ dripper: 'CT62', grinder: 'A4Z', dose: 18, waterG: 288 })];
    const s = suggest(target, mixed, gear, gc, [15, 18, 20], '2026-10-28', [16, 17]);
    for (const k of ['dose', 'ratio']) expect(get(s, k).synopsis.join(' ')).not.toMatch(/rather than|another grinder/);
    expect(get(s, 'temp').synopsis.join(' ')).toMatch(/rather than the V60/);
  });
});

describe('recipe-aware suggestions', () => {
  const rec = (o: Partial<RecipeChoice> = {}): RecipeChoice => ({ id: 9, name: 'BBS', slug: 'bbs', tempC: null, ratios: [], asWritten: false, ...o });
  const withRec = (rows: BrewRow[], recipe: RecipeChoice | null, chosen = { dose: null as number | null, ratio: null as number | null }) =>
    suggest(target, rows, gear, gc, [15, 18, 20], '2026-10-28', [15, 16, 16.5, 17], chosen, recipe);
  const onRec = (n: number, o: Partial<BrewRow> = {}) => Array.from({ length: n }, () => brew({ recipeId: 9, recipeName: 'BBS', recipeSlug: 'bbs', ...o }));
  const grindRows = () => [brew({ grind: '5.0', recipeId: 2, recipeName: 'Other', recipeSlug: 'other' }), brew({ grind: '7.0', recipeId: 9, recipeName: 'BBS', recipeSlug: 'bbs' })];

  it('brews with the chosen recipe weigh 3x', () => {
    expect(get(withRec(grindRows(), null), 'grind').value).toBe('6.0');
    expect(get(withRec(grindRows(), rec()), 'grind').value).toBe('7.0');
  });
  it('recipeRank ignores the chosen recipe', () => {
    const rows = [...onRec(1), brew({ recipeId: 2, recipeName: 'Other', recipeSlug: 'other' }), brew({ recipeId: 2, recipeName: 'Other', recipeSlug: 'other' })];
    expect(withRec(rows, null).recipeRank).toEqual([2, 9]);
    expect(withRec(rows, rec()).recipeRank).toEqual([2, 9]);
  });
  it('synopsis says how many brews used the recipe', () => {
    const rows = [...onRec(1), ...onRec(0), brew({ recipeId: 2 }), brew({ recipeId: 2 })];
    expect(get(withRec(rows, rec()), 'temp').synopsis.join(' ')).toContain('1 of these 3 brews used BBS.');
    expect(get(withRec(rows.slice(1), rec()), 'temp').synopsis.join(' ')).toContain('None of these brews used BBS, so this comes from your other recipes.');
  });
  it('temp: the recipe value until 3 brews with it, then the brews', () => {
    const two = withRec(onRec(2, { tempC: 91 }), rec({ tempC: 93 }));
    expect(get(two, 'temp')).toMatchObject({ value: '93°C', source: 'recipe', tier: null });
    expect(get(two, 'temp').reason).toContain('your brews ran about 91°C');
    const three = withRec(onRec(3, { tempC: 91 }), rec({ tempC: 93 }));
    expect(get(three, 'temp').value).toBe('91°C');
    expect(get(three, 'temp').source).toBeUndefined();
    expect(get(three, 'temp').reason).toContain('recipe says 93°C');
    expect(get(withRec(onRec(3, { tempC: 91 }), rec({ tempC: 93, asWritten: true })), 'temp').value).toBe('93°C');
  });
  it('ratio: the recipe target nearest the brews, else the first', () => {
    const near = withRec([brew({ dose: 15, waterG: 252 })], rec({ ratios: [15, 16.5] }));
    expect(get(near, 'ratio')).toMatchObject({ value: '1:16.5', source: 'recipe' });
    expect(near.suggestedRatio).toBe(16.5);
    expect(get(near, 'dose').value).toContain('· 248g water');
    expect(get(withRec([brew({ waterG: null })], rec({ ratios: [15, 16.5] })), 'ratio').value).toBe('1:15');
  });
  it('switchable only when brews would show something different', () => {
    expect(withRec(onRec(3, { tempC: 91 }), rec({ tempC: 93 })).switchable).toBe(true);
    expect(withRec(onRec(2, { tempC: 91 }), rec({ tempC: 93 })).switchable).toBe(false);
    expect(withRec(onRec(3, { tempC: 91 }), rec()).switchable).toBe(false);
  });
  it('a recipe-sourced temp does not lower the overall confidence', () => {
    const rows = onRec(3, { tempC: null });
    expect(get(withRec(rows, rec({ tempC: 93 })), 'temp')).toMatchObject({ source: 'recipe', confidence: 'guess' });
    expect(withRec(rows, rec({ tempC: 93 })).confidence).toBe('high');
  });
  it('the recipe row never lowers the confidence when a recipe is chosen', () => {
    const rows = Array.from({ length: 3 }, () => brew({ recipeId: null, recipeName: null, recipeSlug: null }));
    expect(get(withRec(rows, rec()), 'recipe')).toMatchObject({ value: 'BBS', confidence: 'guess' });
    expect(withRec(rows, rec()).confidence).toBe(withRec(rows, null).confidence);
  });
  it('the synopsis sentence is on the grind row too, and switchable comes with as written', () => {
    expect(get(withRec(onRec(2), rec()), 'grind').synopsis.join(' ')).toContain('2 of these 2 brews used BBS.');
    expect(withRec(onRec(3, { tempC: 91 }), rec({ tempC: 93 })).switchable).toBe(true);
    expect(get(withRec(onRec(3, { tempC: 91 }), rec({ tempC: 93, asWritten: true })), 'temp')).toMatchObject({ value: '93°C', source: 'recipe' });
  });
  it('no brews at all: the recipe still fills temp and ratio', () => {
    const s = withRec([], rec({ tempC: 93, ratios: [16] }));
    expect(get(s, 'temp')).toMatchObject({ value: '93°C', source: 'recipe', tier: null, confidence: 'guess', evidence: [], synopsis: [], reason: 'From the recipe' });
    expect(get(s, 'ratio')).toMatchObject({ value: '1:16', source: 'recipe' });
    expect(get(s, 'grind').value).toBeNull();
    expect(get(s, 'dose').value).toBeNull();
    expect(s.confidence).toBe('guess');
  });
  it('a ratio chip beats as written', () => {
    const s = withRec([], rec({ ratios: [16], asWritten: true }), { dose: 15, ratio: 17 });
    expect(s.ratio).toBe(17);
    expect(get(s, 'ratio').value).toBe('1:17');
  });
  it('the recipe row shows the chosen recipe', () => {
    const rows = [...onRec(1), brew({ recipeId: 2, recipeName: 'Other', recipeSlug: 'other' }), brew({ recipeId: 2, recipeName: 'Other', recipeSlug: 'other' })];
    expect(get(withRec(rows, rec()), 'recipe')).toMatchObject({ value: 'BBS', link: '/recipes/bbs', reason: 'Your choice' });
    expect(get(withRec([], rec()), 'recipe')).toMatchObject({ value: 'BBS', tier: null, evidence: [], reason: 'Your choice' });
  });
});

describe('burr sets', () => {
  const on = (set: string | null, grind: string, o: Partial<BrewRow> = {}) => brew({ grind, burrs: set ? [set] : [], grindOn: burrLabel('ZP6', set), ...o });
  const three = (set: string | null, grind: string, o: Partial<BrewRow> = {}) => [on(set, grind, o), on(set, grind, o), on(set, grind, o)];
  const rows = [...three('A', '5.0', { tempC: 90 }), ...three('B', '9.0', { tempC: 94, dose: 18, waterG: 300 }), ...three(null, '7.0', { recipeId: 2, recipeName: 'Rec Two' })];
  const picked = (burrs: string | null): Gear => ({ ...gear, burrs });
  const two = () => brew({ grind: '1.0', burrs: ['A', 'B'], grindOn: null });

  it('the grind row reads the picked set only', () => {
    for (const [set, value] of [['A', '5.0'], ['B', '9.0'], [null, '7.0']] as const) {
      const g = get(run([...rows, two()], picked(set)), 'grind');
      expect(g.value).toBe(value);
      expect(g.reason).toBe('Median of 3 brews, this coffee');
      expect(g.evidence.map((r) => r.grind)).toEqual([value, value, value]);
      expect(g.synopsis.join(' ')).not.toContain('grinder');
    }
  });

  it('the grind step comes from the picked set\'s bags only', () => {
    // best at 5.6 and ratings climbing coarser: "up to" is one step on; A moves 0.3 a brew, B 2.0
    const climb = ['4.7', '5.0', '5.3', '5.6'].map((g, i) => on('A', g, { rating: 6 + i, best: i === 3, localTime: `2026-10-0${i + 1}T08:00` }));
    const wide = ['1.0', '3.0', '5.0', '7.0', '9.0', '11.0'].map((g, i) => on('B', g, { localTime: `2026-09-0${i + 1}T08:00` }));
    expect(get(run([...climb, ...wide], picked('A')), 'grind').value).toBe('5.6–5.9');
  });

  it('no other row changes with the burrs', () => {
    const rest = (set: string | null) => run(rows, picked(set)).rows.filter((r) => r.setting !== 'grind');
    expect(rest('B')).toEqual(rest('A'));
    expect(rest(null)).toEqual(rest('A'));
  });

  it('other grinders and the reference list hold one entry per grinder and set, two-ticked brews in none', () => {
    const all = [...rows, two(), ...three(null, '20', { grinder: 'EG-1', grindOn: 'EG-1' })];
    expect(run(all, picked('A')).otherGrinders.map((o) => [o.grinder, o.grind])).toEqual([['EG-1', '20'], ['ZP6 stock burrs', '7.0'], ['ZP6, B', '9.0']]);
    const none = get(run(all, picked('C')), 'grind');
    expect(none.reference!.map((r) => [r.grinder, r.grind])).toEqual([['ZP6, A', '5.0'], ['ZP6, B', '9.0'], ['ZP6 stock burrs', '7.0'], ['EG-1', '20']]);
  });

  it('a set with no brews yet says so, and names the old brews stock burrs', () => {
    const old = [brew({ burrs: [], grindOn: 'ZP6' }), brew({ burrs: [], grindOn: 'ZP6' })];
    const g = get(run(old, picked('C')), 'grind');
    expect(g).toMatchObject({ value: null, reason: 'No data on these burrs yet' });
    expect(g.reference).toEqual([{ grinder: 'ZP6 stock burrs', grind: '5.5', gone: false }]);
  });

  it('brews on the set that do not fit the brewer say burrs only where the grinder has other sets', () => {
    const flat = { dripper: 'Gabi', filter: 'Cafec Abaca' };
    const elsewhere = [on('A', '5.0', flat), brew({ burrs: ['B'], grindOn: 'ZP6, B' })];
    expect(get(run(elsewhere, picked('A')), 'grind').reason).toBe('No V60 brews on these burrs yet');
    expect(get(run([...elsewhere, brew({ dripper: null, grinder: 'EG-1' })], { ...picked('A'), dripper: null }), 'grind').reason).toBe('No matching brews on these burrs yet');
    expect(get(run([on('A', '5.0', flat), brew()], picked('A')), 'grind').reason).toBe('No V60 brews on these burrs yet');
    expect(get(run([on('A', '5.0', flat), brew({ grinder: 'EG-1' })], picked('A')), 'grind').reason).toBe('No V60 brews on this grinder yet');
  });

  it('similar coffees\' grind range reads the picked set only', () => {
    const like = [...rows, two()].map((r) => ({ ...r, coffeeId: 2, coffeeName: 'Other' }));
    expect(similarCoffees(target, like, picked('A'), gc)[0].grindRange).toEqual(['5.0', '5.0']);
    expect(similarCoffees(target, like, picked(null), gc)[0].grindRange).toEqual(['7.0', '7.0']);
  });

  it('this coffee\'s summary reads the picked set only and names it', () => {
    const climb = ['4.0', '4.5', '5.0', '5.5', '6.0'].map((g, i) => on('A', g, { rating: [5, 6, 7, 8, 5][i] }));
    const up = ['4.0', '4.5', '5.0', '5.5'].map((g, i) => on('A', g, { rating: 5 + i }));
    const loud = three('B', '9.0', { rating: 10, best: true });
    const out = thisCoffeeSummary(target, [...climb, ...loud], picked('A'), false);
    expect(out[1]).toBe('Best brew: ZP6, A at 5.5, 94°C, rated 8');
    expect(out).toContain('Ratings dropped above grind setting 5.5');
    expect(thisCoffeeSummary(target, [...up, ...loud], picked('A'), false)).toContain('On the ZP6, A, ratings rise with coarser settings');
  });
});

describe('this coffee\'s best brew line and grind lines', () => {
  const picked: Gear = { ...gear, burrs: 'A' };
  const line = (rows: BrewRow[], g: Gear = picked) => thisCoffeeSummary(target, rows, g, false)[1];

  it('names another burr set on the picked grinder, even while grindOn is the bare name', () => {
    expect(line([brew({ burrs: [], grindOn: 'ZP6' })])).toBe('Best brew: ZP6 stock burrs at 5.5, 94°C, rated 7');
  });

  it('gives no grind setting for two ticked sets', () => {
    expect(line([brew({ burrs: ['A', 'B'], grindOn: null })])).toBe('Best brew: ZP6, 94°C, rated 7');
    expect(line([brew({ grinder: null, burrs: ['A', 'B'], grindOn: null })])).toBe('Best brew: 94°C, rated 7');
  });

  it('with no grinder to choose, reads the brews without one and leaves out the trend', () => {
    const none = ['4.0', '4.5', '5.0', '5.5', '6.0'].map((grind, i) => brew({ grinder: null, grind, rating: [5, 6, 7, 8, 5][i] }));
    const out = thisCoffeeSummary(target, [...none, brew({ rating: 10, best: true })], { ...gear, grinder: null }, false);
    expect(out).toEqual(['6 brews rated, 5–10', 'Best brew: 5.5, 94°C, rated 8', 'Ratings dropped above grind setting 5.5', 'Ratings dropped below grind setting 5.0']);
  });
});

describe('ratings in the text use the brew maximum they are given (#335)', () => {
  const rows = [brew({ rating: 7 }), brew({ rating: 7.5 }), brew({ rating: 8.5, best: true })];
  const with_ = (max?: number) => suggest(target, rows, gear, gc, [15, 18, 20], '2026-10-28', undefined, undefined, undefined, max);
  const words = (s: ReturnType<typeof with_>) => s.rows.flatMap((r) => r.synopsis).join(' ');

  it('the summary', () => {
    expect(thisCoffeeSummary(target, rows, gear, false, 100).slice(0, 2)).toEqual(['3 brews rated, 70–85', 'Best brew: ZP6 at 5.5, 94°C, rated 85']);
    expect(thisCoffeeSummary(target, rows, gear, false, 5)[0]).toBe('3 brews rated, 3.5–4.25');
    expect(thisCoffeeSummary(target, rows, gear, false)).toEqual(thisCoffeeSummary(target, rows, gear, false, 10));
    // On 10 the text keeps its one decimal.
    expect(thisCoffeeSummary(target, [brew({ rating: 8.25 })], gear, false)[0]).toBe('1 brew rated, 8.3');
  });
  it('the synopsis, with suggestions, tiers and order unchanged', () => {
    expect(words(with_(100))).toContain('rated 70 to 85');
    expect(words(with_())).toContain('rated 7 to 8.5');
    const bare = (s: ReturnType<typeof with_>) => ({ ...s, rows: s.rows.map(({ synopsis: _, ...r }) => r) });
    expect(bare(with_(100))).toEqual(bare(with_()));
    expect(with_(10)).toEqual(with_());
  });
});
