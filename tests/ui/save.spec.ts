import { test, expect, type Page, type Locator } from '@playwright/test';
import { u } from './fixtures';
import { gotoReady, previewTags, reloadReady, waitReady } from './ready';
import { takeRecoveryCode, uiDbPath, uiSharedDbPath } from './totp';
import { localToday } from '../../src/lib/server/localToday';
import { asDateFormat, formatDay } from '../../src/lib/localDate';
import { DatabaseSync } from 'node:sqlite';
import { readFile, truncate, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALL_VIEWPORTS, TWO_VIEWPORTS, VIEWPORTS } from './viewports';
import { checkLayout, expectGridRowsFull, expectStatRowsFull, expectTipInView } from './checkLayout';

// Saves for real, so it runs last (playwright.config.ts: after perf, which runs
// after every layout check) and puts the DB back afterwards.
const NAME = 'Colombia Pink Bourbon'; // Hydrangea, archived, no image, no default
const LOGO = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#c2185b"/></svg>');

const A = 'Ethiopia Bensa Bombe';
const B = 'Rwanda Gitega Natural';
const read = (sql: string, ...args: string[]) => () => readFrom(uiDbPath('main'), sql, ...args);
const readShared = (sql: string, ...args: string[]) => () => readFrom(uiSharedDbPath('main'), sql, ...args);
function readFrom(path: string, sql: string, ...args: string[]) {
  // The server writes in the background; wait on a lock instead of failing.
  const db = new DatabaseSync(path, { timeout: 5000 });
  try { return db.prepare(sql).get(...args); } finally { db.close(); }
}
let aProcessing: { processing: string | null };
test.beforeAll(() => {
  aProcessing = read(`SELECT processing FROM coffees WHERE coffee_name = ?`, A)() as typeof aProcessing;
});

test.afterAll(() => {
  const shared = new DatabaseSync(uiSharedDbPath('main'), { timeout: 5000 });
  shared.prepare(`DELETE FROM roaster_images WHERE roaster = 'Hydrangea'`).run();
  shared.close();
  const db = new DatabaseSync(uiDbPath('main'), { timeout: 5000 });
  db.prepare(`UPDATE coffees SET processing = ? WHERE coffee_name = ?`).run(aProcessing.processing, A);
  db.prepare(`DELETE FROM app_meta WHERE key IN ('household_size', 'display_time_zone', 'date_format', 'default_caffeine', 'hide_costs', 'hide_costs_backlog', 'hide_costs_stats')`).run();
  db.close();
});

test('cards: edit overlay, Set as roaster default, Save writes the default', { tag: '@coffees' }, async ({ page }) => {
  await gotoReady(page, u('/coffees?status=all&view=cards'));
  await page.locator('.card').filter({ hasText: NAME }).getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('#image_url').fill(LOGO);
  await page.getByRole('button', { name: 'Set as roaster default' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('img', { name: 'Hydrangea logo', exact: true })).toBeVisible();
  await expect.poll(readShared(`SELECT image_url FROM roaster_images WHERE roaster = 'Hydrangea'`)).toEqual({ image_url: LOGO });
  await expect.poll(read(`SELECT image_url FROM coffees WHERE coffee_name = ?`, NAME)).toEqual({ image_url: null });
});

test('cards: Save in the edit overlay writes A; Cancel on B writes nothing', { tag: '@coffees' }, async ({ page }) => {
  await gotoReady(page, u('/coffees?status=all&view=cards'));
  const modal = page.locator('.modal');
  await page.locator('.card').filter({ hasText: A }).getByRole('button', { name: 'Edit', exact: true }).click();
  await modal.locator('#processing').fill('Honey');
  await modal.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(read(`SELECT processing FROM coffees WHERE coffee_name = ?`, A)).toEqual({ processing: 'Honey' });
  await expect(modal).toHaveCount(0);
  await page.locator('.card').filter({ hasText: B }).getByRole('button', { name: 'Edit', exact: true }).click();
  await modal.locator('#processing').fill('Natural');
  page.once('dialog', (d) => d.accept()); // typed: Cancel asks before dropping it
  await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(modal).toHaveCount(0);
  await expect.poll(read(`SELECT processing FROM coffees WHERE coffee_name = ?`, B)).not.toEqual({ processing: 'Natural' });
});

test('coffee page: Unlink asks first; Cancel keeps the link, OK removes it', { tag: '@coffees' }, async ({ page }) => {
  const q = `SELECT c.slug, b.id FROM beanconqueror_beans b JOIN coffees c ON c.id = b.coffee_id LIMIT 1`;
  const { slug, id } = read(q)() as { slug: string; id: string };
  await gotoReady(page, u(`/coffees/${slug}`));
  const unlink = page.getByRole('button', { name: 'Unlink', exact: true });
  page.once('dialog', (d) => d.dismiss());
  await unlink.click();
  await expect(unlink).toBeVisible();
  expect(read(`SELECT coffee_id FROM beanconqueror_beans WHERE id = ?`, id)()).not.toEqual({ coffee_id: null });
  page.once('dialog', (d) => d.accept());
  await unlink.click();
  await expect.poll(read(`SELECT coffee_id FROM beanconqueror_beans WHERE id = ?`, id)).toEqual({ coffee_id: null });
  await expect(page.getByText('Unlinked BQ bean')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click(); // relinks, so the DB ends as it began
  await expect.poll(read(`SELECT coffee_id FROM beanconqueror_beans WHERE id = ?`, id)).not.toEqual({ coffee_id: null });
});

test('coffee page: a status icon applies at once, stays on the page, and Undo restores it', { tag: '@coffees' }, async ({ page }) => {
  const { slug, status } = read(`SELECT slug, status FROM coffees WHERE coffee_name = ?`, A)() as { slug: string; status: string };
  await gotoReady(page, u(`/coffees/${slug}`));
  const icons = page.locator('.detail-status button'); // Open, Freeze, Archive (labeled) and Delete
  // Slots never move: same four boxes before and after, whatever the action did (a toggle swaps in place, a disabled one stays).
  const boxes = () => icons.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; }));
  const before = await boxes();
  expect(before).toHaveLength(4);
  const icon = page.locator('.detail-status').getByRole('button', { name: status === 'archive' ? 'Unarchive' : 'Archive', exact: true });
  await icon.click();
  await expect.poll(read(`SELECT status FROM coffees WHERE coffee_name = ?`, A)).not.toEqual({ status });
  await expect(page).toHaveURL(new RegExp(u(`/coffees/${slug}$`)));
  await expect(page.getByRole('button', { name: status === 'archive' ? 'Archive' : 'Unarchive', exact: true })).toBeVisible(); // the slot swapped in place
  const after = await boxes();
  expect(after).toHaveLength(4);
  after.forEach((box, i) => box.forEach((v, j) => expect(Math.abs(v - before[i][j]), `slot ${i} box[${j}] ${before[i][j]} -> ${v}`).toBeLessThanOrEqual(1)));
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(read(`SELECT status FROM coffees WHERE coffee_name = ?`, A)).toEqual({ status });
  await expect(page).toHaveURL(new RegExp(u(`/coffees/${slug}$`)));
});

