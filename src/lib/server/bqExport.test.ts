import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb, currentAccountId, setBrewingZone } from './db';
import { buildExport, ExportError, exportView, saveChoices } from './bqExport';
import { bqDateFromLocal, NEW_BEAN_TEMPLATE } from './bqPatch';
import { coffeeBeanUuid } from './bqBeanUuid';
import { keepExport, keptPath, readKept } from './keptExport';
import { createCoffee, deleteCoffee } from './coffees';
import { commitBags } from './bagBatch';
import { resolveRoast, saveRoastLevels } from './roastLevels';
import { setCostHiding } from './costHiding';
import { getRatingSettings, saveRatingSettings, type RatingSettings } from './coffeeRating';
import { BQ_SCALES_KEY, readScale, saveReadScales } from './bqScales';
import { linkBeanConquerorBean } from './beanConquerorLinks';
import { importBeanConquerorData } from './beanconqueror';
import { bcRoastDate, parseBeanConquerorJson, readBeanConquerorZip } from './beanConquerorJson';
import { bean as dbBean, load } from './fixtures/beanconqueror/bags';
import type { ExportView } from '../bqExportRows';

type Db = ReturnType<typeof createDb>;
type Rec = Record<string, unknown>;
const STALE = 'Your coffees or your BQ data changed since this list loaded. Check it again, then download.';
const id = () => currentAccountId();
let db: Db;
beforeEach(() => {
  db = createDb(':memory:');
  rmSync(keptPath(id()), { force: true });
});

// A BQ bean that matches `site()` below field for field, so only what a test changes is a difference.
const bq = (uuid: string, over: Rec = {}): Rec => ({
  ...structuredClone(NEW_BEAN_TEMPLATE), config: { uuid, unix_timestamp: 1_772_000_000 }, name: 'Alpha', roaster: 'Acme', ...over
});
const coffee = (over: Rec = {}, name = 'Alpha'): number => {
  const made = createCoffee(db, {
    roaster: 'Acme', coffee_name: name, origin: null, roast_level: null, processing: null, amount_g: null, cost: null,
    roast_date: null, frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null,
    image_url: null, product_url: null
  });
  set(made.id, over);
  return made.id;
};
const set = (coffeeId: number, over: Rec) => {
  for (const [k, v] of Object.entries(over)) db.prepare(`UPDATE coffees SET ${k} = ? WHERE id = ?`).run(v as string, coffeeId);
  // A level is stored as its number.
  if ('roast_level' in over) set(coffeeId, { roast_degrees: resolveRoast(db, over.roast_level as string) });
};
// Stores the beans in the site's DB and links them to the coffee (one frozen group when several).
const link = (coffeeId: number, ...uuids: string[]) => {
  load(db, uuids.map((u) => dbBean(u, { frozenGroupId: uuids.length > 1 ? `g-${coffeeId}` : null })));
  linkBeanConquerorBean(db, uuids[0], coffeeId);
};

