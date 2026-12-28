// Two non-owner accounts (A, B) and the owner: whatever A writes is invisible to B and the owner.
import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { accountDir, curationDb, getDb, getHouseholdSize, setHouseholdSize, withAccount } from './db';
import { getSharedDb } from './sharedDb';
import { createAccount } from './accounts';
import { createCoffee, getBacklogCoffees } from './coffees';
import { createSubscription, getSubscriptions } from './subscriptions';
import { importBeanConquerorData } from './beanconqueror';
import { listRecipes, saveRecipe } from './recipes';
import { getUserKv, setUserKv } from './userKv';
import { createAlert, getActiveAlerts } from './alerts';
import { accountImagesRoot, sharedImagesRoot, storeImageCopy } from './imageCopies';
import { cachedCard } from './recaps/card';
import { getRoasterImage, setRoasterImage } from './roasterImages';
import { getGearDetails, saveGearDetails } from './gearDetails';
import { getRoasterWebsite, setRoasterWebsite } from './roasterWebsites';
import { ACCOUNT_CAP_NOTE, recordTavilyCall, tavilyAvailable, tavilyCallsInWindow } from './imageSuggest/providers/tavily';

process.env.TAVILY_API_KEY = 'k';
let owner: number, A: number, B: number;
beforeAll(() => {
  const s = getSharedDb();
  [owner, A, B] = ['o', 'a', 'b'].map((u, i) => createAccount(s, { username: u, role: i ? 'user' : 'owner' }).id);
});
const as = <T>(id: number, fn: () => T) => withAccount(id, fn);

const coffee = {
  roaster: 'Iso', coffee_name: 'Only A', origin: 'Kenya', roast_level: 'Light', processing: 'Washed', amount_g: 200, cost: 18,
  roast_date: '2026-01-01', frozen_start_date: null, frozen_end_date: null, rest_days_low: 10, rest_days_high: 20, image_url: null
};
const bean = { id: 'iso-b', name: 'Iso bean', roaster: 'Iso', roastDate: null, roastType: null, degreeOfRoast: null, customDegreeOfRoast: null, blend: null, weightG: 200, cost: 1, aromatics: null, cuppingPoints: null, decaffeinated: false, url: null, eanArticleNumber: null, notes: null, rating: null, bcCreatedAt: null, bcArchived: false, frozenGroupId: null, frozenDate: null, unfrozenDate: null };
const method = { id: 'iso-m', preparationMethod: 'V60', name: 'V60', preparationStyle: null, preparationTools: null, tools: [], notes: null, bcArchived: false, bcCreatedAt: null };
const grinder = { id: 'iso-g', name: 'Grinder', notes: null, bcArchived: false, bcCreatedAt: null, hasAdjustableSpeed: false };
const brew = { bcCreatedAt: '2026-06-01T12:00:00.000Z', beanId: 'iso-b', preparationId: 'iso-m', millId: 'iso-g', grindSetting: null, groundCoffeeG: 20, brewTemperature: 91, beanType: null, grindSpeedRpm: null, grindTime: null, profile: null, preparationTools: null, toolUuids: [], temperatureTime: null, brewTime: null, bloomTime: null, firstDripTime: null, waterAmountG: 300, coffeeType: null, coffeeConcentration: null, rating: 8, notes: null, beverageQuantity: null, tdsPercent: null, extractionYieldPercent: null, brewRatio: null, beanAgeDays: null, bcArchived: false, water: null };
const def = { v: 1, pours: [], pourCount: { min: 1, max: 1 }, ratio: { targets: [16], tol: 1 }, tempC: null, totalS: null, notes: null, drippers: [], anySpeed: false, equalSplit: false } as never;

// Per-account kinds: write in A, read in A / B / owner.
const kinds: [string, () => void, () => unknown][] = [
  ['coffees', () => createCoffee(getDb(), coffee), () => getBacklogCoffees(getDb()).length],
  ['subscriptions', () => createSubscription(getDb(), { roaster_service: 'Iso', subscription_name: null, price: 10, bag_count: 1, amount_per_bag_g: 250, renewal_day: 1 }), () => getSubscriptions(getDb()).length],
  ['BQ beans and brews (importer)', () => importBeanConquerorData(getDb(), { beans: [bean], beanOrigins: [], methods: [method], grinders: [grinder], brews: [brew] }), () => ['beans', 'brews'].map((t) => (getDb().prepare(`SELECT COUNT(*) n FROM beanconqueror_${t}`).get() as { n: number }).n)],
  ['recipes', () => saveRecipe(getDb(), { name: 'Iso', tags: [], def }), () => listRecipes(getDb()).length],
  ['app_meta settings', () => setHouseholdSize(getDb(), 7), () => getHouseholdSize(getDb())],
  ['user_kv', () => setUserKv(getDb(), 'u', 'k', { v: 1 }), () => getUserKv(getDb(), 'u', 'k')],
  ['alerts', () => createAlert(getDb(), { source: 'iso', message: 'm' }), () => getActiveAlerts(getDb()).length]
];
describe.each(kinds)('%s', (_n, write, read) => {
  it('written in A is absent in B and the owner', () => {
    const [ownerBefore, bBefore] = [owner, B].map((id) => as(id, read));
    as(A, write);
    expect(as(A, read)).not.toEqual(ownerBefore);
    expect(as(B, read)).toEqual(bBefore);
    expect(as(owner, read)).toEqual(ownerBefore);
  });
});

