// Our own copies of displayed images.
// Content-addressed files under images/<kind>/: the owner's roaster and gear copies in the shared folder
// ($DATA_DIR/images), everything else in the account's own (users/<id>/images). Plus the image_copies table. Written only by the background run in imageFills.ts.
// Server-only (sharp, fs). Not imported by db.ts, so no .ts extensions.
import type { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { dataDir } from './sharedDb';
import { accountDir, currentAccount } from './db';
import { assertUnderLimit, checkSizeAlert, forgetSize } from './accountSize';

export const COPY_KINDS = ['coffees', 'roasters', 'gear'] as const;
export type CopyKind = (typeof COPY_KINDS)[number];
export const COPY_FILE_RE = /^[0-9a-f]{64}\.webp$/;
const MAX_SIDE = 800;

export const sharedImagesRoot = (): string => join(dataDir(), 'images');
export const accountImagesRoot = (id: number): string => join(accountDir(id), 'images');

// A stored copy's bytes: the current account's folder, then the shared one. Throws when neither has it.
export async function readCopy(kind: CopyKind, file: string, id: number | undefined = currentAccount()?.id): Promise<Buffer> {
  for (const root of id ? [accountImagesRoot(id), sharedImagesRoot()] : [sharedImagesRoot()])
    try { return await readFile(copyPath(root, kind, file)); } catch { /* try the next folder */ }
  throw new Error('no such copy');
}

export function copyPath(root: string, kind: CopyKind, file: string): string {
  return join(root, kind, file);
}

// Named by the original bytes (stable across sharp upgrades), so the same
// picture is one file and a changed picture is a new one: files never change.
export async function storeImageCopy(
  db: DatabaseSync,
  root: string,
  url: string,
  kind: CopyKind,
  bytes: Buffer
): Promise<string> {
  // Only the account's own folder counts toward its limit (the owner's shared copies don't).
  const id = currentAccount()?.id;
  const own = id !== undefined && root === accountImagesRoot(id);
  if (own) assertUnderLimit(id);
  const file = `${createHash('sha256').update(bytes).digest('hex')}.webp`;
  const path = copyPath(root, kind, file);
  if (!existsSync(path)) {
    const webp = await sharp(bytes, { limitInputPixels: 40_000_000 })
      .rotate()
      .resize(MAX_SIDE, MAX_SIDE, { fit: 'inside', withoutEnlargement: true })
      .webp()
      .toBuffer();
    mkdirSync(dirname(path), { recursive: true });
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, webp);
    renameSync(tmp, path);
  }
  db.prepare(
    `INSERT INTO main.image_copies (url, kind, file) VALUES (?, ?, ?)
     ON CONFLICT(url, kind) DO UPDATE SET file = excluded.file`
  ).run(url, kind, file);
  if (own) { forgetSize(id); checkSizeAlert(db, id); }
  return file;
}

// Displayed http(s) URLs per kind whose copy is missing: no row, or a row
// whose file is in neither folder (e.g. a DB restored without its images).
export function missingCopies(db: DatabaseSync, root: string, sharedRoot: string = sharedImagesRoot()): { url: string; kind: CopyKind }[] {
  const rows = db
    .prepare(
      `SELECT u.url, u.kind, ic.file FROM (
         SELECT image_url AS url, 'coffees' AS kind FROM coffees WHERE image_url != ''
         UNION SELECT image_url, 'roasters' FROM roaster_images
         UNION SELECT image_url, 'gear' FROM gear_details WHERE image_url != ''
       ) u LEFT JOIN image_copies ic ON ic.url = u.url AND ic.kind = u.kind
       WHERE u.url LIKE 'http://%' OR u.url LIKE 'https://%'`
    )
    .all() as { url: string; kind: CopyKind; file: string | null }[];
  return rows
    .filter((r) => !r.file || !(existsSync(copyPath(root, r.kind, r.file)) || existsSync(copyPath(sharedRoot, r.kind, r.file))))
    .map(({ url, kind }) => ({ url, kind }));
}
