import { createReadStream, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import JSZip from 'jszip';
import { withAccount, getDb } from './db.ts';
import { getSharedDb } from './sharedDb.ts';
import { getAccount } from './accounts.ts';
import { accountImagesRoot } from './imageCopies.ts';

// Only account.db (a VACUUM INTO snapshot) and images/. shared.db holds every secret and is never included.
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