// Curation tables: a non-owner write is an override seen only by A; the shared default moves only on an owner write.
type Db = ReturnType<typeof getDb>;
const curated: [string, (db: Db, v: string) => void, () => unknown][] = [
  ['roaster images', (db, v) => setRoasterImage(db, 'IsoR', `https://x.test/${v}.jpg`), () => getRoasterImage(getDb(), 'IsoR')],
  ['roaster websites', (db, v) => setRoasterWebsite(db, 'IsoR', `https://${v}.test`), () => getRoasterWebsite(getDb(), 'IsoR')],
  ['gear details', (db, v) => saveGearDetails(db, { kind: 'grinder', name: 'IsoG', values: {}, imageUrl: `https://x.test/${v}.jpg` }), () => getGearDetails(getDb()).find((g) => g.name === 'IsoG')?.imageUrl ?? null]
];
describe.each(curated)('%s', (_n, write, read) => {
  it('A overrides privately; shared changes only on an owner write', () => {
    as(owner, () => write(curationDb(), 'def'));
    as(A, () => write(curationDb(), 'mine'));
    const seen = (id: number) => String(as(id, read));
    expect([seen(A), seen(B), seen(owner)].map((s) => /mine|def/.exec(s)?.[0])).toEqual(['mine', 'def', 'def']);
    as(owner, () => write(curationDb(), 'new'));
    expect([seen(A), seen(B), seen(owner)].map((s) => /mine|def|new/.exec(s)?.[0])).toEqual(['mine', 'new', 'new']);
  });
});

describe('image copies', () => {
  it("A's copy: row and file in A's folder only; the owner's land in the shared folder", async () => {
    const bytes = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#f00' } }).png().toBuffer();
    const url = 'https://x.test/copy.png';
    const file = await as(A, () => storeImageCopy(curationDb(), accountImagesRoot(A), url, 'coffees', bytes));
    const has = (id: number, u = url) => as(id, () => getDb().prepare(`SELECT 1 FROM image_copies WHERE url = ?`).get(u) !== undefined);
    expect([has(A), has(B), has(owner)]).toEqual([true, false, false]);
    expect(existsSync(join(accountDir(A), 'images', 'coffees', file))).toBe(true);
    expect(existsSync(join(accountDir(B), 'images', 'coffees', file))).toBe(false);
    expect(existsSync(join(sharedImagesRoot(), 'coffees', file))).toBe(false);
    const ofile = await as(owner, () => storeImageCopy(curationDb(), sharedImagesRoot(), 'https://x.test/o.png', 'roasters', bytes));
    expect(existsSync(join(sharedImagesRoot(), 'roasters', ofile))).toBe(true);
    expect(has(B, 'https://x.test/o.png')).toBe(true); // the shared default is visible to everyone
  });
});

describe('owner', () => {
  it('has no override rows in its own account file: its curation writes live in shared.db', () => {
    const n = (t: string) => as(owner, () => (getDb().prepare(`SELECT COUNT(*) n FROM main.${t}`).get() as { n: number }).n);
    expect(['roaster_images', 'gear_details', 'roaster_websites', 'image_copies'].map(n)).toEqual([0, 0, 0, 0]);
  });
});

describe('recap cards', () => {
  it("land under A's folder only", async () => {
    await as(A, () => cachedCard({ year: 2025, slide: 'iso', stamp: 's' }, async () => Buffer.from('png')));
    const f = (id: number) => existsSync(join(accountDir(id), 'recap-cards', '2025_iso_s_v2.png'));
    expect([f(A), f(B), f(owner)]).toEqual([true, false, false]);
  });
});

describe('tavily', () => {
  it("A's calls count against A's cap, not B's; the owner is exempt", () => {
    const now = new Date();
    const s = getSharedDb();
    s.prepare(`UPDATE accounts SET search_cap = 2 WHERE id IN (?, ?, ?)`).run(A, B, owner);
    for (let i = 0; i < 2; i++) as(A, () => recordTavilyCall(now));
    expect(tavilyCallsInWindow(s, now, A)).toBe(2);
    expect(tavilyCallsInWindow(s, now, B)).toBe(0);
    expect(as(A, () => tavilyAvailable(now))).toBe(ACCOUNT_CAP_NOTE);
    expect(as(B, () => tavilyAvailable(now))).toBe(true);
    for (let i = 0; i < 3; i++) as(owner, () => recordTavilyCall(now));
    expect(as(owner, () => tavilyAvailable(now))).toBe(true);
  });
});
