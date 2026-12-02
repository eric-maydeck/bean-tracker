import { test, expect } from '@playwright/test';
import { gotoReady } from './ready';
import { checkLayout } from './checkLayout';
import { PART } from './viewports';
import { uiSharedDbPath } from './totp';
import { DatabaseSync } from 'node:sqlite';

// The /admin page (#156), signed in as the seeded owner (storageState from the setup project): each tab lays out cleanly
// at every viewport the project runs, and the tab buttons write ?tab=.
test('admin-page', { tag: ['@admin', '@two'] }, async ({ page }) => {
  test.skip(PART > 1, 'one CI part runs it');
  await gotoReady(page, '/admin');
  await expect(page.getByRole('heading', { level: 1, name: 'Admin' })).toBeVisible();
  await expect(page.locator('table.data-table tbody tr').filter({ hasText: 'tester' })).toContainText('Owner');
  await expect(page.locator('table.data-table').first()).toContainText('MB of 250 MB');
  await checkLayout(page);
  await gotoReady(page, '/admin?tab=site');
  await expect(page.getByRole('heading', { name: 'Trusted sites' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Make an invite link' })).toBeVisible();
  await checkLayout(page);
  await gotoReady(page, '/admin?tab=log');
  await expect(page.getByRole('heading', { name: 'Log' })).toBeVisible();
  await checkLayout(page);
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
    await expect(page.getByRole('button', { name: 'Unlink Discord' })).toBeEnabled();
    await checkLayout(page);
    // In-app move to the other account (via the list): its page shows its own limit, not an edit left on the first.
    await page.locator('#size-limit').fill('777');
    await page.getByRole('link', { name: 'Back to admin' }).click();
    await page.getByRole('link', { name: gone }).click();
    await expect(page.getByRole('button', { name: 'Restore' })).toBeVisible();
    await expect(page.locator('#size-limit')).toHaveValue('250');
    await gotoReady(page, `/admin/users/${gone}`);
    await expect(page.getByText('Active', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Restore' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Erase now' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Make a reset link' })).toHaveCount(0);
    await checkLayout(page);
    expect((await page.request.get('/admin/users/tester')).status()).toBe(404);
  } finally {
    db.prepare(`DELETE FROM accounts WHERE username IN (?, ?)`).run(pal, gone);
    db.close();
  }
});
