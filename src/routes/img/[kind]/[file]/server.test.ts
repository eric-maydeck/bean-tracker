import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withAccount } from '#lib/server/db.ts';
import { GET } from './+server';

const FILE = `${'a'.repeat(64)}.webp`;
const OTHER = `${'b'.repeat(64)}.webp`;
let dir: string;

// vitest.setup gives this file its own DATA_DIR; the files below go in and out of it.
beforeEach(() => {
  dir = process.env.DATA_DIR!;
  mkdirSync(join(dir, 'images', 'coffees'), { recursive: true });
  writeFileSync(join(dir, 'images', 'coffees', FILE), Buffer.from('webp-bytes'));
  writeFileSync(join(dir, 'secret.txt'), 'nope');
});
afterEach(() => {
  rmSync(join(dir, 'images'), { recursive: true, force: true });
  rmSync(join(dir, 'users', '8'), { recursive: true, force: true });
});

const get = (kind: string, file: string) => GET({ params: { kind, file } } as never);
const status = async (kind: string, file: string) => {
  try {
    return (await get(kind, file)).status;
  } catch (e) {
    return (e as { status: number }).status;
  }
};

describe('GET /img/[kind]/[file]', () => {
  it('serves a stored copy with immutable caching', async () => {
    const res = await get('coffees', FILE);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/webp');
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe('webp-bytes');
  });

  it("serves a file only in the current account's folder, and 404s it for others", async () => {
    mkdirSync(join(dir, 'users', '8', 'images', 'coffees'), { recursive: true });
    writeFileSync(join(dir, 'users', '8', 'images', 'coffees', OTHER), Buffer.from('mine'));
    const inAccount = (id: number) => withAccount(id, () => status('coffees', OTHER));
    expect(await inAccount(8)).toBe(200);
    expect(await inAccount(9)).toBe(404);
    expect(await status('coffees', OTHER)).toBe(404); // no account: the shared folder only
  });

  it('404s a valid name with no file', async () => {
    expect(await status('roasters', FILE)).toBe(404);
  });

  it.each([
    ['other', FILE],
    ['coffees', '../secret.txt'],
    ['coffees', '..%2Fsecret.txt'],
    ['coffees', `${'A'.repeat(64)}.webp`],
    ['coffees', `${'a'.repeat(64)}.png`],
    ['coffees', `${'a'.repeat(63)}.webp`],
    ['..', 'secret.txt']
  ])('404s invalid input %s/%s', async (kind, file) => {
    expect(await status(kind, file)).toBe(404);
  });
});
