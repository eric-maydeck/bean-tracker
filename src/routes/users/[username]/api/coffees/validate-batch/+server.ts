import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db.ts';
import { requireOwner } from '#lib/server/auth.ts';
import { validateCoffeeBatch, type CoffeeBatchChange } from '#lib/server/coffeeBatchActions.ts';

export const POST: RequestHandler = async ({ request, locals }) => {
  requireOwner(locals);
  const body = await request.json();
  if (!Array.isArray(body.changes)) {
    return Response.json({ error: 'Invalid request: changes must be an array' }, { status: 400 });
  }
  const changes = body.changes as CoffeeBatchChange[];
  const errors = validateCoffeeBatch(getDb(), changes);
  return Response.json({ errors });
};
