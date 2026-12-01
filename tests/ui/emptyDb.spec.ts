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

// A new account is Private: a signed-out visit to any of its sections says so (403), and the page still has the site shell.
test('private account section is hidden from a visitor', async ({ page }) => {
  const db = new DatabaseSync(uiSharedDbPath('empty'));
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
