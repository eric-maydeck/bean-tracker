import type { DatabaseSync } from 'node:sqlite';
import { importBeanConquerorData, type ImportChanges } from './beanconqueror';
import { MAX_UPLOAD_BYTES, parseBeanConquerorJson, readBeanConquerorZip, regularZip } from './beanConquerorJson';
import { aboveMaxNotes, bqScaleOverrides } from './bqScales';
import { exportWallTime, isOlderThanKept, keepExport, OlderExportError } from './keptExport';
import type { KeptOutcome } from '../importSummary';
import { linkMarks } from './brewNow/outcome';
import { queueReadings } from './pourReadings';
import { assertUnderLimit, checkSizeAlert, forgetSize, OverLimitError } from './accountSize';
import { currentAccountId } from './db';
import { autoCreate, BagBatchError } from './bagBatch';
import { markImport, recordImport } from './importBatches';
import { queueFillMissing } from './imageFills';

const REVIEW_KEY = 'bq_review_first';

// "Review before creating coffees", remembered per account; on until the person unticks it.
export const getReviewFirst = (db: DatabaseSync): boolean =>
  (db.prepare(`SELECT value FROM app_meta WHERE key = ?`).get(REVIEW_KEY) as { value: string } | undefined)?.value !== '0';

export const setReviewFirst = (db: DatabaseSync, v: boolean): void => {
  db.prepare(`INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .run(REVIEW_KEY, v ? '1' : '0');
};

export type BqUploadResult =
  | { ok: true; changes: ImportChanges; importId: number; auto: ReturnType<typeof autoCreate> | null; kept: KeptOutcome; aboveMax: string[] } // auto: null when reviewing
  | { ok: false; error: string };

/**
 * A BQ export upload (account page, setup wizard, /admin). Errors carry a user-readable message.
 * `actor`: who ran it, for the import record. `review`: false also creates the coffees; undefined = the saved choice.
 */
export async function bqUpload(db: DatabaseSync, file: FormDataEntryValue | null, o: { actor: string | null; review?: boolean }): Promise<BqUploadResult> {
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
  const data = await file.arrayBuffer();
  let parsed;
  try {
    // An override changed during the awaits before the import applies from the next one; accepted.
    parsed = parseBeanConquerorJson(await readBeanConquerorZip(data), bqScaleOverrides(db));
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Could not parse that Bean Conqueror export' };
  }
  // The zip to keep for Export to BQ, and whether a newer one is already there. Never stops the import.
  let zip: Uint8Array | null = null;
  let older = false;
  try {
    zip = await regularZip(data);
    older = await isOlderThanKept(id, await exportWallTime(zip));
  } catch (e) {
    console.error('keeping the bq export failed', e);
    zip = null;
  }
  const review = o.review ?? getReviewFirst(db);
  const done: { importId: number; auto: ReturnType<typeof autoCreate> | null } = { importId: 0, auto: null };
  let changes: ImportChanges;
  try {
    // One transaction: the import, its record and the automatic coffees land together or not at all.
    changes = importBeanConquerorData(db, parsed, {
      beforeCommit: (added, result) => {
        done.importId = recordImport(db, { added, changes: result }, o.actor);
        if (!review) done.auto = autoCreate(db, added.beans);
      }
    });
  } catch (err) {
    if (err instanceof BagBatchError) return { ok: false, error: err.message };
    throw err;
  }
  linkMarks(db);
  let kept: KeptOutcome = older ? 'older' : 'failed';
  if (zip && !older) {
    try {
      await keepExport(db, id, zip, done.importId);
      kept = 'kept';
    } catch (e) {
      if (e instanceof OlderExportError) kept = 'older';
      else console.error('keeping the bq export failed', e);
    }
  }
  if (kept !== 'kept') markImport(db, done.importId, kept === 'older' ? 'olderExport' : 'keptFailed');
  forgetSize(id);
  checkSizeAlert(db, id);
  queueReadings(db).catch((e) => console.error('pour readings failed', e));
  if (done.auto?.created) void queueFillMissing(db); // as Create does
  return { ok: true, changes, ...done, kept, aboveMax: aboveMaxNotes(db) };
}