// The layout workers share the DB and never save, so a household of one is checked here:
// Save size 1 on Account, then both pages at every viewport size (width x height;
// no DPR/touch emulation). The switch and every "per person" are gone, even from a shared
// people=person link, and nothing leaves empty space.
test('household of one hides the people switch everywhere', { tag: '@stats' }, async ({ page }) => {
  // The size is saved on Account; a shared ?people=person link then drops back to the household view.
  const saveSize = async (n: string) => {
    await gotoReady(page, u('/account/brewing'));
    await page.getByLabel('Household size').fill(n);
    await page.locator('#household').getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(read(`SELECT value FROM app_meta WHERE key = 'household_size'`)).toEqual({ value: n });
  };
  await gotoReady(page, u('/stats?people=person'));
  await expect(page.getByRole('group', { name: 'People' })).toBeVisible();
  await gotoReady(page, u(`/recaps/${Number(localToday().slice(0, 4)) - 1}`)); // size 2: the recap's companion line shows
  await expect(page.locator('.slide[data-id="total"] .each')).toContainText('per person');
  await saveSize('1');
  await gotoReady(page, u('/stats?people=person'));
  await expect(page.getByRole('group', { name: 'People' })).toHaveCount(0);
  await expect(page.getByText(/per person/i)).toHaveCount(0);
  // Back to 2: the earlier per-person choice must not come back.
  await saveSize('2');
  await gotoReady(page, u('/stats'));
  await expect(page.getByRole('button', { name: 'Household', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(page.url()).not.toContain('people=');
  await saveSize('1');
  for (const v of VIEWPORTS) {
    await page.setViewportSize(v.viewport);
    for (const path of [u('/stats?people=person'), u(`/recaps/${Number(localToday().slice(0, 4)) - 1}?people=person`)]) {
      await gotoReady(page, path);
      await expect(page.getByRole('group', { name: 'People' })).toHaveCount(0);
      await expect(page.getByText(/per person/i)).toHaveCount(0);
      await expect(page.locator('.each'), 'no recap companion line').toHaveCount(0);
      if (path.startsWith(u('/stats'))) await expectStatRowsFull(page);
      const name = path.replace(/\W+/g, '-');
      if (process.env.UI_SHOTS === 'all') {
        await page.screenshot({ path: `.ui-test/screenshots/household-of-one${name}-${v.name}.png`, fullPage: true });
      }
      await checkLayout(page);
    }
  }
});

// "Coffee added!" popup: real adds (deleted afterwards), the page clock paused
// just before Save, so its 3s (5s touch) / 2s / 400ms timings step exactly.
test.describe('coffee added popup', { tag: '@coffees' }, () => {
  test.afterAll(() => {
    const db = new DatabaseSync(uiDbPath('main'), { timeout: 5000 });
    db.prepare(`DELETE FROM coffees WHERE roaster = 'Popup Test Roaster'`).run();
    db.close();
  });

  let n = 0;
  async function add(page: Page) {
    await page.locator('#roaster').fill('Popup Test Roaster');
    await page.locator('#coffee_name').fill(`Popup Test ${++n}`);
    await page.locator('#cost').fill('20'); // cost, weight and roast date, so the standards dialog stays shut
    await page.locator('#amount_g').fill('250');
    await page.locator('#roast_date').fill('2026-02-01');
    // Pause before Save: the clock keeps running between reading Date.now() and pauseAt,
    // so a target of "now" can already be in the past ("Cannot fast-forward to the past").
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.mouse.move(0, 0); // Save is in the overlay's header, where the toast lands: a pointer left there would pause it
    const toast = page.locator('.added-toast');
    await expect(toast).toBeVisible();
    return toast;
  }
  // Headless Firefox reports `(hover: none)`; pin it so each test picks its timing.
  async function addOnList(page: Page, touch = false) {
    await page.addInitScript((touch) => {
      const real = window.matchMedia.bind(window);
      window.matchMedia = (q) =>
        q === '(hover: none)' ? ({ ...real(q), matches: touch } as MediaQueryList) : real(q);
    }, touch);
    await page.clock.install();
    await gotoReady(page, u('/coffees'));
    await page.getByRole('button', { name: '+ Add Coffee' }).click();
    return add(page);
  }
  const fading = (toast: Locator) => expect(toast).toHaveClass(/fading/);
  const notFading = (toast: Locator) => expect(toast).not.toHaveClass(/fading/);

  test('fades after 3s; hovering pauses and leaving resumes the rest', async ({ page }) => {
    let toast = await addOnList(page);
    await page.clock.runFor(2900);
    await notFading(toast);
    await page.clock.runFor(200);
    await fading(toast);
    await page.clock.runFor(400);
    await expect(toast).toHaveCount(0);

    await page.getByRole('button', { name: '+ Add Coffee' }).click();
    toast = await add(page);
    await page.clock.runFor(500);
    await toast.hover();
    await page.clock.runFor(5000);
    await notFading(toast);
    await page.mouse.move(0, 0);
    await page.clock.runFor(2300);
    await notFading(toast);
    await page.clock.runFor(300);
    await fading(toast);
    await page.clock.runFor(400);
    await expect(toast).toHaveCount(0);
  });

  test('touch screens get 5s', async ({ page }) => {
    const toast = await addOnList(page, true);
    await page.clock.runFor(4900);
    await notFading(toast);
    await page.clock.runFor(200);
    await fading(toast);
  });

  test('leaving late keeps at least 2s; hovering mid-fade snaps back', async ({ page }) => {
    const toast = await addOnList(page);
    await page.clock.runFor(2500);
    await toast.hover();
    await page.mouse.move(0, 0);
    await page.clock.runFor(1900);
    await notFading(toast);
    await page.clock.runFor(200);
    await fading(toast);
    await toast.hover();
    await notFading(toast);
    await expect(toast).toHaveCSS('opacity', '1');
    await page.mouse.move(0, 0);
    await page.clock.runFor(1900);
    await notFading(toast);
    await page.clock.runFor(200);
    await fading(toast);
    await page.clock.runFor(400);
    await expect(toast).toHaveCount(0);
  });

  test('Add coffee on a coffee page stays there; Open goes to the new coffee', async ({ page }) => {
    const { slug: here } = read(`SELECT slug FROM coffees WHERE coffee_name = ?`, A)() as { slug: string };
    await page.clock.install();
    await gotoReady(page, u(`/coffees/${here}`));
    await page.getByRole('button', { name: 'Add coffee', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Add coffee' })).toBeVisible();
    const toast = await add(page);
    await expect(page.locator('.modal')).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(u(`/coffees/${here}$`)));
    const { slug } = read(`SELECT slug FROM coffees WHERE coffee_name = ?`, `Popup Test ${n}`)() as { slug: string };
    await page.clock.resume(); // navigation waits on timers
    await toast.getByRole('link', { name: 'Open' }).click();
    await expect(page).toHaveURL(new RegExp(u(`/coffees/${slug}$`)));
    await expect(page.getByRole('heading', { name: `Popup Test ${n}` })).toBeVisible();
    await expect(toast).toHaveCount(0);
  });
});

test('trophy card: Edit the grinder burr size, Save, the card shows it after reload', { tag: '@gear' }, async ({ page }) => {
  const restore = () => {
    const db = new DatabaseSync(uiSharedDbPath('main'), { timeout: 5000 });
    db.prepare(`UPDATE gear_details SET fields = ?, created_at = ?, updated_at = ? WHERE kind = 'grinder' AND name = 'ZP6 Special'`).run(JSON.stringify({ brand: 'Timemore', burrSize: 64 }), '2026-09-02T12:00:00.000Z', '2026-09-02T12:00:00.000Z');
    db.close();
  };
  try {
    await gotoReady(page, u('/gear?card=grinder-zp6-special'));
    const dlg = page.locator('dialog.trophy-dialog');
    await dlg.getByRole('button', { name: 'Edit' }).click();
    await dlg.getByLabel('Burr size (mm)').fill('54');
    await dlg.getByRole('button', { name: 'Save' }).click();
    await expect(dlg.locator('form.gear-form')).toHaveCount(0);
    await expect(page).toHaveURL(/card=grinder-zp6-special$/);
    await reloadReady(page);
    await expect(dlg.locator('.specs .stat', { hasText: 'Burr size' }).locator('.stat-value')).toHaveText('54mm');
  } finally { restore(); }
});

test('trophy card: adjustable grinder converts dial to RPM, Save names the missing field', { tag: '@gear' }, async ({ page }) => {
  const flag = (v: number) => { const db = new DatabaseSync(uiDbPath('main'), { timeout: 5000 }); db.prepare(`UPDATE beanconqueror_grinders SET has_adjustable_speed = ? WHERE name = 'ZP6 Special'`).run(v); db.close(); };
  flag(1);
  try {
    await gotoReady(page, u('/gear?card=grinder-zp6-special'));
    const dlg = page.locator('dialog.trophy-dialog');
    await dlg.getByRole('button', { name: 'Edit' }).click();
    await expect(dlg.getByLabel('Motor speed (RPM)', { exact: true })).toHaveCount(0);
    for (const n of ['Dial min', 'Dial max', 'Speed at dial min (RPM)', 'Speed at dial max (RPM)']) await expect(dlg.getByLabel(n, { exact: true })).toBeDisabled();
    await dlg.getByLabel('Convert dial to RPM', { exact: true }).selectOption('Yes');
    for (const n of ['Dial min', 'Dial max', 'Speed at dial min (RPM)', 'Speed at dial max (RPM)']) await expect(dlg.getByLabel(n, { exact: true })).toBeEnabled();
    await dlg.getByLabel('Dial min', { exact: true }).fill('1');
    await dlg.getByLabel('Dial max', { exact: true }).fill('9');
    await dlg.getByLabel('Speed at dial min (RPM)').fill('200');
    await dlg.getByRole('button', { name: 'Save' }).click();
    await expect(dlg.getByRole('alert')).toHaveText('Speed at dial max is required to convert the dial to RPM');
  } finally { flag(0); }
});

test('trophy card: unreadable text in a number field blocks Save and saves nothing', { tag: '@gear' }, async ({ page }) => {
  await gotoReady(page, u('/gear?card=grinder-zp6-special'));
  const dlg = page.locator('dialog.trophy-dialog');
  await dlg.getByRole('button', { name: 'Edit' }).click();
  const posts: string[] = [];
  page.on('request', (r) => r.url().endsWith(u('/api/gear')) && posts.push(r.url()));
  await dlg.getByLabel('Burr size (mm)').pressSequentially('2e'); // "e" alone is not a number
  await dlg.getByRole('button', { name: 'Save' }).click();
  await expect(dlg.getByRole('alert')).toHaveText('Burr size must be a number');
  expect(posts).toHaveLength(0);
});

// The save toast must sit above the open modal dialog and take clicks (the modal makes the rest of the page inert).
test('trophy card: the save toast shows over the open dialog and its Undo works', { tag: '@gear' }, async ({ page }) => {
  await gotoReady(page, u('/gear?card=grinder-zp6-special'));
  const dlg = page.locator('dialog.trophy-dialog');
  await dlg.getByRole('button', { name: 'Edit' }).click();
  const burr = dlg.getByLabel('Burr size (mm)');
  const was = await burr.inputValue();
  await burr.fill(was === '71' ? '72' : '71');
  await dlg.getByRole('button', { name: 'Save' }).click();
  const toast = page.getByRole('status').filter({ hasText: 'Grinder "ZP6 Special" saved.' });
  await expect(toast).toBeVisible();
  await expect(dlg).toBeVisible();
  await toast.getByRole('button', { name: 'Undo' }).click({ timeout: 3000 });
  await expect(page.getByRole('status').filter({ hasText: 'Undone.' })).toBeVisible();
});

test('trophy card: mark gear no longer owned: badges, Retired shelf, then Undo', { tag: '@gear' }, async ({ page }) => {
  const mine = () => read(`SELECT count(*) AS n FROM gear_disowned`)() as { n: number };
  try {
    for (const size of [{ width: 480, height: 909 }, { width: 1280, height: 800 }]) {
      await page.setViewportSize(size);
      await gotoReady(page, u('/gear?card=grinder-zp6-special'));
      const dlg = page.locator('dialog.trophy-dialog');
      await dlg.getByRole('button', { name: 'Edit' }).click();
      await dlg.getByLabel('Ownership', { exact: true }).selectOption({ label: 'No longer owned' });
      await checkLayout(page);
      await dlg.getByRole('button', { name: 'Save' }).click();
      await expect(dlg.locator('.trophy-name .badge', { hasText: 'No longer owned' })).toBeVisible();
      await expect(dlg.locator('.trophy-name .badge', { hasText: 'Retired' })).toHaveCount(0);
      await expect(dlg.locator('.usage .stat', { hasText: 'Retired' }).locator('.stat-value')).toHaveText('No longer owned');
      await checkLayout(page);
      expect(mine().n).toBe(1);
      await page.getByRole('button', { name: 'Undo' }).click();
      await expect(dlg.locator('.trophy-name .badge', { hasText: 'No longer owned' })).toHaveCount(0);
      await expect.poll(() => mine().n).toBe(0);
      // The collapsed card, on its shelf: the flag sits inside the picture, so the card is no taller for it.
      await dlg.getByRole('button', { name: 'Edit' }).click();
      await dlg.getByLabel('Ownership', { exact: true }).selectOption({ label: 'No longer owned' });
      await dlg.getByRole('button', { name: 'Save' }).click();
      await expect(dlg.locator('form.gear-form')).toHaveCount(0);
      await gotoReady(page, u('/gear?retired=grinders'));
      const card = page.locator('.trophy-grid.retired .trophy-card[data-key="grinder-zp6-special"]');
      const [flag, img] = [(await card.locator('.disowned-flag').boundingBox())!, (await card.locator('.trophy-img').boundingBox())!];
      expect(flag.x).toBeGreaterThanOrEqual(img.x);
      expect(flag.x + flag.width).toBeLessThanOrEqual(img.x + img.width);
      expect(flag.y - img.y, 'at the top of the picture').toBeLessThan(12);
      await checkLayout(page);
      const db = new DatabaseSync(uiDbPath('main'), { timeout: 5000 });
      db.prepare(`DELETE FROM gear_disowned`).run();
      db.close();
    }
  } finally {
    const db = new DatabaseSync(uiDbPath('main'), { timeout: 5000 });
    db.prepare(`DELETE FROM gear_disowned`).run();
    db.close();
  }
});

// Favorite grind's other-bag link: a twin of El Dorado (same roaster + name) with a
// 9.8 on the ZP6, added here and removed after (the seed has no same-name pair). The tip is sticky (ui-rules 54).
test.describe('favorite grind: other bag', () => {
  const TWIN = 'favgrind-twin';
  const ELDORADO = u('/coffees/2026-the-picky-chemist-el-dorado-double-ferment-gesha');
  test.beforeAll(() => {
    const db = new DatabaseSync(uiDbPath('main'), { timeout: 5000 });
    const at = '2026-08-01T00:00:00.000Z';
    db.prepare(`INSERT INTO coffees (roaster, coffee_name, roast_date, slug, status, created_at, updated_at) VALUES ('The Picky Chemist', 'El Dorado Double Ferment Gesha', '2026-08-01', ?, 'archive', ?, ?)`).run(TWIN, at, at);
    const id = (db.prepare(`SELECT id FROM coffees WHERE slug = ?`).get(TWIN) as { id: number }).id;
    db.prepare(`INSERT INTO beanconqueror_beans (id, name, roaster, imported_at, coffee_id) VALUES ('bean-fave-twin', 'El Dorado Double Ferment Gesha', 'The Picky Chemist', ?, ?)`).run(at, id);
    db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, preparation_id, mill_id, grind_setting, rating, imported_at) VALUES ('2026-08-10T08:00:00.000Z', 'bean-fave-twin', 'm1', 'g1', '4.2', 9.8, ?)`).run(at);
    db.close();
  });
  test.afterAll(() => {
    const db = new DatabaseSync(uiDbPath('main'), { timeout: 5000 });
    db.prepare(`DELETE FROM beanconqueror_brews WHERE bean_id = 'bean-fave-twin'`).run();
    db.prepare(`DELETE FROM beanconqueror_beans WHERE id = 'bean-fave-twin'`).run();
    db.prepare(`DELETE FROM coffees WHERE slug = ?`).run(TWIN);
    db.close();
  });
  const tile = (page: Page) => page.locator('[data-tile="grind"]');

  test(`tap-tip-favorite-grind: See details opens and pins the tip, a tap elsewhere closes it, See coffee goes to the other bag`, async ({ page }) => {
    await gotoReady(page, ELDORADO);
    const tip = page.locator('.cell-tip:popover-open'), btn = tile(page).getByRole('button', { name: /^See details/ });
    await checkLayout(page);
    await btn.click();
    await expect(tip).toBeVisible();
    await expectTipInView(page, tip);
    await expect(tip).toContainText('Higher-rated bag on ZP6 Special');
    await expect(tip.locator('dd')).toContainText(['4.2', '9.8', '2026-08-01', 'V60', '2026-08-10']);
    await page.waitForTimeout(700);
    await expect(tip, 'still open a moment after the tap').toBeVisible();
    await page.mouse.click(1, 1);
    await expect(tip, 'a click elsewhere closes it').toBeHidden();
    await btn.click();
    await page.keyboard.press('Escape');
    await expect(tip, 'Escape closes it').toBeHidden();
    await btn.click();
    await tip.getByRole('link', { name: 'See coffee' }).click();
    await expect(page).toHaveURL(new RegExp(u(`/coffees/${TWIN}$`)));
  });
});

test.describe('recipes', { tag: '@account' }, () => {
  test.afterAll(() => {
    const db = new DatabaseSync(uiDbPath('main'), { timeout: 5000 });
    db.prepare(`DELETE FROM recipes WHERE name = 'Test joocy'`).run();
    db.prepare(`DELETE FROM app_meta WHERE key = 'agitation_note_words'`).run();
    db.prepare(`DELETE FROM brew_recipe_matches WHERE recipe_id NOT IN (SELECT id FROM recipes)`).run(); // the app's rematchBrews, for a test that died midway
    db.close();
  });

  test('recipes-save-edit-delete: name a group, edit its tags, delete it', async ({ page }) => {
    const mine = page.locator('section.chart-panel').filter({ has: page.getByRole('heading', { name: 'Your recipes', level: 2 }) });
    const found = page.locator('section.chart-panel').filter({ has: page.getByRole('heading', { name: 'Found in your brews', level: 2 }) });
    const joocy = mine.locator('li.item').filter({ hasText: 'Test joocy' });
    await gotoReady(page, u('/recipes'));
    const bbj = found.locator('li.item').filter({ hasText: 'Mostly' }).nth(1); // bbs is first, bbj second
    const before = await found.locator('li.item').count();
    await bbj.getByRole('button', { name: 'Name & save' }).click();
    await page.getByLabel('Name', { exact: true }).fill('Test joocy');
    await page.locator('form:has(input[name="tags"])').getByRole('button', { name: 'Save', exact: true }).click();
    await expect(joocy).toHaveCount(1);
    await expect(found.locator('li.item')).toHaveCount(before - 1);
    // The 10 bbj brews are all accounted for: logged from notes + look like it (the seed has no bbj notes tagged "Test joocy").
    await expect(joocy).toContainText('0 from notes · 10 look like it');
    await joocy.getByRole('button', { name: 'Edit', exact: true }).click();
    const pourCount = await page.locator('fieldset.pour').count();
    await page.getByLabel('Note tags', { exact: true }).fill('TJ');
    const drippers = page.locator('fieldset.drippers');
    await expect(drippers).toContainText('Any dripper');
    await expect(page.getByLabel(/only match its recipes/)).toHaveCount(0); // a lock shows only for a ticked dripper
    await drippers.getByRole('checkbox').first().check();
    await expect(page.getByLabel(/Brews on .+ only match its recipes/)).toHaveCount(1);
    await drippers.getByRole('checkbox').first().uncheck();
    await page.getByLabel("Pour speed doesn't matter").check();
    await expect(page.getByTestId('editor-description')).toContainText('any pour speed');
    await page.getByRole('button', { name: 'Add pour' }).click(); // the pour-count range widens, so Save still validates
    await page.locator('form:has(input[name="tags"])').getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByLabel('Note tags', { exact: true })).toHaveCount(0);
    await reloadReady(page);
    await joocy.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(page.getByLabel('Note tags', { exact: true })).toHaveValue('TJ');
    await expect(page.locator('fieldset.pour')).toHaveCount(pourCount + 1);
    await expect(page.getByLabel("Pour speed doesn't matter")).toBeChecked();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await joocy.getByRole('button', { name: 'Delete', exact: true }).click();
    const confirm = joocy.locator('form.panel');
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(joocy).toHaveCount(1);
    await joocy.getByRole('button', { name: 'Delete', exact: true }).click();
    await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(joocy).toHaveCount(0);
    await expect(found.locator('li.item')).toHaveCount(before);
  });

  test('recipes-slug-page-rename-delete: renaming goes to the new slug, deleting to /recipes, never a 404', async ({ page }) => {
    const found = page.locator('section.chart-panel').filter({ has: page.getByRole('heading', { name: 'Found in your brews', level: 2 }) });
    await gotoReady(page, u('/recipes'));
    await found.locator('li.item').first().getByRole('button', { name: 'Name & save' }).click();
    await page.getByLabel('Name', { exact: true }).fill('Slug walk');
    await page.locator('form:has(input[name="tags"])').getByRole('button', { name: 'Save', exact: true }).click();
    await gotoReady(page, u('/recipes/slug-walk'));
    const item = page.locator('li.item').filter({ has: page.getByRole('heading', { name: 'Slug walk' }) });
    await item.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByLabel('Name', { exact: true }).fill('Slug walk two');
    await page.locator('form.editor').getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page).toHaveURL(/\/recipes\/slug-walk-two$/);
    await expect(page.getByRole('heading', { name: 'Slug walk two' })).toBeVisible();
    await expect(page.getByText('No such recipe')).toHaveCount(0);
    await page.locator('li.item').filter({ has: page.getByRole('heading', { name: 'Slug walk two' }) }).getByRole('button', { name: 'Delete', exact: true }).click();
    await page.locator('form.panel').getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page).toHaveURL(/\/recipes$/);
    await expect(page.getByRole('heading', { name: 'Your recipes' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Slug walk two' })).toHaveCount(0);
  });

  test('recipes-note-words-save: add a word, save, see it after a reload; a duplicate is rejected', async ({ page }) => {
    const p = page.locator('section.chart-panel').filter({ has: page.getByRole('heading', { name: 'Words in your notes', level: 2 }) });
    await gotoReady(page, u('/recipes'));
    await p.getByRole('button', { name: 'Add word' }).click();
    await p.getByLabel('Word or phrase').nth(2).fill('seed word');
    await p.getByLabel('Agitation').nth(2).selectOption('medium');
    await p.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(p.getByRole('button', { name: 'Cancel' })).toHaveCount(0);
    await reloadReady(page);
    await expect(p.getByLabel('Word or phrase').nth(2)).toHaveValue('seed word');
    await expect(p.getByLabel('Agitation').nth(2)).toHaveValue('medium');
    await p.getByRole('button', { name: 'Add word' }).click();
    await p.getByLabel('Word or phrase').nth(3).fill('Seed Word');
    await p.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(p.getByRole('alert')).toHaveText('Each word can be listed once');
    // A word saved with stray spaces is trimmed, and Cancel goes away (the form matches what was saved).
    await reloadReady(page);
    await p.getByRole('button', { name: 'Add word' }).click();
    await p.getByLabel('Word or phrase').nth(3).fill(' trimmed ');
    await p.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(p.getByLabel('Word or phrase').nth(3)).toHaveValue('trimmed');
    await expect(p.getByRole('button', { name: 'Cancel' })).toHaveCount(0);
  });
});

// The admin "recap ready" banner. ui-seed marks every open year seen, so delete the key to show it, then restore.
// Geometry at the run's viewports (phone portrait + landscape in the push gate); dismiss records it.
test('recap banner: geometry, dismiss records it', { tag: '@recaps' }, async ({ page }) => {
  const Y = Number(localToday().slice(0, 4)) - 1;
  const key = `recap_seen_${Y}`;
  const alertKey = `recap_alert_${Y}`;
  const runK = (sql: string, ...k: string[]) => { const db = new DatabaseSync(uiDbPath('main'), { timeout: 5000 }); try { db.prepare(sql).run(...k); } finally { db.close(); } };
  const run = (sql: string) => runK(sql, key);
  run(`DELETE FROM app_meta WHERE key = ?`);
  runK(`DELETE FROM app_meta WHERE key = ?`, alertKey); // unalerted too: the first load creates the inbox alert
  runK(`DELETE FROM alerts WHERE source = 'recap'`);
  try {
    const banner = page.locator('.recap-banner');
    for (const [width, height] of [[480, 909], [1003, 333]]) { // the phone, portrait and landscape
      await page.setViewportSize({ width, height });
      await gotoReady(page, u('/coffees'));
      await expect(banner).toContainText(`Your ${Y} recap is ready`);
      const b = (await banner.boundingBox())!;
      // The very top, edge to edge, slim, in flow (scrolls away), above the nav.
      expect(b.y, 'at the very top').toBe(0);
      expect([b.x, b.width], 'full bleed').toEqual([0, width]);
      expect(b.height, 'slim').toBeLessThanOrEqual(56);
      // Text and buttons are one centered group, the visible pills a step smaller.
      const group = await banner.evaluate((el) => { const r = [...el.children].map((c) => c.getBoundingClientRect()); return { l: Math.min(...r.map((x) => x.left)), r: Math.max(...r.map((x) => x.right)) }; });
      expect(Math.abs((group.l + group.r) / 2 - width / 2), 'centered').toBeLessThanOrEqual(2);
      for (const btn of await banner.getByRole('button').all()) {
        const bb = (await btn.boundingBox())!;
        expect(bb.height, 'the tap target keeps the site 44px').toBeGreaterThanOrEqual(44);
        const pill = (await btn.locator('span').boundingBox())!; // what you see: a step smaller than before (was 44px)
        expect(pill.height).toBeGreaterThanOrEqual(32);
        expect(pill.height).toBeLessThanOrEqual(36);
        expect(pill.width).toBeGreaterThanOrEqual(44);
      }
      expect(await banner.evaluate((el) => getComputedStyle(el).position)).toBe('static');
      expect(await banner.evaluate((el) => getComputedStyle(el).borderRadius)).toBe('0px');
      const nav = page.locator('nav.site-sidebar');
      if (await nav.isVisible()) expect(b.x, 'the banner sits right of the sidebar').toBeGreaterThanOrEqual((await nav.boundingBox())!.width - 0.5);
      const tone = await page.locator('.recap-banner').evaluate((el) => el.style.getPropertyValue('--bg'));
      expect(tone).toMatch(/^var\(--t-[a-z]+\)$/);
      await checkLayout(page);
    }
    // The same notice is in the bell's inbox (a link to the recap) and counts as unread; banner and alert are independent.
    await page.setViewportSize({ width: 1280, height: 800 }); // the bell sits in the sidebar; phone has it only in the drawer
    const bell = page.getByRole('button', { name: /^Alerts/ }).first();
    await expect(bell).toHaveAccessibleName(/unread/);
    const inbox = async () => { await bell.click(); return page.locator('.alert-list-item').filter({ hasText: `Your ${Y} recap is ready` }); };
    let item = await inbox();
    const link = item.getByRole('link', { name: `Your ${Y} recap is ready` });
    await expect(link).toHaveAttribute('href', u(`/recaps/${Y}`));
    await expect(item.locator('.alert-meta'), 'no redundant source prefix').not.toContainText('recap ·');
    await expect(item.locator('.alert-meta'), 'a Stamp in the display format').toHaveText(/^\d{4}-\d\d-\d\d \d+:\d\d (AM|PM)( UTC)?$/);
    await link.click();
    await expect(page).toHaveURL(new RegExp(u(`/recaps/${Y}$`)));
    await expect(page.locator('.alert-list'), 'following the link closes the inbox').toHaveCount(0);
    await gotoReady(page, u('/coffees')); // not goBack: its restore raced waitReady on CI
    await page.getByRole('button', { name: 'Dismiss' }).first().click(); // the banner's
    await expect(banner).toHaveCount(0);
    item = await inbox();
    await expect(item, 'dismissing the banner leaves the alert').toHaveCount(1);
    await item.getByRole('button', { name: 'Mark as read' }).click();
    await expect(item, 'mark as read keeps it').toHaveCount(1);
    await expect(item.getByRole('button', { name: 'Mark as read' })).toHaveCount(0);
    await item.getByRole('button', { name: 'Dismiss' }).click(); // only dismiss removes it
    await expect(item).toHaveCount(0);
    await page.getByRole('button', { name: 'Close' }).click();
    await reloadReady(page);
    await bell.click();
    await expect(page.getByRole('heading', { name: 'Alerts' }), 'inbox open').toBeVisible();
    await expect(page.locator('.alert-list-item').filter({ hasText: `Your ${Y} recap is ready` }), 'not recreated').toHaveCount(0);
    await page.getByRole('button', { name: 'Close' }).click();
    await expect.poll(read(`SELECT value FROM app_meta WHERE key = ?`, key)).toEqual({ value: '1' });
    await reloadReady(page);
    await expect(page.locator('.recap-banner')).toHaveCount(0);
    run(`DELETE FROM app_meta WHERE key = ?`); // unseen again: still no banner over the recap itself
    await gotoReady(page, u(`/recaps/${Y}`));
    await expect(page.locator('.recap-banner')).toHaveCount(0);
  } finally {
    run(`INSERT OR IGNORE INTO app_meta (key, value) VALUES (?, '1')`);
    runK(`INSERT OR IGNORE INTO app_meta (key, value) VALUES (?, '1')`, alertKey);
    runK(`DELETE FROM alerts WHERE source = 'recap'`);
  }
});

// Roast levels on Account > Brewing (#349): real saves, at the phone and a desktop. Puts the levels back afterwards.
test('account roast levels: rename and each choice save, Undo restores', { tag: '@account' }, async ({ page }) => {
  test.setTimeout(90_000); // two viewports, three choices each
  const withDb = <T>(fn: (d: DatabaseSync) => T): T => {
    const d = new DatabaseSync(uiDbPath('main'), { timeout: 5000 });
    try { return fn(d); } finally { d.close(); }
  };
  const mode = read(`SELECT value FROM app_meta WHERE key = 'roast_half_steps'`);
  const step2 = read(`SELECT roast_level FROM roast_levels WHERE degrees_of_roast = 2`);
  const coffees = () => withDb((d) => d.prepare(`SELECT id, roast_level, roast_degrees FROM coffees ORDER BY id`).all()) as
    { id: number; roast_level: string | null; roast_degrees: number | null }[];
  const restore = (rows: ReturnType<typeof coffees>) => withDb((d) => {
    d.prepare(`UPDATE roast_levels SET roast_level = 'Nordic' WHERE degrees_of_roast = 2`).run();
    d.prepare(`UPDATE roast_levels SET roast_level = 'Nordic Light' WHERE degrees_of_roast = 1.5`).run();
    d.prepare(`DELETE FROM app_meta WHERE key = 'roast_half_steps'`).run();
    const set = d.prepare(`UPDATE coffees SET roast_level = ?, roast_degrees = ? WHERE id = ?`);
    for (const r of rows) set.run(r.roast_level, r.roast_degrees, r.id);
  });
  const card = page.locator('#roast-levels');
  const save = card.getByRole('button', { name: 'Save', exact: true });
  const sw = card.getByRole('switch', { name: 'Half steps' });
  const name = card.getByRole('textbox', { name: 'Name for 2 beans', exact: true });
  const dlg = page.getByRole('dialog');
  const toast = page.getByRole('status').filter({ hasText: 'Roast levels saved.' });
  const undo = async () => {
    await toast.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Undone.' }).last()).toBeVisible();
  };
  let rows: ReturnType<typeof coffees> | undefined;
  try {
    for (const v of VIEWPORTS.filter((v) => TWO_VIEWPORTS.includes(v.name))) {
      await page.setViewportSize(v.viewport);
      await gotoReady(page, u('/account/brewing'));
      rows ??= coffees();

      await name.fill('Scandi');
      await save.click();
      await expect(toast).toBeVisible();
      await expect.poll(step2).toEqual({ roast_level: 'Scandi' });
      await reloadReady(page);
      await expect(name).toHaveValue('Scandi');
      await name.fill('Nordic');
      await save.click();
      await expect(save).toBeDisabled();
      await undo();
      await expect.poll(step2).toEqual({ roast_level: 'Scandi' });
      await expect(name).toHaveValue('Scandi');
      await name.fill('Nordic');
      await save.click();
      await expect.poll(step2).toEqual({ roast_level: 'Nordic' });

      for (const [choice, label] of [['up', /^Round up/], ['down', /^Round down/], ['keep', /^Keep their/]] as const) {
        await reloadReady(page);
        await sw.click();
        await dlg.getByRole('radio', { name: label }).check();
        await dlg.getByRole('button', { name: 'Turn off' }).click();
        await save.click();
        await expect.poll(mode).toEqual({ value: choice });
        await reloadReady(page);
        await expect(sw).not.toBeChecked();
        await sw.click();
        await expect(dlg).toHaveCount(0);
        await save.click();
        await expect.poll(mode).toBeUndefined();
        await expect(save).toBeDisabled();
        await undo();
        await expect.poll(mode).toEqual({ value: choice });
        await expect(sw).not.toBeChecked();
        restore(rows);
      }

      // A half step renamed and then hidden keeps its rename through Save.
      await reloadReady(page);
      const half = card.getByRole('textbox', { name: 'Name for 1.5 beans', exact: true });
      await half.fill('Fjord');
      await sw.click();
      await dlg.getByRole('radio', { name: /^Round up/ }).check();
      await dlg.getByRole('button', { name: 'Turn off' }).click();
      await expect(half).toHaveCount(0);
      await save.click();
      await expect.poll(mode).toEqual({ value: 'up' });
      await reloadReady(page);
      await sw.click();
      await expect(half).toHaveValue('Fjord');
      restore(rows);

      // An invalid hidden name neither blocks Save nor is sent.
      await reloadReady(page);
      await half.fill('');
      await expect(save).toBeDisabled();
      await sw.click();
      await dlg.getByRole('radio', { name: /^Round up/ }).check();
      await dlg.getByRole('button', { name: 'Turn off' }).click();
      await save.click();
      await expect.poll(mode).toEqual({ value: 'up' });
      await reloadReady(page);
      await sw.click();
      await expect(half).toHaveValue('Nordic Light');
      restore(rows);

      withDb((d) => d.exec(`UPDATE coffees SET roast_degrees = CAST(roast_degrees AS INTEGER) WHERE roast_degrees IS NOT NULL;
        UPDATE coffees SET roast_degrees = 2.5 WHERE id = (SELECT MIN(id) FROM coffees)`));
      await reloadReady(page);
      await sw.click();
      await expect(dlg).toContainText('1 coffee is on a half step.');
      await page.keyboard.press('Escape');

      // No coffee on a half step: the switch turns off without asking, and Change still offers the choices.
      withDb((d) => d.exec(`UPDATE coffees SET roast_degrees = CAST(roast_degrees AS INTEGER) WHERE roast_degrees IS NOT NULL`));
      await reloadReady(page);
      await sw.click();
      await expect(dlg).toHaveCount(0);
      await expect(sw).not.toBeChecked();
      await expect(card.getByText('Half steps round up.')).toBeVisible();
      await expect(card.getByRole('button', { name: 'Change' })).toBeVisible();
      restore(rows);
    }
  } finally {
    if (rows) restore(rows);
  }
});

// Household panel on Account: a real save toasts with Undo, which restores the old size (layout checks stub this).
test('account household: save toasts, Undo restores', { tag: '@stats' }, async ({ page }) => {
  await gotoReady(page, u('/account/brewing'));
  const panel = page.locator('#household');
  const input = panel.getByLabel('Household size');
  const size = await input.inputValue(); // earlier save tests may have left it at 1
  await input.fill('3');
  await panel.getByRole('button', { name: 'Save' }).click();
  const toast = page.getByRole('status').filter({ hasText: 'Household size set to 3.' });
  await expect(toast).toBeVisible();
  await expect.poll(read(`SELECT value FROM app_meta WHERE key = 'household_size'`)).toEqual({ value: '3' });
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Undone.' })).toBeVisible();
  await expect.poll(read(`SELECT value FROM app_meta WHERE key = 'household_size'`)).toEqual({ value: size });
});

// Visibility on Account > Privacy (the wizard's chips): Private disables the section chips (still ticked), Public with none can't be saved, a save survives a reload, and the page fits each viewport.
test('visibility settings: chips, disabled sections, save keeps values', { tag: '@account' }, async ({ page }) => {
  const q = readShared(`SELECT visibility, public_sections FROM accounts WHERE username = 'tester'`);
  const before = (await q()) as { visibility: string; public_sections: string };
  try {
    for (const v of VIEWPORTS) {
      await page.setViewportSize(v.viewport);
      await gotoReady(page, u('/account/privacy'));
      const radio = (name: string) => page.getByRole('radio', { name, exact: true });
      const box = (name: string) => page.getByRole('checkbox', { name, exact: true });
      const save = page.locator('form:has(.vis-summary) .form-actions').getByRole('button', { name: 'Save' });
      await radio('Public').check();
      for (const n of ['Coffees and backlog', 'Stats', 'Recaps', 'Recipes', 'Water', 'Gear', 'Pick for me']) await expect(box(n)).toBeEnabled();
      await box('Coffees and backlog').check();
      await box('Stats').check();
      await box('Gear').uncheck();
      await radio('Private').check();
      await expect(box('Stats')).toBeDisabled();
      await expect(box('Stats')).toBeChecked();
      await checkLayout(page);
      await save.click();
      await expect.poll(q).toEqual({ visibility: 'private', public_sections: expect.stringContaining('stats') });
      await reloadReady(page);
      await expect(radio('Private')).toBeChecked();
      await expect(box('Stats')).toBeDisabled();
      await expect(box('Stats')).toBeChecked();
      await expect(box('Gear')).not.toBeChecked();
      await radio('Public').check();
      await expect(box('Stats')).toBeEnabled();
      for (const c of await page.getByRole('group', { name: 'Public sections' }).getByRole('checkbox').all()) await c.uncheck();
      await expect(save, 'Public with nothing ticked cannot be saved').toBeDisabled();
      await box('Gear').uncheck();
      for (const n of ['Coffees and backlog', 'Stats', 'Recaps', 'Recipes', 'Water', 'Pick for me']) await box(n).check();
      await save.click();
      await expect.poll(q).toEqual({ visibility: 'public', public_sections: 'coffees,stats,recaps,recipes,water,pick' }); // everything but the unticked Gear
      await reloadReady(page);
      await expect(radio('Public')).toBeChecked();
      await expect(box('Coffees and backlog')).toBeChecked();
      await checkLayout(page);
    }
  } finally {
    const db = new DatabaseSync(uiSharedDbPath('main'), { timeout: 5000 });
    db.prepare(`UPDATE accounts SET visibility = ?, public_sections = ? WHERE username = 'tester'`).run(before.visibility, before.public_sections);
    db.close();
  }
});

// Costs and Help on Account > Privacy: each Save writes its own store and toasts; Help shows its end time.
test('privacy costs and help: save, toast, reload', { tag: '@account' }, async ({ page }) => {
  const q = readShared(`SELECT help_until FROM accounts WHERE username = 'tester'`);
  const save = (card: string) => page.locator(`form:has(#${card}) .form-actions`).getByRole('button', { name: 'Save' });
  try {
    await gotoReady(page, u('/account/privacy'));
    const sw = (name: string) => page.getByRole('switch', { name, exact: true });
    const toast = (t: string) => page.getByRole('status').filter({ hasText: t });
    await sw('Hide cost data').check({ force: true });
    await sw('Hide costs in stats').check({ force: true });
    await save('costs').click();
    await expect(toast('Costs saved.')).toBeVisible();
    await expect.poll(read(`SELECT value FROM app_meta WHERE key = 'hide_costs_stats'`)).toEqual({ value: '1' });
    await sw('Let an admin help').evaluate((e) => e.scrollIntoView({ block: 'center' })); // clear of the phone bottom bar
    await sw('Let an admin help').check({ force: true });
    await page.getByLabel('For how long').selectOption('7d');
    await save('help').click();
    await expect(toast('Help saved.')).toBeVisible();
    await expect.poll(q).toEqual({ help_until: expect.any(Number) });
    await reloadReady(page);
    await expect(page.locator('#help')).toContainText('On until');
    await expect(page.getByLabel('For how long')).toHaveValue('7d');
    await page.getByLabel('For how long').selectOption('24h');
    await save('help').click();
    await expect(toast('Help saved.')).toBeVisible();
    await reloadReady(page);
    await expect(page.getByLabel('For how long')).toHaveValue('24h');
    await expect(sw('Hide costs in stats')).toBeChecked();
    await sw('Let an admin help').uncheck({ force: true });
    await save('help').click();
    await expect.poll(q).toEqual({ help_until: null });
  } finally {
    const db = new DatabaseSync(uiSharedDbPath('main'), { timeout: 5000 });
    db.prepare(`UPDATE accounts SET help_until = NULL WHERE username = 'tester'`).run();
    db.close();
    // Later tests expect costs shown: leave the switches off.
    const adb = new DatabaseSync(uiDbPath('main'), { timeout: 5000 });
    adb.prepare(`DELETE FROM app_meta WHERE key IN ('hide_costs', 'hide_costs_backlog', 'hide_costs_stats')`).run();
    adb.close();
  }
});

// Display name on Account > Profile: Save waits for a change, saves with a toast, survives a reload.
test('display name: save, toast, reload', { tag: '@account' }, async ({ page }) => {
  const q = readShared(`SELECT display_name FROM accounts WHERE username = 'tester'`);
  const before = (await q()) as { display_name: string | null };
  try {
    await gotoReady(page, u('/account/profile'));
    const card = page.locator('#display-name');
    await expect(card.getByRole('button', { name: 'Save' })).toBeDisabled();
    await card.getByLabel('Display name', { exact: true }).fill('Tester T');
    await card.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Name saved.' })).toBeVisible();
    await expect.poll(q).toEqual({ display_name: 'Tester T' });
    await reloadReady(page);
    await expect(card.getByLabel('Display name', { exact: true })).toHaveValue('Tester T');
    await expect(card.getByRole('button', { name: 'Save' })).toBeDisabled();
  } finally {
    const db = new DatabaseSync(uiSharedDbPath('main'), { timeout: 5000 });
    db.prepare(`UPDATE accounts SET display_name = ? WHERE username = 'tester'`).run(before.display_name);
    db.close();
  }
});

// Layout only: the rename form is never submitted here (it would rename the shared UI account).
test('rename form: fits each viewport, Save waits for a changed name', { tag: '@account' }, async ({ page }) => {
  for (const v of VIEWPORTS) {
    await page.setViewportSize(v.viewport);
    await gotoReady(page, u('/account/profile'));
    const panel = page.locator('#username');
    const save = panel.getByRole('button', { name: 'Save' });
    await expect(save).toBeDisabled();
    await panel.getByLabel('Username', { exact: true }).fill('tester-x');
    await expect(save).toBeEnabled();
    await expect(panel).toContainText('Bean Conqueror uploads keep working');
    await checkLayout(page);
  }
});

// Kit 3's enhance navigates to the action URL minus `?/name`, which drops the page's own query: every form passes navigate: false.
test('enhanced form on a URL with a query stays put: same URL, no history entry', { tag: '@stats' }, async ({ page }) => {
  await gotoReady(page, u('/account/brewing?from=test'));
  const panel = page.locator('#household');
  const input = panel.getByLabel('Household size');
  const size = await input.inputValue();
  const entries = await page.evaluate(() => history.length);
  await input.fill(size === '4' ? '5' : '4');
  await panel.getByRole('button', { name: 'Save' }).click();
  const toast = page.getByRole('status').filter({ hasText: /Household size set to/ });
  await expect(toast).toBeVisible();
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Undone.' })).toBeVisible();
  await expect(page).toHaveURL(/\/account\/brewing\?from=test$/);
  expect(await page.evaluate(() => history.length)).toBe(entries);
});

// Links into a hidden section are off for a visitor (#153). Here, not in layout.spec: it flips the account's visibility, so it runs in the last project.
test('hidden coffees: a visitor gets no links into Coffees, the owner keeps them', { tag: '@account' }, async ({ page, browser }) => {
  const q = readShared(`SELECT visibility, public_sections FROM accounts WHERE username = 'tester'`);
  const before = (await q()) as { visibility: string; public_sections: string };
  const INTO_COFFEES = 'a[href*="/coffees"], a[href*="/on-deck"], a[href*="/subscriptions"]';
  const set = (v: string, sections: string) => {
    const db = new DatabaseSync(uiSharedDbPath('main'), { timeout: 5000 });
    db.prepare(`UPDATE accounts SET visibility = ?, public_sections = ? WHERE username = 'tester'`).run(v, sections);
    db.close();
  };
  const visitor = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const vpage = await visitor.newPage();
  try {
    set('public', 'stats,recaps,recipes,water,gear,pick');
    for (const v of VIEWPORTS.filter((x) => TWO_VIEWPORTS.includes(x.name))) {
      for (const pg of [page, vpage]) await pg.setViewportSize(v.viewport);
      for (const path of ['/stats?tab=onhand', '/stats?tab=overview', '/recipes', '/pick']) {
        await gotoReady(vpage, u(path));
        await expect(vpage.locator(INTO_COFFEES), `visitor ${path} at ${v.name}`).toHaveCount(0);
        await checkLayout(vpage);
      }
      await gotoReady(page, u('/recipes'));
      const slug = (await page.locator('a.recipe-link').first().getAttribute('href'))!.split('/').pop();
      await gotoReady(page, u(`/recipes?brewnow=${slug}`));
      await expect(page.locator('.modal.picker'), 'the owner gets the picker').toHaveCount(1);
      await gotoReady(vpage, u(`/recipes?brewnow=${slug}`));
      await expect(vpage.locator('.modal.picker'), 'no Brew now picker while coffees are hidden').toHaveCount(0);
      const nav = v.viewport.width > 640 ? 'nav.site-sidebar .nav-panel[data-panel="main"] .nav-row .lbl' : 'nav.phone-bar > *';
      expect((await vpage.locator(nav).allTextContents()).map((t) => t.trim())).toEqual(
        v.viewport.width > 640 ? ['Pick for me', 'Stats', 'Gear', 'Water', 'Recipes'] : ['Pick', 'Stats', 'Menu']);
      await gotoReady(page, u('/stats?tab=onhand'));
      expect(await page.locator(INTO_COFFEES).count(), `owner keeps links at ${v.name}`).toBeGreaterThan(0);
    }
  } finally {
    set(before.visibility, before.public_sections);
    await visitor.close();
  }
});

test('coffee page: the Freshness tile grays its bar and hides the range without rest values', { tag: '@coffees' }, async ({ page }) => {
  const q = new DatabaseSync(uiDbPath('main'), { timeout: 5000 });
  const { slug, lo, hi } = q.prepare(`SELECT slug, rest_days_low AS lo, rest_days_high AS hi FROM coffees WHERE coffee_name = ?`).get(A) as { slug: string; lo: number | null; hi: number | null };
  q.prepare(`UPDATE coffees SET rest_days_low = NULL, rest_days_high = NULL WHERE coffee_name = ?`).run(A);
  q.close();
  try {
    await gotoReady(page, u(`/coffees/${slug}`));
    const tile = page.locator('[data-tile="freshness"]');
    await expect(tile).toBeVisible();
    await expect(tile.locator('.meter.disabled')).toHaveCount(1);
    await expect(tile.locator('.meter .marker')).toHaveCount(0);
    await expect(tile).not.toContainText(/Ideal rest/);
  } finally {
    const d = new DatabaseSync(uiDbPath('main'), { timeout: 5000 });
    d.prepare(`UPDATE coffees SET rest_days_low = ?, rest_days_high = ? WHERE coffee_name = ?`).run(lo, hi, A);
    d.close();
  }
});

test('hidden backlog costs: coffees, a coffee, pick and subscriptions show no cost, nothing breaks', async ({ page }) => {
  const db = new DatabaseSync(uiDbPath('main'), { timeout: 5000 });
  const put = db.prepare(`INSERT INTO app_meta (key, value) VALUES (?, '1') ON CONFLICT(key) DO UPDATE SET value = '1'`);
  put.run('hide_costs'); put.run('hide_costs_backlog');
  db.close();
  const body = page.locator('main');
  try {
    for (const v of VIEWPORTS.filter((x) => TWO_VIEWPORTS.includes(x.name))) {
      await page.setViewportSize(v.viewport);
      for (const view of ['cards', 'compact', 'list']) {
        await gotoReady(page, u(`/coffees?status=all&view=${view}&sort=cost_per_gram.asc&cost_per_gram=%3E0.05`));
        await expect(body, `coffees ${view} at ${v.name}`).not.toContainText(/Cost\/g|Cost unknown|\$\d/);
        await expect(page.locator('.chip, .filter-chip').filter({ hasText: /Cost/ }), 'the stale cost filter is dropped').toHaveCount(0);
        await checkLayout(page);
      }
      await gotoReady(page, u('/coffees?status=all&view=list'));
      await expect(page.locator('select[id^="sort-by"] option', { hasText: 'Cost/g' }), 'no Cost/g sort option').toHaveCount(0);
      const href = await page.locator('a[href*="/coffees/"]').first().getAttribute('href');
      await gotoReady(page, href!);
      await expect(body, `coffee page at ${v.name}`).not.toContainText(/Cost\/gram|\$\d/);
      await expect(page.locator('[data-tile="bag"]'), 'the Bag tile keeps the amount, not the costs').not.toContainText('$');
      await checkLayout(page);
      await gotoReady(page, u('/pick'));
      await expect(body, `pick at ${v.name}`).not.toContainText(/Cost unknown|\$\d/);
      await checkLayout(page);
      for (const view of ['list', 'compact']) {
        await gotoReady(page, u(`/subscriptions?view=${view}`));
        await expect(body, `subscriptions ${view} at ${v.name}`).not.toContainText(/Price|Totals:.*\$|\$\d/);
        await checkLayout(page);
      }
    }
  } finally {
    const d = new DatabaseSync(uiDbPath('main'), { timeout: 5000 });
    d.prepare(`DELETE FROM app_meta WHERE key IN ('hide_costs', 'hide_costs_backlog')`).run();
    d.close();
  }
});

test('hidden stats costs: overview and on hand keep full tile rows; Spend, money ranks, recaps and gear show no cost', async ({ page }) => {
  const db = new DatabaseSync(uiDbPath('main'), { timeout: 5000 });
  const put = db.prepare(`INSERT INTO app_meta (key, value) VALUES (?, '1') ON CONFLICT(key) DO UPDATE SET value = '1'`);
  put.run('hide_costs'); put.run('hide_costs_stats');
  db.close();
  const body = page.locator('main');
  const money = /\$\d|Tied up|Spend\b|Cost per brew|Avg bag cost|Spent/;
  try {
    for (const v of VIEWPORTS) {
      await page.setViewportSize(v.viewport);
      for (const tab of ['overview', 'onhand']) {
        await gotoReady(page, u(`/stats?tab=${tab}`));
        await expect(body, `${tab} at ${v.name}`).not.toContainText(money);
        await expectStatRowsFull(page);
        await checkLayout(page);
      }
      if (!TWO_VIEWPORTS.includes(v.name)) continue;
      await gotoReady(page, u('/stats?tab=spend'));
      await expect(page.locator('h1, [aria-current="page"]').filter({ hasText: /^Spend$/ }), 'tab=spend opens the overview').toHaveCount(0);
      await expect(body).toContainText('Brews');
      await expectStatRowsFull(page);
      await expect(page.getByRole('link', { name: 'Spend', exact: true }), 'no Spend tab in the menu or pager').toHaveCount(0);
      for (const q of ['tab=leaderboards&rank=spend', 'tab=leaderboards&rank=ppg', 'tab=records', 'tab=insights', 'tab=gear', 'tab=recaps']) {
        await gotoReady(page, u(`/stats?${q}`));
        await expect(body, `${q} at ${v.name}`).not.toContainText(money);
        await expectStatRowsFull(page);
        await checkLayout(page);
      }
      await gotoReady(page, u('/gear'));
      await expect(body, `gear at ${v.name}`).not.toContainText(/\$\d|Cost\b/);
      await checkLayout(page);
    }
  } finally {
    const d = new DatabaseSync(uiDbPath('main'), { timeout: 5000 });
    d.prepare(`DELETE FROM app_meta WHERE key IN ('hide_costs', 'hide_costs_stats')`).run();
    d.close();
  }
});

test.describe('signed out', () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test('a wrong password keeps redirectTo, so the right one lands on /account', { tag: '@account' }, async ({ page }) => {
    await gotoReady(page, '/login?redirectTo=%2Fusers%2Ftester%2Faccount');
    await page.locator('#username').fill('tester');
    await page.locator('#password').fill('wrong');
    await page.locator('#password').press('Enter');
    await expect(page.getByText('Incorrect username or password')).toBeVisible();
    await expect(page).toHaveURL(/redirectTo=%2Fusers%2Ftester%2Faccount/);
    await page.locator('#username').fill('tester');
    await page.locator('#password').fill('Quiet-Heron-Pours-7');
    await page.locator('#password').press('Enter');
    await page.locator('#code').fill(await takeRecoveryCode());
    await page.locator('#code').press('Enter');
    await page.waitForURL('**/account');
  });
});

// Ends with nothing created or linked (both Undos), so the seed's waiting bags stay as they were.
test('bag review: submit creates and links, and both Undos restore', { tag: '@account' }, async ({ page }) => {
  const waiting = read(`SELECT COUNT(*) n FROM beanconqueror_beans WHERE coffee_id IS NULL AND dismissed_at IS NULL`);
  const coffees = read(`SELECT COUNT(*) n FROM coffees`);
  const before = [waiting(), coffees()];
  await gotoReady(page, u('/account/bean-conqueror/review'));
  const submit = async () => {
    await page.getByRole('button', { name: 'Deselect all' }).click();
    for (const name of ['Rwanda Gitega', 'Finca El']) await page.locator('.bag').filter({ hasText: name }).getByRole('checkbox').first().check();
    await page.getByRole('button', { name: 'Create 1 coffee, link 1' }).click();
    await expect(page.locator('.toast', { hasText: '1 coffee created, 1 linked.' })).toBeVisible();
    await expect(page.locator('.bag')).toHaveCount(4);
    expect(coffees()).toEqual({ n: (before[1] as { n: number }).n + 1 });
  };
  const restored = async () => {
    await expect(page.locator('.bag')).toHaveCount(6);
    expect([waiting(), coffees()]).toEqual(before);
  };
  await submit();
  // Undone in the same visit, the two bags come back ticked, as chosen.
  const boxes = ['Rwanda Gitega', 'Finca El'].map((name) => page.locator('.bag').filter({ hasText: name }).getByRole('checkbox').first());
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await restored();
  for (const box of boxes) await expect(box).toBeChecked();
  await submit();
  await reloadReady(page);
  await expect(page.getByText(/^Last created: 1 coffee, 1 linked/)).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await restored();
  for (const box of boxes) await expect(box).not.toBeChecked(); // after a reload a passed-by bag starts unticked
  await expect(page.getByText(/^Last created/)).toHaveCount(0);
  // The account page offers the same Undo, beside the waiting count.
  await submit();
  await gotoReady(page, u('/account/bean-conqueror'));
  await expect(page.getByRole('heading', { name: 'Not yet tracked (4)' })).toBeVisible();
  await expect(page.getByText(/^Last created: 1 coffee, 1 linked · [^:]+:\d\d(?!:)/)).toBeVisible();
  for (const theme of ['dark', 'light']) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await checkLayout(page);
  }
  await page.locator('#bean-matching').getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('heading', { name: 'Not yet tracked (6)' })).toBeVisible();
  await expect(page.getByText(/^Last created/)).toHaveCount(0);
  expect([waiting(), coffees()]).toEqual(before);
});

// A bag of its own for a coffee with no bag, so typing its roaster suggests it. Ends with nothing changed.
test('bag review: typed roaster, a failed submit, Dismiss then Undo', { tag: '@account' }, async ({ page }) => {
  const sql = (q: string, ...args: (string | null)[]) => {
    const db = new DatabaseSync(uiDbPath('main'), { timeout: 5000 });
    try { db.prepare(q).run(...args); } finally { db.close(); }
  };
  const target = read(`SELECT roast_date FROM coffees WHERE coffee_name = 'Colombia Pink Bourbon'`)() as { roast_date: string };
  sql(`INSERT INTO beanconqueror_beans (id, name, roast_date, imported_at) VALUES ('rev-typed', 'Colombia Pink Bourbon', ?, ?)`, target.roast_date, new Date().toISOString());
  const gone = () => read(`SELECT COUNT(*) n FROM beanconqueror_beans WHERE dismissed_at IS NOT NULL`)();
  const before = gone();
  try {
    await gotoReady(page, u('/account/bean-conqueror/review'));
    const row = page.locator('#bag-rev-typed');
    const box = row.getByRole('checkbox', { name: /^Colombia Pink Bourbon/ });
    const select = row.getByRole('combobox', { name: /^What to do with/ });
    await expect(box).not.toBeChecked();
    const roaster = row.getByRole('combobox', { name: /^Roaster for/ });
    await roaster.fill('hydrangea coffee');
    await roaster.press('Enter');
    await expect(box).toBeChecked();
    await expect(select).toHaveValue(/^link:\d+$/);
    await expect(select).toBeFocused(); // the field went with the row turning into a link
    await expect(roaster).toHaveCount(0);
    await checkLayout(page);

    // A bag that went while the page was open: the message names it, and what was chosen stays.
    const other = page.locator('.bag').filter({ hasText: 'Finca El' });
    await other.getByRole('combobox', { name: /^What to do with/ }).selectOption('archive');
    await other.getByRole('checkbox').first().check();
    sql(`UPDATE beanconqueror_beans SET dismissed_at = 'x' WHERE id = 'rev-typed'`);
    await page.getByRole('button', { name: /^Create \d+ coffees?, link/ }).click();
    await expect(page.getByRole('alert')).toContainText('Colombia Pink Bourbon');
    await expect(row).toHaveCount(0);
    await expect(other.getByRole('combobox', { name: /^What to do with/ })).toHaveValue('archive');
    await expect(other.getByRole('checkbox').first()).toBeChecked();
    await checkLayout(page);
    sql(`UPDATE beanconqueror_beans SET dismissed_at = NULL WHERE id = 'rev-typed'`);

    // Undo brings a dismissed row back as it was: unticked here, with its stage.
    await reloadReady(page);
    await other.getByRole('combobox', { name: /^What to do with/ }).selectOption('archive');
    await other.getByRole('checkbox').first().uncheck();
    await other.getByRole('button', { name: 'Dismiss' }).click();
    await expect(other).toHaveCount(0);
    await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
    await expect(other.getByRole('combobox', { name: /^What to do with/ })).toHaveValue('archive');
    await expect(other.getByRole('checkbox').first()).not.toBeChecked();

    // And the toast's Undo still works from another page.
    await other.getByRole('button', { name: 'Dismiss' }).click();
    await expect(other).toHaveCount(0);
    await page.getByRole('link', { name: 'Coffees', exact: true }).first().click();
    await page.waitForURL('**/coffees**');
    await page.locator('.toast', { hasText: 'Dismissed' }).last().getByRole('button', { name: 'Undo' }).click();
    await expect.poll(gone).toEqual(before);
  } finally {
    sql(`UPDATE beanconqueror_beans SET dismissed_at = NULL WHERE name LIKE 'Finca El%' OR id = 'rev-typed'`);
    sql(`DELETE FROM beanconqueror_beans WHERE id = 'rev-typed'`);
  }
});

// The same bag, created by a batch and by an unchanged "Edit first" save, through the real form.
test('bag review: Edit first creates what a batch would', { tag: '@account' }, async ({ page }) => {
  const sql = (q: string) => {
    const db = new DatabaseSync(uiDbPath('main'), { timeout: 5000 });
    try { db.exec(q); } finally { db.close(); }
  };
  sql(`INSERT INTO beanconqueror_beans (id, name, roaster, roast_date, custom_degree_of_roast, weight_g, cost, aromatics, url, frozen_date, unfrozen_date, imported_at)
       VALUES ('rev-full', 'Full Detail Lot', 'Heart', '2026-05-01', 'Light', 250, 22.5, 'peach, jasmine', 'https://example.com/full', '2026-05-03', '2026-05-10', 'x');
       INSERT INTO beanconqueror_bean_origins (bean_id, component_number, country, region, farm, farmer, elevation, variety, processing, certification, harvested)
       VALUES ('rev-full', 1, 'colombia', 'Huila', 'La Loma', 'A. Perez', '1800', 'gesha', 'washed', 'Organic', '2025')`);
  const made = () => {
    const { id, slug, created_at, updated_at, ...rest } = read(`SELECT * FROM coffees WHERE coffee_name = 'Full Detail Lot'`)() as Record<string, unknown>;
    return rest;
  };
  try {
    await gotoReady(page, u('/account/bean-conqueror/review'));
    const row = page.locator('#bag-rev-full');
    await page.getByRole('button', { name: 'Deselect all' }).click();
    await row.getByRole('checkbox').first().check();
    await page.getByRole('button', { name: 'Create 1 coffee', exact: true }).click();
    await expect(row).toHaveCount(0);
    const batch = made();
    await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();

    await row.getByRole('button', { name: 'Edit first: Full Detail Lot' }).click();
    const dlg = page.locator('.modal');
    await expect(dlg.getByLabel('Frozen start date')).toHaveValue('2026-05-03');
    await dlg.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(row).toHaveCount(0);
    expect(made()).toEqual(batch);
    expect(batch).toMatchObject({ farm: 'La Loma', frozen_end_date: '2026-05-10' });
  } finally {
    sql(`UPDATE beanconqueror_beans SET coffee_id = NULL WHERE id = 'rev-full';
         DELETE FROM coffees WHERE coffee_name = 'Full Detail Lot';
         DELETE FROM beanconqueror_bean_origins WHERE bean_id = 'rev-full';
         DELETE FROM beanconqueror_beans WHERE id = 'rev-full'`);
  }
});

// Last (it adds a water): after the over-20 MB message, the next good file really imports on the first try.
test('account upload: a good file imports on the first try after a too-big one', { tag: '@stats' }, async ({ page }) => {
  await gotoReady(page, u('/account/bean-conqueror'));
  const big = join(tmpdir(), `bq-big-save-${process.pid}.zip`);
  await truncate(big, 25 * 1024 * 1024).catch(async () => { await writeFile(big, ''); await truncate(big, 25 * 1024 * 1024); });
  try {
    const pick = async (file: string) => {
      const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.bq-choose').click()]);
      await fc.setFiles(file);
    };
    await pick(big);
    await expect(page.locator('.bq-upload + .badge-urgent')).toBeVisible();
    await pick('tests/ui/fixtures/bq-tiny.zip');
    await expect(page.locator('.bq-upload + .badge-urgent')).toHaveCount(0);
    await expect(page.getByRole('checkbox', { name: 'Review before creating coffees' })).toBeChecked();
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await page.waitForURL('**/account/bean-conqueror/review'); // the seed has bags waiting, so a reviewed import goes there
    await expect(page.getByRole('heading', { level: 1, name: 'Review your beans' })).toBeVisible();
  } finally { await rm(big, { force: true }); }
});

// Account > Time and Stats settings save for real: a fixed display zone beats the browser's (Tokyo here), the date format
// reaches every Stamp, and the default caffeine value names itself in the Stats Filters dialog's Default option and hint.
test.describe('settings', () => {
  test.use({ timezoneId: 'Asia/Tokyo' });
  // The footer's UTC offset in minutes: shown time minus its own <time datetime>, immune to data changing between reads.
  const offset = async (foot: Locator) => {
    const t = await foot.innerText();
    const m = /Last updated: \d{4}-\d\d-\d\d (\d+):(\d\d) (AM|PM)/.exec(t);
    expect(m, t).not.toBeNull();
    const d = new Date((await foot.locator('.fi', { hasText: 'Last updated' }).locator('time').getAttribute('datetime'))!);
    return (((Number(m![1]) % 12) + (m![3] === 'PM' ? 12 : 0)) * 60 + Number(m![2]) - d.getUTCHours() * 60 - d.getUTCMinutes() + 1440) % 1440;
  };
  test('display zone, date format and default caffeine', { tag: '@account' }, async ({ page }) => {
    await gotoReady(page, u('/account/time'));
    const foot = page.locator('.site-footer');
    await expect(foot).not.toContainText('UTC');
    const tokyo = await offset(foot);
    const pick = async (label: string, value: string, toast: string) => {
      await page.locator('.acct').getByLabel(label).selectOption(value);
      await expect(page.getByRole('status').filter({ hasText: toast })).toBeVisible();
    };
    await pick('Display timezone', 'America/New_York', 'Display timezone set to UTC−05:00/−04:00 · New York.');
    await expect.poll(read(`SELECT value FROM app_meta WHERE key = 'display_time_zone'`)).toEqual({ value: 'America/New_York' });
    await gotoReady(page, u('/account/time')); // a fixed zone shows even though the tz cookie says Tokyo
    await expect(foot).not.toContainText('UTC');
    expect([780, 840], 'Tokyo is 13 or 14 hours ahead of New York').toContain((tokyo - (await offset(foot)) + 1440) % 1440);
    await pick('Date format', 'eu', 'Date format set to 22/10/2026 20:05:23.');
    await expect(foot).toContainText(/Last updated: \d\d\/\d\d\/\d{4} \d\d:\d\d(?!:)/);
    // Every calendar date follows it: the gear card's First/Last used, the Overview tables, the /coffees roast dates.
    await gotoReady(page, u('/gear?card=dripper-v60'));
    const dateRe = /^\d\d\/\d\d\/\d{4}$/;
    await expect(page.locator('dialog.trophy-dialog .stat:has(.stat-label:text-is("First used")) .stat-value')).toHaveText(dateRe);
    await expect(page.locator('dialog.trophy-dialog .stat:has(.stat-label:text-is("Last used")) .stat-value')).toHaveText(dateRe);
    await gotoReady(page, u('/coffees'));
    await expect(page.locator('main').getByText(/\b\d{4}-\d\d-\d\d\b/)).toHaveCount(0);
    await expect(page.locator('main').getByText(/\b\d\d\/\d\d\/\d{4}\b/).first()).toBeAttached();
    await gotoReady(page, u('/account/brewing'));
    await pick('Default caffeine filter', 'decaf', 'Default caffeine filter set to Decaf.');
    await gotoReady(page, u('/stats?tab=leaderboards&range=all'));
    await page.getByRole('button', { name: /^Filters/ }).click();
    const dlg = page.getByRole('dialog', { name: 'Filters' });
    await expect(dlg.getByLabel('Caffeine').locator('option').first()).toHaveText(/^Default( \(decaf\))?$/);
    await expect(dlg.locator('.coffees-note')).toHaveText('Caffeine, Default (decaf): only decaf brews and bags. Caffeinated vs. decaf still shows both.');
  });
});

// The coffee form's data-standards check (#76): add, edit, clone and Fill from URL. Real saves; rows are removed afterwards.
// Behavior runs at phone portrait and desktop (tag T in names keeps rows apart); the dialog's layout at three sizes.
test.describe('coffee form data standards', { tag: '@coffees' }, () => {
  const ROASTER = 'Std Test Roaster';
  const STILL = 'Still'; // seeded so a typed "STILL" proposes the site's spelling
  const EDIT = 'Std Edit Me';
  const PIXEL = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#c2185b"/></svg>');
  const MODAL = '.coffee-edit-modal'; // the add/clone/edit overlay; its Save sits in the sticky header

  const withDb = <T>(fn: (d: DatabaseSync) => T): T => {
    const d = new DatabaseSync(uiDbPath('main'), { timeout: 5000 });
    try { return fn(d); } finally { d.close(); }
  };
  const coffeeRow = (name: string) => () => withDb((d) => d.prepare(`SELECT * FROM coffees WHERE coffee_name = ?`).get(name) as Record<string, unknown> | undefined);
  const wipe = () => withDb((d) => d.prepare(`DELETE FROM coffees WHERE roaster IN (?, ?)`).run(ROASTER, STILL));

  test.beforeAll(() => {
    wipe();
    withDb((d) => {
      const ins = d.prepare(`INSERT INTO coffees (roaster, coffee_name, slug, status, variety, elevation, cost, amount_g, roast_date, created_at, updated_at)
        VALUES (?, ?, ?, 'backlog', ?, ?, 20, 250, '2026-01-01', '2026-01-01', '2026-01-01')`);
      ins.run(STILL, 'Std Still Seed', 'std-still-seed', null, null);
      ins.run(ROASTER, EDIT, 'std-edit-me', 'SL34 / SL28', '1800m'); // stored non-standard values: only a change prompts
    });
  });
  test.afterAll(wipe);

  const openAdd = async (page: Page) => {
    await gotoReady(page, u('/coffees'));
    await page.getByRole('button', { name: '+ Add Coffee' }).click();
    await page.locator('#roaster').fill(ROASTER);
  };
  const fillBag = async (page: Page, name: string, { cost = '20', amount = '250', date = '2026-02-01' } = {}) => {
    await page.locator('#coffee_name').fill(name);
    await page.locator('#cost').fill(cost);
    await page.locator('#amount_g').fill(amount);
    await page.locator('#roast_date').fill(date);
  };
  const saveAdd = (page: Page) => page.locator(MODAL).getByRole('button', { name: 'Save', exact: true }).click();
  const dialog = (page: Page) => page.locator('dialog.sd-dialog[open]');
  const dsave = (page: Page) => dialog(page).getByRole('button', { name: 'Save', exact: true });
  const openEdit = async (page: Page) => {
    await gotoReady(page, u('/coffees?status=all&view=cards'));
    await page.locator('.card').filter({ hasText: EDIT }).getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(page.locator(MODAL)).toBeVisible();
  };

  for (const [T, viewport] of [['P', { width: 480, height: 909 }], ['D', { width: 1280, height: 800 }]] as const) {
    test.describe(`standards ${T}`, () => {
      test.use({ viewport });

      test('add: variety row blocks Save until decided; Reject keeps the typed value', async ({ page }) => {
        await openAdd(page);
        await fillBag(page, `Std Variety ${T}`);
        await page.locator('#variety').fill('SL34 / SL28');
        await saveAdd(page);
        await expect(dialog(page)).toBeVisible();
        await expect(dsave(page)).toHaveAttribute('aria-disabled', 'true');
        await expect(dsave(page)).toHaveAttribute('title', /Variety/);
        await dialog(page).getByRole('group', { name: 'Variety' }).getByRole('button', { name: 'Reject' }).click();
        await dsave(page).click();
        await expect.poll(() => coffeeRow(`Std Variety ${T}`)()?.variety).toBe('SL34 / SL28');
      });

      test('add: a format-only elevation change never opens the dialog', async ({ page }) => {
        await openAdd(page);
        await fillBag(page, `Std Elevation ${T}`);
        await page.locator('#elevation').fill('1800m');
        await saveAdd(page);
        await expect.poll(() => coffeeRow(`Std Elevation ${T}`)()?.elevation).toBe('1,800 masl');
        await expect(dialog(page)).toHaveCount(0);
      });

      test('add: only Leave blank rows (n/a elevation, blank weight): bulk buttons disabled, Save enabled, saves empty', async ({ page }) => {
        await openAdd(page);
        await fillBag(page, `Std Blanks ${T}`, { amount: '' });
        await page.locator('#elevation').fill('n/a');
        await saveAdd(page);
        await expect(dialog(page).getByRole('button', { name: 'Leave blank' })).toHaveCount(2);
        for (const b of await dialog(page).getByRole('button', { name: 'Leave blank' }).all()) await expect(b).toHaveAttribute('aria-pressed', 'true');
        await expect(dialog(page).getByRole('button', { name: 'Approve all' })).toHaveAttribute('aria-disabled', 'true');
        await expect(dialog(page).getByRole('button', { name: 'Reject all' })).toHaveAttribute('aria-disabled', 'true');
        await expect(dsave(page)).not.toHaveAttribute('aria-disabled', 'true');
        await dsave(page).click();
        await expect.poll(() => coffeeRow(`Std Blanks ${T}`)()?.coffee_name).toBe(`Std Blanks ${T}`);
        expect(coffeeRow(`Std Blanks ${T}`)()?.elevation).toBeNull();
        expect(coffeeRow(`Std Blanks ${T}`)()?.amount_g).toBeNull();
      });

      test('add: blank cost asks, Leave blank saves it blank', async ({ page }) => {
        await openAdd(page);
        await fillBag(page, `Std No Cost ${T}`, { cost: '' });
        await page.locator('#variety').fill('SL34 / SL28'); // mixed rows: Leave blank starts undecided
        await saveAdd(page);
        await expect(dsave(page)).toHaveAttribute('aria-disabled', 'true');
        await dialog(page).getByRole('group', { name: 'Variety' }).getByRole('button', { name: 'Reject' }).click();
        await expect(dsave(page)).toHaveAttribute('aria-disabled', 'true'); // still needs the blank cost decided
        await dialog(page).getByRole('button', { name: 'Leave blank' }).click();
        await dsave(page).click();
        await expect.poll(() => coffeeRow(`Std No Cost ${T}`)()?.coffee_name).toBe(`Std No Cost ${T}`);
        expect(coffeeRow(`Std No Cost ${T}`)()?.cost).toBeNull();
      });

      test('add: an unconvertible harvest blocks Save; Cancel keeps the form', async ({ page }) => {
        await openAdd(page);
        await fillBag(page, `Std Harvest ${T}`);
        await page.locator('#harvest_time').fill('new crop');
        await saveAdd(page);
        await expect(dialog(page)).toContainText(`can't be converted`);
        await expect(dsave(page)).toHaveAttribute('aria-disabled', 'true');
        await dsave(page).click({ force: true });
        await expect(dialog(page)).toBeVisible();
        await dialog(page).getByRole('button', { name: 'Cancel' }).click();
        await expect(dialog(page)).toHaveCount(0);
        await expect(page.locator('#harvest_time')).toHaveValue('new crop');
        expect(coffeeRow(`Std Harvest ${T}`)()).toBeUndefined();
      });

      test('edit: changing only the name never prompts about stored values', async ({ page }) => {
        await openEdit(page);
        await page.locator('#coffee_name').fill(`Std Edited ${T}`);
        await page.locator(MODAL).getByRole('button', { name: 'Save', exact: true }).click();
        await expect.poll(() => coffeeRow(`Std Edited ${T}`)()?.variety).toBe('SL34 / SL28');
        await expect(dialog(page)).toHaveCount(0);
        withDb((d) => d.prepare(`UPDATE coffees SET coffee_name = ? WHERE coffee_name = ?`).run(EDIT, `Std Edited ${T}`));
      });

      test('clone: only fields changed from the source are checked', async ({ page }) => {
        await gotoReady(page, u('/coffees?status=all&view=cards'));
        await page.locator('.card').filter({ hasText: EDIT }).getByRole('button', { name: 'Clone', exact: true }).click();
        await expect(page.locator(`${MODAL} #variety`)).toHaveValue('SL34 / SL28');
        await page.locator(`${MODAL} #coffee_name`).fill(`Std Clone ${T}`);
        await page.locator(`${MODAL} #roaster`).fill(ROASTER);
        await saveAdd(page);
        await expect.poll(() => coffeeRow(`Std Clone ${T}`)()?.variety).toBe('SL34 / SL28');
        await expect(dialog(page)).toHaveCount(0);
      });

      test('roaster: STILL proposes Still; Reject warns with a See coffees link', async ({ page }) => {
        await openAdd(page);
        await page.locator('#roaster').fill('STILL');
        await fillBag(page, `Std Roaster ${T}`);
        await saveAdd(page);
        await dialog(page).getByRole('group', { name: 'Roaster' }).getByRole('button', { name: 'Reject' }).click();
        const warn = dialog(page).getByText(/already saved as "Still"/);
        await expect(warn).toBeVisible();
        await expect(warn.getByRole('link', { name: 'See coffees' })).toHaveAttribute('href', /^\/users\/tester\/coffees\?.*roaster=Still/);
        await dialog(page).getByRole('button', { name: 'Cancel' }).click();
        expect(coffeeRow(`Std Roaster ${T}`)()).toBeUndefined();
      });

      test.describe('fill from URL', () => {
        const URL_ = 'https://example.test/products/std';
        const setup = async (page: Page) => {
          await page.route('**/api/coffees/fill-from-url', (route) =>
            route.fulfill({ json: {
              fields: { producer: 'Hacienda Mock', image_url: PIXEL, rest_days_low: 7, rest_days_high: 14 }, notes: ['Mock note'], restNote: 'Mock rest note',
              beanBase: { id: '9', url: 'https://www.loffeelabs.com', fields: ['producer'] },
              variants: [{ label: '250g', grams: 250, costUsd: 20, originalPrice: null }], selected: 0 } }));
          await openAdd(page);
          await page.locator('#producer').fill('Finca Typed');
          await page.locator('#product_url').fill(URL_);
          await page.getByRole('button', { name: 'Fill from page' }).click();
          await expect(dialog(page)).toBeVisible();
        };

        test('Cancel discards the whole fill and keeps the URL', async ({ page }) => {
          await setup(page);
          await dialog(page).getByRole('button', { name: 'Cancel' }).click();
          await expect(dialog(page)).toHaveCount(0);
          await expect(page.locator('#producer')).toHaveValue('Finca Typed');
          await expect(page.locator('#image_url')).toHaveValue('');
          await expect(page.locator('img.image-preview')).toHaveCount(0);
          await expect(page.getByText('Mock note')).toHaveCount(0);
          await expect(page.locator('#product_url')).toHaveValue(URL_);
          await expect(page.getByRole('link', { name: 'From Loffee Labs Bean Base' })).toHaveCount(0);
          await expect(page.locator('input[name="bean_base_id"]')).toHaveValue('');
          await expect(page.getByRole('group', { name: 'Bag size' })).toHaveCount(0);
          await expect(page.locator('#rest_days_low')).toHaveValue('');
          await expect(page.locator('#rest_days_high')).toHaveValue('');
          await expect(page.getByText('Mock rest note')).toHaveCount(0);
        });

        test('Approve applies the fill', async ({ page }) => {
          await setup(page);
          await dialog(page).getByRole('button', { name: 'Approve all' }).click();
          await dsave(page).click();
          await expect(page.locator('#producer')).toHaveValue('Hacienda Mock');
          await expect(page.locator('img.image-preview')).toBeVisible();
          await expect(page.getByText('Mock note')).toBeVisible();
          await expect(page.getByRole('link', { name: 'From Loffee Labs Bean Base' })).toBeVisible();
          await expect(page.getByRole('group', { name: 'Bag size' })).toBeVisible();
          await expect(page.locator('#rest_days_low')).toHaveValue('7');
        });

        test('edit: a value filled into a blank field is checked again on Save (#87)', async ({ page }) => {
          const saved: string[][] = [];
          await page.route('**/api/coffees/standardize', (route) => {
            const b = route.request().postDataJSON();
            if (b.mode !== 'save') return route.continue();
            saved.push(b.fields);
            return route.fulfill({ json: { rows: [{ field: 'producer', label: 'Producer', now: 'x', proposed: null, kind: 'blocked', note: 'stub' }] } });
          });
          await page.route('**/api/coffees/fill-from-url', (route) =>
            route.fulfill({ json: { fields: { producer: 'Ana - Finca Rosa' }, notes: [], beanBase: null, variants: [], selected: null } }));
          await openEdit(page);
          await page.locator('#product_url').fill(URL_);
          await page.getByRole('button', { name: 'Fill from page' }).click();
          await expect(page.locator('#producer')).toHaveValue('Ana - Finca Rosa');
          await page.locator(MODAL).getByRole('button', { name: 'Save', exact: true }).click();
          await expect.poll(() => saved.length).toBe(1);
          expect(saved[0]).toContain('producer');
          await dialog(page).getByRole('button', { name: 'Cancel' }).click(); // nothing saves
        });
      });
    });
  }

  test('bag review Create checks every prefilled value (a plain add, not a clone)', async ({ page }) => {
    const sent: string[][] = [];
    await page.route('**/api/coffees/standardize', (route) => {
      sent.push(route.request().postDataJSON().fields);
      return route.fulfill({ json: { rows: [] } });
    });
    await page.route(/\?\/(create|createCoffee)$/, (route) => route.fulfill({ json: { type: 'failure', status: 400, data: '[{"error":1},"stubbed"]' } })); // nothing saves
    await gotoReady(page, u('/account/bean-conqueror/review'));
    await page.locator('.bag').filter({ hasText: 'Rwanda Gitega' }).first().getByRole('button', { name: /^Edit first: / }).click();
    await page.locator('.modal').getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]).toEqual(expect.arrayContaining(['roaster', 'coffee_name', 'cost']));
  });

  test('open dialog passes checkLayout at phone and desktop sizes', async ({ page }) => {
    for (const v of ALL_VIEWPORTS.filter((v) => ['phone-portrait', 'phone-landscape', 'w1280'].includes(v.name))) {
      await page.setViewportSize(v.viewport);
      await openAdd(page);
      await page.locator('#roaster').fill('STILL');
      await fillBag(page, 'Std Layout', { cost: '' });
      await page.locator('#variety').fill('SL34 / SL28');
      await page.locator('#harvest_time').fill('new crop');
      await saveAdd(page);
      await expect(dialog(page)).toBeVisible();
      await checkLayout(page);
      await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    }
  });
});

// The selected Pick for me profile is remembered with the last rules and survives Close, a reload and unsaved edits.
// Stores the rules and selection for real (today's state is stubbed), so it lives here and ends on the defaults.
test('pick: the selected profile is remembered', { tag: '@pick' }, async ({ page }) => {
  await page.route('**/api/pick**', (route) => route.request().method() === 'PUT' && route.request().postData()?.includes('"pick.today"') ? route.fulfill({ status: 204 }) : route.continue());
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await gotoReady(page, u('/pick?game=d20'));
  const panel = page.getByRole('dialog', { name: 'Rules' });
  const profile = panel.getByLabel('Profile', { exact: true });
  const opener = page.getByRole('button', { name: 'Rules', exact: true });
  await opener.click();
  await profile.selectOption('Shared Rules');
  await panel.getByRole('button', { name: 'Close', exact: true }).click(); // the header Close keeps the selection
  await expect(panel).toBeHidden();
  await page.evaluate(() => { (window as unknown as { __s: string[] }).__s = []; navigator.share = async (d) => { (window as unknown as { __s: string[] }).__s.push(d!.url!); }; });
  await page.getByRole('button', { name: 'Share', exact: true }).first().click(); // the page's; the last spin's card has its own beside the game
  expect(await page.evaluate(() => (window as unknown as { __s: string[] }).__s.at(-1)), 'Close keeps the profile in the link').toMatch(/profile=Shared\+Rules$/);
  await reloadReady(page);
  await opener.click();
  await expect(profile, 'the selection survives a reload').toHaveValue('Shared Rules');
  await expect(panel.getByLabel('Sort')).toHaveValue('name');
  await profile.selectOption('Other Rules');
  await reloadReady(page);
  await opener.click();
  await expect(profile, 'a new pick survives a reload').toHaveValue('Other Rules');
  await panel.getByLabel('Sort').selectOption('name'); // unsaved edits on top of the profile
  await reloadReady(page);
  await opener.click();
  await expect(profile, 'the profile is still selected after unsaved edits, so Save stays available').toHaveValue('Other Rules');
  await expect(panel.getByLabel('Sort')).toHaveValue('name');
  await expect(panel.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
  // Leave nothing behind: the defaults and no profile.
  await panel.getByRole('button', { name: 'Reset to defaults' }).click();
  await reloadReady(page);
  await opener.click();
  await expect(profile).toHaveValue('');
  await expect(panel.getByLabel('Sort')).toHaveValue('urgency-desc');
});

// What is no longer owned can still be looked at: an old Pick for me link, and the Brew now lists of other grinders' settings.
const disown = (kind: string, name: string) => {
  const db = new DatabaseSync(uiDbPath('main'), { timeout: 5000 });
  db.prepare(`INSERT INTO gear_disowned (kind, name, updated_at) VALUES (?, ?, 'x')`).run(kind, name);
  db.close();
};
const ownAll = () => {
  const db = new DatabaseSync(uiDbPath('main'), { timeout: 5000 });
  db.prepare(`DELETE FROM gear_disowned`).run();
  db.close();
};
const PHONE_AND_DESKTOP = [{ width: 390, height: 844 }, { width: 1280, height: 800 }];

test('pick: a shared link to a brewer no longer owned only shows it', { tag: '@pick' }, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  try {
    disown('dripper', 'V60');
    for (const size of PHONE_AND_DESKTOP) {
      await page.setViewportSize(size);
      for (const link of ['game=d20&roll=12', 'game=wheel', 'game=d20&roll=20&crit=success']) {
        await gotoReady(page, u(`/pick?pick=brewer&b=dripper-v60&${link}`));
        const modal = page.getByRole('dialog', { name: 'Pick result' });
        await expect(modal.getByRole('heading', { name: 'V60' })).toBeVisible();
        await expect(modal.locator('.badge-urgent', { hasText: 'No longer owned' })).toBeVisible();
        await expect(modal.getByText("No longer owned, so it can't be picked or brewed with.")).toBeInViewport({ ratio: 1 });
        for (const name of ['Back to my board', 'Close']) await expect(modal.getByRole('button', { name })).toBeInViewport({ ratio: 1 });
        await expect(modal.getByRole('link', { name: 'Open brewer' })).toBeInViewport({ ratio: 1 });
        for (const name of ['Brew', 'Pick a coffee', 'Discard']) await expect(modal.getByRole('button', { name, exact: true })).toHaveCount(0);
        await expect(modal.getByRole('link', { name: 'Brew', exact: true })).toHaveCount(0);
        // Nothing of the card is cut off by its fixed height.
        for (const body of await modal.locator('.card-body').all()) expect(await body.evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(1);
        await checkLayout(page);
        await modal.getByRole('button', { name: 'Back to my board' }).click();
        await expect(modal).toHaveCount(0);
        await expect(page.getByText('No longer owned')).toHaveCount(0);
      }
    }
  } finally {
    ownAll();
  }
});

test("brew now: a grinder no longer owned stays in the lists of other grinders' settings, labelled", { tag: '@brew' }, async ({ page }) => {
  const { slugs } = JSON.parse(await readFile('.ui-test/seed.json', 'utf8')) as { slugs: { brew: string } };
  try {
    disown('grinder', 'A4Z (Femobook)');
    for (const size of PHONE_AND_DESKTOP) {
      await page.setViewportSize(size);
      for (const [query, list] of [['', '.others + .ref li'], ['?grinder=Comandante%20C40%20MK4', '.others + .ref li']]) {
        await gotoReady(page, u(`/coffees/${slugs.brew}/brew${query}`));
        await expect(page.locator(list, { hasText: 'A4Z' })).toContainText('No longer owned, for reference only');
        await expect(page.locator(list, { hasText: 'No longer owned' })).toHaveCount(1);
        await checkLayout(page);
      }
    }
  } finally {
    ownAll();
  }
});

// Burr sets (#189). Invented names. Each test leaves the DB as it found it.
const MP = 'Example MP 64';
const SSP = 'Sample Unimodal 64';
const LONG_SET = 'Example Multipurpose Cast Steel 64 Second Edition';
const ZP6_CARD = '/gear?card=grinder-zp6-special';
function burrDb(sql: (account: DatabaseSync, shared: DatabaseSync) => void) {
  const account = new DatabaseSync(uiDbPath('main'), { timeout: 5000 }), shared = new DatabaseSync(uiSharedDbPath('main'), { timeout: 5000 });
  try { sql(account, shared); } finally { account.close(); shared.close(); }
}
const burrClean = () => burrDb((db, shared) => {
  db.exec(`DELETE FROM grinder_burr_sets; DELETE FROM grinder_burr_defaults; DELETE FROM tool_kinds WHERE kind = 'burrs'; DELETE FROM gear_disowned`);
  shared.exec(`DELETE FROM gear_details WHERE kind = 'burrs'`);
  shared.prepare(`UPDATE gear_details SET fields = ?, created_at = ?, updated_at = ? WHERE kind = 'grinder' AND name = 'ZP6 Special'`)
    .run(JSON.stringify({ brand: 'Timemore', burrSize: 64 }), '2026-09-02T12:00:00.000Z', '2026-09-02T12:00:00.000Z');
});
const addSet = (name: string, values: object, grinder?: string) => burrDb((db, shared) => {
  db.prepare(`INSERT INTO tool_kinds (name, kind, updated_at) VALUES (?, 'burrs', 'x')`).run(name);
  shared.prepare(`INSERT INTO gear_details (kind, name, fields, created_at, updated_at) VALUES ('burrs', ?, ?, ?, ?)`).run(name, JSON.stringify(values), '2026-09-02T12:00:00.000Z', '2026-09-02T12:00:00.000Z');
  if (grinder) db.prepare(`INSERT INTO grinder_burr_sets (grinder, burrs) VALUES (?, ?)`).run(grinder, name);
});
const addDefault = (burrs: string | null, from = '') => burrDb((db) => db.prepare(`INSERT INTO grinder_burr_defaults (grinder, from_date, burrs, saved_at) VALUES ('ZP6 Special', ?, ?, 'x')`).run(from, burrs));
const burrRows = () => {
  const out = { sets: [] as unknown[], history: [] as unknown[], cards: [] as unknown[] };
  burrDb((db, shared) => {
    out.sets = db.prepare(`SELECT grinder, burrs FROM grinder_burr_sets ORDER BY rowid`).all().map((r) => ({ ...r }));
    out.history = db.prepare(`SELECT from_date, burrs FROM grinder_burr_defaults ORDER BY from_date`).all().map((r) => ({ ...r }));
    out.cards = shared.prepare(`SELECT name, fields FROM gear_details WHERE kind = 'burrs' ORDER BY name`).all().map((r) => ({ ...r }));
  });
  return out;
};
async function editGrinder(page: Page) {
  await gotoReady(page, u(ZP6_CARD));
  const dlg = page.locator('dialog.trophy-dialog');
  await dlg.getByRole('button', { name: 'Edit', exact: true }).click();
  return { dlg, block: dlg.locator('.burr-sets') };
}
const saved = async (dlg: Locator) => {
  await dlg.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dlg.locator('form.gear-form')).toHaveCount(0);
};

test('burr sets: name the stock burrs', { tag: '@gear' }, async ({ page }) => {
  try {
    burrDb((_, shared) => shared.prepare(`UPDATE gear_details SET fields = ? WHERE kind = 'grinder' AND name = 'ZP6 Special'`)
      .run(JSON.stringify({ brand: 'Timemore', burrSize: 64, burrName: 'Stock 48' })));
    const { dlg, block } = await editGrinder(page);
    await block.getByRole('button', { name: 'Name these burrs' }).click();
    await expect(block.getByLabel('Name', { exact: true })).toHaveValue('Stock 48');
    await expect(block.getByLabel('Name', { exact: true })).not.toBeFocused();
    await block.getByLabel('Name', { exact: true }).fill(MP);
    await block.getByRole('button', { name: 'Name', exact: true }).click();
    await expect(block.getByText('Stock burrs')).toHaveCount(0);
    await saved(dlg);
    await reloadReady(page);
    await expect(dlg.locator('.specs .stat', { hasText: 'Burrs' }).first().locator('.stat-value')).toHaveText(MP);
    await expect(page.locator('.trophy-card[data-key="grinder-zp6-special"]')).toContainText(`Burrs: ${MP}`);
    const card = page.locator('[data-section="gear-burr-sets"] .trophy-card');
    await expect(card).toContainText(MP);
    await expect(card).toContainText('Used on: ZP6 Special');
    await dlg.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(dlg.locator('.burr-sets').getByText('Stock burrs')).toHaveCount(0);
    await expect(dlg.getByLabel('Burr size (mm)')).toHaveValue('64');
    await expect(dlg.getByLabel('Burr size (mm)')).not.toBeEditable();
    await expect(dlg.getByLabel('Burr name')).toHaveValue(MP); // the set's name is its burr name
    await expect(dlg.getByRole('link', { name: `See ${MP}` })).toHaveCount(0);
    await dlg.locator('.burr-sets').getByRole('link', { name: 'Open card' }).click();
    await expect(dlg.getByRole('heading', { name: MP })).toBeVisible();
    await expect(dlg.locator('.specs .stat', { hasText: 'Burr size' }).locator('.stat-value')).toHaveText('64mm');
    await expect(dlg.locator('.specs')).not.toContainText('Burr name');
  } finally { burrClean(); }
});

test('burr sets: naming the stock burrs as a set already on the grinder gives it their days', { tag: '@gear' }, async ({ page }) => {
  try {
    for (const savedFirst of [true, false]) {
      burrClean();
      if (savedFirst) addSet(MP, { burrSize: 54 }, 'ZP6 Special');
      const { dlg, block } = await editGrinder(page);
      if (!savedFirst) {
        await block.getByRole('button', { name: 'Add a burr set…' }).click();
        await expect.soft(block.locator('.picker')).toBeFocused(); // no select to take it, and never the text box
        await block.getByLabel('Name', { exact: true }).fill(MP);
        await block.getByRole('button', { name: 'Add', exact: true }).click();
      }
      await block.getByRole('button', { name: 'Name Stock burrs', exact: true }).click();
      if (!savedFirst) await expect.soft(block.getByLabel('Burr set', { exact: true })).toBeFocused();
      await block.getByLabel('Burr set', { exact: true }).selectOption(MP);
      await block.locator('.picker').getByRole('button', { name: 'Name', exact: true }).click();
      await expect(block.getByText('Stock burrs')).toHaveCount(0);
      await saved(dlg);
      expect(burrRows()).toMatchObject({ sets: [{ grinder: 'ZP6 Special', burrs: MP }], history: [{ from_date: '', burrs: MP }] });
    }
  } finally { burrClean(); }
});

test('burr sets: unreadable Burr size stops the stock burrs being named or removed', { tag: '@gear' }, async ({ page }) => {
  try {
    addSet(MP, { burrSize: 54 }, 'ZP6 Special');
    addDefault(MP);
    addDefault(null, '2026-01-01');
    const { dlg, block } = await editGrinder(page);
    const size = dlg.getByLabel('Burr size (mm)');
    await size.pressSequentially('2e');
    const refused = async () => {
      await expect(block.getByRole('alert')).toHaveText('Burr size must be a number');
      await expect(size).toBeVisible();
      await expect(block.getByText('Stock burrs', { exact: true })).toBeVisible();
    };
    await block.getByRole('button', { name: 'Remove Stock burrs', exact: true }).click();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await refused();
    await size.fill('2'); // the alert goes with the field it is about
    await expect(block.getByRole('alert')).toHaveCount(0);
    await size.fill('');
    await size.pressSequentially('2e');
    await block.getByRole('button', { name: 'Name Stock burrs', exact: true }).click();
    await block.getByLabel('Burr set', { exact: true }).selectOption(MP);
    await block.locator('.picker').getByRole('button', { name: 'Name', exact: true }).click();
    await refused();
  } finally { burrClean(); }
});

test('burr sets: add one, make it the default from a date, Undo takes it all back', { tag: '@gear' }, async ({ page }) => {
  try {
    const before = burrRows();
    const { dlg, block } = await editGrinder(page);
    await block.getByRole('button', { name: 'Add a burr set…' }).click();
    await block.getByLabel('Name', { exact: true }).fill(MP);
    await block.getByRole('button', { name: 'Add', exact: true }).click();
    const fresh = block.getByRole('group', { name: MP });
    await expect(fresh.getByLabel('Burr size (mm)')).toHaveValue('64');
    await expect(fresh.getByLabel('Burr name')).toHaveCount(0);
    await fresh.getByLabel('Burr coating').fill('DLC');
    await block.getByRole('radio', { name: `Default: ${MP}` }).check();
    await expect(block.getByRole('radio', { name: 'All brews' })).toBeChecked(); // a first change
    await block.getByRole('radio', { name: 'From' }).check();
    const date = block.getByLabel('From date');
    const today = (await date.getAttribute('max'))!;
    await expect(date).toHaveValue(today);
    const day = (n: number) => new Date(Date.parse(today) - n * 86_400_000).toISOString().slice(0, 10);
    // Half-filled pieces name the problem and save nothing.
    await date.fill('');
    await dlg.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dlg.getByRole('alert')).toHaveText('Default needs a real date');
    await date.fill(day(-1));
    await dlg.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dlg.getByRole('alert')).toHaveText("Default can't start in the future");
    expect(burrRows()).toEqual(before);
    await date.fill(day(3));
    const bodies: string[] = [];
    page.on('request', (r) => r.method() === 'POST' && r.url().endsWith(u('/api/gear')) && bodies.push(r.postData()!));
    await expect(block.locator('.history')).toContainText(`Stock burrs until ${formatDay(day(4), asDateFormat(undefined))}`);
    // Closing names the burr changes.
    await dlg.getByRole('button', { name: 'Close' }).click();
    const leave = page.getByRole('alertdialog');
    await expect(leave).toContainText(`Burr sets: added ${MP}`);
    await expect(leave).toContainText(`Default burrs: Stock burrs → ${MP}`);
    await leave.getByRole('button', { name: 'Keep editing' }).click();
    await saved(dlg);
    // Only the edited field is sent as typed; the grinder's untouched prefills go apart.
    const [sent] = JSON.parse(bodies[0]).newSets;
    expect(sent.values).toEqual({ burrCoating: 'DLC' });
    expect(String(sent.prefill.burrSize)).toBe('64');
    expect(burrRows()).toEqual({
      sets: [{ grinder: 'ZP6 Special', burrs: MP }], history: [{ from_date: day(3), burrs: MP }],
      cards: [{ name: MP, fields: JSON.stringify({ burrSize: 64, burrCoating: 'DLC' }) }]
    });
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Undone.' })).toBeVisible();
    // The owner's card is the shared default, so it stays; the set itself is gone.
    expect(burrRows()).toEqual({ ...before, cards: [{ name: MP, fields: JSON.stringify({ burrSize: 64, burrCoating: 'DLC' }) }] });
    await expect(page.locator('[data-section="gear-burr-sets"]')).toHaveCount(0);
  } finally { burrClean(); }
});

