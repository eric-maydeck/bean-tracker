// Backdrop fill behind contained coffee images.
// The background run also stores local copies of the same images, from the same single download; Preview's fetchImageFill
// never does. Server-only (sharp). Not imported by db.ts, so no .ts extensions.
import type { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { LIGHT_BACKDROP, DARK_BACKDROP, NEUTRAL_BACKDROP } from '../imageBackdrop';
import { FillError, safeFetchBytes } from './productFetch';
import { getSharedDb } from './sharedDb';
import { currentAccount, currentAccountId, isOwner } from './db';
import { OverLimitError } from './accountSize';
import { accountImagesRoot, sharedImagesRoot, storeImageCopy, missingCopies, type CopyKind } from './imageCopies';

const SAMPLE = 64;
const OPAQUE = 128; // alpha at or above this counts as opaque
const hex2 = (n: number) => n.toString(16).padStart(2, '0');
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1];

// One decode serves both: a 64x64 RGBA copy. fit 'fill' stretches, so the sampled border is the image's own border.
// sharp reads only the first frame of an animated image by default.
const decode = (bytes: Buffer) =>
  sharp(bytes, { limitInputPixels: 40_000_000 }).resize(SAMPLE, SAMPLE, { fit: 'fill' }).ensureAlpha().raw().toBuffer();

// Border (nearly) all opaque → the median border color. Otherwise → a backdrop
// contrasting with the foreground's mean luminance. "Nearly" is three quarters:
// a solid background covers almost the whole edge (rounded corners lose a
// little), while a tightly cropped wordmark touching the edges leaves big gaps
// (~half the border) and must not be mistaken for a background.
function fillOf(data: Buffer): string {
  const opaque = (i: number) => data[i * 4 + 3] >= OPAQUE;
  const border: number[] = [];
  for (let y = 0; y < SAMPLE; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      if (x === 0 || y === 0 || x === SAMPLE - 1 || y === SAMPLE - 1) border.push(y * SAMPLE + x);
    }
  }
  const solidBorder = border.filter(opaque);
  if (solidBorder.length * 4 >= border.length * 3) {
    return '#' + [0, 1, 2].map((ch) => hex2(median(solidBorder.map((i) => data[i * 4 + ch])))).join('');
  }
  let sum = 0;
  let n = 0;
  for (let i = 0; i < SAMPLE * SAMPLE; i++) {
    if (!opaque(i)) continue;
    sum += 0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2];
    n++;
  }
  if (n === 0) return NEUTRAL_BACKDROP;
  return sum / n < 128 ? LIGHT_BACKDROP : DARK_BACKDROP;
}

// The darkest strong color of the image that still gives white text AA contrast (>= 4.5:1), for the coffee page's banner.
// "Strong": some chroma, and at least 2% of the opaque pixels (4 bits a channel). A black or gray image
// has none (the banner then uses near-black), nor does a light one. Transparent pixels are ignored (a logo on nothing).
const MIN_SHARE = 0.02;
const MIN_CHROMA = 40;
const lin = (c: number) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const luminance = (r: number, g: number, b: number) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
function bannerOf(data: Buffer): string | null {
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  let opaque = 0;
  for (let i = 0; i < SAMPLE * SAMPLE; i++) {
    const [r, g, b, a] = [data[i * 4], data[i * 4 + 1], data[i * 4 + 2], data[i * 4 + 3]];
    if (a < OPAQUE) continue;
    opaque++;
    const key = (r >> 4) << 8 | (g >> 4) << 4 | (b >> 4);
    const e = buckets.get(key) ?? buckets.set(key, { n: 0, r: 0, g: 0, b: 0 }).get(key)!;
    e.n++; e.r += r; e.g += g; e.b += b;
  }
  let best: { l: number; rgb: number[] } | null = null;
  for (const e of buckets.values()) {
    if (e.n < opaque * MIN_SHARE) continue;
    const rgb = [e.r, e.g, e.b].map((v) => Math.round(v / e.n));
    if (Math.max(...rgb) - Math.min(...rgb) < MIN_CHROMA) continue;
    const l = luminance(rgb[0], rgb[1], rgb[2]);
    if (1.05 / (l + 0.05) < 4.5) continue; // white text on it
    if (!best || l < best.l) best = { l, rgb };
  }
  return best && '#' + best.rgb.map(hex2).join('');
}

