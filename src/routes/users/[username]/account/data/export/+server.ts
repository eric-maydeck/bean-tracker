import type { RequestHandler } from './$types';
import { exportAccountZip } from '#lib/server/accountExport.ts';
import { auditActor } from '#lib/server/adminRules.ts';
import { logAudit } from '#lib/server/audit.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { me, requireAccountPage } from '#lib/server/accountPage.ts';

export const GET: RequestHandler = async ({ locals, url }) => {
  requireAccountPage(locals, url);
  const a = me(locals);
  const { filename, body } = await exportAccountZip(a.id);
  logAudit(getSharedDb(), { actor: auditActor(locals), account: a, action: 'export' });
  return new Response(body, { headers: { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'no-store' } });
};
