import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { checkLayout } from './checkLayout';
import { waitReady } from './ready';
import { VIEWPORTS } from './viewports';
import { uiSharedDbPath } from './totp';
import { bagZip } from '../../src/lib/server/fixtures/beanconqueror/zipBags';

// The setup wizard (steps 3-6) for a brand-new account on the empty-DB server (its own server; see playwright.config.ts).
// The account is a plain user (no two-step sign-in needed) with setup_steps = '' written into its own account.db.

async function signInAsWizard(page: Page, NAME: string) {
  const shared = new DatabaseSync(uiSharedDbPath('empty'), { timeout: 5000 });
  try {
    const hash = execFileSync('node', ['scripts/hash-password.ts', 'Quiet-Heron-Pours-7']).toString().trim();
    shared.prepare(`INSERT OR IGNORE INTO accounts (username, role, password_hash, created_at) VALUES (?, 'user', ?, ?)`).run(NAME, hash, Date.now());
  } finally {
    shared.close();
  }
  await page.goto('/login?method=password'); // opens the form: a click before hydration was undone by it (CI)
  await waitReady(page);
  await page.locator('#username').fill(NAME);
  await page.locator('#password').fill('Quiet-Heron-Pours-7');
  await page.locator('#password').press('Enter');
  await page.waitForURL(`**/users/${NAME}/coffees`);
  const reader = new DatabaseSync(uiSharedDbPath('empty'), { readOnly: true, timeout: 5000 });
  const { id } = reader.prepare(`SELECT id FROM accounts WHERE username = ?`).get(NAME) as { id: number };
  reader.close();
  const db = new DatabaseSync(`.ui-test/empty/users/${id}/account.db`, { timeout: 5000 });
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    db.prepare(`INSERT INTO app_meta (key, value) VALUES ('setup_steps', '') ON CONFLICT(key) DO UPDATE SET value = ''`).run();
  } finally {
    db.close();
  }
  return `.ui-test/empty/users/${id}/account.db`;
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
  if ((page.viewportSize()?.width ?? 0) >= 1280) expect((await page.locator('#username').boundingBox())!.width, 'same width as the sign-up form').toBeCloseTo(320, -1);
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
  if ((page.viewportSize()?.width ?? 0) >= 1280) { // a row stays on one line on a desktop, even with the longest zone label
    const zoneSel = page.getByLabel('Brewing timezone');
    await zoneSel.selectOption({ label: 'UTC−05:00/−04:00 · New York' });
    const [lt, st] = [(await page.locator('label[for=zone]').boundingBox())!.y, (await zoneSel.boundingBox())!.y];
    expect(Math.abs(st - lt), 'zone select sits beside its label').toBeLessThan(12);
  }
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
  await expect(page.getByRole('checkbox', { name: 'Review before creating coffees' })).toBeChecked(); // bq-import-review-checkbox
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
  await expect(page.locator('details.add')).not.toHaveAttribute('open', ''); // the form waits to be asked for
  await expect(page.locator('#roaster')).toBeHidden();
  await page.locator('details.add > summary').click();
  await expect(page.locator('#roaster')).toBeVisible();
  await page.locator('details.add > summary').click(); // and closes again
  await expect(page.locator('#roaster')).toBeHidden();
  await page.locator('details.add > summary').click();
  await checkLayout(page);
  const n3 = await box(page, 'Finish'); // the last step: saving leaves the wizard
  const s3 = await box(page, 'Skip for now');
  expect(s3.height).toBe(n3.height); // Finish ends the form above; Skip sits below it
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await page.waitForURL(`**/users/${NAME}/coffees`); // every step done
  await expect(page.locator('.nav-shell').first()).toBeAttached(); // a finished account has the site nav
});

