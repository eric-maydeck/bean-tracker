import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { checkLayout } from './checkLayout';
import { waitReady } from './ready';
import { uiSharedDbPath } from './totp';

// The setup wizard (steps 3-6) for a brand-new account on the empty-DB server (its own server; see playwright.config.ts).
// The account is a plain user (no two-step sign-in needed) with setup_steps = '' written into its own account.db.

async function signInAsWizard(page: Page, NAME: string) {
  const shared = new DatabaseSync(uiSharedDbPath('empty'));
  try {
    const hash = execFileSync('node', ['scripts/hash-password.ts', 'test']).toString().trim();
    shared.prepare(`INSERT OR IGNORE INTO accounts (username, role, password_hash, created_at) VALUES (?, 'user', ?, ?)`).run(NAME, hash, Date.now());
  } finally {
    shared.close();
  }
  await page.goto('/login');
  await page.getByText('Use a username and password').click();
  await page.locator('#username').fill(NAME);
  await page.locator('#password').fill('test');
  await page.locator('#password').press('Enter');
  await page.waitForURL(`**/users/${NAME}/coffees`);
  const reader = new DatabaseSync(uiSharedDbPath('empty'), { readOnly: true });
  const { id } = reader.prepare(`SELECT id FROM accounts WHERE username = ?`).get(NAME) as { id: number };
  reader.close();
  const db = new DatabaseSync(`.ui-test/empty/users/${id}/account.db`);
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    db.prepare(`INSERT INTO app_meta (key, value) VALUES ('setup_steps', '') ON CONFLICT(key) DO UPDATE SET value = ''`).run();
  } finally {
    db.close();
  }
}

const box = async (page: Page, name: string) => (await page.getByRole('button', { name }).or(page.getByRole('link', { name, exact: true })).first().boundingBox())!;

