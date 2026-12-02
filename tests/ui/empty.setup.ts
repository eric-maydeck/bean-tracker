import { test as setup } from '@playwright/test';
import { gotoReady } from './ready';
import { EMPTY_RECOVERY, signIn } from './totp';

// The empty-DB server starts cold: its first page loads make Vite optimize deps and reload, which broke whichever
// empty-* test came first. Warm the signed-out pages, then do tester's two-step setup once, before any empty-* test runs.
setup('warm the empty-DB server and set up two-step sign-in', { tag: '@setup' }, async ({ page }) => {
  for (const path of ['/', '/login?method=password', '/signup']) await gotoReady(page, path);
  await signIn(page, EMPTY_RECOVERY);
});
