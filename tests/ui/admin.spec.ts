import { test, expect } from '@playwright/test';
import { gotoReady, reloadReady } from './ready';
import { checkLayout } from './checkLayout';
import { ALL_VIEWPORTS, PART } from './viewports';
import { fixtureZip } from '../../src/lib/server/fixtures/beanconqueror/fixture';
import { uiDbPath, uiSharedDbPath } from './totp';
import { mkdirSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';

// The /admin page (#156), signed in as the seeded owner (storageState from the setup project): each tab lays out cleanly
// at every viewport the project runs, and the tab buttons write ?tab=.
// Tables fit their box (no inner sideways scroll either) and a setting row's label keeps a readable width.
const expectFits = (page: import('@playwright/test').Page) =>
  page.evaluate(() => {
    return [...document.querySelectorAll<HTMLElement>('.table-scroll')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) =>
      `${e.scrollWidth}>${e.clientWidth} ` + JSON.stringify([...e.querySelectorAll('tr:last-child > *')].map((c) => [c.textContent, Math.round(c.getBoundingClientRect().width), getComputedStyle(c).display])));
  }).then((bad) => expect(bad, 'tables fit without scrolling').toEqual([]));

test('admin-page', { tag: ['@admin', '@two'] }, async ({ page }) => {
  test.skip(PART > 1, 'one CI part runs it');
  await gotoReady(page, '/admin');
  await expect(page.getByRole('heading', { level: 1, name: 'Admin' })).toBeVisible();
  await expect(page.locator('table.data-table tbody tr').filter({ hasText: 'tester' })).toContainText('Owner');
  await expect(page.locator('table.data-table').first()).toContainText('MB of 250 MB');
  await checkLayout(page);
  await expectFits(page);
  // Fill the Site tables (an invite, a held name, a trusted site) so the phone fit is checked with rows in them.
  const n = test.info().project.name.replace(/\W/g, '');
  const db = new DatabaseSync(uiSharedDbPath('main'), { timeout: 5000 });
  const held = `heldname${n}`;
  const host = `${n.toLowerCase()}-trusted-example.com`;
  db.prepare(`INSERT OR REPLACE INTO held_usernames (name, account_id, held_at) VALUES (?, (SELECT id FROM accounts WHERE username = 'tester'), ?)`).run(held, Date.now());
  try {
    await gotoReady(page, '/admin?tab=site');
    await page.getByRole('button', { name: 'Make an invite link' }).click();
    await expect(page.getByText('Invite link (shown once)')).toBeVisible();
    // Trusted sites are staged: Add and Remove only change the table once Save all is pressed.
    const island = page.getByRole('group', { name: 'Unsaved changes' });
    await page.getByLabel('Add a site').fill(host);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByText('Will be added when you save')).toBeVisible();
    await expect(island).toContainText('1 unsaved change');
    await island.getByRole('button', { name: 'Save all' }).click();
    await expect(island).toHaveCount(0);
    await expect(page.getByRole('cell', { name: host })).toBeVisible();
    await expect(page.getByRole('cell', { name: held })).toBeVisible();
    await expectFits(page);
    const hostRow = page.getByRole('row', { name: new RegExp(host) });
    await hostRow.getByRole('button', { name: 'Remove' }).click();
    await expect(hostRow).toContainText('Will be removed when you save');
    await expect(page.getByRole('cell', { name: host })).toBeVisible(); // still there until saved
    await island.getByRole('button', { name: 'Save all' }).click();
    await expect(page.getByRole('cell', { name: host })).toHaveCount(0);
  } finally {
    db.prepare(`DELETE FROM held_usernames WHERE name = ?`).run(held);
    db.close();
  }
  await expect(page.getByRole('heading', { name: 'Trusted sites' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Make an invite link' })).toBeVisible();
  await checkLayout(page);
  // Sign-up mode is staged: Discord server shows the server id and its steps, and one save bar appears.
  await page.getByLabel('Sign-up mode').selectOption('discord_server');
  await expect(page.getByLabel('Discord server id')).toBeVisible();
  await expect(page.getByText('Copy Server ID')).toBeVisible();
  const bar = page.getByRole('group', { name: 'Unsaved changes' });
  await expect(bar).toBeVisible();
  await checkLayout(page);
  await bar.getByRole('button', { name: 'Revert' }).click();
  await expect(bar).toHaveCount(0);
  await expect(page.getByLabel('Discord server id')).toHaveCount(0);
  await gotoReady(page, '/admin?tab=log');
  await expect(page.getByRole('heading', { name: 'Log' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Export' })).toBeVisible();
  await checkLayout(page);
  await expectFits(page);
  await page.getByRole('button', { name: 'Site' }).click();
  await expect(page).toHaveURL(/\/admin\?tab=site$/);
});

// One account's page (#156): a live user and a deleted one, owner signed in. Two throwaway accounts, removed afterwards.
test('admin-account-page', { tag: ['@admin', '@two'] }, async ({ page }) => {
  test.skip(PART > 1, 'one CI part runs it');
  // Viewport projects run at once against one shared db, so each gets its own names.
  const n = test.info().project.name.replace(/\W/g, '');
  const [pal, gone] = [`uipal${n}`, `uigone${n}`];
  const db = new DatabaseSync(uiSharedDbPath('main'), { timeout: 5000 });
  db.prepare(`DELETE FROM accounts WHERE username IN (?, ?)`).run(pal, gone);
  const add = db.prepare(`INSERT INTO accounts (username, display_name, role, discord_id, created_at, deleted_at, status) VALUES (?, ?, 'user', ?, ?, ?, ?)`);
  add.run(pal, 'Ui Pal', `4242${n}`, Date.now(), null, 'active');
  add.run(gone, null, null, Date.now(), Date.now() - 86_400_000, 'disabled');
  try {
    await gotoReady(page, `/admin/users/${pal}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Ui Pal' })).toBeVisible();
    for (const h of ['Help', 'Access', 'Sign-in', 'Data', 'Limits']) await expect(page.getByRole('heading', { name: h, exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Download first' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Unlink', exact: true })).toBeEnabled();
    await checkLayout(page);
    // One save bar for the staged edits: it appears on a change, Revert puts the value back, Save changes writes it.
    const saveBar = page.getByRole('group', { name: 'Unsaved changes' });
    await expect(saveBar).toHaveCount(0);
    await page.locator('#size-limit').fill('777');
    await expect(saveBar).toBeVisible();
    await checkLayout(page);
    await saveBar.getByRole('button', { name: 'Revert' }).click();
    await expect(saveBar).toHaveCount(0);
    await expect(page.locator('#size-limit')).toHaveValue('250');
    await page.locator('#size-limit').fill('300');
    await saveBar.getByRole('button', { name: 'Save all' }).click();
    await expect(saveBar).toHaveCount(0);
    await reloadReady(page);
    await expect(page.locator('#size-limit')).toHaveValue('300');
    // Buttons in one card's right-hand column share a width (phones stack them, so only wider screens).
    if (page.viewportSize()!.width > 700) {
      const widths = (names: string[]) => Promise.all(names.map(async (b) => (await page.getByRole('button', { name: b, exact: true }).or(page.getByRole('link', { name: b, exact: true })).boundingBox())!.width));
      for (const names of [['Create link', 'Remove', 'Unlink'], ['Disable', 'Delete', 'Download first']]) {
        const w = await widths(names);
        expect(Math.max(...w) - Math.min(...w), names.join(', ')).toBeLessThan(1);
      }
    }
    // Disable is staged like everything else: the status holds until Save all.
    const lead = page.locator('p.lead');
    await page.getByRole('button', { name: 'Disable', exact: true }).click();
    await expect(lead).toContainText('Active');
    await expect(saveBar).toContainText('1 unsaved change');
    await expect(page.getByRole('button', { name: 'Undo' }).first()).toBeVisible();
    await saveBar.getByRole('button', { name: 'Revert' }).click();
    await expect(page.getByRole('button', { name: 'Disable', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Disable', exact: true }).click();
    await saveBar.getByRole('button', { name: 'Save all' }).click();
    await expect(lead).toContainText('Disabled');
    await expect(page.getByRole('button', { name: 'Enable', exact: true })).toBeVisible();
    // An in-app move to the other account (via the list) shows that account's own values, not an edit left on the first.
    await page.locator('#size-limit').fill('777');
    page.once('dialog', (d) => d.accept());
    await page.getByRole('link', { name: 'Back to admin' }).click();
    await page.getByRole('link', { name: gone }).click();
    await expect(page.getByRole('button', { name: 'Restore' })).toBeVisible();
    await expect(page.getByText('Limits')).toBeVisible();
    await gotoReady(page, `/admin/users/${gone}`);
    await expect(page.getByText('Active', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Restore' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Erase now' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Create link', exact: true })).toHaveCount(0);
    await checkLayout(page);
    const label = (await page.locator('label[for="confirm"]').boundingBox())!;
    expect(label.width, 'Erase now label is not squeezed').toBeGreaterThan(Math.min(120, page.viewportSize()!.width / 4));
    // The owner's own row links, and their page offers only the data and Discord actions (the authenticator is turned off from security settings, with a code).
    await gotoReady(page, '/admin');
    await page.getByRole('link', { name: 'tester', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Unlink', exact: true })).toBeVisible();
    for (const b of ['Remove', 'Disable', 'Delete', 'Create link']) await expect(page.getByRole('button', { name: b, exact: true })).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: 'Role' })).toHaveCount(0);
    await checkLayout(page);
    expect((await page.request.get('/admin/log.csv')).headers()['content-type']).toContain('text/csv');
  } finally {
    db.prepare(`DELETE FROM accounts WHERE username IN (?, ?)`).run(pal, gone);
    db.close();
  }
});

// The Data section's import mode and Undo (#44), on a throwaway account at every viewport.
// The id is explicit and far from the others: a reused id would meet the server's open database of an earlier account.
async function withImportAccount(page: import('@playwright/test').Page, k: number, run: (name: string) => Promise<void>) {
  const info = test.info();
  const id = 1_000_000 * (2 * ALL_VIEWPORTS.findIndex((v) => v.name === info.project.name) + k + 1) + 500 * info.retry;
  const name = `uiimp${k}${info.project.name.replace(/\W/g, '')}`;
  const db = new DatabaseSync(uiSharedDbPath('main'), { timeout: 5000 });
  db.prepare(`DELETE FROM accounts WHERE username = ?`).run(name);
  db.prepare(`INSERT INTO accounts (id, username, role, created_at, status) VALUES (?, ?, 'user', ?, 'active')`).run(id, name, Date.now());
  try {
    await gotoReady(page, `/admin/users/${name}`);
    await run(name);
  } finally {
    db.prepare(`DELETE FROM accounts WHERE username = ?`).run(name);
    db.close();
  }
}
const pickExport = async (page: import('@playwright/test').Page) =>
  page.locator('input[name="file"]').setInputFiles({ name: 'Beanconqueror.zip', mimeType: 'application/zip', buffer: Buffer.from(await fixtureZip()) });

test('admin-import-mode', { tag: ['@admin'] }, async ({ page }) => {
  test.skip(PART > 1, 'one CI part runs it');
  await withImportAccount(page, 0, async (name) => {
    // Nothing imported yet, so there is no kept export for the BQ row to build from.
    const data = page.locator('#data');
    await expect(data).toContainText('No BQ export yet. It appears after the next import.');
    await expect(data.getByRole('button', { name: 'Download BQ export' })).toBeDisabled();
    await checkLayout(page);
    const mode = page.getByRole('combobox', { name: 'Coffees', exact: true });
    await expect(mode).toBeDisabled();
    await expect(mode.locator('option:checked')).toHaveText('Their setting (review)');
    await expect(page.getByRole('heading', { name: 'Imports' })).toHaveCount(0);
    await pickExport(page);
    await expect(mode).toBeEnabled();
    await mode.selectOption({ label: 'Create automatically' });
    const bar = page.getByRole('group', { name: 'Unsaved changes' });
    await expect(bar).toContainText('1 unsaved change');
    await checkLayout(page);
    await bar.getByRole('button', { name: 'Revert' }).click();
    await expect(mode).toBeDisabled();
    await expect(mode).toHaveValue('own');
    // An import keeps the export: the row dates it, counts what differs and offers the zip.
    await pickExport(page);
    await mode.selectOption({ label: 'Create automatically' });
    await bar.getByRole('button', { name: 'Save all' }).click();
    await expect(data).toContainText(/From the export made on .+: \d+ changes?, \d+ new beans?/);
    const db = new DatabaseSync(uiSharedDbPath('main'), { timeout: 5000 });
    const { id } = db.prepare(`SELECT id FROM accounts WHERE username = ?`).get(name) as { id: number };
    db.close();
    const account = new DatabaseSync(`.ui-test/main/users/${id}/account.db`, { timeout: 5000 });
    account.prepare(`UPDATE coffees SET coffee_name = coffee_name || ' renamed'`).run();
    account.close();
    await reloadReady(page);
    await expect(data).toContainText(/: [1-9]\d* changes?, \d+ new beans?/);
    await checkLayout(page);
    const link = data.getByRole('link', { name: 'Download BQ export' });
    const [file] = await Promise.all([page.waitForEvent('download'), link.click()]);
    expect(file.suggestedFilename()).toBe('Beanconqueror.zip');
  });
});

test('admin-import-undo-staged', { tag: ['@admin'] }, async ({ page }) => {
  test.skip(PART > 1, 'one CI part runs it');
  await withImportAccount(page, 1, async () => {
    const bar = page.getByRole('group', { name: 'Unsaved changes' });
    await pickExport(page);
    await bar.getByRole('button', { name: 'Save all' }).click();
    const card = page.locator('#imports');
    await expect(card).toContainText('68 new brews, 10 new beans');
    await checkLayout(page);
    const undo = card.getByRole('button', { name: /^Undo the import/ });
    const size = (await undo.boundingBox())!;
    await undo.click();
    await expect(card).toContainText('Will be undone when you save. Removes 68 brews, 10 beans, the gear and waters it added, and the coffees made from them');
    await expect(bar).toContainText('1 unsaved change');
    const keep = card.getByRole('button', { name: /^Keep the import/ });
    expect((await keep.boundingBox())!.height).toBeCloseTo(size.height, 1);
    expect((await keep.boundingBox())!.width).toBeCloseTo(size.width, 0);
    await checkLayout(page);
    await keep.click();
    await expect(bar).toHaveCount(0);
    await undo.click();
    await bar.getByRole('button', { name: 'Save all' }).click();
    await expect(page.locator('#data [role="status"]')).toContainText('Removed 10 beans and 68 brews.');
    await expect(page.locator('#data [role="status"]')).toContainText('Removed 34 grinders, methods or waters.');
    await expect(card).toHaveCount(0);
    await checkLayout(page);
    // With a newer import kept, undoing an older one can't remove everything, and the text says so.
    for (let n = 1; n <= 2; n++) {
      await pickExport(page);
      await bar.getByRole('button', { name: 'Save all' }).click();
      await expect(undo).toHaveCount(n);
    }
    const newerFirst = card.getByText('Undo newer imports first to remove everything.');
    await undo.nth(1).click();
    await expect(newerFirst).toBeVisible();
    await checkLayout(page);
    await undo.first().click(); // the newer one (the older button now says Keep)
    await expect(newerFirst).toHaveCount(0);
  });
});

// View as (#156): the bar never covers the page title, keeps a 44px Stop and adds no sideways scroll.
// It uses its own session row for the owner (the shared one would put every concurrent test into the viewed account).
test('view-as-bar', { tag: ['@admin', '@two'] }, async ({ page }) => {
  test.skip(PART > 1, 'one CI part runs it');
  const n = test.info().project.name.replace(/\W/g, '');
  const [pal, token] = [`uiview${n}`, `view-as-ui-${n}`];
  const db = new DatabaseSync(uiSharedDbPath('main'), { timeout: 5000 });
  db.prepare(`DELETE FROM accounts WHERE username = ?`).run(pal);
  const palId = Number(db.prepare(`INSERT INTO accounts (username, display_name, role, created_at, status) VALUES (?, 'Ui Viewed', 'user', ?, 'active')`).run(pal, Date.now()).lastInsertRowid);
  const owner = db.prepare(`SELECT id FROM accounts WHERE username = 'tester'`).get() as { id: number };
  const hash = createHash('sha256').update(token).digest('hex');
  db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(hash);
  db.prepare(`INSERT INTO sessions (token_hash, account_id, created_at, expires_at, last_seen_at, method, acting_as) VALUES (?, ?, ?, ?, ?, 'password', ?)`)
    .run(hash, owner.id, Date.now(), Date.now() + 3_600_000, Date.now(), palId);
  // The viewed account gets a copy of the owner's data (VACUUM INTO), so it has last year's recap story.
  const palDir = `.ui-test/main/users/${palId}`;
  mkdirSync(palDir, { recursive: true });
  const src = new DatabaseSync(uiDbPath('main'), { readOnly: true });
  try { src.exec(`VACUUM INTO '${palDir}/account.db'`); } finally { src.close(); }
  const year = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver', year: 'numeric' }).format(new Date()));
  const bar = page.getByRole('region', { name: 'Viewing as someone' });
  // Text on the bar against its own background, 4.5:1 (WCAG AA), in the current theme.
  const contrast = () => bar.evaluate((el) => {
    const px = (css: string) => { const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!; c.fillStyle = css; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data.slice(0, 3)]; };
    const lum = ([r, g, b]: number[]) => { const f = (v: number) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const s = getComputedStyle(el);
    // The bar's own fill is opaque (a mix with the surface), so no page colour shows through it.
    const [a, b] = [lum(px(s.color)), lum(px(s.backgroundColor))];
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });
  try {
    await page.context().addCookies([{ name: 'bt_session', value: token, url: test.info().project.use.baseURL! }]);
    for (const path of [`/users/${pal}/coffees`, `/users/${pal}/setup`, `/users/${pal}/recaps/${year - 1}`, `/users/${pal}/stats`, `/users/${pal}/account/security`]) {
      await gotoReady(page, path);
      await expect(bar, path).toContainText('Ui Viewed');
      const stop = (await bar.getByRole('button', { name: 'Stop' }).boundingBox())!;
      expect(stop.height, `${path}: 44px Stop`).toBeGreaterThanOrEqual(44);
      const box = (await bar.boundingBox())!;
      expect(stop.y - box.y, `${path}: space above Stop`).toBeGreaterThanOrEqual(4);
      expect(box.y + box.height - (stop.y + stop.height), `${path}: space below Stop`).toBeGreaterThanOrEqual(4);
      const h1 = page.locator('h1').first();
      if (await h1.count()) expect((await h1.boundingBox())!.y, `${path}: the bar does not cover the title`).toBeGreaterThanOrEqual(box.y + box.height - 1);
      if (path.includes('/recaps/')) {
        await expect(page.locator('.recap-reel > section').first()).toBeVisible();
        expect((await page.locator('.recap-reel').boundingBox())!.y, 'the story starts below the bar').toBeGreaterThanOrEqual(box.y + box.height - 1);
      }
      const below = async (what: string, sel: string) => expect((await page.locator(sel).first().boundingBox())!.y, `${path}: ${what} sits below the bar`).toBeGreaterThanOrEqual(box.y + box.height - 1);
      if (path.includes('/recaps/')) { await below('the progress bar', '.recap-progress'); await below('the Back button', '.recap-nav a'); }
      if (path.endsWith('/stats')) {
        await page.evaluate(() => window.scrollTo(0, 1200));
        await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(300);
        // The pinned control bar: the sticky filter bar on wide screens, the fixed mini row on phones.
        const tops = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.filter-bar, .cbar, .cbar-mini')]
          .filter((e) => ['sticky', 'fixed'].includes(getComputedStyle(e).position) && e.checkVisibility() && e.getBoundingClientRect().bottom > 0 && e.getBoundingClientRect().top < 200)
          .map((e) => e.getBoundingClientRect().top));
        expect(tops.length, 'a pinned control bar').toBeGreaterThan(0);
        for (const t of tops) expect(t, 'the pinned bar sits below the view-as bar').toBeGreaterThanOrEqual(box.y + box.height - 1);
      }
      if (path.endsWith('/security')) await expect(page.getByRole('heading', { name: 'Not available while viewing as someone' })).toBeVisible();
      await checkLayout(page);
    }
    expect(await contrast(), 'light bar contrast').toBeGreaterThanOrEqual(4.5);
    await page.emulateMedia({ colorScheme: 'dark' });
    await gotoReady(page, `/users/${pal}/coffees`);
    expect(await contrast(), 'dark bar contrast').toBeGreaterThanOrEqual(4.5);
    await checkLayout(page);
  } finally {
    db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(hash);
    db.prepare(`DELETE FROM accounts WHERE username = ?`).run(pal);
    db.close();
    rmSync(palDir, { recursive: true, force: true });
  }
});
