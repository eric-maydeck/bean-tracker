import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { me, requireAccountPage } from '#lib/server/accountPage.ts';
import { auditActor } from '#lib/server/adminRules.ts';
import { logAudit } from '#lib/server/audit.ts';
import { buildExport, ExportError } from '#lib/server/bqExport.ts';
import { getDb } from '#lib/server/db.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';

// `list` (from saveChoices) refuses a download when the data moved since the page saved; without it, the saved choices apply.
export const GET: RequestHandler = async ({ locals, url }) => {
  requireAccountPage(locals, url);
  const a = me(locals);
  try {
    const { zip, changes, newBeans } = await buildExport(getDb(), a.id, url.searchParams.get('list') ?? undefined);
    logAudit(getSharedDb(), { actor: auditActor(locals), account: a, action: 'bq_export', detail: { changes, newBeans } });
    return new Response(zip as Uint8Array<ArrayBuffer>, {
      headers: { 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="Beanconqueror.zip"', 'Cache-Control': 'no-store' }
    });
  } catch (err) {
    if (err instanceof ExportError) error(400, err.message);
    throw err;
  }
};