export const computeFill = async (bytes: Buffer): Promise<string> => fillOf(await decode(bytes));
export const computeBanner = async (bytes: Buffer): Promise<string | null> => bannerOf(await decode(bytes));
// Both from one decode.
export async function analyzeImage(bytes: Buffer): Promise<{ fill: string; banner: string | null }> {
  const data = await decode(bytes);
  return { fill: fillOf(data), banner: bannerOf(data) };
}

export function getImageFill(db: DatabaseSync, url: string): string | null {
  const row = db.prepare(`SELECT fill FROM image_fills WHERE url = ?`).get(url) as { fill: string } | undefined;
  return row?.fill ?? null;
}

// banner: '' = computed, none found (null); NULL = not computed (a row from before the column, or a fill stored without one).
export function setImageFill(db: DatabaseSync, url: string, fill: string, banner?: string | null): void {
  db.prepare(
    `INSERT INTO image_fills (url, fill, banner) VALUES (?, ?, ?)
     ON CONFLICT(url) DO UPDATE SET fill = excluded.fill, banner = excluded.banner`
  ).run(url, fill, banner === undefined ? null : banner ?? '');
}

// A fill row that predates the banner column: add the banner only. The fill stays (it may be a pinned override).
export function setImageBanner(db: DatabaseSync, url: string, banner: string | null): void {
  db.prepare(`UPDATE image_fills SET banner = ? WHERE url = ?`).run(banner ?? '', url);
}

export type FetchBytes = (url: string) => Promise<{ status: number; body: Buffer }>;

// The cached fill, else fetch (SSRF-guarded), compute and cache it. Failures a
// URL can cause are FillErrors with a message fit to show under the preview.
export async function fetchImageFill(db: DatabaseSync, url: string, fetchBytes: FetchBytes = safeFetchBytes): Promise<string> {
  const cached = getImageFill(db, url);
  if (cached) return cached;
  const res = await fetchBytes(url);
  if (res.status !== 200) throw new FillError(`The image answered with HTTP ${res.status}`);
  let fill: string;
  let banner: string | null;
  try {
    ({ fill, banner } = await analyzeImage(res.body));
  } catch {
    throw new FillError("Couldn't read that as an image");
  }
  setImageFill(getSharedDb(), url, fill, banner);
  return fill;
}

// Displayed http(s) image URLs with no fill yet (or, with `banner`, a fill but no banner color: coffee and roaster images
// only, the banner is a coffee-page thing): coffees' own images, roaster defaults and gear photos. data: URIs are never fetched (they show the neutral backdrop).
export function missingFillUrls(db: DatabaseSync, banner = false): string[] {
  const rows = db
    .prepare(
      `SELECT u.url FROM (
         SELECT image_url AS url FROM coffees WHERE image_url != ''
         UNION SELECT image_url FROM roaster_images
         ${banner ? '' : "UNION SELECT image_url FROM gear_details WHERE image_url != ''"}
       ) u LEFT JOIN image_fills f ON f.url = u.url
       WHERE ${banner ? 'f.banner IS NULL AND f.url IS NOT NULL' : 'f.url IS NULL'} AND (u.url LIKE 'http://%' OR u.url LIKE 'https://%')`
    )
    .all() as { url: string }[];
  return rows.map((r) => r.url);
}

// ponytail: in-memory skip list, so a failing URL is retried on the next boot
// only; persist failures with a timestamp if retrying needs to be smarter.
const failed = new Set<string>(); // URL fact, not account data
// Run flags per account (a run reads that account's rows); key 0 = no request (tests, scripts).
const runs = new Map<number, { running: Promise<void> | null; again: boolean }>(); // per-account