test('burr sets: removing a set from its own card asks first, and Undo puts it back', { tag: '@gear' }, async ({ page }) => {
  try {
    addSet(MP, { burrSize: 64 }, 'ZP6 Special');
    addDefault(MP);
    const before = burrRows();
    await gotoReady(page, u('/gear?card=burrs-example-mp-64'));
    const dlg = page.locator('dialog.trophy-dialog');
    await dlg.getByRole('button', { name: 'Edit', exact: true }).click();
    await dlg.getByRole('button', { name: 'Remove', exact: true }).click();
    const ask = page.getByRole('alertdialog');
    await expect(ask).toContainText(`${MP} is on ZP6 Special. Those brews will count under the default before it.`);
    await ask.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(dlg).toBeHidden();
    expect(burrRows()).toEqual({ sets: [], history: [], cards: before.cards }); // the shared card stays
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Undone.' })).toBeVisible();
    expect(burrRows()).toEqual(before);
    // And again, to see the grinder back on stock burrs.
    await gotoReady(page, u('/gear?card=burrs-example-mp-64'));
    await dlg.getByRole('button', { name: 'Edit', exact: true }).click();
    await dlg.getByRole('button', { name: 'Remove', exact: true }).click();
    await ask.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(dlg).toBeHidden();
    await gotoReady(page, u(ZP6_CARD));
    await expect(dlg.locator('.specs')).not.toContainText('Burrs');
    await dlg.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(dlg.getByRole('button', { name: 'Name these burrs' })).toBeVisible();
  } finally { burrClean(); }
});