const DATE = new Date(Date.UTC(2026, 11, 20, 9, 14));
async function zipAt(files: Record<string, unknown>, date = DATE): Promise<Uint8Array> {
  const zip = new JSZip();
  for (const [n, v] of Object.entries(files)) zip.file(n, new TextEncoder().encode(JSON.stringify(v)), { date, createFolders: false });
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
const keep = async (beans: Rec[], date = DATE, settings?: Rec) =>
  keepExport(db, id(), await zipAt({ 'Beanconqueror.json': { BEANS: beans, BREWS: [], ...(settings && { SETTINGS: [settings] }) } }, date), 1);
const later = new Date(Date.UTC(2026, 11, 21, 9, 14));

const view = async (now?: Date) => (await exportView(db, id(), now)) as ExportView;
const picksOf = (v: ExportView, ticked?: (key: string, was: boolean) => boolean) =>
  [...v.coffees.flatMap((c) => c.rows), ...v.newBeans].map((r) => ({ key: r.key, sig: r.sig, ticked: ticked?.(r.key, r.ticked) ?? r.ticked }));
const save = async (ticked: (key: string, was: boolean) => boolean) => saveChoices(db, id(), picksOf(await view(), ticked));
const unzip = async (bytes: Uint8Array): Promise<[string, Rec][]> => {
  const zip = await JSZip.loadAsync(bytes);
  return Promise.all(Object.values(zip.files).map(async (f) => [f.name, JSON.parse(await f.async('string'))] as [string, Rec]));
};
const builtBeans = async () => Object.fromEntries(await unzip((await buildExport(db, id())).zip))['Beanconqueror.json'].BEANS as Rec[];

const roastDate = bqDateFromLocal('2026-03-01');
const oldDate = bqDateFromLocal('2026-01-01');

describe('defaults', () => {
  // [case, site columns, BQ bean keys, field, ticked (null: no row)]
  const cases: [string, Rec, Rec, string, boolean | null][] = [
    ['blank in bq: weight', { amount_g: 250 }, {}, 'amount_g', true],
    ['blank in bq: cost', { cost: 20 }, {}, 'cost', true],
    ['blank in bq: farm', { farm: 'F' }, {}, 'farm', true],
    ['blank in bq: flavour', { tasting_notes: 'plum' }, {}, 'tasting_notes', true],
    ['roaster', {}, { roaster: 'Acmee' }, 'roaster', true],
    ['name', {}, { name: 'Alfa' }, 'coffee_name', true],
    ['product link', { product_url: 'https://x.test/a' }, { url: 'https://x.test/b' }, 'product_url', true],
    ['country', { origin: 'Kenya' }, { bean_information: [{ country: 'Peru' }] }, 'origin', true],
    ['region', { region: 'N' }, { bean_information: [{ region: 'S' }] }, 'region', true],
    ['farm', { farm: 'F' }, { bean_information: [{ farm: 'G' }] }, 'farm', true],
    ['producer', { producer: 'P' }, { bean_information: [{ farmer: 'Q' }] }, 'producer', true],
    ['variety', { variety: 'SL28' }, { bean_information: [{ variety: 'SL34' }] }, 'variety', true],
    ['processing', { processing: 'Washed' }, { bean_information: [{ processing: 'Honey' }] }, 'processing', true],
    ['elevation', { elevation: '1800' }, { bean_information: [{ elevation: '1900' }] }, 'elevation', true],
    ['harvest', { harvest_time: '2026' }, { bean_information: [{ harvest_time: '2025' }] }, 'harvest_time', true],
    ['certification', { certification: 'Organic' }, { bean_information: [{ certification: 'FT' }] }, 'certification', true],
    ['roast level', { roast_level: 'Light' }, { roast_range: 4 }, 'roast_level', true],
    ['formatting: flag', { origin: 'Brazil' }, { bean_information: [{ country: '🇧🇷 Brazil' }] }, 'origin', false],
    ['formatting: elevation unit', { elevation: '1,800-2,000 masl' }, { bean_information: [{ elevation: '1800 - 2000m' }] }, 'elevation', false],
    ['formatting: case', {}, { name: 'ALPHA' }, 'coffee_name', false],
    ['formatting: separators', { variety: 'SL28, SL34' }, { bean_information: [{ variety: 'SL28 / sl34' }] }, 'variety', false],
    ['a decimal is a real change', { farm: 'Lot 15' }, { bean_information: [{ farm: 'Lot 1.5' }] }, 'farm', true],
    ['numbers split another way are a real change', { variety: '74, 110' }, { bean_information: [{ variety: '74-1, 10' }] }, 'variety', true],
    ['a range is not one number', { elevation: '1700-1800' }, { bean_information: [{ elevation: '17001800' }] }, 'elevation', true],
    ['a plus sign is a real change', { variety: 'SL28' }, { bean_information: [{ variety: 'SL28+' }] }, 'variety', true],
    ['feet are a real change', { elevation: '1800' }, { bean_information: [{ elevation: '1800 ft' }] }, 'elevation', true],
    ['an accent is a real change', { region: 'Huíla' }, { bean_information: [{ region: 'Huila' }] }, 'region', true],
    ['link punctuation is a real change', { product_url: 'https://x.test/a-b' }, { url: 'https://x.test/a/b' }, 'product_url', true],
    ['weight bq has', { amount_g: 250 }, { weight: 200 }, 'amount_g', false],
    ['cost bq has', { cost: 38 }, { cost: 19 }, 'cost', false],
    ['roast date', { roast_date: '2026-03-01' }, { roastingDate: oldDate }, 'roast_date', true],
    ['freeze date', { frozen_start_date: '2026-03-01' }, { frozenDate: oldDate }, 'frozen_start_date', true],
    ['thaw date', { frozen_end_date: '2026-03-01' }, { unfrozenDate: oldDate }, 'frozen_end_date', true],
    ['archived here, open in bq', { status: 'archive' }, { finished: false }, 'status', true],
    ['finished in bq, open here', { status: 'open' }, { finished: true }, 'status', false],
    ['decaf here, not in bq', { decaf: 1 }, {}, 'decaf', true],
    ['blend here, not in bq', { blend: 1 }, {}, 'blend', true],
    ['decaf in bq, not here', {}, { decaffeinated: true }, 'decaf', false],
    ['blend in bq, not here', {}, { beanMix: 'BLEND' }, 'blend', false],
    ['two origins: differs', { farm: 'F' }, { bean_information: [{ farm: 'G' }, { farm: 'H' }] }, 'farm', false],
    ['two origins: blank first', { farm: 'F' }, { bean_information: [{}, { farm: 'H' }] }, 'farm', false],
    ['blank site link', { product_url: null }, { url: 'https://x.test' }, 'product_url', null],
    ['blank site farm', { farm: '  ' }, { bean_information: [{ farm: 'G' }] }, 'farm', null],
    ['blank site weight', { amount_g: null }, { weight: 200 }, 'amount_g', null],
    ['zero against blank', { cost: 0 }, {}, 'cost', null],
    ['filled flavour profile', { tasting_notes: 'plum' }, { aromatics: 'fig' }, 'tasting_notes', null],
    ['single origin against unknown mix', {}, { beanMix: 'UNKNOWN' }, 'blend', null],
    ['single origin against blank mix', {}, { beanMix: '' }, 'blend', null],
    ['equal text', { farm: 'F' }, { bean_information: [{ farm: ' F ' }] }, 'farm', null],
    ['equal date', { roast_date: '2026-03-01' }, { roastingDate: roastDate }, 'roast_date', null],
    ['equal number', { cost: 19 }, { cost: 19 }, 'cost', null],
    ['open both', { status: 'backlog' }, { finished: false }, 'status', null]
  ];

  it.each(cases)('%s', async (_, site, bean, field, ticked) => {
    const c = coffee(site);
    link(c, 'u1');
    await keep([bq('u1', bean)]);
    const row = (await view()).coffees.flatMap((x) => x.rows).find((r) => r.key === `${c}:${field}`);
    expect(row?.ticked ?? null).toBe(ticked);
    // nothing else differs
    expect((await view()).coffees.flatMap((x) => x.rows)).toHaveLength(ticked === null ? 0 : 1);
  });

  it('marks a formatting-only change, and a real one on any part of a split bag unmarks it', async () => {
    const c = coffee({ origin: 'Brazil' });
    link(c, 'u1', 'u2');
    const part = (uuid: string, country: string) => bq(uuid, { frozenGroupId: 'g', bean_information: [{ country }] });
    const row = async () => (await view()).coffees[0].rows.map((r) => [r.format, r.ticked]);
    await keep([part('u1', '🇧🇷 Brazil'), part('u2', 'brazil')]);
    expect(await row()).toEqual([[true, false]]);
    await keep([part('u1', '🇧🇷 Brazil'), part('u2', 'Peru')], later);
    expect(await row()).toEqual([[false, true]]);
  });

  it('hides prices with "Hide cost data", and still exports a ticked cost', async () => {
    const c = coffee({ cost: 38 });
    link(c, 'u1');
    await keep([bq('u1', { cost: 19 })]);
    const row = async () => (await view()).coffees[0].rows.map((r) => [r.label, r.from, r.to]);
    expect(await row()).toEqual([['Cost', '19', '38']]);
    setCostHiding(db, { all: true, backlog: true, stats: false });
    expect(await row()).toEqual([['Cost', 'hidden', 'hidden']]);
    expect(JSON.stringify(await view())).not.toMatch(/"(19|38)"/);
    await save(() => true);
    expect((await builtBeans())[0].cost).toBe(38);
  });

  it('shows roast levels by name, else by number', async () => {
    const c = coffee({ roast_level: 'Light' });
    link(c, 'u1');
    const row = async (range: number) => {
      await keep([bq('u1', { roast_range: range })]);
      const [r] = (await view()).coffees[0].rows;
      return [r.from, r.to];
    };
    expect(await row(2)).toEqual(['Nordic', 'Light']);
    expect(await row(2.2)).toEqual(['2.2', 'Light']);
    expect(await row(0)).toEqual([null, 'Light']);
  });

  it.each(['up', 'down', 'keep'] as const)('a rename and half steps off (%s) change nothing that matched before', async (half) => {
    const beans = Array.from({ length: 11 }, (_, i) => {
      link(coffee({ roast_degrees: i / 2 }, `C${i}`), `u${i}`);
      return bq(`u${i}`, { name: `C${i}`, roast_range: i / 2 });
    });
    await keep(beans);
    expect((await view()).coffees).toEqual([]);
    saveRoastLevels(db, new Map([[1, 'One'], [2, 'Two']]), half);
    expect((await view()).coffees).toEqual([]);
  });

  it('sends the exact number, and shows numbers when both sides have the same name', async () => {
    const c = coffee({ roast_degrees: 2 });
    link(c, 'u1');
    await keep([bq('u1', { roast_range: 1.5 })]);
    saveRoastLevels(db, new Map(), 'up');
    const [r] = (await view()).coffees[0].rows;
    expect([r.from, r.to]).toEqual(['Nordic (1.5)', 'Nordic (2)']);
    set(c, { roast_degrees: 3.5 });
    const [other] = (await view()).coffees[0].rows;
    expect([other.from, other.to]).toEqual(['Nordic', 'Medium']);
    expect((await builtBeans())[0].roast_range).toBe(3.5);
  });

  it('every step round-trips into an empty account, 0 coming back blank', async () => {
    saveRoastLevels(db, new Map(), 'down');
    for (let i = 0; i <= 10; i++) coffee({ roast_degrees: i / 2 }, `C${String(i).padStart(2, '0')}`);
    await keep([]);
    const { main, beanFiles } = await readBeanConquerorZip(Buffer.from((await buildExport(db, id())).zip));
    const empty = createDb(':memory:');
    const parsed = parseBeanConquerorJson({ main, beanFiles, brewFiles: [] });
    importBeanConquerorData(empty, parsed);
    commitBags(empty, parsed.beans.map((b) => ({ bagId: b.id, stage: 'backlog' as const })));
    const got = empty.prepare(`SELECT roast_degrees AS d FROM coffees ORDER BY coffee_name`).all() as { d: number | null }[];
    expect(got.map((r) => r.d)).toEqual([null, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5]);
  });

  it('shows both values in plain words', async () => {
    const c = coffee({ status: 'archive', blend: 1, roast_date: '2026-03-01' });
    link(c, 'u1');
    await keep([bq('u1', { name: 'Alfa' })]);
    const [x] = (await view()).coffees;
    expect(x).toMatchObject({ id: c, name: 'Alpha', roaster: 'Acme', parts: 1 });
    expect(x.slug).toBeTruthy();
    expect(x.rows.map((r) => [r.label, r.from, r.to])).toEqual([
      ['Name', 'Alfa', 'Alpha'], ['Roast date', null, '2026-03-01'], ['Bean mix', 'Single origin', 'Blend'], ['Archived', 'No', 'Yes']
    ]);
  });
});

it('nothing kept: no view', async () => {
  expect(await exportView(db, id())).toBeNull();
  await expect(buildExport(db, id())).rejects.toThrow(ExportError);
  await expect(saveChoices(db, id(), [])).rejects.toThrow(ExportError);
});

it('stale: over 24 hours old as a wall time in the brewing zone', async () => {
  await keep([bq('u1')]);
  setBrewingZone(db, 'Asia/Tokyo'); // UTC+9, so 9:14 on the 20th there is 00:14 UTC
  expect(await view(new Date('2026-12-21T00:00:00Z'))).toMatchObject({ exportedAt: '2026-12-20T09:14:00', stale: false });
  expect((await view(new Date('2026-12-21T00:30:00Z'))).stale).toBe(true);
});

it('split bag: one row per field, written to every part, never the per-part ones', async () => {
  const c = coffee({ amount_g: 750, cost: 60, status: 'archive', frozen_start_date: '2026-03-01', frozen_end_date: '2026-04-01' });
  link(c, 'p1', 'p2', 'p3');
  const part = (u: string, over: Rec = {}) => bq(u, { name: 'Alfa', weight: 250, cost: 20, frozenGroupId: 'g', ...over });
  await keep([part('p1', { name: 'Alpha' }), part('p2'), part('p3', { name: 'Alf' })]);
  const v = await view();
  expect(v.coffees).toHaveLength(1);
  expect(v.coffees[0].parts).toBe(3);
  expect(v.coffees[0].rows.map((r) => [r.key, r.from, r.ticked])).toEqual([[`${c}:coffee_name`, 'Alfa', true]]);
  expect(await builtBeans()).toEqual([part('p1', { name: 'Alpha' }), part('p2', { name: 'Alpha' }), part('p3', { name: 'Alpha' })]);
});

it('a part of a frozen group is never given the bag totals, even as the only linked one', async () => {
  const c = coffee({ amount_g: 750 });
  link(c, 'p1');
  await keep([bq('p1', { frozenGroupId: 'g' }), bq('p2', { frozenGroupId: 'g', name: 'Other' })]);
  expect((await view()).coffees).toEqual([]);
});

it('notes what cannot be exported, naming the coffee', async () => {
  const gone = coffee({}, 'Gone');
  link(gone, 'u-gone');
  // Text the site couldn't match (no number): no level, and nothing to note.
  const odd = coffee({ farm: 'F' }, 'Odd');
  db.prepare(`UPDATE coffees SET roast_level = 'Charred' WHERE id = ?`).run(odd);
  link(odd, 'u-odd');
  const own = coffee({}, 'Own');
  const ownBean = bq(coffeeBeanUuid(own), { name: 'Own', config: { uuid: coffeeBeanUuid(own), unix_timestamp: Math.floor(Date.now() / 1000) } });
  await keep([bq('u-odd', { name: 'Odd' }), ownBean]);
  const v = await view();
  expect(v.notes).toHaveLength(2);
  for (const name of ['Gone', 'Own']) expect(v.notes.filter((n) => n.includes(name))).toHaveLength(1);
  expect(v.newBeans).toEqual([]);
  expect(v.coffees.flatMap((x) => x.rows.map((r) => r.key))).toEqual([`${odd}:farm`]);
});

it('a new coffee that looks like an unlinked bean starts unticked and names it', async () => {
  const a = coffee({}, 'Kenya Gachatha');
  const b = coffee({}, 'Fresh');
  await keep([bq('stray', { name: 'KENYA gachatha!', roaster: 'acme' })]);
  expect((await view()).newBeans.map((n) => [n.id, n.ticked, n.looksLike])).toEqual([
    [b, true, null], [a, false, 'KENYA gachatha!']
  ]);
});

describe('choices', () => {
  const named = async () => {
    const c = coffee();
    link(c, 'u1');
    await keep([bq('u1', { name: 'Alfa' })]);
    return c;
  };
  const stored = () => db.prepare(`SELECT COUNT(*) c FROM bq_export_choices`).get();
  const ticked = async () => (await view()).coffees[0].rows[0].ticked;

  it('hold while both values stay, and reset when either changes', async () => {
    const c = await named();
    expect(await save(() => false)).toMatchObject({ changes: 0, newBeans: 0 });
    expect(await ticked()).toBe(false);
    set(c, { coffee_name: 'Alpha 2' });
    expect(await ticked()).toBe(true);
    await save(() => false);
    await keep([bq('u1', { name: 'Alfie' })], later);
    expect(await ticked()).toBe(true);
  });

  it('only those that differ from the default are stored, replacing all', async () => {
    await named();
    await save(() => false);
    expect(stored()).toEqual({ c: 1 });
    expect(await save(() => true)).toMatchObject({ changes: 1, newBeans: 0 });
    expect(stored()).toEqual({ c: 0 });
  });

  it('an unwanted new coffee stays unticked until it has a bean', async () => {
    const c = coffee();
    await keep([]);
    await save(() => false);
    set(c, { farm: 'F', coffee_name: 'Renamed' });
    await keep([bq('other', { name: 'Unrelated' })], later);
    expect((await view()).newBeans.map((n) => n.ticked)).toEqual([false]);
    link(c, 'u1');
    await keep([bq('u1', { name: 'Renamed' })], later);
    expect((await view()).newBeans).toEqual([]);
  });

  it('a reused id starts from the defaults', async () => {
    const c = coffee();
    await keep([]);
    await save(() => false);
    deleteCoffee(db, c);
    expect(coffee()).toBe(c);
    expect(stored()).toEqual({ c: 0 });
    expect((await view()).newBeans.map((n) => n.ticked)).toEqual([true]);
  });

  it('a stale list is refused', async () => {
    const c = await named();
    coffee({}, 'Fresh');
    const picks = picksOf(await view(), () => false);
    for (const bad of [picks.slice(1), [...picks, { key: `${c}:cost`, sig: 'x', ticked: true }], [picks[0], picks[0]],
      [{ ...picks[0], sig: 'x' }, picks[1]]]) {
      await expect(saveChoices(db, id(), bad)).rejects.toThrow(new ExportError(STALE));
    }
    for (const bad of [null, 'x', {}, [null], [1], [{ key: picks[0].key, sig: picks[0].sig, ticked: 'yes' }]]) {
      await expect(saveChoices(db, id(), bad)).rejects.toThrow(ExportError);
    }
    set(c, { coffee_name: 'Changed' });
    await expect(saveChoices(db, id(), picks)).rejects.toThrow(new ExportError(STALE));
    expect(stored()).toEqual({ c: 0 });
  });

  it('nothing ticked', async () => {
    await named();
    await save(() => false);
    await expect(buildExport(db, id())).rejects.toThrow(new ExportError('Nothing is selected to export.'));
  });
});

describe('the built zip', () => {
  const FLAG = '\u{1F1EA}\u{1F1F9}';
  // 502 beans over two files (a split bag straddles them) and brews over three.
  async function big() {
    const fix = coffee({ farm: 'F', cost: 38, amount_g: 250, decaf: 1 }, 'Fix');
    link(fix, 'fix');
    const bag = coffee({ product_url: 'https://x.test', amount_g: 500, status: 'archive' }, 'Bag');
    link(bag, 'p1', 'p2');
    const wanted = coffee({ tasting_notes: 'plum' }, 'Wanted');
    coffee({}, 'Unwanted');
    const filler = Array.from({ length: 498 }, (_, i) => bq(`f${i}`, { name: `${FLAG.repeat(40)} ${i}`, note: 'mine' }));
    const files: Record<string, Rec | Rec[]> = {
      'Beanconqueror.json': {
        BEANS: [bq('fix', { name: 'Fix', cost: 19, rating: 4 }), ...filler, bq('p1', { name: 'Bag', frozenGroupId: 'g' })],
        BREWS: [{ config: { uuid: 'b0' }, note: FLAG }], SETTINGS: [{ brew_rating: 5 }], MILL: [{ name: 'm' }]
      },
      'Beanconqueror_Beans_1.json': [bq('p2', { name: 'Bag', frozenGroupId: 'g' }), bq('last', { name: `${FLAG} Last` })],
      'Beanconqueror_Brews_1.json': [{ config: { uuid: 'b1' } }],
      'Beanconqueror_Brews_2.json': [{ config: { uuid: 'b2' } }]
    };
    await keepExport(db, id(), await zipAt(files), 1);
    return { fix, wanted, files };
  }

  it('holds only ticked changes', async () => {
    const { fix, wanted, files } = await big();
    // cost starts unticked and stays so; decaf is unticked by hand; the other new coffee is left out
    await save((key, was) => (key === `${fix}:decaf` || (key.endsWith(':new') && key !== `${wanted}:new`) ? false : was));
    const kept = (await readKept(id()))!.zip;
    const r = await buildExport(db, id());
    expect({ changes: r.changes, newBeans: r.newBeans }).toEqual({ changes: 3, newBeans: 1 });

    const expected = structuredClone(files);
    const main = (expected['Beanconqueror.json'] as { BEANS: Rec[] }).BEANS;
    const rest = expected['Beanconqueror_Beans_1.json'] as Rec[];
    main[0].weight = 250; // blank in BQ
    (main[0].bean_information as Rec[]).push({ farm: 'F' });
    for (const p of [main.at(-1)!, rest[0]]) p.url = 'https://x.test';
    const got = await unzip(r.zip);
    const added = (Object.fromEntries(got)['Beanconqueror_Beans_1.json'] as unknown as Rec[]).at(-1)!;
    expect(added).toMatchObject({ name: 'Wanted', roaster: 'Acme', aromatics: 'plum', attachments: [], config: { uuid: coffeeBeanUuid(wanted) } });
    rest.push(added);

    expect(got.map(([n]) => n)).toEqual((await unzip(kept)).map(([n]) => n));
    expect(Object.fromEntries(got)).toEqual(expected);
  });

  it('comes back through the import with nothing left to export', async () => {
    await big();
    await save(() => true);
    const { zip } = await buildExport(db, id());
    importBeanConquerorData(db, parseBeanConquerorJson(await readBeanConquerorZip(zip)));
    await keepExport(db, id(), zip, 2);
    expect(await view()).toMatchObject({ coffees: [], newBeans: [], notes: [] });
  });
});

const ten = (day: string) => `${day}T10:00:00.000Z`;

it('writes every column into the built bean', async () => {
  const c = coffee({
    roaster: 'Acme Roasters', coffee_name: 'Alpha Two', product_url: 'https://x.test/new', roast_date: '2026-03-01',
    roast_level: 'Light', amount_g: 250, cost: 38, decaf: 1, blend: 1, tasting_notes: 'plum', status: 'archive',
    frozen_start_date: '2026-03-05', frozen_end_date: '2026-04-05', origin: 'Kenya', processing: 'Washed', producer: 'P',
    farm: 'F', variety: 'SL28', region: 'N', elevation: '1800', harvest_time: '2026', certification: 'Organic'
  });
  link(c, 'u1');
  const old = bq('u1', {
    url: 'https://x.test/old', roastingDate: oldDate, roast_range: 4, weight: 200, cost: 19, note: 'mine',
    frozenDate: oldDate, unfrozenDate: oldDate,
    bean_information: [{
      country: 'Peru', processing: 'Honey', farmer: 'Q', farm: 'G', variety: 'SL34', region: 'S', elevation: '1900',
      harvest_time: '2025', certification: 'FT', percentage: 100
    }]
  });
  await keep([old]);
  expect((await view()).coffees[0].rows).toHaveLength(22); // every column bqExport knows
  await save(() => true);
  const { zip } = await buildExport(db, id());
  expect((Object.fromEntries(await unzip(zip))['Beanconqueror.json'].BEANS as Rec[])).toEqual([{
    ...old, name: 'Alpha Two', roaster: 'Acme Roasters', url: 'https://x.test/new', roastingDate: ten('2026-03-01'),
    roast_range: 2.5, weight: 250, cost: 38, decaffeinated: true, beanMix: 'BLEND', aromatics: 'plum', finished: true,
    frozenDate: ten('2026-03-05'), unfrozenDate: ten('2026-04-05'),
    bean_information: [{
      country: 'Kenya', processing: 'Washed', farmer: 'P', farm: 'F', variety: 'SL28', region: 'N', elevation: '1800',
      harvest_time: '2026', certification: 'Organic', percentage: 100
    }]
  }]);
  // and reads back as no difference, dates included
  await keepExport(db, id(), zip, 2);
  expect((await view()).coffees).toEqual([]);
});

it('a new bean gets 10:00 UTC dates, the same day from UTC-10 to UTC+13', async () => {
  coffee({ roast_date: '2026-03-08', frozen_start_date: '2026-11-01', frozen_end_date: '2026-12-31' });
  await keep([]);
  const [b] = await builtBeans();
  expect([b.roastingDate, b.frozenDate, b.unfrozenDate]).toEqual(['2026-03-08', '2026-11-01', '2026-12-31'].map(ten));
  for (const v of [b.roastingDate, b.frozenDate, b.unfrozenDate] as string[]) {
    const day = v.slice(0, 10);
    expect(bcRoastDate(v)).toBe(day);
    for (const timeZone of ['Pacific/Honolulu', 'America/Denver', 'Asia/Tokyo', 'Pacific/Auckland']) {
      expect(new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(v))).toBe(day);
    }
  }
});

