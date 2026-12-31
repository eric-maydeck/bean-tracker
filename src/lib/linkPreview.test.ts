import { describe, expect, it } from 'vitest';
import type { Recap } from './server/recaps/recap';
import { DESCRIPTION_MAX, recapPreview, RECIPE_PREVIEW_MAX, recipePreview, recipesPreview, absoluteImage, coffeePreview, coffeesPreview, fitList, onDeckPreview, plural, subscriptionsPreview, waterPreview, previewCard, encodeCard, gearPreview, gearsPreview } from './linkPreview';

const kenya = { roaster: 'The Picky Chemist', coffee_name: 'Kenya AA Inoi Kianderi', origin: 'Kenya', processing: 'Washed', amount_g: 250, roast_date: '2026-10-03' };

describe('absoluteImage', () => {
  it('prefixes paths, keeps http(s), drops the rest', () => {
    expect(absoluteImage('/img/coffees/ab.webp', 'https://example.test')).toBe('https://example.test/img/coffees/ab.webp');
    expect(absoluteImage('https://x.example/a.jpg', 'https://o')).toBe('https://x.example/a.jpg');
    expect(absoluteImage('http://x.example/a.jpg', 'https://o')).toBe('http://x.example/a.jpg');
    expect(absoluteImage('data:image/svg+xml,%3Csvg', 'https://o')).toBeNull();
    expect(absoluteImage('', 'https://o')).toBeNull();
  });
});

describe('fitList', () => {
  it('fits, cuts and appends the more-line', () => {
    expect(fitList(['a', 'b', 'c'], ' · ', false, 100)).toBe('a · b · c');
    expect(fitList(['aaaa', 'bbbb', 'cccc'], ' · ', false, 11)).toBe('aaaa · bbbb');
    expect(fitList(['aaaa', 'bbbb', 'cccc', 'dddd'], '\n', true, 16)).toBe('aaaa\n…and 3 more');
    expect(fitList(['aaaa', 'bbbb'], '\n', true, 16)).toBe('aaaa\nbbbb');
    const long = fitList(['x'.repeat(400)], '\n', true);
    expect(long).toHaveLength(300);
    expect(long.endsWith('…')).toBe(true);
  });
});

describe('plural', () => {
  it('pluralises and groups', () => {
    expect(plural(1, 'coffee')).toBe('1 coffee');
    expect(plural(23, 'coffee')).toBe('23 coffees');
    expect(plural(1234, 'brew')).toBe('1,234 brews');
  });
});

describe('coffeePreview', () => {
  it('builds title and description', () => {
    expect(coffeePreview(kenya, null)).toEqual({ title: 'Kenya AA Inoi Kianderi', description: 'The Picky Chemist\n🇰🇪 Kenya · Washed · 250g · Roasted 2026-10-03', image: null, card: { big: 'Kenya AA Inoi Kianderi', label: 'The Picky Chemist', coffee: {} } });
  });
  it('skips missing fields', () => {
    expect(coffeePreview({ ...kenya, origin: null, processing: '  ', amount_g: null, roast_date: null }, null).description).toBe('The Picky Chemist');
  });
  it('shows free-text origins without a flag', () => {
    expect(coffeePreview({ ...kenya, origin: 'Ethiopia, Colombia' }, null).description.split('\n')[1]).toMatch(/^Ethiopia, Colombia · Washed/);
  });
  it('shows the amount left only when known and under the bag size', () => {
    const line = (grams_left: number | null | undefined) => coffeePreview({ ...kenya, grams_left }, null).description.split('\n')[1];
    expect(line(44)).toBe('🇰🇪 Kenya · Washed · 250g (44g left) · Roasted 2026-10-03');
    expect(line(0)).toBe('🇰🇪 Kenya · Washed · 250g (0g left) · Roasted 2026-10-03');
    expect(line(250)).toBe('🇰🇪 Kenya · Washed · 250g · Roasted 2026-10-03');
    expect(line(null)).toBe('🇰🇪 Kenya · Washed · 250g · Roasted 2026-10-03');
    expect(line(undefined)).toBe('🇰🇪 Kenya · Washed · 250g · Roasted 2026-10-03');
  });
  it('always the card, with a saved photo only', () => {
    const src = `/img/coffees/${'a'.repeat(64)}.webp`;
    const saved = coffeePreview(kenya, { src, alt: 'x', fill: '#e6ddd2' });
    expect([saved.image, saved.card?.coffee]).toEqual([null, { photo: { src, fill: '#e6ddd2' } }]);
    const remote = coffeePreview(kenya, { src: 'https://o/a.webp', alt: 'x', fill: '#e6ddd2' });
    expect([remote.image, remote.card?.coffee]).toEqual([null, {}]);
  });
  it('formats kg', () => {
    expect(coffeePreview({ ...kenya, amount_g: 1500 }, null).description).toContain('1.5kg');
  });
});

