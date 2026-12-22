import { getDb } from '#lib/server/db.ts';
import { getSearchRows } from '#lib/server/coffees.ts';

// Read-only; who may see the coffees section is the hook's read gate.
export const GET = () =>
  Response.json({ coffees: getSearchRows(getDb()) }, { headers: { 'Cache-Control': 'no-store' } });
