import type { RequestHandler } from './$types';
import { exportAccountZip } from '#lib/server/accountExport.ts';
import { logAudit } from '#lib/server/audit.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { adminTarget } from '../target.ts';

// Gated by adminTarget (requireAdmin + canManage). Always return the body: temp cleanup runs when the stream ends.
export const GET: RequestHandler = async ({ locals, params }) => {
  const { actor, target } = adminTarget(locals, params.username, true);
  const { filename, body } = await exportAccountZip(target.id);
  logAudit(getSharedDb(), { actor, account: target, action: 'export' });
  return new Response(body, { headers: { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'no-store' } });
};