test('setup wizard steps lay out, Next and Skip share a row and size', async ({ page }, info) => {
  // One account per project and attempt: the two viewports (and a retry) must not share progress.
  const NAME = `wiz-${info.project.name.replace('empty-', '').replace(/\W/g, '')}${info.retry}`.toLowerCase();
  await signInAsWizard(page, NAME);
  await page.goto(`/users/${NAME}/setup`);
  await waitReady(page);
  await expect(page.getByText('Step 3 of 6')).toBeVisible();
  await expect(page.locator('.nav-shell')).toHaveCount(0); // the wizard has no site nav
  await page.getByRole('radio', { name: 'Private' }).check();
  await page.getByRole('radio', { name: 'Public' }).check();
  await page.getByRole('link', { name: 'Back' }).click(); // Back goes to "Your name"
  await page.waitForURL('**/setup?step=name');
  await waitReady(page);
  await page.getByLabel('Display name').fill('Wizard Person');
  await page.getByRole('button', { name: 'Next' }).click();
  await page.waitForURL('**/setup?step=privacy');
  await waitReady(page);
  await page.getByRole('radio', { name: 'Public' }).check();
  const line = page.locator('[aria-live=polite]', { hasText: 'Visitors' }); // a new account starts with every section ticked
  await expect(line).toContainText('Stats');
  await expect(line).toContainText('Gear');
  await page.getByRole('checkbox', { name: 'Gear' }).uncheck();
  await expect(line).not.toContainText('Gear');
  await expect(line).toContainText('Stats');
  await page.getByRole('radio', { name: 'Private' }).check();
  await expect(page.getByText('Visitors see nothing. Your pages are private.')).toBeVisible();
  await expect(page.getByText('Your account starts Private: only you can see it.')).toBeVisible();
  await checkLayout(page);
  const next = await box(page, 'Next');
  const skip = await box(page, 'Skip for now');
  expect([skip.y, skip.height]).toEqual([next.y, next.height]);

  await page.getByRole('button', { name: 'Skip for now' }).click();
  await page.waitForURL('**/setup?step=basics');
  await waitReady(page);
  await expect(page.getByText('Step 4 of 6')).toBeVisible();
  const tops = await page.locator('nav[aria-label="Sign-up steps"] li').evaluateAll((els) => els.filter((e) => (e as HTMLElement).offsetParent).map((e) => e.getBoundingClientRect().top));
  expect(Math.max(...tops) - Math.min(...tops), 'step labels share one top').toBeLessThanOrEqual(1);
  for (const l of ['Brewing timezone', 'Date format', 'Household size', 'Default caffeine filter']) await expect(page.getByLabel(l)).toBeVisible();
  await checkLayout(page);
  const n2 = await box(page, 'Next');
  const s2 = await box(page, 'Skip for now');
  expect([s2.y, s2.height]).toEqual([n2.y, n2.height]);
  await expect(page.getByRole('link', { name: 'Back' })).toBeVisible();
  await page.getByRole('link', { name: 'Back' }).click();
  await page.waitForURL('**/setup?step=privacy');
  await waitReady(page);
  await expect(page.getByRole('link', { name: 'Back' })).toHaveAttribute('href', /step=name/); // only step 1 is out of reach
  // Public with nothing ticked can't be saved: Next is off, the box is red, later steps are not links.
  const nav = page.getByRole('navigation', { name: 'Sign-up steps' });
  await page.goto(page.url().replace('step=privacy', 'step=basics')); // opens basics
  await waitReady(page);
  await page.getByRole('link', { name: 'Back' }).click(); // Back to privacy; basics stays visited
  await page.waitForURL('**/setup?step=privacy');
  await waitReady(page);
  await page.getByRole('radio', { name: 'Public' }).check();
  for (const c of await page.getByRole('group', { name: 'Public sections' }).getByRole('checkbox').all()) await c.uncheck();
  await expect(page.getByRole('button', { name: 'Next' })).toBeDisabled();
  await expect(page.locator('.vis-summary')).toHaveClass(/notice-urgent/);
  await expect(page.getByRole('alert').filter({ hasText: 'Pick at least one section' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Basics' })).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'Stats' }).check();
  await expect(page.getByRole('button', { name: 'Next' })).toBeEnabled();
  await expect(page.locator('.vis-summary')).toHaveClass(/notice-fresh/);
  if ((page.viewportSize()?.width ?? 0) > 640) await expect(nav.getByRole('link', { name: 'Basics' })).toBeVisible();
  await page.goto(page.url().replace('step=privacy', 'step=basics'));
  await waitReady(page);
  await page.getByRole('button', { name: 'Next' }).click();

  await page.waitForURL('**/setup?step=import');
  await waitReady(page);
  await expect(page.getByText('Step 5 of 6')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Import from BQ' })).toBeVisible();
  if ((page.viewportSize()?.width ?? 0) > 640) { // visited steps are links (the phone shows only the current one)
    await page.getByRole('navigation', { name: 'Sign-up steps' }).getByRole('link', { name: 'Basics' }).click();
    await page.waitForURL('**/setup?step=basics');
    await page.getByRole('button', { name: 'Next' }).click();
    await page.waitForURL('**/setup?step=import');
  }
  await checkLayout(page);
  await page.getByRole('button', { name: 'Skip for now' }).click();

  await page.waitForURL('**/setup?step=coffee');
  await waitReady(page);
  await expect(page.getByText('Step 6 of 6')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Add a coffee' })).toHaveCount(0); // the form waits to be asked for
  await page.getByRole('button', { name: 'Add a coffee' }).click();
  await expect(page.getByRole('heading', { name: 'Add a coffee' })).toBeVisible();
  await checkLayout(page);
  const n3 = await box(page, 'Next');
  const s3 = await box(page, 'Skip for now');
  expect([s3.y, s3.height]).toEqual([n3.y, n3.height]);
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await page.waitForURL(`**/users/${NAME}/coffees`); // every step done
  await expect(page.locator('.nav-shell').first()).toBeAttached(); // a finished account has the site nav
});

test('setup wizard: Skip on the coffee step works with the form closed', async ({ page }, info) => {
  const NAME = `wizskip-${info.project.name.replace('empty-', '').replace(/\W/g, '')}${info.retry}`.toLowerCase();
  await signInAsWizard(page, NAME);
  await page.goto(`/users/${NAME}/setup?step=coffee`);
  await waitReady(page);
  await expect(page.getByRole('heading', { name: 'Add a coffee' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await page.waitForURL('**/setup?step=privacy'); // the first step still open
});