describe('waterPreview', () => {
  it('recipe mode', () => {
    expect(waterPreview({ tip: 'round', mode: 'recipe', recipe: 'Holy Water', ml: 900, drops: { mg: 7, ca: 0, na: 1, k: 4 }, gh: 62.5, kh: 17.857, target: { gh: 60, kh: 20 }, idealMl: [800] })).toEqual({
      title: 'Water: Holy Water',
      description: 'Lotus drop calculator\nWater: 900mL (recipe 800mL)\nDropper: Round tip\nCa: 0 drops\nMg: 7 drops\nNa: 1 drop\nK: 4 drops\nGH: 62.5ppm (recipe 60ppm)\nKH: 17.9ppm (recipe 20ppm)'
    });
  });
  it('drops mode ignores the recipe', () => {
    expect(waterPreview({ tip: 'round', mode: 'drops', recipe: 'Holy Water', ml: 800, drops: { mg: 5, ca: 3, na: 0, k: 0 }, gh: 80.357, kh: 0 })).toEqual({
      title: 'Water: Custom drops',
      description: 'Lotus drop calculator\nWater: 800mL\nDropper: Round tip\nCa: 3 drops\nMg: 5 drops\nNa: 0 drops\nK: 0 drops\nGH: 80.4ppm\nKH: 0ppm'
    });
  });
  it('target mode', () => {
    expect(waterPreview({ tip: 'round', mode: 'target', recipe: 'x', ml: 800, drops: { mg: 4, ca: 4, na: 0, k: 0 }, gh: 80.357, kh: 0, target: { gh: 80, kh: 0 } })).toEqual({
      title: 'Water: Custom target',
      description: 'Lotus drop calculator\nWater: 800mL\nDropper: Round tip\nCa: 4 drops\nMg: 4 drops\nNa: 0 drops\nK: 0 drops\nGH: 80.4ppm (target 80ppm)\nKH: 0ppm (target 0ppm)'
    });
  });
});

describe('waterPreview tip', () => {
  const base = { mode: 'drops' as const, recipe: 'x', ml: 800, drops: { mg: 7, ca: 7, na: 4, k: 4 }, gh: 80, kh: 20 };
  it('names the tip in every mode', () => {
    for (const mode of ['recipe', 'drops', 'target'] as const) {
      expect(waterPreview({ ...base, mode, tip: 'precision' }).description).toContain('\nWater: 800mL\nDropper: Precision\nCa: 7 drops');
      expect(waterPreview({ ...base, mode, tip: 'round' }).description).toContain('\nWater: 800mL\nDropper: Round tip\nCa: 7 drops');
    }
  });
});

describe('onDeckPreview', () => {
  it('lists, handles empties and caps', () => {
    expect(onDeckPreview('open', 'all', [{ coffee_name: 'A', roaster: 'R1' }, { coffee_name: 'B', roaster: 'R2' }])).toEqual({ title: 'On Deck: Currently open', description: '1. R1 · A\n2. R2 · B' });
    expect(onDeckPreview('next', 'decaf', [])).toEqual({ title: 'On Deck: Next up · Decaf', description: 'Backlog is empty.' });
    expect(onDeckPreview('open', 'caffeinated', [])).toEqual({ title: 'On Deck: Currently open · Caffeinated', description: 'Nothing open right now.' });
    const many = Array.from({ length: 40 }, (_, i) => ({ coffee_name: `Coffee name number ${String(i + 1).padStart(2, '0')}`, roaster: 'R' }));
    const d = onDeckPreview('open', 'all', many).description;
    const lines = d.split('\n');
    expect(d.length).toBeLessThanOrEqual(300);
    expect(lines.at(-1)).toMatch(/…and \d+ more$/);
    for (const l of lines.slice(0, -1)) expect(l).toMatch(/^\d+\. /);
  });
});

