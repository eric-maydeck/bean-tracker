import type { DatabaseSync } from 'node:sqlite';
import { fail } from '@sveltejs/kit';
import { createCoffee } from './coffees';
import { getRoastNames } from './roastLevels';
import { STATUSES } from '../coffeeViewState';
import { currentAccountId, curationDb } from './db';
import { setRoasterImage } from './roasterImages';
import { setRoasterWebsite } from './roasterWebsites';
import { parseCoffeeForm, assertRoastLevel, CoffeeFormError } from './coffeeFormValidation';
import { bagContext, bagToCoffee, type Stage } from './bagCoffee';
import { beanFillPreview, fillBlankCoffeeFields } from './beanconqueror';
import type { NewCoffeeInput } from './coffees';
import { linkBeanConquerorBean, BeanLinkError } from './beanConquerorLinks';
import { forgetSize } from './accountSize';
import { parseRatingForm, saveCoffeeRating } from './coffeeRating';
import { undoCoffees, UndoError } from './importBatches';

// Sync on purpose: handleCoffeeCreateAndLink runs it inside a transaction,
// and an await there would let another request interleave. A SAVEPOINT (not
// BEGIN) so it nests inside that transaction: the roaster default and the
// coffee land together or not at all.
export function handleCoffeeCreate(db: DatabaseSync, formData: FormData, extra?: Partial<NewCoffeeInput>) {
  try {
    const input = { ...parseCoffeeForm(formData), ...extra };
    const rated = parseRatingForm(db, formData);
    if ('error' in rated) return fail(400, { error: rated.error });
    // A clone posts its source's exact number (untrusted): kept while the level is the one the form opened with, or,
    // without that field, while the number shows the submitted name.
    const step = getRoastNames(db).find((n) => String(n.degrees) === formData.get('roast_degrees'));
    const opened = input.opened_roast_level === undefined ? step?.name : input.opened_roast_level;
    const exact = input.roast_level?.toLowerCase() === opened?.toLowerCase() ? step?.degrees : undefined;
    if (exact === undefined) assertRoastLevel(db, { roast_level: input.roast_level });
    db.exec('SAVEPOINT coffee_create');
    try {
      // Before createCoffee, so its dedupe sees the new default and the coffee inherits it. The owner's shared writes are
      // safe here only because they are the first statements after the SAVEPOINT: nothing has read shared.db through a view yet
      // (that would hold a lock until COMMIT and block this write), including inside CreateAndLink's BEGIN.
      if (input.set_roaster_default) setRoasterImage(curationDb(), input.roaster, input.image_url!);
      if (input.roaster_website) setRoasterWebsite(curationDb(), input.roaster, input.roaster_website);
      const { id, slug } = createCoffee(db, { ...input, roast_degrees: input.roast_degrees ?? exact });
      saveCoffeeRating(db, id, rated.ok);
      db.exec('RELEASE coffee_create');
      return { success: true as const, id, slug };
    } catch (err) {
      db.exec('ROLLBACK TO coffee_create');
      db.exec('RELEASE coffee_create');
      throw err;
    }
  } catch (err) {
    if (err instanceof CoffeeFormError) {
      return fail(400, { error: err.message });
    }
    throw err;
  }
}

const isStage = (v: unknown): v is Stage => (STATUSES as readonly unknown[]).includes(v);

// "Edit first" on the review page: the form filled with what a batch would create from this bag, as the row has it.
export function bagPrefill(db: DatabaseSync, formData: FormData) {
  const id = String(formData.get('id') ?? '');
  const stage = formData.get('stage');
  const ctx = bagContext(db);
  const bag = ctx.bags.get(id);
  if (!bag || !isStage(stage)) return fail(400, { error: 'That bag is no longer waiting' });
  const typed = String(formData.get('roaster') ?? '').trim();
  const roaster = typed ? ctx.spell(typed) : (bag.roaster ?? '');
  const { decaf, blend, ...rest } = bagToCoffee(db, id, { stage, roaster, gift: formData.get('gift') === '1' }, new Date().toISOString(), ctx);
  // The form posts roast_degrees back (the exact number), and lists a kept half-step level by roast_shown.
  const roast_shown = ctx.names.find((n) => n.degrees === rest.roast_degrees)?.shown;
  return { prefill: { ...rest, roast_shown, ...beanFillPreview(db, bag.parts.map((p) => p.id)), decaf: decaf ? 1 : 0, blend: blend ? 1 : 0 } };
}

// The review page's "Create as" choice: the status and dates a batch would give this bag. Only an unopened bag stays
// frozen: otherwise a start with no end is dropped, as in a batch.
function stageFields(db: DatabaseSync, bagId: string, formData: FormData): Partial<NewCoffeeInput> {
  const stage = formData.get('stage');
  const ctx = bagContext(db);
  if (!isStage(stage) || !ctx.bags.has(bagId)) return {};
  const { status, opened_date, moved_date } = bagToCoffee(db, bagId, { stage, roaster: '', gift: false }, new Date().toISOString(), ctx);
  const thawed = stage !== 'backlog' && !formData.get('frozen_end_date');
  return { status, opened_date, moved_date, ...(thawed ? { frozen_start_date: null } : {}) };
}

// The review page's "Edit first" (and a plain add, with no bag): the coffee and its bean link land together or not at all.
export function handleCoffeeCreateAndLink(db: DatabaseSync, formData: FormData) {
  const beanId = formData.get('beanconqueror_id');
  if (typeof beanId !== 'string' || !beanId) return handleCoffeeCreate(db, formData);
  db.exec('BEGIN');
  try {
    const result = handleCoffeeCreate(db, formData, stageFields(db, beanId, formData));
    if (!('id' in result)) {
      db.exec('ROLLBACK');
      return result;
    }
    linkBeanConquerorBean(db, beanId, result.id);
    // Fills what the form didn't send; a field it sent stays as typed, blank included.
    fillBlankCoffeeFields(db, [result.id], (column) => formData.has(column));
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    if (err instanceof BeanLinkError) return fail(400, { error: `Coffee not created: ${err.message}` });
    throw err;
  }
}

/** Undo on a batch of coffees created from bags (the Bean Conqueror page's action, where LastBatch posts): field `id`. */
export function handleUndoBatch(db: DatabaseSync, formData: FormData) {
  try {
    const out = undoCoffees(db, Number(formData.get('id')));
    forgetSize(currentAccountId());
    return out;
  } catch (err) {
    if (err instanceof UndoError) return fail(400, { error: err.message });
    throw err;
  }
}
