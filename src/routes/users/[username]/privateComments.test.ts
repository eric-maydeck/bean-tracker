// A private coffee comment (and BQ's bean notes) must be in nothing a visitor is sent (#335).
// One test per route that returns coffees.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { getDb } from '#lib/server/db.ts';
import { createCoffee } from '#lib/server/coffees.ts';
import { saveRecipe } from '#lib/server/recipes.ts';
import { SECTIONS } from '#lib/server/visibility.ts';
import { load as coffees } from './coffees/+page.server';
import { load as coffee } from './coffees/[slug]/+page.server';
import { load as brew } from './coffees/[slug]/brew/+page.server';
import { GET as go } from './coffees/[slug]/go/+server';
import { load as recipes } from './recipes/+page.server';
import { load as recipe } from './recipes/[slug]/+page.server';
import { load as onDeck } from './on-deck/+page.server';
import { load as pick } from './pick/+page.server';
import { GET as search } from './api/coffees/search/+server';
import { load as stats } from './stats/+page.server';
import { load as review } from './account/bean-conqueror/review/+page.server';
import { getRatingSettings, saveRatingSettings, type RatingSettings } from '#lib/server/coffeeRating.ts';

const STATUSES = ['backlog', 'open', 'archive'] as const;
const slugs = {} as Record<(typeof STATUSES)[number], string>;

beforeAll(() => {
  const db = getDb();
  for (const status of STATUSES) {
    const { id, slug } = createCoffee(db, {
      roaster: 'Fixture Roasters', coffee_name: `Coffee ${status}`, origin: null, roast_level: null, processing: null, amount_g: 250,
      cost: null, roast_date: null, frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null,
      image_url: null, product_url: 'https://example.com/bag', status
    });
    slugs[status] = slug;
    db.prepare(`UPDATE coffees SET rating = 8.37, rating_comment = 'PRIVATE-COMMENT' WHERE id = ?`).run(id);
    db.prepare(`INSERT INTO beanconqueror_beans (id, name, roaster, notes, coffee_id, imported_at) VALUES (?, 'Bean', 'Fixture Roasters', 'PRIVATE-BQ-NOTE', ?, 'x')`)
      .run(`bean-${status}`, id);
    db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, ground_coffee_g, water_amount_g, rating, imported_at) VALUES ('2026-01-02T08:30:00.000Z', ?, 15, 250, 4, 'x')`)
      .run(`bean-${status}`);
  }
  // Finished, with BQ's note only.
  const { id } = createCoffee(db, {
    roaster: 'Fixture Roasters', coffee_name: 'Coffee bqonly', origin: null, roast_level: null, processing: null, amount_g: 250,
    cost: null, roast_date: null, frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null,
    image_url: null, status: 'archive'
  });
  db.prepare(`INSERT INTO beanconqueror_beans (id, name, notes, coffee_id, imported_at) VALUES ('bqonly', 'Bean', 'PRIVATE-BQ-ONLY', ?, 'x')`).run(id);
  db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, rating, imported_at) VALUES ('2026-01-03T08:30:00.000Z', 'bqonly', 4, 'x')`).run();
  saveRecipe(db, { name: 'Fixture', tags: [], def: { drippers: [], aliases: [], temperatureC: null, ratio: null, notes: null, steps: [] } as never });
});

// A visitor who may open every section, but not private data.
const locals = { canEdit: false, canSeePrivate: false, account: null, target: { id: 1, username: 'x', visible: new Set(SECTIONS) } };
const event = (path: string, params: Record<string, string> = {}) =>
  ({ locals, params: { username: 'x', ...params }, url: new URL(`http://x/users/x/${path}`), setHeaders: () => {} }) as never;
// Maps and Sets would stringify to {} and hide what they hold.
const sent = (data: unknown) => JSON.stringify(data, (_k, v) => (v instanceof Map || v instanceof Set ? [...v] : v));

const set = (o: Partial<RatingSettings>) => saveRatingSettings(getDb(), { ...getRatingSettings(getDb()), ...o });

async function check(data: unknown, expected = 'Coffee open', rating: 'absent' | 'shown' = 'absent') {
  const text = sent(await data);
  expect(text).toContain(expected); // the coffees are really in there
  // Every private text in the fixtures starts with PRIVATE-.
  expect(text).not.toContain('PRIVATE-');
  expect(text).not.toContain('rating_comment');
  if (rating === 'absent') expect(text).not.toContain('8.37');
}

