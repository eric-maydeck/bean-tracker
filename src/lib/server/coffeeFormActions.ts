import type { DatabaseSync } from 'node:sqlite';
import { fail } from '@sveltejs/kit';
import { createCoffee } from './coffees';
import { currentAccountId, curationDb } from './db';
import { setRoasterImage } from './roasterImages';
import { setRoasterWebsite } from './roasterWebsites';
import { parseCoffeeForm, CoffeeFormError } from './coffeeFormValidation';
import { bagContext, bagToCoffee } from './bagCoffee';
import type { NewCoffeeInput } from './coffees';
import { linkBeanConquerorBean, BeanLinkError } from './beanConquerorLinks';
import { forgetSize } from './accountSize';
import { undoCoffees, UndoError } from './importBatches';

// Sync on purpose: handleCoffeeCreateAndLink runs it inside a transaction,
// and an await there would let another request interleave. A SAVEPOINT (not
// BEGIN) so it nests inside that transaction: the roaster default and the
// coffee land together or not at all.
export function handleCoffeeCreate(db: DatabaseSync, formData: FormData, extra?: Partial<NewCoffeeInput>) {
  try {
    const input = { ...parseCoffeeForm(formData), ...extra };
    db.exec('SAVEPOINT coffee_create');
    try {
      // Before createCoffee, so its dedupe sees the new default and the coffee inherits it. The owner's shared writes are
      // safe here only because they are the first statements after the SAVEPOINT: nothing has read shared.db through a view yet
      // (that would hold a lock until COMMIT and block this write), including inside CreateAndLink's BEGIN.
      if (input.set_roaster_default) setRoasterImage(curationDb(), input.roaster, input.image_url!);
      if (input.roaster_website) setRoasterWebsite(curationDb(), input.roaster, input.roaster_website);
      const { id, slug } = createCoffee(db, input);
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

// The review page's "Create as" choice: the status and dates a batch would give this bag.
function stageFields(db: DatabaseSync, bagId: string, stage: FormDataEntryValue | null): Partial<NewCoffeeInput> {
  const ctx = bagContext(db);
  if ((stage !== 'backlog' && stage !== 'open' && stage !== 'archive') || !ctx.bags.has(bagId)) return {};
  const { status, opened_date, moved_date } = bagToCoffee(db, bagId, { stage, roaster: '', gift: false }, new Date().toISOString(), ctx);
  return { status, opened_date, moved_date };
}

// Stats → Not yet tracked → Create: the coffee and its bean link land together or not at all.
export function handleCoffeeCreateAndLink(db: DatabaseSync, formData: FormData) {
  const beanId = formData.get('beanconqueror_id');
  if (typeof beanId !== 'string' || !beanId) return handleCoffeeCreate(db, formData);
  db.exec('BEGIN');
  try {
    const result = handleCoffeeCreate(db, formData, stageFields(db, beanId, formData.get('stage')));
    if (!('id' in result)) {
      db.exec('ROLLBACK');
      return result;
    }
    linkBeanConquerorBean(db, beanId, result.id);
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    if (err instanceof BeanLinkError) return fail(400, { error: `Coffee not created: ${err.message}` });
    throw err;
  }
}

/** Undo on a batch of coffees created from bags (the Bean Conqueror and review pages): field `id`. */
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