test('burr sets: an untouched grinder form has nothing to lose and saves no burrs', { tag: '@gear' }, async ({ page }) => {
  try {
    const before = burrRows();
    const bodies: string[] = [];
    page.on('request', (r) => r.url().endsWith(u('/api/gear')) && bodies.push(r.postData() ?? ''));
    let { dlg } = await editGrinder(page);
    await dlg.getByRole('button', { name: 'Cancel', exact: true }).click();
    await dlg.getByRole('button', { name: 'Edit', exact: true }).click();
    await dlg.getByRole('button', { name: 'Close' }).click(); // no leave panel: the dialog just closes
    await expect(dlg).toBeHidden();
    ({ dlg } = await editGrinder(page));
    await dlg.getByRole('button', { name: 'Name these burrs' }).click(); // a picker nothing was typed in blocks nothing
    await saved(dlg);
    expect(bodies).toHaveLength(1);
    expect(JSON.parse(bodies[0]).burrs).toBeUndefined();
    expect(burrRows()).toEqual(before);
  } finally { burrClean(); }
});

test('burr sets: a Kind change for a set in use asks first', { tag: '@gear' }, async ({ page }) => {
  // A BQ tool, so its card has a Kind.
  const tool = (sql: string) => burrDb((db) => db.exec(sql));
  try {
    tool(`INSERT INTO beanconqueror_method_tools (uuid, method_id, name) VALUES ('tool-burr-test', 'm1', '${SSP}')`);
    addSet(SSP, { burrSize: 64 }, 'ZP6 Special');
    const before = burrRows();
    await gotoReady(page, u('/gear?card=burrs-sample-unimodal-64'));
    const dlg = page.locator('dialog.trophy-dialog');
    await dlg.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(dlg.getByRole('button', { name: 'Remove', exact: true })).toHaveCount(0); // a BQ tool can't be removed
    await dlg.getByLabel('Kind', { exact: true }).selectOption('accessory');
    await dlg.getByRole('button', { name: 'Save', exact: true }).click();
    const ask = page.getByRole('alertdialog');
    await expect(ask).toContainText(`${SSP} is on ZP6 Special. Those brews will count under the default before it.`);
    expect(burrRows()).toEqual(before);
    await ask.getByRole('button', { name: 'Change kind' }).click();
    await expect.poll(() => burrRows().sets).toEqual([]);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Undone.' })).toBeVisible();
    expect(burrRows()).toEqual(before);
  } finally {
    burrClean();
    tool(`DELETE FROM beanconqueror_method_tools WHERE uuid = 'tool-burr-test'; DELETE FROM tool_kinds WHERE name = '${SSP}'; DELETE FROM gear_details WHERE name = '${SSP}'`);
    burrDb((_, shared) => shared.prepare(`DELETE FROM gear_details WHERE name = ?`).run(SSP));
  }
});

