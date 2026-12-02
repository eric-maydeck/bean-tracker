import type { RequestHandler } from './$types';
import { auditCsv, listAudit, logAudit } from '#lib/server/audit.ts';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { viewTarget } from '../target.ts';

// Anyone with /admin can view an account's page, so they can export its activity too.
export const GET: RequestHandler = ({ locals, params }) => {
  const { actor, target } = viewTarget(locals, params.username);
  const db = getSharedDb();
  const csv = auditCsv(listAudit(db, { accountId: target.id, limit: -1 /* ponytail: unbounded, the whole log in memory; page it if the log grows large */ }));
  logAudit(db, { actor, action: 'audit_export', detail: { scope: 'account' } });
  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="bean-tracker-${target.username}-activity-${new Date().toISOString().slice(0, 10)}.csv"`
    }
  });
};
