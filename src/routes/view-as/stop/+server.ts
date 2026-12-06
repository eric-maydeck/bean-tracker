import { error, redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getSharedDb } from '#lib/server/sharedDb.ts';
import { stopViewAs } from '#lib/server/viewAs.ts';
import { rotateSessionToken } from '#lib/server/sessions.ts';

// POST only. Back to the admin page of the account just viewed.
export const POST: RequestHandler = ({ locals, cookies }) => {
  if (!locals.actingAdmin || locals.sessionId === null) error(404);
  stopViewAs(getSharedDb(), locals.actingAdmin, locals.sessionId);
  rotateSessionToken({ cookies }, locals.sessionId);
  redirect(303, `/admin/users/${locals.account!.username}`);
};