test('burr sets: the Burrs filter follows Grinder, and the Grind note names the pick', { tag: '@stats' }, async ({ page }) => {
  const filters = page.getByRole('dialog', { name: 'Filters' });
  const open = async () => {
    await gotoReady(page, u('/stats?tab=brewing&range=all'));
    await page.getByRole('button', { name: /^Filters/ }).click();
    await expect(filters).toBeVisible();
  };
  try {
    for (const { viewport } of VIEWPORTS.filter((v) => TWO_VIEWPORTS.includes(v.name))) {
      await page.setViewportSize(viewport);
      burrClean();
      await open();
      await expect(filters.getByLabel('Grinder', { exact: true })).toBeVisible();
      await expect(filters.getByLabel('Burrs', { exact: true })).toHaveCount(0);
      addSet(MP, { burrSize: 64 }, 'ZP6 Special');
      addDefault(MP, new Date(Date.now() - 22 * 86_400_000).toISOString().slice(0, 10)); // stock burrs before, the set since
      await open();
      const labels = await filters.locator('select').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
      expect(labels[labels.indexOf('Grinder') + 1]).toBe('Burrs');
      await checkLayout(page);
      await filters.getByLabel('Burrs', { exact: true }).selectOption({ label: MP });
      await filters.getByRole('button', { name: 'Apply' }).click();
      await expect(page).toHaveURL(/[?&]burrs=example-mp-64(&|$)/);
      await expect(page.locator('.filter-chip', { hasText: MP })).toBeVisible();
      await expect(page.locator('[data-section="brewing-grind"] .chart-note')).toHaveText(`ZP6 Special, ${MP}`);
    }
  } finally { burrClean(); }
});