describe('subscriptionsPreview', () => {
  const subs = [
    { subscription_name: 'Explorer Series: Origins of the World', roaster_service: 'A Very Long Roaster Service Name' },
    { subscription_name: 'Paused Monthly', roaster_service: 'Ceto', paused: 1, price: 22, next_renewal_date: null },
    { subscription_name: null, roaster_service: 'Sey' }
  ];
  it('one roaster · name line per subscription, no status', () => {
    expect(subscriptionsPreview(subs)).toEqual({
      title: 'Subscriptions', card: { big: 'Subscriptions', label: '3 subscriptions' },
      description: [
        '3 subscriptions',
        'A Very Long Roaster Service Name · Explorer Series: Origins of the World',
        'Ceto · Paused Monthly',
        'Sey'
      ].join('\n')
    });
  });
  it('handles none and caps', () => {
    expect(subscriptionsPreview([]).description).toBe('No subscriptions.');
    const many = Array.from({ length: 30 }, (_, i) => ({ subscription_name: `Subscription number ${i}`, roaster_service: 'Roaster' }));
    const d = subscriptionsPreview(many).description;
    expect(d.length).toBeLessThanOrEqual(300);
    expect(d.split('\n').at(-1)).toMatch(/…and \d+ more$/);
  });
});

describe('coffeesPreview', () => {
  it('status, then filters, then count and weight', () => {
    expect(coffeesPreview({ count: 99, grams: 11300, status: ['backlog', 'open'], query: '', chips: ['Caffeinated only', 'Not frozen'] })).toEqual({
      title: 'Coffee Collection', card: { big: 'Coffee Collection', label: '99 coffees' }, description: 'Backlog + Open\nCaffeinated only · Not frozen\n99 coffees · 11.3kg'
    });
  });
  it('skips the filters line when there are none; keeps the search', () => {
    expect(coffeesPreview({ count: 1, grams: 250, status: ['backlog'], query: '', chips: [] }).description).toBe('Backlog\n1 coffee · 250g');
    expect(coffeesPreview({ count: 2, grams: 500, status: ['all'], query: ' gesha ', chips: ['Origin: Kenya'] }).description).toBe('All\nOrigin: Kenya · “gesha”\n2 coffees · 500g');
  });
});

describe('recipesPreview', () => {
  it('lists recipe names, or says there are none', () => {
    expect(recipesPreview(['A', 'B'])).toEqual({ title: 'Recipes', description: '2 recipes\nA\nB', card: { big: 'Recipes', label: '2 recipes' } });
    expect(recipesPreview([]).description).toBe('No saved recipes.');
  });
});

describe('recipePreview', () => {
  const base = { name: 'Floral', description: 'Two blooms · ~1:16', steps: '0:00 - bloom\n0:45 - pour', tempNotes: '93°C · rinse', n: 311, avgRating: 7.1 };
  it('lists the one-liner, steps, temperature and notes, then the brew stats', () => {
    expect(recipePreview(base)).toEqual({ title: 'Floral', description: 'Two blooms · ~1:16\n0:00 - bloom\n0:45 - pour\n93°C · rinse\n311 brews · avg 7.1', card: { big: 'Floral', label: 'Recipes' } });
    expect(recipePreview({ ...base, tempNotes: null }).description).toBe('Two blooms · ~1:16\n0:00 - bloom\n0:45 - pour\n311 brews · avg 7.1');
    expect(recipePreview({ ...base, steps: '', tempNotes: null, n: 1, avgRating: null }).description).toBe('Two blooms · ~1:16\n1 brew');
  });
  it('drops the one-liner first when over the budget, then truncates', () => {
    const steps = Array.from({ length: 6 }, (_, i) => `${i}:00 - ${'pour '.repeat(9).trim()}`).join('\n');
    const d = recipePreview({ ...base, steps, description: 'x'.repeat(40) }).description;
    expect(d).not.toContain('xxx');
    expect(d.length).toBeLessThanOrEqual(RECIPE_PREVIEW_MAX);
    const long = recipePreview({ ...base, steps: 'y'.repeat(400) }).description;
    expect(long).toHaveLength(RECIPE_PREVIEW_MAX);
    expect(long.endsWith('…')).toBe(true);
  });
});

