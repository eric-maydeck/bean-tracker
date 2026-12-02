import type { DatabaseSync } from 'node:sqlite';
import { importBeanConquerorData, type ImportChanges } from './beanconqueror';
import { MAX_UPLOAD_BYTES, parseBeanConquerorJson, readBeanConquerorZip } from './beanConquerorJson';
import { linkMarks } from './brewNow/outcome';
import { queueReadings } from './pourReadings';
import { assertUnderLimit, checkSizeAlert, forgetSize, OverLimitError } from './accountSize';
import { currentAccountId } from './db';

/** A BQ export upload (the account page's and the setup wizard's import step). Errors carry a user-readable message. */
export async function bqUpload(db: DatabaseSync, file: FormDataEntryValue | null): Promise<{ ok: true; changes: ImportChanges } | { ok: false; error: string }> {
  if (!(file instanceof File)) return { ok: false, error: 'No file uploaded' };
  if (file.size > MAX_UPLOAD_BYTES) return { ok: false, error: 'That file is over 20 MB. Upload Beanconqueror.zip (the regular export).' };
  const id = currentAccountId();
  try {
    assertUnderLimit(id);
  } catch (err) {
    if (err instanceof OverLimitError) return { ok: false, error: err.message };
    throw err;
  }
  // Parse errors carry an admin-readable message (bad zip, changed format), so they surface as a clean 400 rather than a 500.
  let parsed;
  try {
    parsed = parseBeanConquerorJson(await readBeanConquerorZip(await file.arrayBuffer()));
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Could not parse that Bean Conqueror export' };
  }
  const changes = importBeanConquerorData(db, parsed);
  linkMarks(db);
  forgetSize(id);
  checkSizeAlert(db, id);
  queueReadings(db).catch((e) => console.error('pour readings failed', e));
  return { ok: true, changes };
}
