import { test, expect, type Page } from '@playwright/test';
import { u } from './fixtures';
import { TABS } from '../../src/lib/insightsUrl';
import { waitReady } from './ready';
import { EMPTY_RECOVERY, signIn, uiSharedDbPath } from './totp';
import { checkLayout } from './checkLayout';
import { DatabaseSync } from 'node:sqlite';

// Every page route on a brand-new empty database (second webServer in playwright.config.ts): signed out
// and signed in, nothing may crash or hit the error page. /api, /img, /s and /preview.png are not pages.
const PAGES = [
  '/', u('/coffees'), u('/recaps'), u('/recipes'), u('/water'), u('/account'), u('/on-deck'), u('/pick'), u('/subscriptions'), '/insights', '/login',
  ...TABS.map((t) => u(`/stats?tab=${t}`))
];

async function visitAll(page: Page) {
  const errors: string[] = [];
  // Vite dev's cold dependency optimizing aborts module loads once (CI); a dev-server artifact, not an app crash.
  page.on('pageerror', (e) => { if (!/error loading dynamically imported module/.test(e.message)) errors.push(`pageerror: ${e.message}`); });
  page.on('console', (m) => { if (m.type() === 'error' && !/downloadable font/.test(m.text())) errors.push(`console: ${m.text()}`); });
  for (const path of PAGES) {
    const res = await page.goto(path, { waitUntil: 'load' }); // a signed-out redirect is accepted: the final response counts
    expect(res?.status(), path).toBeLessThan(400);
    await waitReady(page); // hydrated before the next goto, or the interrupted module loads log errors
    await expect(page.locator('body'), path).not.toContainText(/Internal Error|Not found/i);
    await expect(page.locator('main, h1').first(), path).toBeVisible();
  }
  expect(errors).toEqual([]);
}

test('every page renders on an empty database, signed out', async ({ page }) => {
  await visitAll(page);
});

test('every page renders on an empty database, signed in', async ({ page }) => {
  await signIn(page, EMPTY_RECOVERY);
  await visitAll(page);
});

// First-run empty states: the account sees three next steps, a visitor never does.
const FIRST_RUN_PAGES = [u('/coffees'), u('/on-deck'), u('/stats')];

test('first-run empty states show next steps to the account', async ({ page }) => {
  await signIn(page, EMPTY_RECOVERY);
  for (const path of FIRST_RUN_PAGES) {
    await page.goto(path, { waitUntil: 'load' });
    await waitReady(page);
    await expect(page.getByText('Nothing here yet.'), path).toBeVisible();
    await expect(page.getByRole('link', { name: 'Import from Bean Conqueror' }), path).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add a coffee' }).or(page.getByRole('link', { name: 'Add a coffee' })), path).toBeVisible();
    await expect(page.getByRole('link', { name: 'Read the guide' }), path).toBeVisible();
    await checkLayout(page);
  }
});

// Empty pages that a guide page can fix link to it, for the account only.
const GUIDE_LINKS = [
  { path: u('/gear'), name: 'How to import your BQ brews', href: '/help/how-import-bq' },
  { path: u('/recipes'), name: 'How to upload flow data', href: '/help/how-upload-flow' }
];

test('empty Gear and Recipes link to the guide for the account', async ({ page }) => {
  await signIn(page, EMPTY_RECOVERY);
  for (const { path, name, href } of GUIDE_LINKS) {
    await page.goto(path, { waitUntil: 'load' });
    await waitReady(page);
    await expect(page.getByRole('link', { name }), path).toHaveAttribute('href', href);
    await checkLayout(page);
  }
});

test('empty Gear and Recipes show a visitor no guide link', async ({ page }) => {
  for (const { path, name } of GUIDE_LINKS) {
    await page.goto(path, { waitUntil: 'load' });
    await waitReady(page);
    await expect(page.getByRole('link', { name }), path).toHaveCount(0);
  }
});

test('first-run empty states stay hidden from a visitor', async ({ page }) => {
  for (const path of FIRST_RUN_PAGES) {
    await page.goto(path, { waitUntil: 'load' });
    await waitReady(page);
    await expect(page.getByText('Nothing here yet.'), path).toHaveCount(0);
  }
});

// A new account is Private: a signed-out visit to any of its sections says so (403), and the page still has the site shell.
test('private account section is hidden from a visitor', async ({ page }) => {
  const db = new DatabaseSync(uiSharedDbPath('empty'), { timeout: 5000 });
  try {
    db.prepare(`INSERT OR IGNORE INTO accounts (username, role, created_at) VALUES ('hush', 'user', ?)`).run(Date.now());
  } finally {
    db.close();
  }
  for (const path of ['/users/hush/coffees', '/users/hush/stats?tab=gear']) {
    const res = await page.goto(path, { waitUntil: 'load' });
    expect(res?.status(), path).toBe(403);
    await waitReady(page);
    await expect(page.getByRole('heading', { name: 'This section is private' })).toBeVisible();
    await checkLayout(page);
  }
});
