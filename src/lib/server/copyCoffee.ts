import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { curationDb, getDb, isOwner } from './db';
import { COFFEE_ORIGIN_FIELDS } from '../types';
import { createCoffee, getCoffeeBySlug, getDistinctFieldValues, type NewCoffeeInput } from './coffees';
import { hiddenCosts } from './costHiding';
import { nameKey, normalizeLink } from './beanBase';
import { normalizeRoaster } from '../roaster.ts';
import { accountImagesRoot, copyPath, sharedImagesRoot, COPY_FILE_RE } from './imageCopies';
import { assertUnderLimit, checkSizeAlert, forgetSize } from './accountSize';
import { readFromAccount, type CopyTarget } from './copySource';

export type CoffeeConflict = { kind: 'coffee'; slug: string; status: 'backlog' | 'open' | 'archive'; movedDate: string | null };
export type CopyOutcome<C> = { ok: true; href: string } | { conflict: C } | null;

/** Copy one coffee (bean facts and photo) from another account into the viewer's backlog (#231). Call inside the viewer's account. */
export function copyCoffee(viewer: CopyTarget, source: CopyTarget, slug: string, force: boolean): CopyOutcome<CoffeeConflict> {
  const dst = getDb();
  const dstCuration = curationDb();
  const read = readFromAccount(source.id, () => {
    const c = getCoffeeBySlug(getDb(), slug);
    if (!c) return null;
    const photo = (curationDb().prepare(`SELECT file FROM main.image_copies WHERE url = ? AND kind = 'coffees'`).get(c.image_url ?? '') as { file: string } | undefined)?.file ?? null;
    return { c, photo, hideCost: hiddenCosts(getDb()).backlog };
  });
  if (!read) return null;
  const { c, hideCost } = read;
  const photo = read.photo && COPY_FILE_RE.test(read.photo) ? read.photo : null; // a DB value never reaches a path unchecked
  const key = normalizeRoaster(c.roaster);
  const roaster = getDistinctFieldValues(dst, 'roaster').find((r) => normalizeRoaster(r) === key) ?? c.roaster;

  if (!force) {
    const link = c.product_url ? normalizeLink(c.product_url) : null;
    const rows = dst.prepare(`SELECT slug, status, moved_date, roaster, coffee_name, product_url FROM coffees ORDER BY id DESC`).all() as
      { slug: string; status: CoffeeConflict['status']; moved_date: string | null; roaster: string; coffee_name: string; product_url: string | null }[];
    const dup = rows.find((r) =>
      link && r.product_url
        ? normalizeLink(r.product_url) === link
        : normalizeRoaster(r.roaster) === key && nameKey(r.coffee_name) === nameKey(c.coffee_name)
    );
    if (dup) return { conflict: { kind: 'coffee', slug: dup.slug, status: dup.status, movedDate: dup.moved_date } };
  }

  // The file goes first, so an over-limit viewer writes nothing.
  const viewerRoot = isOwner(viewer.id) ? sharedImagesRoot() : accountImagesRoot(viewer.id);
  let row = false;
  if (photo) {
    const from = copyPath(accountImagesRoot(source.id), 'coffees', photo);
    const to = copyPath(viewerRoot, 'coffees', photo);
    if (existsSync(from)) {
      if (viewerRoot !== sharedImagesRoot()) assertUnderLimit(viewer.id);
      if (!existsSync(to)) {
        mkdirSync(dirname(to), { recursive: true });
        copyFileSync(from, to);
      }
      row = true;
    } else row = existsSync(copyPath(sharedImagesRoot(), 'coffees', photo));
  }

  const input = {
    // The number only: the viewer's own names show it, and the source's never reach the viewer.
    roaster, coffee_name: c.coffee_name, origin: c.origin, roast_level: null, roast_degrees: c.roast_degrees, processing: c.processing,
    amount_g: c.amount_g, cost: hideCost ? null : c.cost, roast_date: null, frozen_start_date: null, frozen_end_date: null,
    rest_days_low: null, rest_days_high: null, image_url: c.image_url, product_url: c.product_url,
    image_source_url: c.image_source_url, decaf: !!c.decaf, blend: !!c.blend, bean_base_id: c.bean_base_id, status: 'backlog'
  } as NewCoffeeInput;
  for (const f of COFFEE_ORIGIN_FIELDS) (input as unknown as Record<string, unknown>)[f] = c[f];

  const insertPhoto = () => {
    if (row && photo && c.image_url)
      dstCuration.prepare(`INSERT INTO main.image_copies (url, kind, file) VALUES (?, 'coffees', ?) ON CONFLICT(url, kind) DO UPDATE SET file = excluded.file`).run(c.image_url, photo);
  };
  let created!: { slug: string };
  if (dstCuration === dst) {
    dst.exec('BEGIN');
    try { created = createCoffee(dst, input); insertPhoto(); dst.exec('COMMIT'); } catch (e) { dst.exec('ROLLBACK'); throw e; }
  } else {
    // ponytail: owner's photo row is in shared.db, a separate write; a failure leaves a harmless row
    created = createCoffee(dst, input);
    insertPhoto();
  }
  forgetSize(viewer.id);
  if (photo && viewerRoot !== sharedImagesRoot()) checkSizeAlert(dst, viewer.id);
  return { ok: true, href: `/users/${viewer.username}/coffees/${created.slug}` };
}
