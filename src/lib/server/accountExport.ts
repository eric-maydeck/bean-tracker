import { createReadStream, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import JSZip from 'jszip';
import { withAccount, getDb, isOwner } from './db.ts';
import { getSharedDb } from './sharedDb.ts';
import { getAccount } from './accounts.ts';
import { keptPath } from './keptExport.ts';
import { accountImagesRoot } from './imageCopies.ts';
import { brewsCsv, coffeesCsv, dataJson, DATA_README } from './accountData.ts';

// account.db (a VACUUM INTO snapshot), readable files made from it, images/ and the kept BQ zip. shared.db holds every
// secret and is never included as a file; only the owner's data.json reads its gear_details.
// ponytail: images are streamed from disk, the db snapshot too; ceiling is zip's per-entry bookkeeping, fine for one account.
export async function exportAccountZip(id: number): Promise<{ filename: string; body: ReadableStream<Uint8Array> }> {
  const username = getAccount(getSharedDb(), id)?.username ?? String(id);
  const tmp = mkdtempSync(join(tmpdir(), 'bt-export-'));
  const cleanup = () => rmSync(tmp, { recursive: true, force: true });
  try {
    const snap = join(tmp, 'account.db');
    withAccount(id, () => getDb().prepare('VACUUM main INTO ?').run(snap));
    const zip = new JSZip();
    zip.file('account.db', createReadStream(snap));
    // Streamed from disk like the rest, so the text isn't held in memory while the zip downloads.
    const add = (name: string, text: string) => {
      writeFileSync(join(tmp, name), text);
      zip.file(name, createReadStream(join(tmp, name)));
    };
    const db = new DatabaseSync(snap, { readOnly: true });
    try {
      withAccount(id, () => { // the brewing zone of this account dates the brews
        add('coffees.csv', coffeesCsv(db, `/users/${username}`));
        add('brews.csv', brewsCsv(db));
      });
      add('data.json', dataJson(db, isOwner(id) ? getSharedDb() : undefined));
    } finally {
      db.close();
    }
    add('README.txt', DATA_README);
    const bq = keptPath(id);
    if (existsSync(bq)) zip.file('Beanconqueror.zip', createReadStream(bq));
    const imgs = accountImagesRoot(id);
    if (existsSync(imgs))
      for (const f of readdirSync(imgs, { recursive: true, withFileTypes: true }))
        if (f.isFile()) {
          const p = join(f.parentPath, f.name);
          zip.file(`images/${p.slice(imgs.length + 1).split('\\').join('/')}`, createReadStream(p));
        }
    const stream = zip.generateNodeStream({ streamFiles: true });
    stream.once('end', cleanup).once('error', cleanup).once('close', cleanup);
    const date = new Date().toISOString().slice(0, 10);
    return { filename: `bean-tracker-${username}-${date}.zip`, body: Readable.toWeb(stream) as ReadableStream<Uint8Array> };
  } catch (e) {
    cleanup();
    throw e;
  }
}