it("leaves out a date that isn't a real day, and says so", async () => {
  const c = coffee({ roast_date: '2026-13-01', frozen_start_date: 'spring', frozen_end_date: '2026-02-30' }, 'Odd');
  const linked = coffee({ roast_date: '1/3/2026', farm: 'F' }, 'Linked');
  link(linked, 'u1');
  await keep([bq('u1', { name: 'Linked', roastingDate: oldDate })]);
  const v = await view();
  expect(v.notes).toHaveLength(4);
  expect(v.notes.filter((n) => n.startsWith('Odd (Acme) has a'))).toHaveLength(3);
  expect(v.coffees.flatMap((x) => x.rows.map((r) => r.key))).toEqual([`${linked}:farm`]);
  const [old, added] = await builtBeans();
  expect(old.roastingDate).toBe(oldDate);
  expect(added.config).toMatchObject({ uuid: coffeeBeanUuid(c) });
  expect([added.roastingDate, added.frozenDate, added.unfrozenDate]).toEqual(
    [NEW_BEAN_TEMPLATE.roastingDate, NEW_BEAN_TEMPLATE.frozenDate, NEW_BEAN_TEMPLATE.unfrozenDate]);
});

describe('a list that moved on', () => {
  const refused = async (picks: unknown) => expect(saveChoices(db, id(), picks)).rejects.toThrow(new ExportError(STALE));

  it('a new coffee was edited', async () => {
    const c = coffee();
    await keep([]);
    const picks = picksOf(await view());
    const { list } = await saveChoices(db, id(), picks);
    set(c, { farm: 'F' });
    await refused(picks);
    await expect(buildExport(db, id(), list)).rejects.toThrow(new ExportError(STALE));
    // the saved untick is about the coffee, not its values
    await save(() => false);
    set(c, { farm: 'G' });
    expect((await view()).newBeans.map((n) => n.ticked)).toEqual([false]);
  });

  it('a look-alike appeared', async () => {
    coffee({}, 'Kenya');
    await keep([]);
    const picks = picksOf(await view());
    await keep([bq('stray', { name: 'Kenya' })], later);
    await refused(picks);
  });

  it('a bean gained a second origin entry', async () => {
    const c = coffee({ farm: 'F' });
    link(c, 'u1');
    await keep([bq('u1', { bean_information: [{ farm: 'G' }] })]);
    const picks = picksOf(await view());
    await keep([bq('u1', { bean_information: [{ farm: 'G' }, { farm: 'H' }] })], later);
    await refused(picks);
  });

  it('an unticked new coffee stays unticked through a look-alike and after it is gone', async () => {
    coffee({}, 'Kenya');
    await keep([]);
    await save(() => false);
    await keep([bq('stray', { name: 'Kenya' })], later);
    const ticked = async () => (await view()).newBeans.map((n) => n.ticked);
    expect(await ticked()).toEqual([false]);
    await save((_, was) => was);
    await keep([], later);
    expect(await ticked()).toEqual([false]);
  });

  it('a download refuses a list that changed since it was saved', async () => {
    const c = coffee({ farm: 'F' });
    link(c, 'u1');
    await keep([bq('u1', { name: 'Alfa' })]);
    const { list } = await save((key, was) => (key.endsWith(':farm') ? false : was));
    expect((await buildExport(db, id(), list)).changes).toBe(1);
    set(c, { farm: 'F2' }); // its row goes back to ticked
    await expect(buildExport(db, id(), list)).rejects.toThrow(new ExportError(STALE));
    expect((await buildExport(db, id())).changes).toBe(2);
  });
});