type Need = { fill: boolean; banner: boolean; kinds: CopyKind[] };

// Everything a URL still needs from one download: its fill, or just its banner color (the fill row predates that column and
// its fill is kept), and/or its copies.
function pendingWork(db: DatabaseSync, root: string, sharedRoot: string): Map<string, Need> {
  const work = new Map<string, Need>();
  const entry = (url: string) => work.get(url) ?? work.set(url, { fill: false, banner: false, kinds: [] }).get(url)!;
  for (const url of missingFillUrls(db)) entry(url).fill = true;
  for (const url of missingFillUrls(db, true)) entry(url).banner = true;
  for (const { url, kind } of missingCopies(db, root, sharedRoot)) entry(url).kinds.push(kind);
  return work;
}

async function processUrl(
  db: DatabaseSync,
  roots: Roots,
  url: string,
  need: Need,
  fetchBytes: FetchBytes
): Promise<void> {
  const res = await fetchBytes(url);
  if (res.status !== 200) throw new FillError(`The image answered with HTTP ${res.status}`);
  if (need.fill) {
    let fill: string;
    let banner: string | null;
    try {
      ({ fill, banner } = await analyzeImage(res.body));
    } catch {
      throw new FillError("Couldn't read that as an image");
    }
    setImageFill(getSharedDb(), url, fill, banner);
  } else if (need.banner) {
    let banner: string | null;
    try {
      banner = await computeBanner(res.body);
    } catch {
      throw new FillError("Couldn't read that as an image");
    }
    setImageBanner(getSharedDb(), url, banner);
  }
  for (const kind of need.kinds) {
    // The owner's roaster and gear images are the shared defaults: their copies go beside shared.db's rows.
    const shared = roots.owner && kind !== 'coffees';
    await storeImageCopy(shared ? getSharedDb() : db, shared ? roots.shared : roots.account, url, kind, res.body);
  }
}

type Roots = { account: string; shared: string; owner: boolean };

// Fills and copies missing URLs one at a time, one download per URL. Callers
// never await it (a save or boot must not wait on the network); a call during
// a run makes that run go round once more, so a URL saved mid-run isn't
// missed. Never rejects. Returns the run, for tests.
export function queueFillMissing(
  db: DatabaseSync,
  fetchBytes: FetchBytes = safeFetchBytes,
  root: string = accountImagesRoot(currentAccountId()),
  sharedRoot: string = sharedImagesRoot()
): Promise<void> {
  const key = currentAccount()?.id ?? 0;
  let st = runs.get(key);
  if (!st) runs.set(key, st = { running: null, again: false });
  const state = st;
  if (state.running) {
    state.again = true;
    return state.running;
  }
  const roots: Roots = { account: root, shared: sharedRoot, owner: isOwner(currentAccountId()) };
  state.running = (async () => {
    do {
      state.again = false;
      for (const [url, need] of pendingWork(db, root, sharedRoot)) {
        if (failed.has(url)) continue;
        try {
          await processUrl(db, roots, url, need, fetchBytes);
        } catch (err) {
          if (err instanceof OverLimitError) return; // every later URL would fail the same way; the next save or boot retries
          failed.add(url);
          // Computed, none: a dead link or unreadable image isn't retried every boot. A timeout, network error, 429 or 5xx retries next boot.
          const definite = err instanceof FillError && !/HTTP (429|5\d\d)\b/.test(err.message);
          if (definite && need.banner && !need.fill) setImageBanner(getSharedDb(), url, null);
          console.error(`image fill/copy failed for ${url}:`, err instanceof Error ? err.message : err);
        }
      }
    } while (state.again);
  })()
    .catch((err) => console.error('image fill run failed:', err))
    .finally(() => {
      state.running = null;
    });
  return state.running;
}
