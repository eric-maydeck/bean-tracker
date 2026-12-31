// The latest BQ export the account imported, kept as users/<id>/bq-export.zip for Export to BQ (#160).
// Loads in plain node: explicit .ts extensions only.
import type { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import JSZip from 'jszip';
import { accountDir } from './db.ts';

const META_KEY = 'bq_kept_export'; // app_meta: the imports that supplied the file, its hash and its date
type Meta = { importIds: number[]; sha256: string; exportedAt: string };
const readMeta = (db: DatabaseSync): Meta | null => {
  const row = db.prepare(`SELECT value FROM app_meta WHERE key = ?`).get(META_KEY) as { value: string } | undefined;
  return row ? (JSON.parse(row.value) as Meta) : null;
};
const CREDENTIALS = ['visualizer_username', 'visualizer_password', 'cloud_ai_api_key'];
const WEBHOOK_CREDENTIALS = ['basicUsername', 'basicPassword', 'bearerToken']; // in SETTINGS' brew_by_weight_webhook
const sha256 = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');

export const keptPath = (id: number): string => join(accountDir(id), 'bq-export.zip');

/** When BQ made the export: entry dates are the phone's wall time, which JSZip reads as UTC. */
export async function exportWallTime(zip: Uint8Array): Promise<string> {
  const files = Object.values((await JSZip.loadAsync(zip)).files).filter((f) => !f.dir);
  return new Date(Math.max(...files.map((f) => f.date.getTime()))).toISOString().slice(0, 19);
}

/** The kept export, or null when there is none (or it can't be read, so the next import replaces it). */
export async function readKept(id: number): Promise<{ zip: Uint8Array; exportedAt: string } | null> {
  try {
    const zip = new Uint8Array(await readFile(keptPath(id)));
    return { zip, exportedAt: await exportWallTime(zip) };
  } catch {
    return null;
  }
}

export async function isOlderThanKept(id: number, wall: string): Promise<boolean> {
  const kept = await readKept(id);
  return kept !== null && wall < kept.exportedAt;
}

// BQ blanks some of these itself; all are blanked here so the site never holds one. An untouched zip is returned as is.
async function withoutCredentials(data: Uint8Array): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(data);
  let changed = false;
  for (const f of zip.file(/(^|\/)Beanconqueror\.json$/)) {
    const main = JSON.parse(await f.async('string'));
    let dirty = false;
    for (const s of [main?.SETTINGS].flat()) {
      for (const k of CREDENTIALS) if (s?.[k]) { s[k] = ''; dirty = true; }
      const hook = s?.brew_by_weight_webhook;
      for (const k of WEBHOOK_CREDENTIALS) if (hook?.[k]) { hook[k] = ''; dirty = true; }
    }
    if (dirty) {
      // Bytes, not a string, as in bqPatch's rewriteZip: a string breaks an emoji on a chunk edge.
      zip.file(f.name, new TextEncoder().encode(JSON.stringify(main)), { date: f.date, createFolders: false });
      changed = true;
    }
  }
  return changed ? zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }) : data;
}

// Null when there is no file, or it can't be read.
const fileHash = (path: string): string | null => {
  try {
    return sha256(readFileSync(path));
  } catch {
    return null;
  }
};

/** keepExport lost to an upload that finished first with a newer export. */
export class OlderExportError extends Error {}

/** `zip` is the regular export (beanConquerorJson.ts regularZip). Throws on failure, leaving the older file. */
export async function keepExport(db: DatabaseSync, id: number, zip: Uint8Array, importId: number): Promise<void> {
  const bytes = await withoutCredentials(zip);
  const exportedAt = await exportWallTime(bytes);
  const path = keptPath(id);
  // No await from here on, so another upload by this account can't slip in between the check and the rename.
  const prior = readMeta(db);
  // The row's date counts only for the file it describes. A damaged or hand-restored file is replaced: isOlderThanKept
  // already read that file's own date before the import.
  if (prior && prior.exportedAt > exportedAt && fileHash(path) === prior.sha256) throw new OlderExportError();
  const tmp = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, bytes, { mode: 0o600 });
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true }); // already gone when the rename worked
  }
  const hash = sha256(bytes);
  // The same file again: every import that supplied it can still drop it.
  const meta: Meta = { importIds: prior?.sha256 === hash ? [...prior.importIds, importId] : [importId], sha256: hash, exportedAt };
  db.prepare(`INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .run(META_KEY, JSON.stringify(meta));
}

/** After an import is undone: removes the zip it supplied. */
export function dropKept(db: DatabaseSync, id: number, importId: number): void {
  const meta = readMeta(db);
  const path = keptPath(id);
  if (!meta || !existsSync(path)) return;
  if (meta.importIds.includes(importId) && meta.sha256 === sha256(readFileSync(path))) rmSync(path);
}