it('two exports in a row add the same new-bean uuids', async () => {
  const a = coffee({}, 'A');
  const b = coffee({}, 'B');
  await keep([]);
  const uuids = async () => (await builtBeans()).map((x) => (x.config as { uuid: string }).uuid);
  const first = await uuids();
  expect(first).toEqual([coffeeBeanUuid(a), coffeeBeanUuid(b)]);
  expect(await uuids()).toEqual(first);
});

it('loads in plain node', () => {
  expect(() => execFileSync('node', ['-e', "import('./src/lib/server/bqExport.ts')"], { stdio: 'pipe' })).not.toThrow();
});

describe('a coffee id used again', () => {
  afterEach(() => vi.useRealTimers());
  const at = (time: string) => vi.setSystemTime(new Date(time));
  const linkedTo = (uuid: string) =>
    (db.prepare(`SELECT coffee_id FROM beanconqueror_beans WHERE id = ?`).get(uuid) as { coffee_id: number | null }).coffee_id;
  const importZip = async (zip: Uint8Array) => importBeanConquerorData(db, parseBeanConquerorJson(await readBeanConquerorZip(zip)));

  it("never takes the deleted coffee's bean, and still gets its own", async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    at('2026-12-01T10:00:00Z');
    const x = coffee({}, 'Xeno');
    await keep([]);
    const first = (await buildExport(db, id())).zip; // X's bean goes to BQ
    deleteCoffee(db, x);
    at('2026-12-02T10:00:00Z');
    const y = coffee({}, 'Yarrow');
    expect(y).toBe(x);
    await importZip(first);
    expect(linkedTo(coffeeBeanUuid(x))).toBeNull();

    await keepExport(db, id(), first, 2);
    const before = (Object.fromEntries(await unzip(first))['Beanconqueror.json'].BEANS as Rec[])[0];
    expect((await view()).notes).toEqual([]);
    const second = (await buildExport(db, id())).zip;
    const beans = Object.fromEntries(await unzip(second))['Beanconqueror.json'].BEANS as Rec[];
    expect(beans).toHaveLength(2);
    expect(beans[0]).toEqual(before);
    expect(beans[1]).toMatchObject({ name: 'Yarrow' });
    const own = (beans[1].config as { uuid: string }).uuid;
    expect(own).not.toBe(coffeeBeanUuid(y));

    await importZip(second);
    expect(linkedTo(own)).toBe(y);
    expect(linkedTo(coffeeBeanUuid(y))).toBeNull();
  });

  it('a new bean links to its coffee on the way back', async () => {
    const c = coffee();
    await keep([]);
    await importZip((await buildExport(db, id())).zip);
    expect(linkedTo(coffeeBeanUuid(c))).toBe(c);
  });
});

