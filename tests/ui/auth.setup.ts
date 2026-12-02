import { test as setup } from '@playwright/test';
import { u } from './fixtures';
import { readFileSync, writeFileSync } from 'node:fs';
import { gotoReady } from './ready';
import { RECOVERY, signIn } from './totp';

setup('sign in as admin', { tag: '@setup' }, async ({ page }) => {
  await signIn(page);
  await page.context().storageState({ path: '.ui-test/admin.json' });
});

// Signed-out context of its own (no storageState). The query is added by
// replaceState, as the app's own view-state code does, so this also checks the
// link reads location rather than the stale page.url.
setup('sign in returns to the page you were on', { tag: '@setup' }, async ({ page }) => {
  await gotoReady(page, u('/coffees?status=all&view=list'));
  const coffee = await page.locator('a[href^="/users/tester/coffees/"]').first().getAttribute('href');
  await gotoReady(page, coffee!);
  await page.evaluate(() => history.replaceState(history.state, '', `${location.pathname}?from=test`));
  const codes: string[] = JSON.parse(readFileSync(RECOVERY, 'utf8'));
  await page.locator('nav.site-sidebar').getByRole('link', { name: 'Sign in' }).click();
  await page.locator('#username').fill('tester');
  await page.locator('#password').fill('quiet-heron-pours-slowly');
  await page.locator('#password').press('Enter');
  await page.locator('#code').fill(codes.shift()!);
  writeFileSync(RECOVERY, JSON.stringify(codes));
  await page.locator('#code').press('Enter');
  await page.waitForURL((url) => url.pathname + url.search === `${coffee}?from=test`);
});