describe('recipePreview timeline', () => {
  const timeline = { pours: [{ startS: 0, durationS: 10.04, grams: 50, kind: 'bloom' as const }, { startS: 40, durationS: 20, grams: 150, kind: 'slow' as const }], swirls: [5], totalS: 90, windows: [{ startS: 0, targetS: 40, bloom: 0, pour: 0 }] };
  const base = { name: 'F', description: '', steps: '', tempNotes: null, n: 1, avgRating: null };
  it('puts the timeline on the card; none keeps the plain card', () => {
    expect(recipePreview({ ...base, timeline }).card!.timeline).toBe(timeline);
    expect(recipePreview({ ...base, timeline: null }).card).toEqual({ big: 'F', label: 'Recipes' });
  });
  it('encodeCard: compact, rounded, kind as an index', () => {
    const c = encodeCard({ big: 'F', label: 'Recipes', timeline });
    expect(JSON.parse(Buffer.from(c, 'base64url').toString('utf8'))).toEqual(['F', 'Recipes', [[[0, 10, 50, 0], [40, 20, 150, 3]], [5], 90, [[0, 40, 0]]]]);
  });
});

describe('recapPreview', () => {
  const slide = (o: object) => ({ big: '', context: 'ctx', link: { tab: '', section: '', href: '' }, card: { big: '', label: '' }, ...o });
  const r = {
    year: 2026, preview: false, span: { from: '2026-01-01', to: '2026-12-31' }, householdSize: 2,
    slides: [
      slide({ id: 'streak', lead: 'You brewed every day for', big: '124', unit: 'days' }),
      slide({ id: 'hour', lead: 'Your coffee hour was', big: '1pm', context: 'x'.repeat(500) }),
      slide({ id: 'rest', lead: 'You rested beans', big: '59', unit: 'd', context: 'ctx' }),
      slide({ id: 'record', lead: 'Your best bag of the year was', big: 'La Terrazan Java', roaster: "Bean's Beans" })
    ],
    cover: { title: '2026 in coffee', sub: 'Jan 1 to Dec 31', tone: 'teal' },
    poster: { title: '2026 in coffee', sub: 'Things.', footer: 'Picked from 5 brews.' }
  } as unknown as Recap;
  it('slide title from lead, big and unit; context; card image; cover by default', () => {
    const p = recapPreview(r, 'streak', '');
    expect(p.title).toBe('2026 in coffee · You brewed every day for 124 days');
    expect(p.description).toBe('ctx');
    expect(p.image!.src).toBe('/recaps/2026/card/streak.png');
    expect(recapPreview(r, 'rest', '').title).toBe('2026 in coffee · You rested beans 59d');
    expect(recapPreview(r, undefined, '')).toMatchObject({ title: '2026 in coffee', description: 'Things. Picked from 5 brews.', image: { src: '/recaps/2026/card/cover.png' } });
    expect(recapPreview(r, 'gone', '').image!.src).toBe('/recaps/2026/card/cover.png');
    expect(recapPreview(r, 'hour', '').description.length).toBeLessThanOrEqual(DESCRIPTION_MAX);
  });
  it('two-line names and preview carry into the card URL', () => {
    expect(recapPreview(r, 'record', '').title).toBe("2026 in coffee · Your best bag of the year was Bean's Beans · La Terrazan Java");
    expect(recapPreview(r, 'streak', '').image!.src).toBe('/recaps/2026/card/streak.png');
    expect(recapPreview({ ...r, preview: true }, undefined, '').image!.src).toBe('/recaps/2026/card/cover.png?preview=1');
    expect(recapPreview(r, 'poster', '').image!.src).toBe('/recaps/2026/card/poster.png');
  });
});

