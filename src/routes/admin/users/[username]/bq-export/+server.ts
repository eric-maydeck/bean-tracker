import { existsSync } from 'node:fs';
import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { logAudit } from '#lib/server/audit.ts';
import { buildExport, ExportError, NO_EXPORT } from '#lib/server/bqExport.ts';
import { getDb, withAccount } from '#lib/server/db.ts';
import { keptPath } from '#lib/server/keptExport.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { adminTarget } from '../target.ts';

// Same gate as the account download. Built from the saved choices, which it leaves alone.
export const GET: RequestHandler = async ({ locals, params }) => {
  const { actor, target } = adminTarget(locals, params.username, true);
  // Nothing kept: say so without opening (and so creating) the account's database.
  if (!existsSync(keptPath(target.id))) error(400, NO_EXPORT);
  const { zip, changes, newBeans } = await withAccount(target.id, () => buildExport(getDb(), target.id)).catch((e) => {
    if (e instanceof ExportError) error(400, e.message);
    throw e;
  });
  logAudit(getSharedDb(), { actor, account: target, action: 'bq_export', detail: { changes, newBeans } });
  return new Response(zip as Uint8Array<ArrayBuffer>, {
    headers: { 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="Beanconqueror.zip"', 'Cache-Control': 'no-store' }
  });
};
