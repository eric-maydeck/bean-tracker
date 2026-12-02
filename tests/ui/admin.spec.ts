import { test, expect } from '@playwright/test';
import { gotoReady } from './ready';
import { checkLayout } from './checkLayout';
import { PART } from './viewports';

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