test('burr sets: the Burrs board, and a set card\'s link to its stats', { tag: '@stats' }, async ({ page }) => {
  const board = page.locator('[data-board="burrs"]'), jump = page.getByRole('navigation', { name: 'Jump to a board' });
  const boards = () => gotoReady(page, u('/stats?tab=leaderboards&range=all&rank=brews'));
  try {
    for (const { name, viewport } of VIEWPORTS.filter((v) => [...TWO_VIEWPORTS, 'w768'].includes(v.name))) {
      await page.setViewportSize(viewport);
      burrClean();
      await boards();
      await expect(page.locator('[data-board="grinder"]')).toBeVisible();
      await expect(jump.getByRole('link', { name: 'Grinder', exact: true, includeHidden: true })).not.toHaveCount(0);
      await expect(board).toHaveCount(0);
      await expect(jump.getByRole('link', { name: 'Burrs', exact: true, includeHidden: true })).toHaveCount(0);
      addSet(MP, { burrSize: 64 }, 'ZP6 Special');
      addDefault(MP, new Date(Date.now() - 22 * 86_400_000).toISOString().slice(0, 10)); // stock burrs before, the set since
      await boards();
      await expect(board.locator('h2')).toHaveText('Burrs');
      await expect(board.locator('li.board-row:not(.placeholder)')).toHaveText([/./, /./]);
      await expect(board).toContainText(MP);
      await expect(board).toContainText('ZP6 Special stock burrs');
      await expect(jump.getByRole('link', { name: 'Burrs', exact: true, includeHidden: true })).not.toHaveCount(0);
      await checkLayout(page);
      // The small boards' band is now 11 cards: still 2 or 3 across with full rows (Caffeinated vs. decaf alone below 3-up).
      const band = '.board-band:has([data-board="grinder"])';
      await expect(page.locator(`${band} > .board`)).toHaveCount(11);
      const cols = name === 'w1280' ? 3 : name === 'w768' ? 2 : 1;
      expect(await page.locator(band).evaluate((e) => getComputedStyle(e).gridTemplateColumns.split(' ').length)).toBe(cols);
      if (cols > 1) await expectGridRowsFull(page, band, cols === 2);
      // Three across, Caffeinated vs. decaf is as tall as the cards in its row, and a card opened above it doesn't resize it.
      if (cols === 3) {
        const heights = () => page.locator(`${band} > .board`).evaluateAll((els) => {
          const top = els.at(-1)!.getBoundingClientRect().top;
          return els.map((e) => e.getBoundingClientRect()).filter((r) => Math.abs(r.top - top) <= 1).map((r) => r.height);
        });
        const row = await heights();
        expect(row).toHaveLength(2);
        expect(Math.abs(row[0] - row[1])).toBeLessThanOrEqual(1);
        await page.locator(`${band} > .board`).getByRole('button', { name: /^Show all/ }).first().click();
        await expect(page.locator(`${band} > .board.open`)).toHaveCount(1);
        const after = await heights();
        for (const [i, h] of after.entries()) expect(Math.abs(h - row[i])).toBeLessThanOrEqual(1);
      }
      // A signed-out link preview names the set, not its slug.
      const tags = await previewTags(page, u('/stats?burrs=example-mp-64'));
      expect(tags['og:description']).toContain(MP);
      expect(tags['og:description']).not.toContain('example-mp-64');
      await gotoReady(page, u('/gear?card=burrs-example-mp-64'));
      await page.locator('dialog.trophy-dialog').getByRole('link', { name: 'See stats for this gear' }).click();
      await expect(page).toHaveURL(/\/stats\?burrs=example-mp-64$/);
      await expect(page.locator('.filter-chip', { hasText: MP })).toBeVisible();
    }
  } finally { burrClean(); }
});

