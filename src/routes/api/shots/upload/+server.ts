import type { RequestHandler } from './$types';
import { currentAccountId, getDb } from '#lib/server/db.ts';
import { assertUnderLimit, OverLimitError } from '#lib/server/accountSize.ts';
import { uploadGate } from '#lib/server/uploadGate.ts';
import { MAX_SHOT_BYTES, parseShot, saveShot, ShotError } from '#lib/server/visualizerUpload.ts';

// Bean Conqueror's "custom Visualizer server" upload. Exempt from the form CSRF check (csrf.ts), so the
// password gate must run before anything else, and before the body is read.
export const POST: RequestHandler = async ({ request, getClientAddress }) => {
  const refused = await uploadGate(request, getClientAddress);
  if (refused) return refused;
  const db = getDb(); // the hook ran this request as the account named in the Basic username; only a verified key reaches here
  const bad = (error: string, status = 400) => Response.json({ error }, { status });
  try {
    assertUnderLimit(currentAccountId());
  } catch (e) {
    if (e instanceof OverLimitError) return bad(e.message, 413);
    throw e;
  }
  if (Number(request.headers.get('content-length')) > MAX_SHOT_BYTES) return bad('Upload is too large', 413);
  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) return bad('Missing file');
  if (file.size > MAX_SHOT_BYTES) return bad('Upload is too large', 413);
  let parsed: unknown;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    return bad('visualizer.json is not valid JSON');
  }
  try {
    return Response.json(saveShot(db, parseShot(parsed)));
  } catch (e) {
    if (e instanceof ShotError) return bad(e.message);
    throw e;
  }
};