describe('ratings and comments (#339)', () => {
  const ratings = (over: Partial<RatingSettings> = {}) => saveRatingSettings(db, {
    ...getRatingSettings(db), siteOn: true, scale: 'custom', custom: { min: 0, max: 10, step: 0.1 }, zeroIsScore: true,
    sendRating: 'off', sendComment: 'off', sendZero: 'skip', ...over
  });
  const FIVE = { bean_rating: 5, bean_rating_steps: 0.25 };
  const ZERO = 'Rated 0 out of 10 on Bean Tracker.';
  // A coffee linked to u1, its rating and comment, and the one BQ bean.
  const one = async (site: Rec, bean: Rec = {}, settings: Rec = FIVE) => {
    const c = coffee(site);
    link(c, 'u1');
    await keep([bq('u1', bean)], DATE, settings);
    return c;
  };
  const rows = async () => (await view()).coffees.flatMap((x) => x.rows).map((r) => [r.label, r.from, r.to]);
  const built = async (at = 0) => (await builtBeans())[at];

  it('sends nothing with site ratings off, or with both left off', async () => {
    await one({ rating: 8, rating_comment: 'good' });
    ratings({ siteOn: false, sendRating: 'always', sendComment: 'replace', sendZero: 'both' });
    expect(await rows()).toEqual([]);
    ratings();
    expect(await rows()).toEqual([]);
  });

  it.each([
    ['blank', 0, '4.25 (8.7 out of 10 here)'], ['blank', 3, null], ['always', 0, '4.25 (8.7 out of 10 here)'],
    ['always', 3, '4.25 (8.7 out of 10 here)'], ['always', 4.25, null]
  ] as const)('rating %s over a BQ %s', async (sendRating, theirs, to) => {
    await one({ rating: 8.7 }, { rating: theirs });
    ratings({ sendRating });
    expect(await rows()).toEqual(to ? [['Rating', theirs ? String(theirs) : null, to]] : []);
    if (to) expect((await built()).rating).toBe(4.25);
  });

  it('says nothing about the site scale when the number means the same', async () => {
    await one({ rating: 8 });
    ratings({ sendRating: 'always', wins: 'bq' }); // whatever wins, the stored value is sent
    expect(await rows()).toEqual([['Rating', null, '4']]);
  });

  it('takes the scale set by hand, else the kept export\'s own, else one worked out from its ratings', async () => {
    const c = coffee({ rating: 8 });
    link(c, 'u1');
    ratings({ sendRating: 'blank' });
    const sent = async (settings?: Rec, others: number[] = []) => {
      await keep([bq('u1'), ...others.map((rating, i) => bq(`o${i}`, { name: `O${i}`, rating }))], DATE, settings);
      return (await built()).rating;
    };
    // No scales saved at all, as on an account that imported before they were.
    expect(await sent({ bean_rating: 100, bean_rating_steps: 1 })).toBe(80);
    expect(await sent(undefined, [17, 3])).toBe(16);
    saveReadScales(db, { bean: readScale(10, 1, []), brew: readScale(10, 1, []) });
    expect(await sent(FIVE)).toBe(4);
    db.prepare(`UPDATE app_meta SET value = json_set(value, '$.bean.set', json('{"max":50,"step":1}')) WHERE key = ?`).run(BQ_SCALES_KEY);
    expect(await sent(FIVE)).toBe(40);
  });

  it('never rounds a rating above 0 down to 0', async () => {
    await one({ rating: 0.2 }, {}, { bean_rating: 5, bean_rating_steps: 1 });
    ratings({ sendRating: 'blank' });
    expect((await built()).rating).toBe(1);
  });

  it.each([
    ['skip', null, ''], ['lowest', 0.25, ''], ['note', 0, ZERO], ['both', 0.25, ZERO]
  ] as const)('a rating of 0: %s', async (sendZero, rating, note) => {
    await one({ rating: 0 });
    ratings({ sendRating: 'blank', sendZero });
    expect(await rows()).toEqual([
      ...(rating ? [['Rating', null, `${rating} (0 out of 10 here)`]] : []), ...(note ? [['Notes', null, note]] : [])
    ]);
    if (rating !== null) expect(await built()).toMatchObject({ rating, note });
  });

  it('a 0 that is no score, or ratings not sent, sends nothing', async () => {
    await one({ rating: 0 });
    for (const over of [{ zeroIsScore: false }, { custom: { min: 1, max: 10, step: 1 } }, { sendRating: 'off' as const }]) {
      ratings({ sendRating: 'always', sendZero: 'both', ...over });
      expect(await rows()).toEqual([]);
    }
  });

  it.each<[string, RatingSettings['sendComment'], string | null, string, string | null]>([
    ['appends below', 'append', 'good', 'mine', 'mine\n\ngood'],
    ['appends into blank notes', 'append', 'good', '', 'good'],
    ['has it already, whatever the line breaks', 'append', 'a\nb', 'x\r\na\r\nb', null],
    ['matches whole lines only', 'append', 'good', 'not good', 'not good\n\ngood'],
    ['replaces', 'replace', 'good', 'mine', 'good'],
    ['replaces part of a line', 'replace', 'good', 'not good', 'good'],
    ['replaces nothing with the same text', 'replace', 'a\nb', ' a\r\nb\n', null],
    ['never blanks on replace', 'replace', '  ', 'mine', null],
    ['never blanks on append', 'append', null, 'mine', null],
    ['off', 'off', 'good', 'mine', null]
  ])('comment: %s', async (_, sendComment, comment, note, to) => {
    await one({ rating_comment: comment }, { note });
    ratings({ sendComment });
    expect(await rows()).toEqual(to === null ? [] : [['Notes', note.trim() ? note : null, to]]);
    if (to !== null) expect((await built()).note).toBe(to);
  });

  it('keeps the zero line when the comment replaces notes on a bean that now has a rating', async () => {
    const c = await one({ rating: 0, rating_comment: 'sour' }, { rating: 0.25, note: `old\n\n${ZERO}` });
    ratings({ sendRating: 'blank', sendComment: 'replace', sendZero: 'both' });
    expect(await rows()).toEqual([['Notes', `old\n\n${ZERO}`, `sour\n\n${ZERO}`]]);
    set(c, { rating: 8 });
    expect(await rows()).toEqual([['Notes', `old\n\n${ZERO}`, 'sour']]);
  });

  it('split bag: the same rating on every part, notes worked out per part', async () => {
    const c = coffee({ rating: 8, rating_comment: 'good' });
    link(c, 'p1', 'p2');
    const part = (u: string, note: string, rating = 0) => bq(u, { frozenGroupId: 'g', note, rating });
    await keep([part('p1', 'one', 4), part('p2', 'two')], DATE, FIVE);
    ratings({ sendRating: 'always', sendComment: 'append' });
    expect((await view()).coffees[0].rows.map((r) => r.key)).toEqual([`${c}:rating`, `${c}:comment`]);
    expect(await builtBeans()).toEqual([part('p1', 'one\n\ngood', 4), part('p2', 'two\n\ngood', 4)]);
  });

  it('split bag: a rating on any part means BQ has one; a replacement lists everything it overwrites', async () => {
    const c = coffee({ rating: 8, rating_comment: 'good' });
    link(c, 'p1', 'p2', 'p3');
    const part = (u: string, note: string, rating = 0) => bq(u, { frozenGroupId: 'g', note, rating });
    await keep([part('p1', ''), part('p2', 'two', 3), part('p3', 'three', 2)], DATE, FIVE);
    ratings({ sendRating: 'blank', sendZero: 'both' });
    expect(await rows()).toEqual([]);
    set(c, { rating: 0 });
    expect(await rows()).toEqual([]);
    set(c, { rating: 8 });
    ratings({ sendRating: 'always', sendComment: 'replace' });
    expect(await rows()).toEqual([['Rating', '3, 2', '4'], ['Notes', 'two\n\nthree', 'good']]);
    await keep([part('p1', ''), part('p2', 'two'), part('p3', 'three')], DATE, FIVE);
    ratings({ sendRating: 'blank' });
    expect((await builtBeans()).map((b) => b.rating)).toEqual([4, 4, 4]);
  });

  it('a new bean gets them too, and an older list is stale', async () => {
    const c = coffee({ rating: 0, rating_comment: 'sour' });
    await keep([], DATE, FIVE);
    ratings();
    const before = picksOf(await view());
    ratings({ sendRating: 'blank', sendComment: 'append', sendZero: 'both' });
    await expect(saveChoices(db, id(), before)).rejects.toThrow(new ExportError(STALE));
    expect(await built()).toMatchObject({ rating: 0.25, note: `sour\n\n${ZERO}` });
    await save(() => false);
    set(c, { rating_comment: 'bitter' }); // the untick is about the coffee, not its values
    expect((await view()).newBeans.map((n) => n.ticked)).toEqual([false]);
  });

  it('a settings or scale change makes an old list stale and drops its ticks', async () => {
    await one({ rating: 8, rating_comment: 'good' }, { note: 'mine' });
    ratings({ sendRating: 'always', sendComment: 'append' });
    const picks = picksOf(await view(), () => false);
    await saveChoices(db, id(), picks);
    ratings({ sendRating: 'always', sendComment: 'replace' });
    await expect(saveChoices(db, id(), picks)).rejects.toThrow(new ExportError(STALE));
    expect((await view()).coffees[0].rows.map((r) => r.ticked)).toEqual([false, true]);
    await keep([bq('u1', { note: 'mine' })], later, { bean_rating: 10, bean_rating_steps: 1 });
    expect((await view()).coffees[0].rows.map((r) => r.ticked)).toEqual([true, true]);
  });

  const modes = (['off', 'blank', 'always'] as const).flatMap((sendRating) => (['off', 'append', 'replace'] as const).flatMap(
    (sendComment) => (['skip', 'lowest', 'note', 'both'] as const).map((sendZero) => ({ sendRating, sendComment, sendZero }))));
  it.each(modes)('imported back, leaves no rating or notes rows: %j', async (mode) => {
    link(coffee({ rating: 8.7, rating_comment: 'good\nvery' }, 'Rated'), 'u1');
    link(coffee({ rating: 0, rating_comment: 'sour' }, 'Zero'), 'u2');
    link(coffee({ rating: 0 }, 'Had'), 'u3');
    coffee({ rating: 0, rating_comment: 'new one' }, 'Fresh');
    await keep([
      bq('u1', { name: 'Rated', rating: 2, note: 'a\r\nb' }), bq('u2', { name: 'Zero' }), bq('u3', { name: 'Had', rating: 3, note: 'kept' })
    ], DATE, FIVE);
    ratings(mode);
    const v = await view();
    if (![...v.coffees.flatMap((c) => c.rows), ...v.newBeans].length) return;
    const { zip } = await buildExport(db, id());
    importBeanConquerorData(db, parseBeanConquerorJson(await readBeanConquerorZip(zip)));
    await keepExport(db, id(), zip, 2);
    expect(await view()).toMatchObject({ coffees: [], newBeans: [] });
  });
});