test('burr sets: brew now picks the burrs', { tag: '@brew' }, async ({ page }) => {
  const { slugs } = JSON.parse(await readFile('.ui-test/seed.json', 'utf8')) as { slugs: { brew: string } };
  const MILL = 'A4Z (Femobook)'; // the seeded Brew now coffee's usual grinder
  const burrs = page.getByRole('group', { name: 'Burrs' }), grinder = page.getByRole('group', { name: 'Grinder' });
  const grind = page.locator('section.start .rows > li').first();
  const chip = (name: string) => burrs.getByRole('button', { name, exact: true });
  const noMarks = () => burrDb((db) => db.exec(`DELETE FROM brew_now_marks`));
  const pickLong = async () => {
    await burrs.getByRole('button', { name: 'Other', exact: true }).click();
    const menu = page.getByRole('menu', { name: 'Other burrs', exact: true });
    await expect(menu).toBeInViewport({ ratio: 1 });
    expect(await menu.evaluate((e) => e.scrollWidth - e.clientWidth), 'the long name wraps in the menu').toBeLessThanOrEqual(0);
    await menu.getByRole('menuitem', { name: LONG_SET }).click();
  };
  try {
    for (const { viewport } of VIEWPORTS.filter((v) => TWO_VIEWPORTS.includes(v.name))) {
      await page.setViewportSize(viewport);
      burrClean();
      noMarks();
      addSet(LONG_SET, {}, MILL);
      addSet(MP, {}, MILL);
      const url = u(`/coffees/${slugs.brew}/brew`);
      await gotoReady(page, url);
      await expect(grinder.getByRole('button', { name: MILL, exact: true })).toHaveAttribute('aria-pressed', 'true');
      await expect(chip('Stock burrs')).toHaveAttribute('aria-pressed', 'true');
      // Directly after Grinder, and in line with it.
      const inLine = async () => {
        const rows = await page.locator('.pk2-row').evaluateAll((els) => els.slice(0, 2).map((e) => [
          e.querySelector('.pk2-label')!.textContent!.trim(), e.querySelector('.pk2-label')!.getBoundingClientRect().left, e.querySelector('.pk2-chip')!.getBoundingClientRect().left] as const));
        expect(rows.map((r) => r[0])).toEqual(['Grinder', 'Burrs']);
        expect(rows[1].slice(1)).toEqual(rows[0].slice(1));
      };
      await inLine();
      const start = await grind.innerText();

      await pickLong();
      await expect(page).toHaveURL(/[?&]burrs=Example\+Multipurpose/);
      await expect(grind).toContainText('No data on these burrs yet');
      await expect(grind.locator('.others')).toHaveText('On your other burrs and grinders');
      await expect(grind.locator('.others + .ref li', { hasText: `${MILL} stock burrs` })).toHaveCount(1);
      await expect(grind.locator('.ref')).toHaveCount(1); // one list: each setting once
      const names = (await grind.locator('.ref li').allInnerTexts()).map((t) => t.split(':')[0]);
      expect(new Set(names).size).toBe(names.length);
      await inLine();
      await checkLayout(page);
      if (viewport.width < 500) { // cut on a phone, whole in the tip
        const drop = burrs.locator('.pk2-drop'), tip = page.locator('.cell-tip', { hasText: LONG_SET });
        await drop.hover();
        await expect(tip).toBeVisible();
        await page.mouse.move(1, 1);
        await expect(tip).toHaveCount(0);
        await drop.tap(); // opens the menu, and pins no tip over it
        const menu = page.getByRole('menu', { name: 'Other burrs', exact: true });
        await expect(menu).toBeVisible();
        await page.mouse.move(1, 1);
        await expect(tip).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(menu).toHaveCount(0);
        await chip('Stock burrs').focus(); // keyboard focus on the cut button shows the name too
        await page.keyboard.press('Tab');
        await expect(drop).toBeFocused();
        await expect(tip).toBeVisible();
        await page.keyboard.press('Escape');
      }

      await chip('Stock burrs').click();
      await expect(page).toHaveURL(url);
      await expect(grind).toHaveText(start, { useInnerText: true });

      await chip(MP).click();
      await expect(page).toHaveURL(/[?&]burrs=Example\+MP\+64/);
      await reloadReady(page);
      await expect(chip(MP)).toHaveAttribute('aria-pressed', 'true');
      await page.locator('.bn > p a').click();
      await page.waitForURL(u(`/coffees/${slugs.brew}`));
      await page.goBack();
      await expect(chip(MP)).toHaveAttribute('aria-pressed', 'true');
      await expect(page).toHaveURL(/[?&]burrs=Example\+MP\+64/);

      // Past tries say why a grind isn't compared.
      burrDb((db) => {
        const brew = db.prepare(`SELECT b.id, c.id AS coffee, g.name AS grinder FROM beanconqueror_brews b JOIN beanconqueror_beans n ON n.id = b.bean_id
          JOIN coffees c ON c.id = n.coffee_id JOIN beanconqueror_grinders g ON g.id = b.mill_id WHERE c.slug = ? AND b.grind_setting <> '' LIMIT 2`).all(slugs.brew);
        for (const [i, mark] of [[brew[0].grinder!, MP], ['Elsewhere', null]].entries())
          db.prepare(`INSERT INTO brew_now_marks (coffee_id, marked_at, marked_local, grinder, burrs, suggestion, brew_id, status) VALUES (?, 'x', ?, ?, ?, '{"grind":"5"}', ?, 'linked')`)
            .run(brew[i].coffee!, `2026-01-0${i + 1}T08:00`, mark[0], mark[1], brew[i].id!);
      });
      await reloadReady(page);
      for (const why of ['Grind: on other burrs', 'Grind: on another grinder']) await expect(page.locator('.marks li', { hasText: why })).toHaveCount(1);
      await expect(page.locator('.marks')).not.toContainText('Followed the suggestion');
      await checkLayout(page);

      await grinder.locator('button[aria-pressed="false"]:not(.pk2-drop)').first().click();
      await expect(page).toHaveURL(/[?&]grinder=/);
      await expect(page).not.toHaveURL(/burrs=/);
      await expect(burrs).toHaveCount(0);
    }
  } finally { noMarks(); burrClean(); }
});

// Layout with saved sets: here, not in layout.spec.ts, because it needs rows in the DB that other states must not see.
test('burr sets: stats grind figures name the set', { tag: '@stats' }, async ({ page }) => {
  const on = `ZP6 Special, ${LONG_SET}`;
  const MID = 'Example Cast Steel 64 SSP'; // "ZP6 Special, " + this is 38 characters, a realistic long label
  try {
    addSet(LONG_SET, {}, 'ZP6 Special');
    addSet(MID, { burrSize: 64 }, 'ZP6 Special');
    addDefault(LONG_SET);
    const recent = new Date(Date.now() - 22 * 86_400_000).toISOString().slice(0, 10); // the seeded brews of the last three weeks
    addDefault(MID, recent);
    const tip = page.locator('.cell-tip:popover-open');
    const cutBy = (e: Element) => e.scrollHeight - e.clientHeight > 1 || e.scrollWidth - e.clientWidth > 1;
    // A cut caption's tip has one line each: grinder, then burr set.
    const tipOf = async (part: Locator, lines: string[], name: string) => {
      expect(await part.evaluate(cutBy)).toBe(true);
      await part.hover();
      await expect(tip.locator('li')).toHaveText(lines);
      if (process.env.UI_SHOTS === 'all') for (const theme of ['dark', 'light']) { // ends light, the run's theme
        await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
        await page.waitForTimeout(400); // the cards' color transition
        await page.screenshot({ path: `.ui-test/screenshots/burr-tip-${name}-${theme}-${page.viewportSize()!.width}.png` });
      }
      await page.mouse.move(1, 1);
      await expect(tip).toBeHidden();
    };
    const shot = async (name: string, el: Locator) => {
      if (process.env.UI_SHOTS !== 'all') return;
      await el.screenshot({ path: `.ui-test/screenshots/burr-stats-${name}-${page.viewportSize()!.width}.png` });
    };
    for (const { viewport } of VIEWPORTS.filter((v) => TWO_VIEWPORTS.includes(v.name))) {
      await page.setViewportSize(viewport);
      await gotoReady(page, u('/stats?tab=brewing&range=all&grinder=zp6-special'));
      const grind = page.locator('.lab-chart', { has: page.locator('.chart-note', { hasText: on }) });
      await expect(grind).toHaveCount(2); // Grind and Grind drift
      await checkLayout(page);
      await shot('grind', grind.first());
      await shot('drift', grind.last());
      await gotoReady(page, u('/stats?tab=sweetspots&range=all&grinder=zp6-special'));
      const card = page.locator('#spot-grind');
      await expect(card.locator('.hl-caption')).toContainText(on);
      await expect(card.locator('[data-plot] .bar').first()).toBeAttached();
      await checkLayout(page);
      await shot('spot', page.locator('.spot-grid'));
      // The group on the line under a clamped name starts its line: no dot before it.
      await expect(card.locator('.cap-item').last()).toHaveAttribute('data-start', '');
      if (viewport.width === 480) await tipOf(card.locator('.cap-part', { hasText: LONG_SET }), ['Grind', 'ZP6 Special', LONG_SET, 'Filter'], 'spot');
      await gotoReady(page, u('/stats?tab=records&range=all'));
      for (const [end, set] of [['Fine', LONG_SET], ['Coarse', LONG_SET], ['Fine', MID], ['Coarse', MID]]) {
        const tile = page.locator('.hl-card', { has: page.locator('.hl-caption', { hasText: `${end === 'Fine' ? 'Finest' : 'Coarsest'} grind` }) }).filter({ hasText: `ZP6 Special, ${set}` });
        await expect(tile).toHaveCount(1);
      }
      if (viewport.width === 480) {
        const mid = `ZP6 Special, ${MID}`;
        expect(mid).toHaveLength(38);
        const parts = page.locator('.cap-part', { hasText: mid });
        await expect(parts).toHaveCount(2); // Finest and Coarsest
        for (const part of await parts.all()) {
          expect(await part.evaluate(cutBy)).toBe(false);
        }
        await tipOf(page.locator('.cap-part', { hasText: LONG_SET }).first(), ['Finest grind', 'ZP6 Special', LONG_SET], 'records');
      }
      await checkLayout(page);
      await shot('records', page.locator('.hl-card', { hasText: on }).first().locator('..'));
    }
    // The 38-character set as the most used one: it is what Sweet spots shows, whole.
    burrDb((db) => db.exec('DELETE FROM grinder_burr_defaults'));
    addDefault(MID);
    addDefault(LONG_SET, recent);
    for (const { viewport } of VIEWPORTS.filter((v) => TWO_VIEWPORTS.includes(v.name))) {
      await page.setViewportSize(viewport);
      await gotoReady(page, u('/stats?tab=sweetspots&range=all&grinder=zp6-special'));
      const part = page.locator('#spot-grind .cap-part', { hasText: `ZP6 Special, ${MID}` });
      expect(await part.evaluate(cutBy)).toBe(false);
      await checkLayout(page);
      await shot('spot-mid', page.locator('.spot-grid'));
    }
  } finally { burrClean(); }
});

// El Dorado (8 brews, all ZP6) split across two sets, plus a twin bag that beats it on both: every label the tiles and tip can show.
test('burr sets: the coffee page names the set', { tag: '@coffees' }, async ({ page }) => {
  const SLUG = '2026-the-picky-chemist-el-dorado-double-ferment-gesha', TWIN = 'burr-twin';
  const MID = 'Example Cast Steel 64 SSP';
  const long = `ZP6 Special, ${LONG_SET}`, mid = `ZP6 Special, ${MID}`;
  const mine = `bean_id IN (SELECT b.id FROM beanconqueror_beans b JOIN coffees c ON c.id = b.coffee_id WHERE c.slug = '${SLUG}')`;
  // The third latest brew day: MID from then (3 brews, best 8), LONG_SET before it (5 brews, best 9).
  const from = (read(`SELECT substr(bc_created_at, 1, 10) AS d FROM beanconqueror_brews WHERE ${mine} ORDER BY bc_created_at DESC LIMIT 1 OFFSET 2`)() as { d: string }).d;
  try {
    addSet(LONG_SET, {}, 'ZP6 Special');
    addSet(MID, {}, 'ZP6 Special');
    addDefault(LONG_SET);
    addDefault(MID, from);
    burrDb((db) => {
      const at = '2026-08-01T00:00:00.000Z';
      db.exec(`UPDATE beanconqueror_brews SET grind_setting = '4.5' WHERE ${mine}`);
      db.prepare(`INSERT INTO coffees (roaster, coffee_name, roast_date, slug, status, created_at, updated_at) VALUES ('The Picky Chemist', 'El Dorado Double Ferment Gesha', '2026-08-01', ?, 'archive', ?, ?)`).run(TWIN, at, at);
      db.prepare(`INSERT INTO beanconqueror_beans (id, name, roaster, imported_at, coffee_id) VALUES ('bean-burr-twin', 'El Dorado Double Ferment Gesha', 'The Picky Chemist', ?, (SELECT id FROM coffees WHERE slug = ?))`).run(at, TWIN);
      const brew = db.prepare(`INSERT INTO beanconqueror_brews (bc_created_at, bean_id, preparation_id, mill_id, grind_setting, rating, imported_at) VALUES (?, 'bean-burr-twin', 'm1', 'g1', '4.2', ?, ?)`);
      brew.run('2026-08-10T08:00:00.000Z', 9.8, at); // on LONG_SET
      brew.run(`${from}T08:00:00.000Z`, 9.7, at); // on MID
    });
    const tip = page.locator('.cell-tip:popover-open');
    for (const { viewport } of VIEWPORTS.filter((v) => TWO_VIEWPORTS.includes(v.name))) {
      const shot = async (name: string) => {
        if (process.env.UI_SHOTS === 'all') await page.screenshot({ path: `.ui-test/screenshots/burr-coffee-${name}-${viewport.width}.png` });
      };
      await page.setViewportSize(viewport);
      await gotoReady(page, u(`/coffees/${SLUG}`));
      const grind = page.locator('[data-tile="grind"]'), best = page.locator('[data-tile="best"]');
      await expect(grind.locator('.tile-detail > span').first()).toHaveText(long);
      await expect(best.locator('.tile-detail > span').first()).toHaveText(`4.5 · ${long}`);
      await checkLayout(page);
      await grind.scrollIntoViewIfNeeded();
      await shot('tiles');
      // Cut in the tile: the full name is in its tip.
      const cut = grind.locator('.tile-detail > span').first();
      expect(await cut.evaluate((e) => e.scrollWidth > e.clientWidth + 1)).toBe(true);
      await cut.click();
      await expect(tip.locator('li')).toHaveText(['ZP6 Special', LONG_SET]);
      await shot('line-tip');
      await page.mouse.click(1, 1);
      await expect(tip).toBeHidden();
      await best.locator('.tile-detail > span').first().click();
      await expect(tip.locator('li')).toHaveText(['4.5', 'ZP6 Special', LONG_SET]);
      await page.mouse.click(1, 1);
      await expect(tip).toBeHidden();
      await grind.getByRole('button', { name: /^See details/ }).click();
      await expect(tip.locator('.tip-group')).toHaveText([long, mid, `Higher-rated bag on ${long}`, `Higher-rated bag on ${mid}`]);
      await expect(tip.getByRole('link')).toHaveText([`See coffee (${long})`, `See coffee (${mid})`]);
      await expectTipInView(page, tip);
      await checkLayout(page);
      await shot('grind-tip');
      await page.keyboard.press('Escape');
      await best.getByRole('button', { name: /^See details/ }).click();
      await expect(tip.locator('dt', { hasText: 'Burrs' }).locator('+ dd')).toHaveText(LONG_SET);
      // The long value wraps; it never squeezes the labels out.
      expect(await tip.locator('dt').evaluateAll((es) => es.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent))).toEqual([]);
      await expectTipInView(page, tip);
      await checkLayout(page);
      await shot('best-tip');
    }
  } finally {
    burrClean();
    burrDb((db) => db.exec(`UPDATE beanconqueror_brews SET grind_setting = NULL WHERE ${mine};
      DELETE FROM beanconqueror_brews WHERE bean_id = 'bean-burr-twin'; DELETE FROM beanconqueror_beans WHERE id = 'bean-burr-twin'; DELETE FROM coffees WHERE slug = '${TWIN}'`));
  }
});

test('burr sets: cards and a full grinder form hold their layout', { tag: '@gear' }, async ({ page }) => {
  try {
    burrDb((db) => db.exec(`INSERT INTO beanconqueror_method_tools (uuid, method_id, name) VALUES ('tool-burr-test', 'm1', '${SSP}')`));
    addSet(SSP, { burrType: 'Flat', burrSize: 64 }, 'ZP6 Special');
    addSet(MP, { burrSize: 64 }, 'ZP6 Special');
    addSet(LONG_SET, {}, 'ZP6 Special');
    addSet('Spare Conical 48', { burrType: 'Conical', burrSize: 48, mounting: 'Three screws' });
    addDefault(SSP, '2026-03-01');
    addDefault(MP, '2026-05-01');
    addDefault(LONG_SET, '2026-07-01');
    burrDb((db) => db.exec(`UPDATE beanconqueror_brews SET bc_uuid = 'brew-burr-test' WHERE id = (SELECT min(id) FROM beanconqueror_brews WHERE mill_id = 'g1' AND bc_uuid IS NULL);
      INSERT INTO beanconqueror_brew_tools (brew_uuid, tool_uuid) VALUES ('brew-burr-test', 'tool-burr-test')`));
    for (const { viewport } of VIEWPORTS) {
      await page.setViewportSize(viewport);
      await gotoReady(page, u(ZP6_CARD));
      const dlg = page.locator('dialog.trophy-dialog');
      await expect(dlg.locator('.specs')).toContainText(LONG_SET);
      await checkLayout(page);
      await dlg.getByRole('button', { name: 'Edit', exact: true }).click();
      const block = dlg.locator('.burr-sets');
      await expect(block.locator('.history li')).toHaveCount(3);
      // Wide and tall enough: the photo stays about its stock-burrs height and follows the fields down.
      if (viewport.width > 640 && viewport.height > 500) {
        const photo = dlg.locator('.gear-form .photo .trophy-img'); // its cell is as tall as the rows
        expect((await photo.boundingBox())!.height).toBeLessThanOrEqual(529);
        await block.locator('.history li').last().scrollIntoViewIfNeeded();
        await expect(photo).toBeInViewport({ ratio: 0.9 });
      }
      // The ticked set stays: no Remove, and its name says why.
      const ticked = block.locator('.set-row', { hasText: SSP });
      await expect(ticked.getByRole('button', { name: 'Remove' })).toHaveCount(0);
      await ticked.getByText(SSP).click();
      await expect(page.locator('.cell-tip')).toContainText('Ticked on brews with this grinder in Bean Conqueror');
      await block.locator('.history li').first().getByRole('button', { name: 'Edit' }).click();
      await block.getByRole('radio', { name: `Default: ${MP}` }).check();
      await block.getByRole('radio', { name: 'All brews' }).check();
      await expect(block).toContainText('This replaces the burr history on this grinder.');
      await expect(block).toContainText(`Brews on stock burrs will count under ${MP}.`);
      await checkLayout(page);
      await gotoReady(page, u('/gear?card=burrs-spare-conical-48'));
      await expect(dlg.locator('.usage')).toHaveCount(0);
      await expect(dlg).not.toContainText('NaN');
      await expect(dlg.getByRole('link', { name: 'See stats for this gear' })).toHaveCount(0);
      await checkLayout(page);
      await gotoReady(page, u('/gear'));
      const section = page.locator('[data-section="gear-burr-sets"]');
      await expect(section.locator('.retired-toggle')).toHaveCount(0);
      await expect(section.locator('.trophy-card', { hasText: 'Spare Conical 48' })).toContainText('No brews yet');
      await expect(section).not.toContainText('NaN');
      await section.scrollIntoViewIfNeeded();
      await checkLayout(page);
    }
  } finally {
    burrClean();
    burrDb((db) => db.exec(`DELETE FROM beanconqueror_brew_tools WHERE brew_uuid = 'brew-burr-test'; UPDATE beanconqueror_brews SET bc_uuid = NULL WHERE bc_uuid = 'brew-burr-test';
      DELETE FROM beanconqueror_method_tools WHERE uuid = 'tool-burr-test'`));
  }
});

const openSets = async (page: Page, history = true) => {
  addSet(SSP, { burrSize: 64 }, 'ZP6 Special');
  addSet(MP, { burrSize: 64 }, 'ZP6 Special');
  if (history) addDefault(SSP, '2026-03-01');
  return editGrinder(page);
};
const addByName = async (block: Locator, name: string, verb: 'Add' | 'Name' = 'Add') => {
  if (verb === 'Add') await block.getByRole('button', { name: 'Add a burr set…' }).click();
  await block.getByLabel('Name', { exact: true }).fill(name);
  await block.locator('.picker').getByRole('button', { name: verb, exact: true }).click();
};
const radio = (block: Locator, name: string) => block.getByRole('radio', { name: `Default: ${name}` });
const save = (dlg: Locator) => dlg.getByRole('button', { name: 'Save', exact: true }).click();

test('burr sets: list edits keep a pending default on top', { tag: '@gear' }, async ({ page }) => {
  try {
    const { dlg, block } = await openSets(page);
    const history = block.locator('.history li .period');
    const original = await history.allTextContents();
    await radio(block, MP).check();
    await block.getByRole('radio', { name: 'All brews' }).check();
    await addByName(block, 'Spare Conical 48');
    await expect(block.getByRole('radiogroup', { name: 'Default applies' })).toBeVisible();
    await expect(block).toContainText('This replaces the burr history on this grinder.');
    await radio(block, SSP).check(); // the old default again
    await expect(history).toHaveText(original);
    // An empty From date is still named after another list edit.
    await radio(block, MP).check();
    await block.getByRole('radio', { name: 'From' }).check();
    await block.getByLabel('From date').fill('');
    await addByName(block, 'Extra 64');
    await save(dlg);
    await expect(dlg.getByRole('alert')).toHaveText('Default needs a real date');
  } finally { burrClean(); }
});

test('burr sets: naming stock carries a pending stock default to the new name', { tag: '@gear' }, async ({ page }) => {
  try {
    addSet(MP, { burrSize: 64 }, 'ZP6 Special');
    addDefault(MP, '2026-03-01');
    const { block } = await editGrinder(page);
    await radio(block, 'Stock burrs').check();
    await block.locator('.set-row', { hasText: 'Stock burrs' }).getByRole('button', { name: 'Name' }).click();
    await addByName(block, SSP, 'Name');
    await expect(radio(block, SSP)).toBeChecked();
    await expect(block.getByRole('radiogroup', { name: 'Default applies' })).toBeVisible();
  } finally { burrClean(); }
});