describe.each([false, true])('a visitor never gets a private comment or BQ bean notes (site ratings %s)', (siteOn) => {
  beforeAll(() => set({ siteOn, commentsPublic: false }));
  it('coffees list', () => check(coffees(event('coffees'))));
  it.each(STATUSES)('coffee page (%s)', (s) => check(coffee(event(`coffees/${slugs[s]}`, { slug: slugs[s] })), `Coffee ${s}`));
  it.each(STATUSES)('brew page (%s)', (s) => check(brew(event(`coffees/${slugs[s]}/brew`, { slug: slugs[s] })), `Coffee ${s}`));
  it('recipes, Brew now with open coffees', () => check(recipes(event('recipes?brewnow=fixture'))));
  it('recipes, Brew now with the backlog', () => check(recipes(event('recipes?brewnow=fixture&bnstatus=backlog')), 'Coffee backlog'));
  it('one recipe, Brew now', () => check(recipe(event('recipes/fixture?brewnow=fixture', { slug: 'fixture' }))));
  it('on deck', () => check(onDeck(event('on-deck'))));
  it('pick', () => check(pick(event('pick'))));
  it('search endpoint', async () => check((await search()).json()));
  it('stats overview', () => check(stats(event('stats')), 'Coffee archive', siteOn ? 'shown' : 'absent'));
  it('go only redirects', async () => {
    await expect(Promise.resolve(go(event(`coffees/${slugs.open}/go?to=product`, { slug: slugs.open })))).rejects
      .toMatchObject({ status: 303, location: `/users/x/coffees/${slugs.open}?leave=product` });
  });
});

describe('the coffee page rating tile shows a comment to those allowed', () => {
  afterEach(() => set({ siteOn: false, commentsPublic: false }));
  const load = async () => sent(await coffee(event(`coffees/${slugs.open}`, { slug: slugs.open })));

  it('a visitor gets the rating, and the comment only once comments are public', async () => {
    set({ siteOn: true });
    expect(await load()).toContain('"site":{"text":"8.5"');
    expect(await load()).not.toContain('PRIVATE-');
    set({ siteOn: true, commentsPublic: true });
    expect(await load()).toContain('"comment":"PRIVATE-COMMENT"');
    expect(await load()).not.toContain('PRIVATE-BQ'); // the second comment stays the owner's
  });
});

describe('the edit form gets ratings for the owner alone', () => {
  afterEach(() => set({ siteOn: false, commentsPublic: false }));

  it('coffees list', async () => {
    const owner = { ...locals, canEdit: true, canSeePrivate: true };
    set({ siteOn: true, commentsPublic: true });
    expect(sent(await coffees(event('coffees')))).not.toContain('PRIVATE-');
    expect(sent(await coffees({ ...(event('coffees') as object), locals: owner } as never))).toContain('"comment":"PRIVATE-COMMENT"');
  });

  it('the BQ review page is refused to a visitor', async () => {
    set({ siteOn: true });
    // Signed out: sent to sign in before anything is read.
    await expect(async () => review(event('account/bean-conqueror/review'))).rejects.toMatchObject({ status: 303 });
  });
});

describe('the finished-coffee tip in Stats shows comments to those allowed', () => {
  afterEach(() => set({ siteOn: false, commentsPublic: false }));
  const load = async (as: typeof locals) => sent(await stats({ ...(event('stats') as object), locals: as } as never));
  const both = (text: string) => ['PRIVATE-COMMENT', 'PRIVATE-BQ-ONLY'].map((c) => text.includes(c));

  it('a visitor, once comments are public and Coffees is visible', async () => {
    set({ siteOn: true, commentsPublic: true });
    expect(both(await load(locals))).toEqual([true, true]);
    const noCoffees = new Set(SECTIONS.filter((s) => s !== 'coffees'));
    expect(both(await load({ ...locals, target: { ...locals.target, visible: noCoffees } }))).toEqual([false, false]);
  });

  it('the owner, always', async () => {
    set({ siteOn: true });
    expect(both(await load({ ...locals, canEdit: true, canSeePrivate: true }))).toEqual([true, true]);
  });
});
