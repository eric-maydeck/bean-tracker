// The Export to BQ download from the server's command line (#160):
//   docker exec <container> node scripts/bq-account.ts export <username> [--counts] > Beanconqueror.zip
// Stdout carries only the zip; counts and messages go to stderr.
import { existsSync } from 'node:fs';
import { findByUsername } from '../src/lib/server/accounts.ts';
import { logAudit } from '../src/lib/server/audit.ts';
import { buildExport, ExportError, exportSummary, NO_EXPORT } from '../src/lib/server/bqExport.ts';
import { getDb, withAccount } from '../src/lib/server/db.ts';
import { keptPath } from '../src/lib/server/keptExport.ts';
import { getSharedDb } from '../src/lib/server/sharedDb.ts';
import { countText } from '../src/lib/bqExportRows.ts';

const USAGE = 'usage: bq-account.ts export <username> [--counts]';

async function run([cmd, name, ...rest]: string[]): Promise<void> {
  if (cmd !== 'export' || !name || name.startsWith('--') || rest.some((a) => a !== '--counts')) throw new ExportError(USAGE);
  const countsOnly = rest.length > 0;
  if (!countsOnly && process.stdout.isTTY) {
    throw new ExportError('Send the zip to a file: node scripts/bq-account.ts export <username> > Beanconqueror.zip');
  }
  const shared = getSharedDb();
  const account = findByUsername(shared, name.toLowerCase());
  if (!account || account.purgedAt) throw new ExportError(`no such account: ${name}`);
  // Nothing kept: say so without opening (and so creating) the account's database.
  if (!existsSync(keptPath(account.id))) throw new ExportError(NO_EXPORT);
  await withAccount(account.id, async () => {
    if (countsOnly) {
      const summary = await exportSummary(getDb(), account.id);
      if (!summary) throw new ExportError(NO_EXPORT);
      console.error(countText(summary));
      return;
    }
    // The whole zip is built before the first byte is written, so a failure leaves no partial one.
    const { zip, changes, newBeans } = await buildExport(getDb(), account.id);
    logAudit(shared, { actor: null, account, action: 'bq_export', detail: { changes, newBeans } });
    console.error(countText({ changes, newBeans }));
    process.stdout.write(zip);
  });
}

// Opening a database may log its one-time fixes, which would end up inside the zip.
console.log = console.info = console.debug = console.error;
// No process.exit(): it can cut off a zip still going down a pipe.
await run(process.argv.slice(2)).catch((e) => {
  if (!(e instanceof ExportError)) throw e;
  console.error(e.message);
  process.exitCode = 1;
});