test('burr sets: the history editor is about its own row', { tag: '@gear' }, async ({ page }) => {
  try {
    addSet(SSP, { burrSize: 64 }, 'ZP6 Special');
    addSet(MP, { burrSize: 64 }, 'ZP6 Special');
    addDefault(SSP, '2026-03-01');
    addDefault(MP, '2026-05-01');
    const { dlg, block } = await editGrinder(page);
    const day = (d: string) => formatDay(d, asDateFormat(undefined));
    const rows = block.locator('.history li');
    // Repeated buttons are told apart by name.
    for (const name of [`Remove ${SSP}`, `Remove ${MP}`, `Edit Stock burrs until ${day('2026-02-28')}`, `Edit ${SSP} from ${day('2026-03-01')} until ${day('2026-04-30')}`])
      await expect(block.getByRole('button', { name, exact: true })).toBeVisible();
    await rows.nth(0).getByRole('button', { name: 'Edit' }).click();
    const until = rows.nth(0).getByLabel('Until', { exact: true }); // the row's buttons name their period
    await expect(until).toHaveValue('2026-02-28');
    await expect(until).toHaveAttribute('max', '2026-04-29');
    const [done, remove] = [await rows.nth(0).getByRole('button', { name: 'Done' }).boundingBox(), await rows.nth(0).getByRole('button', { name: 'Remove' }).boundingBox()];
    expect([remove!.x, remove!.width]).toEqual([done!.x, done!.width]);
    await until.fill('');
    await rows.nth(0).getByRole('button', { name: 'Done' }).click();
    await expect(block.getByRole('alert')).toHaveText('Default needs a real date');
    await expect(until).toBeVisible();
    await rows.nth(1).getByRole('button', { name: 'Edit' }).click(); // nor does another row take over
    await expect(until).toBeVisible();
    await until.fill('2026-03-15');
    await expect(rows.nth(0)).toContainText(`Stock burrs until ${day('2026-03-15')}`);
    await expect(rows.nth(1)).toContainText(`${SSP} from ${day('2026-03-16')}`);
    await rows.nth(0).getByRole('button', { name: 'Remove' }).click();
    const ask = page.getByRole('alertdialog');
    await expect(ask).toContainText(`Brews on stock burrs will count under ${SSP}.`);
    await ask.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(rows).toHaveCount(1);
    await expect(rows.nth(0)).toContainText(`${SSP} until ${day('2026-04-30')}`);
    await rows.nth(0).getByRole('button', { name: 'Edit' }).click();
    await rows.nth(0).getByRole('button', { name: 'Remove' }).click(); // a named period goes without asking
    await expect(rows).toHaveCount(0);
    await expect(dlg.getByRole('alertdialog')).toHaveCount(0);
  } finally { burrClean(); }
});

test('burr sets: a new default cannot start before the latest one', { tag: '@gear' }, async ({ page }) => {
  try {
    const { dlg, block } = await openSets(page);
    await radio(block, MP).check();
    await block.getByRole('radio', { name: 'From' }).check();
    const date = block.getByLabel('From date');
    await expect(date).toHaveAttribute('min', '2026-03-01');
    await date.fill('2026-02-01');
    await save(dlg);
    await expect(dlg.getByRole('alert')).toHaveText('Default dates must stay in order');
    await date.fill('2026-03-01'); // the same day replaces it
    await expect(block.locator('.history li')).toContainText(['Stock burrs until']);
  } finally { burrClean(); }
});

test('burr sets: a typed name finds the existing set, and focus stays in the form', { tag: '@gear' }, async ({ page }) => {
  try {
    addSet(MP, { burrSize: 64 });
    const { block } = await editGrinder(page);
    await block.getByRole('button', { name: 'Add a burr set…' }).click();
    await block.getByRole('button', { name: 'Cancel' }).click();
    await expect(block.getByRole('button', { name: 'Add a burr set…' })).toBeFocused();
    await block.getByRole('button', { name: 'Name these burrs' }).click();
    await block.getByRole('button', { name: 'Cancel' }).click();
    await expect(block.getByRole('button', { name: 'Name these burrs' })).toBeFocused();
    await block.getByRole('button', { name: 'Add a burr set…' }).click();
    await expect(block.getByLabel('Name', { exact: true })).toHaveAttribute('maxlength', '200');
    await block.getByLabel('Name', { exact: true }).fill(`  ${MP.toLowerCase()} `);
    await block.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(radio(block, MP)).toBeFocused();
    await expect(block.getByRole('group', { name: MP })).toHaveCount(0); // its own details, not new ones
    await addByName(block, MP.toUpperCase());
    await expect(block.getByRole('alert')).toHaveText(`"${MP}" is already on this grinder`);
    await expect(block.getByLabel('Name', { exact: true })).toBeVisible();
  } finally { burrClean(); }
});

test('burr sets: letters typed as a burr size keep a set from becoming the default', { tag: '@gear' }, async ({ page }) => {
  try {
    const before = burrRows();
    const { dlg, block } = await editGrinder(page);
    const size = dlg.locator('#gear-burrSize'); // the added set has its own Burr size field
    await size.fill('');
    await size.pressSequentially('e');
    await addByName(block, MP);
    await radio(block, MP).click(); // refused: it would hide the field with the letters
    await expect(block.getByRole('alert')).toHaveText('Burr size must be a number');
    await expect(radio(block, MP)).not.toBeChecked();
    await expect(radio(block, 'Stock burrs')).toBeChecked();
    await expect(size).toBeVisible();
    await save(dlg);
    await expect(dlg.getByRole('alert').last()).toHaveText('Burr size must be a number');
    expect(burrRows()).toEqual(before);
  } finally { burrClean(); }
});

test('burr sets: Fill from URL leaves the grinder burr fields alone while a set is the default', { tag: '@gear' }, async ({ page }) => {
  try {
    await page.route('**/api/gear/fill-from-url', (route) => route.fulfill({ json: { values: { brand: 'Filled Brand', burrSize: 98 }, imageUrl: null, notes: ['Filled 2 fields'] } }));
    const { dlg, block } = await openSets(page);
    await dlg.getByLabel('Official website', { exact: true }).fill('https://example.com/zp6');
    await dlg.getByRole('button', { name: 'Fill from URL' }).click();
    await expect(dlg.getByLabel('Brand', { exact: true })).toHaveValue('Filled Brand');
    await expect(dlg.locator('form.gear-form')).toContainText('Filled 1 field');
    await expect(dlg.locator('form.gear-form')).not.toContainText('Filled 2 fields');
    await radio(block, 'Stock burrs').check();
    await expect(dlg.getByLabel('Burr size (mm)')).toHaveValue('64');
  } finally { burrClean(); }
});

test('burr sets: Remove on a card with unsaved edits names them first', { tag: '@gear' }, async ({ page }) => {
  try {
    addSet(MP, { burrSize: 64 }, 'ZP6 Special');
    const before = burrRows();
    await gotoReady(page, u('/gear?card=burrs-example-mp-64'));
    const dlg = page.locator('dialog.trophy-dialog');
    await dlg.getByRole('button', { name: 'Edit', exact: true }).click();
    await dlg.getByLabel('Brand', { exact: true }).fill('Typed Brand');
    await dlg.getByRole('button', { name: 'Remove', exact: true }).click();
    const panel = page.getByRole('alertdialog');
    await expect(panel).toContainText('Unsaved changes');
    await expect(panel).toContainText('Typed Brand');
    await panel.getByRole('button', { name: 'Discard changes' }).click();
    await expect(panel).toContainText(`${MP} is on ZP6 Special.`);
    await panel.getByRole('button', { name: 'Keep editing' }).click();
    await expect(dlg.getByLabel('Brand', { exact: true })).toHaveValue('Typed Brand');
    expect(burrRows()).toEqual(before);
  } finally { burrClean(); }
});

test('burr sets: Undo of a Kind change brings back every field of the old kind', { tag: '@gear' }, async ({ page }) => {
  const NAME = 'Example Paper 01';
  const fields = { brand: 'Example', material: 'Paper', shape: 'Cone' }, image = 'http://127.0.0.1:9/paper.jpg';
  const row = () => { let out: unknown; burrDb((_, shared) => { out = shared.prepare(`SELECT kind, fields, image_url FROM gear_details WHERE name = ? AND kind = 'filter'`).all(NAME).map((r) => ({ ...r, fields: JSON.parse(String(r.fields)) })); }); return out; };
  try {
    await page.route(image, (route) => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>' }));
    burrDb((db, shared) => {
      db.exec(`INSERT INTO beanconqueror_method_tools (uuid, method_id, name) VALUES ('tool-burr-test', 'm1', '${NAME}'); INSERT INTO tool_kinds (name, kind, updated_at) VALUES ('${NAME}', 'filter', 'x')`);
      // A card needs a brew: tick it on one.
      db.exec(`UPDATE beanconqueror_brews SET bc_uuid = 'brew-burr-test' WHERE id = (SELECT min(id) FROM beanconqueror_brews WHERE mill_id = 'g1' AND bc_uuid IS NULL);
        INSERT INTO beanconqueror_brew_tools (brew_uuid, tool_uuid) VALUES ('brew-burr-test', 'tool-burr-test')`);
      shared.prepare(`INSERT INTO gear_details (kind, name, fields, image_url, created_at, updated_at) VALUES ('filter', ?, ?, ?, 'x', 'x')`).run(NAME, JSON.stringify(fields), image);
    });
    const before = row();
    await gotoReady(page, u('/gear?card=filter-example-paper-01'));
    const dlg = page.locator('dialog.trophy-dialog');
    await dlg.getByRole('button', { name: 'Edit', exact: true }).click();
    await dlg.getByLabel('Kind', { exact: true }).selectOption('burrs');
    await saved(dlg);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Undone.' })).toBeVisible();
    expect(row()).toEqual(before);
  } finally {
    burrClean();
    burrDb((db, shared) => {
      db.exec(`DELETE FROM beanconqueror_brew_tools WHERE brew_uuid = 'brew-burr-test'; UPDATE beanconqueror_brews SET bc_uuid = NULL WHERE bc_uuid = 'brew-burr-test';
        DELETE FROM beanconqueror_method_tools WHERE uuid = 'tool-burr-test'; DELETE FROM tool_kinds WHERE name = '${NAME}'`);
      shared.prepare(`DELETE FROM gear_details WHERE name = ?`).run(NAME);
    });
  }
});

test('a kept half step stays in the picker, and saving another field keeps its number (#349)', { tag: '@coffees' }, async ({ page }) => {
  const write = (sql: string, ...args: (string | number | null)[]) => {
    const db = new DatabaseSync(uiDbPath('main'), { timeout: 5000 });
    try { db.prepare(sql).run(...args); } finally { db.close(); }
  };
  const before = read(`SELECT roast_level, roast_degrees, cost FROM coffees WHERE coffee_name = ?`, NAME)() as
    { roast_level: string; roast_degrees: number; cost: number };
  write(`INSERT INTO app_meta (key, value) VALUES ('roast_half_steps', 'keep')`);
  write(`UPDATE coffees SET roast_level = 'Nordic Light', roast_degrees = 1.5 WHERE coffee_name = ?`, NAME);
  try {
    for (const v of VIEWPORTS.filter((x) => TWO_VIEWPORTS.includes(x.name))) {
      await page.setViewportSize(v.viewport);
      await gotoReady(page, u('/coffees?status=all&view=cards'));
      await page.locator('.card').filter({ hasText: NAME }).getByRole('button', { name: 'Edit', exact: true }).click();
      const select = page.locator('.modal #roast_level');
      await expect(select).toHaveValue('Nordic Light');
      // Whole steps, plus this coffee's own half step in its place.
      await expect(select.locator('option')).toHaveText(['—', 'Green', 'Ultralight', 'Nordic Light', 'Nordic', 'Light/Medium', 'Medium', 'Dark']);
      await checkLayout(page);
      await page.locator('.modal #cost').fill(v.name === 'w1280' ? '31' : '30');
      // Renamed while the form is open: the name it opened with is no new pick.
      write(`UPDATE roast_levels SET roast_level = 'Passing' WHERE degrees_of_roast = 1.5`);
      await page.locator('.modal').getByRole('button', { name: 'Save', exact: true }).click();
      await expect.poll(read(`SELECT roast_degrees, cost FROM coffees WHERE coffee_name = ?`, NAME))
        .toEqual({ roast_degrees: 1.5, cost: v.name === 'w1280' ? 31 : 30 });
      write(`UPDATE roast_levels SET roast_level = 'Nordic Light' WHERE degrees_of_roast = 1.5`);
    }
  } finally {
    write(`UPDATE roast_levels SET roast_level = 'Nordic Light' WHERE degrees_of_roast = 1.5`);
    write(`DELETE FROM app_meta WHERE key = 'roast_half_steps'`);
    write(`UPDATE coffees SET roast_level = ?, roast_degrees = ?, cost = ? WHERE coffee_name = ?`,
      before.roast_level, before.roast_degrees, before.cost, NAME);
  }
});

test('a clone of a coffee that shows rounded keeps its exact number (#349)', { tag: '@coffees' }, async ({ page }) => {
  const run = (sql: string, ...args: (string | number | null)[]) => {
    const db = new DatabaseSync(uiDbPath('main'), { timeout: 5000 });
    try { db.prepare(sql).run(...args); } finally { db.close(); }
  };
  const before = read(`SELECT roast_level, roast_degrees FROM coffees WHERE coffee_name = ?`, NAME)() as
    { roast_level: string; roast_degrees: number };
  const last = (read(`SELECT MAX(id) AS id FROM coffees`)() as { id: number }).id;
  run(`INSERT INTO app_meta (key, value) VALUES ('roast_half_steps', 'up')`);
  run(`UPDATE coffees SET roast_level = 'Nordic', roast_degrees = 1.5 WHERE coffee_name = ?`, NAME);
  try {
    await gotoReady(page, u('/coffees?status=all&view=cards'));
    await page.locator('.card').filter({ hasText: NAME }).getByRole('button', { name: 'Clone', exact: true }).click();
    await page.locator('.modal').getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(read(`SELECT roast_degrees FROM coffees WHERE id > ? AND coffee_name = ?`, String(last), NAME))
      .toEqual({ roast_degrees: 1.5 });
  } finally {
    run(`DELETE FROM coffees WHERE id > ?`, last);
    run(`DELETE FROM app_meta WHERE key = 'roast_half_steps'`);
    run(`UPDATE coffees SET roast_level = ?, roast_degrees = ? WHERE coffee_name = ?`, before.roast_level, before.roast_degrees, NAME);
  }
});

test('an open row form posts the level its untouched select shows, across a data reload (#349)', { tag: '@coffees' }, async ({ page }) => {
  const run = (sql: string, ...args: (string | number | null)[]) => {
    const db = new DatabaseSync(uiDbPath('main'), { timeout: 5000 });
    try { db.prepare(sql).run(...args); } finally { db.close(); }
  };
  const before = read(`SELECT roast_level, roast_degrees, cost FROM coffees WHERE coffee_name = ?`, NAME)() as
    { roast_level: string; roast_degrees: number; cost: number };
  let cost = 40;
  try {
    for (const v of VIEWPORTS.filter((x) => TWO_VIEWPORTS.includes(x.name))) {
      await page.setViewportSize(v.viewport);
      for (const c of [
        { reload: true, pick: null, degrees: 2.5 },
        { reload: false, pick: null, degrees: 2.5 },
        { reload: true, pick: 'Medium', degrees: 4 }
      ]) {
        run(`DELETE FROM app_meta WHERE key = 'roast_half_steps'`);
        run(`UPDATE coffees SET roast_level = 'Light', roast_degrees = 2.5 WHERE coffee_name = ?`, NAME);
        await gotoReady(page, u('/coffees?status=all&view=cards'));
        await page.getByRole('button', { name: 'Edit', exact: true }).first().click(); // the toolbar's
        await page.locator('.card').filter({ hasText: NAME }).getByRole('button', { name: 'Edit', exact: true }).click();
        const form = page.locator('.card form').filter({ has: page.locator('#roast_level') });
        const select = form.locator('#roast_level');
        await expect(select).toHaveValue('Light');
        if (c.pick) await select.selectOption(c.pick);
        // Another tab switches to Round up: 2.5 now shows as the next whole step.
        run(`INSERT INTO app_meta (key, value) VALUES ('roast_half_steps', 'up')`);
        if (c.reload) {
          await page.getByRole('button', { name: 'Refresh', exact: true }).click();
          await expect(page.locator('.refresh-toast')).toHaveText('Updated');
          await expect(select).toHaveValue(c.pick ?? 'Light/Medium');
        }
        await form.locator('#cost').fill(String(++cost));
        await page.getByRole('button', { name: 'Save changes' }).click();
        await expect.poll(read(`SELECT roast_degrees, cost FROM coffees WHERE coffee_name = ?`, NAME))
          .toEqual({ roast_degrees: c.degrees, cost });
      }
    }
  } finally {
    run(`DELETE FROM app_meta WHERE key = 'roast_half_steps'`);
    run(`UPDATE coffees SET roast_level = ?, roast_degrees = ?, cost = ? WHERE coffee_name = ?`,
      before.roast_level, before.roast_degrees, before.cost, NAME);
  }
});

test('a level renamed after it was picked or staged keeps showing, never blank (#349)', { tag: '@coffees' }, async ({ page }) => {
  const run = (sql: string, ...args: (string | number | null)[]) => {
    const db = new DatabaseSync(uiDbPath('main'), { timeout: 5000 });
    try { db.prepare(sql).run(...args); } finally { db.close(); }
  };
  const rename = (name: string) => run(`UPDATE roast_levels SET roast_level = ? WHERE degrees_of_roast = 4`, name);
  const refresh = async () => {
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(page.locator('.refresh-toast')).toHaveText('Updated');
  };
  const before = read(`SELECT roast_level, roast_degrees FROM coffees WHERE coffee_name = ?`, NAME)() as
    { roast_level: string; roast_degrees: number };
  const card = page.locator('.card').filter({ hasText: NAME });
  const select = page.locator('.card form #roast_level');
  const open = async () => {
    await gotoReady(page, u('/coffees?status=all&view=cards'));
    await page.getByRole('button', { name: 'Edit', exact: true }).first().click(); // the toolbar's
    await card.getByRole('button', { name: 'Edit', exact: true }).click();
  };
  try {
    for (const v of VIEWPORTS.filter((x) => TWO_VIEWPORTS.includes(x.name))) {
      await page.setViewportSize(v.viewport);
      // Staged, reopened, then renamed in another tab.
      run(`UPDATE coffees SET roast_level = 'Light', roast_degrees = 2.5 WHERE coffee_name = ?`, NAME);
      await open();
      await select.selectOption('Medium');
      await page.locator('.card form').getByRole('button', { name: 'Update', exact: true }).click();
      await card.getByRole('button', { name: 'Edit', exact: true }).click();
      await expect(select).toHaveValue('Medium');
      rename('City');
      await refresh();
      await expect(select).toHaveValue('Medium');
      rename('Medium');

      // No level, one picked and put back: a level set in another tab shows after a reload.
      run(`UPDATE coffees SET roast_level = NULL, roast_degrees = NULL WHERE coffee_name = ?`, NAME);
      await open();
      await select.selectOption('Medium');
      await select.selectOption('');
      run(`UPDATE coffees SET roast_level = 'Light', roast_degrees = 2.5 WHERE coffee_name = ?`, NAME);
      await refresh();
      await expect(select).toHaveValue('Light');
    }
  } finally {
    rename('Medium');
    run(`UPDATE coffees SET roast_level = ?, roast_degrees = ? WHERE coffee_name = ?`, before.roast_level, before.roast_degrees, NAME);
  }
});
