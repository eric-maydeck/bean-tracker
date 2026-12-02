import type { RequestHandler } from './$types';
import { requireAdmin } from '#lib/server/adminRules.ts';
import { auditCsv, listAudit, logAudit } from '#lib/server/audit.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';

export const GET: RequestHandler = ({ locals }) => {
  const actor = requireAdmin(locals);
  const db = getSharedDb();
  const csv = auditCsv(listAudit(db, { limit: -1 /* ponytail: unbounded, the whole log in memory; page it if the log grows large */ }));
  logAudit(db, { actor, action: 'audit_export', detail: { scope: 'all' } });
  return new Response(csv, {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="bean-tracker-log-${new Date().toISOString().slice(0, 10)}.csv"` }
  });
};
