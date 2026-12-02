import { test, expect } from '@playwright/test';
import { waitReady } from './ready';
import { checkLayout } from './checkLayout';

// Runs on the empty-DB server (project empty-*, signed out, dummy Discord client). Invite mode: no invite, dead invite.
test('invite page: a dead link says so and links home', async ({ page }) => {
  await page.goto('/invite/nope');
  await waitReady(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText("You're invited to Bean Tracker");
  await expect(page.getByText('This link has expired or been used. Ask the person who invited you for a new one.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Back to the home page' })).toHaveAttribute('href', '/');
  await expect(page.getByText('Step 1 of 6')).toBeVisible();
  await checkLayout(page);
});

test('sign-up: closed pages (invite-only, dead invite)', async ({ page }) => {
  await page.goto('/signup');
  await waitReady(page);
  await expect(page.getByText('Sign-up is invite-only for now. Ask the person who runs this site for an invite.')).toBeVisible();
  await expect(page.getByText('Step 2 of 6')).toBeVisible();
  await expect(page.locator('.nav-shell')).toHaveCount(0); // no site nav before sign-in
  await expect(page.getByRole('status')).toContainText('invite-only');
  await checkLayout(page);
  await page.goto('/signup?invite=nope');
  await expect(page.getByText('This link has expired or been used.')).toBeVisible();
  await checkLayout(page);
});
