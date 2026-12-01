import type { Page } from '@playwright/test';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { base32Decode, currentStep, totpAt } from '../../src/lib/server/totp';
import { checkLayout } from './checkLayout';

// Main server's recovery codes; the empty-DB server keeps its own file.
export const RECOVERY = '.ui-test/main/recovery.json';
export const EMPTY_RECOVERY = '.ui-test/empty/recovery.json';

// Sign in as tester/test. A fresh account lands on the TOTP setup page (set it up, save the
// recovery codes); an account with TOTP on gets the code step (spend one saved recovery code).
// The lock serializes projects sharing one server, so exactly one of them sets TOTP up and
// no two sign-ins spend the same single-use code.
export async function signIn(page: Page, file = RECOVERY) {
  const lock = `${file}.lock`;
  mkdirSync(dirname(lock), { recursive: true });
  for (;;) {
    try { mkdirSync(lock); break; } catch { await sleep(200); }
  }
  try {
    await page.goto('/login');
    await page.locator('#username').fill('tester');
    await page.locator('#password').fill('test');
    await page.locator('#password').press('Enter');
    await page.waitForURL(/\/(coffees|login\/mfa|account\/security\/totp)/);
    if (page.url().includes('/account/security/totp')) {
      // Layout of the setup page (QR + key) and of the recovery codes it shows next.
      await page.locator('img.totp-qr').waitFor();
      await checkLayout(page);
      const secret = await page.locator('[data-secret]').getAttribute('data-secret');
      await page.locator('#code').fill(totpAt(base32Decode(secret!), currentStep()));
      await page.locator('#code').press('Enter');
      await page.locator('.recovery-codes code').first().waitFor();
      const codes = await page.locator('.recovery-codes code').allTextContents();
      writeFileSync(file, JSON.stringify(codes));
      await checkLayout(page);
      await page.getByRole('link', { name: 'Continue' }).click();
    } else if (page.url().includes('/login/mfa')) {
      const codes: string[] = JSON.parse(readFileSync(file, 'utf8'));
      await page.locator('#code').fill(codes.shift()!);
      writeFileSync(file, JSON.stringify(codes));
      await page.locator('#code').press('Enter');
    }
    await page.waitForURL('**/coffees');
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

// Spend one saved recovery code (single-use), under the same lock as signIn.
export async function takeRecoveryCode(file = RECOVERY): Promise<string> {
  const lock = `${file}.lock`;
  for (;;) {
    try { mkdirSync(lock); break; } catch { await sleep(200); }
  }
  try {
    const codes: string[] = JSON.parse(readFileSync(file, 'utf8'));
    const code = codes.shift()!;
    writeFileSync(file, JSON.stringify(codes));
    return code;
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}
