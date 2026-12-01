import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, readdirSync, existsSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { createDb, withAccount, getDb, accountDir } from './db';
import { getSharedDb } from './sharedDb';
import { queueFillMissing } from './imageFills';
import { createCoffee, type NewCoffeeInput } from './coffees';
import { setRoasterImage } from './roasterImages';
import { saveGearDetails } from './gearDetails';
import { sharedImagesRoot, accountImagesRoot, readCopy, copyPath, storeImageCopy, missingCopies, COPY_FILE_RE } from './imageCopies';

const png = (w: number, h: number, background = '#6b4f3a') =>
  sharp({ create: { width: w, height: h, channels: 4, background } }).png().toBuffer();
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

let db: DatabaseSync;
let root: string;
beforeEach(() => {
  db = createDb(':memory:');
  root = mkdtempSync(join(tmpdir(), 'bt-images-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const input_ = (over: Partial<NewCoffeeInput>): NewCoffeeInput => ({
  roaster: 'Norml', coffee_name: 'A', origin: null, roast_level: null, processing: null, amount_g: null, cost: null,
  roast_date: null, frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null,
  image_url: null, ...over
});
let n = 0; // distinct names → distinct slugs
const coffee = (over: Partial<NewCoffeeInput>) => createCoffee(db, input_({ coffee_name: `C${n++}`, ...over }));

describe('image roots', () => {
  it('shared: $DATA_DIR/images; account: users/<id>/images', () => {
    expect(sharedImagesRoot()).toBe(join(process.env.DATA_DIR!, 'images'));
    expect(accountImagesRoot(7)).toBe(join(accountDir(7), 'images'));
  });
});

describe('storeImageCopy', () => {
  it('names the file by the original bytes and writes a WebP within 800px', async () => {
    const bytes = await png(2000, 1000);
    const file = await storeImageCopy(db, root, 'https://x/a.png', 'coffees', bytes);
    expect(file).toBe(`${sha(bytes)}.webp`);
    expect(file).toMatch(COPY_FILE_RE);
    const meta = await sharp(copyPath(root, 'coffees', file)).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.width).toBe(800);
    expect(meta.height).toBe(400);
  });

  it('never enlarges and keeps alpha', async () => {
    const bytes = await png(100, 50, '#00000000');
    const file = await storeImageCopy(db, root, 'https://x/s.png', 'roasters', bytes);
    const meta = await sharp(copyPath(root, 'roasters', file)).metadata();
    expect([meta.width, meta.height, meta.hasAlpha]).toEqual([100, 50, true]);
  });

  it('stores under its kind folder and records the row', async () => {
    const file = await storeImageCopy(db, root, 'https://x/a.png', 'roasters', await png(10, 10));
    expect(readdirSync(join(root, 'roasters'))).toEqual([file]);
    expect(existsSync(join(root, 'coffees'))).toBe(false);
    expect(db.prepare(`SELECT url, kind, file FROM image_copies`).all()).toEqual([{ url: 'https://x/a.png', kind: 'roasters', file }]);
  });

  it('the same picture under two URLs is one file, two rows', async () => {
    const bytes = await png(10, 10);
    const a = await storeImageCopy(db, root, 'https://x/a.png', 'coffees', bytes);
    const b = await storeImageCopy(db, root, 'https://x/b.png', 'coffees', bytes);
    expect(a).toBe(b);
    expect(readdirSync(join(root, 'coffees'))).toEqual([a]);
    expect(db.prepare(`SELECT COUNT(*) AS n FROM image_copies`).get()).toEqual({ n: 2 });
  });

  it('a new picture for the same URL repoints the row and keeps the old file', async () => {
    const old = await storeImageCopy(db, root, 'https://x/a.png', 'coffees', await png(10, 10, '#111111'));
    const neu = await storeImageCopy(db, root, 'https://x/a.png', 'coffees', await png(10, 10, '#eeeeee'));
    expect(neu).not.toBe(old);
    expect(readdirSync(join(root, 'coffees')).sort()).toEqual([old, neu].sort());
    expect(db.prepare(`SELECT file FROM image_copies WHERE url = ?`).get('https://x/a.png')).toEqual({ file: neu });
  });

  it('rejects bytes that are not an image and writes nothing', async () => {
    await expect(storeImageCopy(db, root, 'https://x/a.png', 'coffees', Buffer.from('not an image'))).rejects.toThrow();
    expect(existsSync(join(root, 'coffees'))).toBe(false);
    expect(db.prepare(`SELECT COUNT(*) AS n FROM image_copies`).get()).toEqual({ n: 0 });
  });
});

describe('missingCopies', () => {
  it('lists displayed http(s) URLs per kind with no copy', () => {
    coffee({ image_url: 'https://x/bag.png' });
    coffee({ image_url: 'data:image/png;base64,AAAA' });
    coffee({ image_url: '' });
    setRoasterImage(db, 'Norml', 'https://x/logo.png');
    expect(missingCopies(db, root).sort((a, b) => a.url.localeCompare(b.url))).toEqual([
      { url: 'https://x/bag.png', kind: 'coffees' },
      { url: 'https://x/logo.png', kind: 'roasters' }
    ]);
  });

  it('a URL used both ways is missing once per kind', () => {
    coffee({ image_url: 'https://x/logo.png' });
    setRoasterImage(db, 'Norml', 'https://x/logo.png');
    expect(missingCopies(db, root).map((m) => m.kind).sort()).toEqual(['coffees', 'roasters']);
  });

  it('a gear image without a copy is missing', () => {
    saveGearDetails(db, { kind: 'grinder', name: 'Niche', values: {}, imageUrl: 'https://x/niche.png' });
    expect(missingCopies(db, root)).toEqual([{ url: 'https://x/niche.png', kind: 'gear' }]);
  });

  it('an existing copy is not missing, unless its file is gone', async () => {
    coffee({ image_url: 'https://x/bag.png' });
    const file = await storeImageCopy(db, root, 'https://x/bag.png', 'coffees', await png(10, 10));
    expect(missingCopies(db, root)).toEqual([]);
    unlinkSync(copyPath(root, 'coffees', file));
    expect(missingCopies(db, root)).toEqual([{ url: 'https://x/bag.png', kind: 'coffees' }]);
  });
});

describe('copies per account', () => {
  const OWNER = 31;
  const mk = async () => {
    const sh = getSharedDb();
    if (!sh.prepare(`SELECT 1 FROM accounts WHERE id = ?`).get(OWNER)) sh.prepare(`INSERT INTO accounts (id, username, role, created_at) VALUES (?, 'own31', 'owner', 0)`).run(OWNER);
    return png(12, 12, '#336699');
  };
  const fetchOf = (body: Buffer) => async () => ({ status: 200, body });

  it("a non-owner's copies, roaster and gear included, land under users/<id>/images", async () => {
    const body = await mk();
    await withAccount(32, async () => {
      const d = getDb();
      createCoffee(d, input_({ coffee_name: 'NC', image_url: 'https://nc/bag.png' }));
      setRoasterImage(d, 'NR', 'https://nc/logo.png');
      await queueFillMissing(d, fetchOf(body));
    });
    expect(readdirSync(join(accountDir(32), 'images', 'coffees'))).toHaveLength(1);
    expect(readdirSync(join(accountDir(32), 'images', 'roasters'))).toHaveLength(1);
    expect(existsSync(join(sharedImagesRoot(), 'roasters'))).toBe(false);
  });

  it("the owner's coffee copy stays in the account, the roaster copy goes to the shared folder and shared.db", async () => {
    const body = await mk();
    await withAccount(OWNER, async () => {
      const d = getDb();
      createCoffee(d, input_({ coffee_name: 'OC', image_url: 'https://oc/bag.png' }));
      setRoasterImage(d, 'OR', 'https://oc/logo.png'); // an account row here; the owner curates via curationDb in the app
      saveGearDetails(d, { kind: 'grinder', name: 'OG', values: {}, imageUrl: 'https://oc/grinder.png' });
      await queueFillMissing(d, fetchOf(body));
      expect(readdirSync(join(accountImagesRoot(OWNER), 'coffees'))).toHaveLength(1);
      expect(readdirSync(join(sharedImagesRoot(), 'roasters'))).toHaveLength(1);
      expect(readdirSync(join(sharedImagesRoot(), 'gear'))).toHaveLength(1);
      expect(existsSync(join(accountImagesRoot(OWNER), 'roasters'))).toBe(false);
      expect(d.prepare(`SELECT kind FROM main.image_copies ORDER BY kind`).all()).toEqual([{ kind: 'coffees' }]);
      expect(getSharedDb().prepare(`SELECT kind FROM image_copies WHERE url LIKE 'https://oc/%' ORDER BY kind`).all()).toEqual([{ kind: 'gear' }, { kind: 'roasters' }]);
    });
  });

  it("readCopy finds a file in the account's folder, else the shared one", async () => {
    const body = await mk();
    const f = await storeImageCopy(db, accountImagesRoot(33), 'https://r/a.png', 'coffees', body);
    const g = await storeImageCopy(db, sharedImagesRoot(), 'https://r/b.png', 'roasters', await png(9, 9, '#aa0000'));
    expect((await withAccount(33, () => readCopy('coffees', f))).length).toBeGreaterThan(0);
    expect((await withAccount(33, () => readCopy('roasters', g))).length).toBeGreaterThan(0);
    await expect(withAccount(34, () => readCopy('coffees', f))).rejects.toThrow();
  });
});
