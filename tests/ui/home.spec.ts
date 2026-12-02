import { test, expect } from '@playwright/test';
import { waitReady } from './ready';
import { checkLayout } from './checkLayout';

// The signed-out home page and /login share SignInBox. Runs on the empty-DB server (signed out, a dummy Discord
// client configured so the Discord-first box shows); see playwright.config.ts (project empty-*).
test('home page: layout, sign-in box above the fold, password form hidden until asked', async ({ page }) => {
  await page.goto('/');
  await waitReady(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Track every bag and every brew');
  await expect(page.locator('.nav-shell')).toHaveCount(0); // no site nav before sign-in
  await expect(page.getByRole('link', { name: 'Read the guide' })).toHaveAttribute('href', '/help');
  const box = page.locator('.sign-in');
  await expect(box).toContainText('Sign-up is invite-only for now.');
  await expect(page.getByRole('link', { name: 'Continue with Discord' })).toBeVisible();
  const vp = page.viewportSize()!;
  const b = (await box.boundingBox())!;
  if (vp.width < 768) expect(b.y + 150, 'sign-in box starts above the fold on a phone').toBeLessThan(vp.height);
  await expect(page.locator('#username')).toBeHidden();
  await checkLayout(page);
  await page.getByText('Use a username and password').click();
  await expect(page.locator('#username')).toBeVisible();
  await checkLayout(page);
});

test('login: ?method=password opens the password form', async ({ page }) => {
  await page.goto('/login');
  await waitReady(page);
  await expect(page.locator('#username')).toBeHidden();
  await page.goto('/login?method=password');
  await expect(page.locator('#username')).toBeVisible();
  await checkLayout(page);
});

test('home: a wrong password shows the error on the home page', async ({ page }) => {
  await page.goto('/');
  await waitReady(page);
  await page.getByText('Use a username and password').click();
  await page.locator('#username').fill('nobody');
  await page.locator('#password').fill('wrong-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('.sign-in .badge-urgent')).toHaveText('Incorrect username or password');
});
