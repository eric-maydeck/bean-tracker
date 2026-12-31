import { describe, it, expect, vi } from 'vitest';
import { createDb, getDb } from './db';
import { bqUpload, getReviewFirst, setReviewFirst } from './bqUpload';
import { BagBatchError } from './bagBatch';
import { linkBeanConquerorBean } from './beanConquerorLinks';
import { createCoffee } from './coffees';
import { bagZip } from './fixtures/beanconqueror/zipBags';
import { fixtureZip, zipOf } from './fixtures/beanconqueror/fixture';
import { setBqScale } from './bqScales';
import { MAX_UPLOAD_BYTES } from './beanConquerorJson';

vi.mock('./brewNow/outcome', () => ({ linkMarks: vi.fn(() => 0) }));
vi.mock('./coffees', async (original) => {
  const actual = await original<typeof import('./coffees')>();
  return { ...actual, createCoffee: vi.fn(actual.createCoffee) };
});

const file = (bytes: Uint8Array, name = 'Beanconqueror.zip') => new File([bytes as BlobPart], name);

describe('bqUpload', () => {
  it('needs a file', async () => {
    expect(await bqUpload(getDb(), null, { actor: 'sam' })).toEqual({ ok: false, error: 'No file uploaded' });
    expect(await bqUpload(getDb(), 'text', { actor: 'sam' })).toEqual({ ok: false, error: 'No file uploaded' });
  });
  it('refuses over 20 MB without reading it', async () => {
    const r = await bqUpload(getDb(), file(new Uint8Array(MAX_UPLOAD_BYTES + 1)), { actor: 'sam' });
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/over 20 MB/) });
  });
  it('turns a bad zip into a message', async () => {
    expect(await bqUpload(getDb(), file(new TextEncoder().encode('hi')), { actor: 'sam' })).toEqual({ ok: false, error: 'Could not read that file as a .zip' });
  });
  it('imports a real export', async () => {
    const r = await bqUpload(getDb(), file(await fixtureZip()), { actor: 'sam' });
    expect(r).toMatchObject({ ok: true, changes: { beans: { new: 10 } } });
  });
  it('converts by the saved scale override', async () => {
    const db = createDb(':memory:');
    const zip = await zipOf({ 'Beanconqueror.json': JSON.stringify({
      SETTINGS: [{ bean_rating: 10 }], BEANS: [{ config: { uuid: 'b', unix_timestamp: 1 }, name: 'B', rating: 4 }], BREWS: []
    }) });
    await upload(db, file(zip));
    setBqScale(db, 'bean', { max: 5, step: 0.5 });
    expect((await upload(db, file(zip))).aboveMax).toEqual([]);
    expect(all(db, `SELECT rating FROM beanconqueror_beans`)).toEqual([{ rating: 8 }]);
    setBqScale(db, 'bean', { max: 5, step: 0.5 });
    const higher = await zipOf({ 'Beanconqueror.json': JSON.stringify({
      SETTINGS: [{ bean_rating: 10 }], BEANS: [{ config: { uuid: 'b', unix_timestamp: 1 }, name: 'B', rating: 7 }], BREWS: []
    }) });
    expect((await upload(db, file(higher))).aboveMax).toEqual([expect.stringContaining('a rating of 7, above the maximum you set (5)')]);
  });
});

const coffee = (db: ReturnType<typeof createDb>, coffee_name: string, roast_date: string | null) =>
  createCoffee(db, {
    roaster: 'Acme', coffee_name, origin: null, roast_level: null, processing: null, amount_g: null, cost: null,
    roast_date, frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null, image_url: null
  }).id;
const all = (db: ReturnType<typeof createDb>, sql: string) => db.prepare(sql).all() as Record<string, unknown>[];
const made = (db: ReturnType<typeof createDb>) => all(db, `SELECT coffee_name FROM coffees ORDER BY id`).map((r) => r.coffee_name);
const upload = async (db: ReturnType<typeof createDb>, f: File, review?: boolean) => {
  const r = await bqUpload(db, f, { actor: 'sam', review });
  if (!r.ok) throw new Error(r.error);
  return r;
};

describe('bqUpload: review or automatic', () => {
  it('defaults to review and remembers the choice', () => {
    const db = createDb(':memory:');
    expect(getReviewFirst(db)).toBe(true);
    setReviewFirst(db, false);
    expect(getReviewFirst(db)).toBe(false);
    setReviewFirst(db, true);
    expect(getReviewFirst(db)).toBe(true);
  });

  it('reviewing creates nothing and records the import with who ran it', async () => {
    const db = createDb(':memory:');
    const r = await upload(db, await bagZip([{ id: 'a' }]));
    expect(r.auto).toBeNull();
    expect(made(db)).toEqual([]);
    expect(all(db, `SELECT id, kind, actor FROM bq_batches`)).toEqual([{ id: r.importId, kind: 'import', actor: 'sam' }]);
  });

  it('with no choice given it follows the saved one, without changing it', async () => {
    const db = createDb(':memory:');
    setReviewFirst(db, false);
    expect((await upload(db, await bagZip([{ id: 'a' }]))).auto).toMatchObject({ created: 1, waiting: 0 });
    await upload(db, await bagZip([{ id: 'b' }]), true);
    expect(getReviewFirst(db)).toBe(false);
  });

  it('automatic creates new bags and leaves the rest', async () => {
    const db = createDb(':memory:');
    await upload(db, await bagZip([{ id: 'older', name: 'Older waiting' }, { id: 'tracked', name: 'Tracked' }]), true);
    linkBeanConquerorBean(db, 'tracked', coffee(db, 'Tracked', '2026-03-01'));
    coffee(db, 'Strong', '2026-03-02');
    coffee(db, 'Weak', null);
    const before = made(db).length;
    const r = await upload(db, await bagZip([
      { id: 'older', name: 'Older waiting' }, { id: 'new', name: 'Fresh one' }, { id: 'noRoaster', roaster: '' },
      { id: 'strong', name: 'Strong' }, { id: 'weak', name: 'Weak' }, { id: 'have', name: 'Tracked' }
    ]), false);
    expect(made(db).slice(before)).toEqual(['Fresh one']);
    expect(r.auto).toMatchObject({ created: 1, waiting: 5, batchId: expect.any(Number) });
  });

  it('a second import of the same file creates nothing', async () => {
    const db = createDb(':memory:');
    const bags = [{ id: 'a' }, { id: 'b' }];
    await upload(db, await bagZip(bags), false);
    const r = await upload(db, await bagZip(bags), false);
    expect(r.auto).toEqual({ batchId: null, created: 0, waiting: 0 });
    expect(made(db)).toEqual(['a', 'b']);
  });

  it.each([
    ['a refused bag returns its message', new BagBatchError('b: nope'), { ok: false, error: 'b: nope' }],
    ['any other error throws', new Error('boom'), null]
  ])('automatic failure rolls back the import: %s', async (_name, thrown, result) => {
    const db = createDb(':memory:');
    const real = vi.mocked(createCoffee).getMockImplementation()!;
    vi.mocked(createCoffee).mockImplementationOnce(real).mockImplementationOnce(() => { throw thrown; });
    const run = bqUpload(db, await bagZip([{ id: 'a' }, { id: 'b' }]), { actor: 'sam', review: false });
    if (result) expect(await run).toEqual(result);
    else await expect(run).rejects.toThrow('boom');
    for (const t of ['coffees', 'beanconqueror_beans', 'bq_batches']) expect(all(db, `SELECT * FROM ${t}`)).toEqual([]);
  });
});