describe('previewCard', () => {
  it('splits "Page: Thing" into big and label; an explicit card wins', () => {
    expect(previewCard({ title: 'Stats: Roasters', description: '' })).toEqual({ big: 'Roasters', label: 'Stats' });
    expect(previewCard({ title: 'Coffee Collection', description: '' })).toEqual({ big: 'Coffee Collection', label: '' });
    expect(previewCard({ title: 'X', description: '', card: { big: 'A', label: 'B' } })).toEqual({ big: 'A', label: 'B' });
  });
  it('encodeCard: URL-safe base64 of UTF-8 text', () => {
    const c = encodeCard({ big: 'Café · 🇰🇪', label: 'Señor/+' });
    expect(c).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(JSON.parse(Buffer.from(c, 'base64url').toString('utf8'))).toEqual(['Café · 🇰🇪', 'Señor/+']);
  });
});

describe('gear previews', () => {
  const hex = 'a'.repeat(64);
  const grinder = { kind: 'grinder' as const, name: 'K-Ultra', rating: 8.46, brews: 12, grams: 240, values: { burrSize: 48 }, adjustableSpeed: false, image: { src: `/img/gear/${hex}.webp`, fill: '#aabbcc' } };
  it('gearsPreview counts by kind', () => {
    const p = gearsPreview([{ kind: 'dripper' }, { kind: 'dripper' }, { kind: 'grinder' }]);
    expect(p.description).toBe('1 grinder\n2 drippers');
    expect(p.card?.label).toBe('3 pieces of gear');
  });
  it('gearPreview uses the local photo and one spec', () => {
    const p = gearPreview(grinder);
    expect(p.card?.coffee?.photo?.src).toBe(`/img/gear/${hex}.webp`);
    expect(p.card?.label).toBe('Grinder · 8.5 avg · 12 brews · Burr size: 48mm');
    expect(p.description).toContain('Burr size: 48mm');
    expect(() => encodeCard(previewCard(p))).not.toThrow();
  });
  it('shows the average on the brew maximum it is given (#335)', () => {
    const p = gearPreview(grinder, undefined, 5);
    expect(p.card?.label).toContain('4.23 avg');
    expect(p.description).toContain('4.23 avg');
    expect(gearPreview({ ...grinder, rating: 8 }, undefined, 5).card?.label).toContain('· 4 avg ·');
    expect(gearPreview(grinder, undefined, 100).card?.label).toContain('85 avg');
    // On 10 the text is the one from before, rounding included.
    expect(gearPreview({ ...grinder, rating: 8.45 }).card?.label).toContain('8.5 avg');
  });
  it('recipePreview does the same (#335)', () => {
    const r = { name: 'Four pours', description: '', steps: '', tempNotes: null, n: 3, avgRating: 8.46 };
    expect([undefined, 5, 100].map((max) => recipePreview(r, max).description)).toEqual(['3 brews · avg 8.5', '3 brews · avg 4.23', '3 brews · avg 85']);
    expect(recipePreview({ ...r, avgRating: 8 }).description).toBe('3 brews · avg 8');
  });
  it('no photo without a local copy, unrated drops the avg', () => {
    expect(gearPreview({ ...grinder, image: null, rating: null }).card?.coffee).toEqual({});
    expect(gearPreview({ ...grinder, image: { src: 'https://x.example/a.png', fill: '#aabbcc' } }).card?.coffee).toEqual({});
    expect(gearPreview({ ...grinder, rating: null }).card?.label).toMatch(/^Grinder · 12 brews/);
  });
});

describe('gear previews, espresso kinds', () => {
  it('a brewer card typed espresso lists its Heating and Pump', () => {
    const p = gearPreview({ kind: 'dripper', name: 'Gaggia', rating: null, brews: 3, grams: 54, values: { brewType: 'Espresso', heating: 'Single boiler', pump: 'Vibration' }, adjustableSpeed: false, image: null }, 'Machine');
    expect(p.description).toContain('Heating: Single boiler');
    expect(p.description).toContain('Pump: Vibration');
    expect(p.description.split('\n')[0]).toBe('Machine');
  });
  it('a basket card gets its specs', () => {
    expect(gearPreview({ kind: 'basket', name: 'VST', rating: null, brews: 1, grams: 18, values: { dose: 18, diameter: 58 }, adjustableSpeed: false, image: null }).description).toContain('Dose: 18g');
  });
});