test('setup wizard: Skip on the coffee step works with the form closed', async ({ page }, info) => {
  const NAME = `wizskip-${info.project.name.replace('empty-', '').replace(/\W/g, '')}${info.retry}`.toLowerCase();
  await signInAsWizard(page, NAME);
  await page.goto('/invite/nope'); // signed in: say so, with the site nav
  await waitReady(page);
  await expect(page.getByRole('heading', { name: 'You already have an account' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Go to your coffees' })).toHaveAttribute('href', `/users/${NAME}/coffees`);
  await expect(page.locator('.nav-shell').first()).toBeAttached();
  await page.goto(`/users/${NAME}/setup?step=coffee`);
  await waitReady(page);
  await expect(page.locator('details.add')).not.toHaveAttribute('open', '');
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await page.waitForURL(`**/users/${NAME}/coffees`); // the last step: nothing after it
});

// Skipping Privacy leaves it open (Import and Add a coffee are optional, so skipping them finishes them): the Account overview offers to finish it until it is dismissed.
test('setup wizard: a skipped Privacy stays open on the account overview until dismissed', async ({ page }, info) => {
  const NAME = `wizopen-${info.project.name.replace('empty-', '').replace(/\W/g, '')}${info.retry}`.toLowerCase();
  await signInAsWizard(page, NAME);
  await page.goto(`/users/${NAME}/setup`);
  await waitReady(page);
  await page.getByRole('button', { name: 'Skip for now' }).click(); // Privacy
  await page.waitForURL('**/setup?step=basics');
  await page.getByRole('button', { name: 'Next' }).click();
  await page.waitForURL('**/setup?step=import');
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await page.waitForURL('**/setup?step=coffee');
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await page.waitForURL(`**/users/${NAME}/coffees`);
  await page.goto(`/users/${NAME}/account`);
  await waitReady(page);
  await expect(page.getByRole('link', { name: 'Finish setting up' })).toHaveAttribute('href', `/users/${NAME}/setup`);
  await expect(page.getByText("Setup isn't finished. Still open: Privacy", { exact: true })).toBeVisible();
  // Desktop: one line, message left and buttons right (a phone may wrap the buttons under it).
  if (info.project.name.includes('w1280')) {
    const [msg, btn] = await Promise.all([page.locator('.still-open').boundingBox(), page.getByRole('button', { name: 'Dismiss' }).boundingBox()]);
    expect(Math.abs(msg!.y + msg!.height / 2 - (btn!.y + btn!.height / 2))).toBeLessThan(4);
  }
  await checkLayout(page);
  await page.getByRole('button', { name: 'Dismiss' }).click();
  await expect(page.getByRole('link', { name: 'Finish setting up' })).toHaveCount(0);
  await page.reload();
  await waitReady(page);
  await expect(page.getByRole('link', { name: 'Finish setting up' })).toHaveCount(0);
});

// The Finish setting up banner is on every account page while setup has open steps; Dismiss removes it in place. The password
// forms show a live match line under the confirm field.
test('account pages: the setup banner on a subpage, Dismiss in place, and the password match line', async ({ page }, info) => {
  const NAME = `wizbanner-${info.project.name.replace('empty-', '').replace(/\W/g, '')}${info.retry}`.toLowerCase();
  await signInAsWizard(page, NAME);
  await page.goto(`/users/${NAME}/account/security`);
  await waitReady(page);
  await expect(page.getByRole('link', { name: 'Finish setting up' })).toBeVisible();
  await page.getByRole('button', { name: 'Change password' }).click();
  const match = page.locator('.pw-rules li').filter({ hasText: 'Passwords match' });
  await expect(match).toHaveCount(0);
  await page.locator('#sec-new').fill('correct horse battery');
  await page.locator('#sec-confirm').fill('correct horse');
  await expect(match).toContainText('Passwords match: not met');
  await page.locator('#sec-confirm').fill('correct horse battery');
  await expect(match).toContainText('Passwords match: met');
  // A weak password the server refuses shows its reason as the checklist's last line, and drops it on the next edit.
  await page.locator('#sec-current').fill('Quiet-Heron-Pours-7');
  await page.locator('#sec-new').fill('Password1234!');
  await page.locator('#sec-confirm').fill('Password1234!');
  await page.getByRole('button', { name: 'Change password' }).last().click();
  await expect(page.locator('.pw-error')).toContainText('Hard to guess');
  await checkLayout(page);
  await page.locator('#sec-new').fill('Password1234!x');
  await expect(page.locator('.pw-error')).toHaveCount(0);
  await checkLayout(page);
  await page.goto(`/users/${NAME}/account/time`);
  await waitReady(page);
  await expect(page.getByText('Still open: Privacy, Basics, Import from BQ, Add a coffee')).toBeVisible();
  await checkLayout(page);
  await page.getByRole('button', { name: 'Dismiss' }).click();
  await expect(page.getByRole('link', { name: 'Finish setting up' })).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/users/${NAME}/account/time$`)); // stayed on the subpage
});

// #242: a non-owner account's jump link to a host the owner doesn't list opens the "You're leaving" dialog instead of going out;
// a direct /go visit lands on the coffee page with it open (?leave=product), and closing it drops the param.
test("jump links: a non-owner account's product link opens the leaving dialog", async ({ page }, info) => {
  const NAME = `wizgo-${info.project.name.replace('empty-', '').replace(/\W/g, '')}${info.retry}`.toLowerCase();
  await signInAsWizard(page, NAME);
  const reader = new DatabaseSync(uiSharedDbPath('empty'), { readOnly: true, timeout: 5000 });
  const { id } = reader.prepare(`SELECT id FROM accounts WHERE username = ?`).get(NAME) as { id: number };
  reader.close();
  const db = new DatabaseSync(`.ui-test/empty/users/${id}/account.db`, { timeout: 5000 });
  const href = 'https://a-rather-long-unknown-roaster-domain.example/collections/all/products/a-very-long-product-slug-that-must-wrap-on-phones';
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    db.prepare(`INSERT INTO coffees (roaster, coffee_name, slug, product_url, created_at, updated_at) VALUES ('Odd', 'Y', 'odd-y', ?, '2026-11-01T10:00:00Z', '2026-11-01T10:00:00Z')`).run(href);
  } finally {
    db.close();
  }
  await page.goto(`/users/${NAME}/coffees/odd-y/go?to=product`);
  await page.waitForURL(`**/users/${NAME}/coffees/odd-y?leave=product`);
  await waitReady(page);
  const dlg = page.getByRole('dialog', { name: "You're leaving Bean Tracker" });
  await expect(dlg).toBeVisible();
  await expect(dlg.getByRole('link', { name: 'Continue' })).toHaveAttribute('href', href);
  await checkLayout(page);
  const [cancel, go] = [await dlg.getByRole('button', { name: 'Cancel' }).boundingBox(), await dlg.getByRole('link', { name: 'Continue' }).boundingBox()];
  expect([cancel!.y, cancel!.height], 'Cancel and Continue share a row and height').toEqual([go!.y, go!.height]);
  await dlg.getByRole('button', { name: 'Cancel' }).click();
  await expect(dlg).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`/coffees/odd-y$`));
  await page.getByRole('link', { name: 'Product page ↗' }).click(); // a plain click opens the dialog in place
  await expect(dlg).toBeVisible();
  await expect(page).toHaveURL(/\?leave=product$/);
});

test('bq-review-empty, then bq-review-from-setup: the review page offers Next back into the wizard', async ({ page }, info) => {
  // This project runs at two viewports; the review page's states are checked at every width from here.
  const checkAll = async () => {
    const was = page.viewportSize()!;
    for (const v of VIEWPORTS) {
      await page.setViewportSize(v.viewport);
      await page.reload(); // the nav measures itself on load
      await waitReady(page);
      await checkLayout(page);
    }
    await page.setViewportSize(was);
  };
  const NAME = `rev-${info.project.name.replace('empty-', '').replace(/\W/g, '')}${info.retry}`.toLowerCase();
  const path = await signInAsWizard(page, NAME);
  await page.goto(`/users/${NAME}/account/bean-conqueror/review`);
  await waitReady(page);
  await expect(page.getByText('No bags are waiting.')).toBeVisible();
  await expect(page.getByRole('main').getByRole('link', { name: 'Coffees', exact: true })).toHaveAttribute('href', `/users/${NAME}/coffees`);
  await expect(page.getByRole('main').getByRole('link', { name: 'Stats', exact: true })).toHaveAttribute('href', `/users/${NAME}/stats`);
  await expect(page.getByRole('link', { name: /^(Next|Finish)$/ })).toHaveCount(0);
  await checkAll();

  const db = new DatabaseSync(path, { timeout: 5000 });
  try {
    db.prepare(`INSERT INTO beanconqueror_beans (id, name, roaster, imported_at) VALUES ('rev-1', 'First Bag', 'Fennel', ?)`).run(new Date().toISOString());
    // An import and a batch of coffees, for the "Last import" and "Last created" lines.
    const batch = db.prepare(`INSERT INTO bq_batches (at, kind, data) VALUES (?, ?, ?)`);
    const n = (added: number) => ({ new: added, updated: 0 });
    batch.run(Date.now(), 'import', JSON.stringify({ added: {}, changes: { beans: n(284), brews: n(2300), waters: n(2), autoLinked: 3, untracked: { total: 1, added: 1 } } }));
    batch.run(Date.now(), 'coffees', JSON.stringify({ created: Array.from({ length: 283 }, () => ({})), linked: [{}, {}] }));
  } finally {
    db.close();
  }
  await page.goto(`/users/${NAME}/account/bean-conqueror/review?from=setup`);
  await waitReady(page);
  await expect(page.getByRole('button', { name: 'Create 1 coffee' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Next', exact: true })).toHaveAttribute('href', new RegExp(`/users/${NAME}/setup\\?step=`));
  await expect(page.getByText(/^Last import, .*284 new beans/)).toBeVisible();
  await expect(page.getByText(/^Last created: 283 coffees, 2 linked · [^:]+:\d\d(?!:)/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
  await checkAll();

  // Refused (undone elsewhere): the server's reason shows, and the stale line goes.
  const other = new DatabaseSync(path, { timeout: 5000 });
  try {
    other.prepare(`UPDATE bq_batches SET undone_at = ? WHERE kind = 'coffees'`).run(Date.now());
  } finally {
    other.close();
  }
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.toast', { hasText: 'That was already undone.' })).toBeVisible();
  await expect(page.getByText(/^Last created/)).toHaveCount(0);
});

test('bq-import-auto-result in the wizard: creates, keeps Next, and Undo works', async ({ page }, info) => {
  const NAME = `wizauto-${info.project.name.replace('empty-', '').replace(/\W/g, '')}${info.retry}`.toLowerCase();
  const path = await signInAsWizard(page, NAME);
  await page.goto(`/users/${NAME}/setup?step=import`);
  await waitReady(page);
  await page.getByRole('checkbox', { name: 'Review before creating coffees' }).uncheck();
  // One bag to create, one with no roaster to leave waiting.
  const zip = await bagZip([{ id: 'auto-1', name: 'First Bag' }, { id: 'auto-2', name: 'Second Bag', roaster: '' }]);
  await page.locator('input[name="file"]').setInputFiles({ name: zip.name, mimeType: 'application/zip', buffer: Buffer.from(await zip.arrayBuffer()) });
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByText('1 coffee created', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: '1 waiting for review' })).toHaveAttribute('href', `/users/${NAME}/account/bean-conqueror/review?from=setup`);
  await expect(page.getByRole('link', { name: 'Next', exact: true })).toHaveAttribute('href', `/users/${NAME}/setup?step=coffee`);
  const toast = page.locator('.toast', { hasText: '1 coffee created.' });
  await toast.hover();
  await checkLayout(page);
  const count = () => {
    const db = new DatabaseSync(path, { readOnly: true, timeout: 5000 });
    try {
      return (db.prepare(`SELECT COUNT(*) n FROM coffees`).get() as { n: number }).n;
    } finally {
      db.close();
    }
  };
  expect(count()).toBe(1);
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Undone.' })).toBeVisible();
  expect(count()).toBe(0);
  // The result still on screen stops claiming what was undone.
  await expect(page.getByText('1 coffee created', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: / waiting for review$/ })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Review your beans', exact: true })).toHaveAttribute('href', `/users/${NAME}/account/bean-conqueror/review?from=setup`);
  await expect(page.locator('.import-result')).toContainText('2 new beans');
});
