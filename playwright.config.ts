import { defineConfig } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { setPriority } from 'node:os';
import { profileFor, shotsOn } from './scripts/uiProfile.ts';
import { PART, TWO_VIEWPORTS, VIEWPORTS } from './tests/ui/viewports';

// Run profile (UI_PROFILE=performance|balanced|background, default balanced): workers + priority.
// Workers and Firefox inherit the runner's priority. --workers=N on the CLI still wins.
const profile = profileFor(process.env.UI_PROFILE);
// UI_SHOTS=all|off (specs read it) and UI_VIEWPORTS (tests/ui/viewports.ts): bad values fail here.
shotsOn(process.env.UI_SHOTS);
if (profile.nice) setPriority(profile.nice);
if (profile.background) execFileSync('taskpolicy', ['-b', '-p', String(process.pid)]);

// Throwaway admin password "test" (same convention as the LAN test server).
const ADMIN_PASSWORD_HASH = execFileSync('node', ['scripts/hash-password.ts', 'Quiet-Heron-Pours-7']).toString().trim();
// UI_PORT: per-worktree port from scripts/ports.ts, so parallel worktrees can run UI tests.
const PORT = Number(process.env.UI_PORT) || 5198;
// Empty-DB server: +1000 keeps it clear of other worktrees' UI (5200-5299) and preview (5300-5399) ports.
const EMPTY_PORT = PORT + 1000;
// Fixed test-only key (64 hex) so each server's stored TOTP secret stays decryptable.
const TOTP_KEY = '0'.repeat(64);
// Each server gets its own DATA_DIR (shared.db, users/<id>/, recovery codes, lock), wiped before starting.
const rmDir = (dir: string) => `node -e "require('fs').rmSync('${dir}', { recursive: true, force: true })" && mkdir -p ${dir}`;

export default defineConfig({
  testDir: 'tests/ui',
  outputDir: '.ui-test/results',
  reporter: [['list']],
  // Vite's first-visit dependency optimizing can reload a page mid-test once.
  retries: 1,
  // Not the default half-the-cores (9 Firefoxes lag the laptop); see scripts/uiProfile.ts.
  workers: profile.workers,
  // E-core-only runs: SvelteKit goto's URL update can land ~8s after the click.
  expect: { timeout: profile.background ? 15_000 : 5_000 },
  use: {
    baseURL: `http://localhost:${PORT}`, browserName: 'firefox', headless: true,
    screenshot: { mode: 'only-on-failure', fullPage: true }
  },
  webServer: [{
    // Fresh seed every run; never reuse a server (it could be on a real DB).
    // --bypass-lock: Vite allows one dev server per checkout; this run starts two, beside any preview, each with its own DATA_DIR.
    // UI_BUILD=prod: a production build (adapter-node assumes https without ORIGIN, failing CSRF).
    command: `${rmDir('.ui-test/main')} && npx vite-node --config scripts/vite-node.config.mjs scripts/ui-seed.ts .ui-test/main && ${
      process.env.UI_BUILD === 'prod'
        ? `npx vite build && PORT=${PORT} ORIGIN=http://localhost:${PORT} node build`
        : `npx vite dev --port ${PORT} --strictPort --bypass-lock`
    }`,
    url: `http://localhost:${PORT}/login`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: { CONFIG_PATH: 'tests/ui/fixtures/config.yaml', DATA_DIR: '.ui-test/main', ADMIN_PASSWORD_HASH, OWNER_USERNAME: 'tester', DISCORD_CLIENT_ID: '', DISCORD_CLIENT_SECRET: '', TOTP_KEY, SESSION_SECRET: 'ui-test-only-session-secret' }
  }, {
    // A brand-new empty database (never seeded), for tests/ui/emptyDb.spec.ts. Dev server only.
    command: `${rmDir('.ui-test/empty')} && npx vite dev --port ${EMPTY_PORT} --strictPort --bypass-lock`,
    url: `http://localhost:${EMPTY_PORT}/login`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: { CONFIG_PATH: 'tests/ui/fixtures/config.yaml', DATA_DIR: '.ui-test/empty', DISCORD_CLIENT_ID: 'ui-test', DISCORD_CLIENT_SECRET: 'ui-test', ADMIN_PASSWORD_HASH, OWNER_USERNAME: 'tester', TOTP_KEY, SESSION_SECRET: 'ui-test-only-session-secret' }
  }],
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    ...VIEWPORTS.map(({ name, ...use }) => ({
      name,
      testMatch: /(layout|admin)\.spec\.ts/,
      dependencies: ['setup'],
      // States never save, so tests within a viewport can spread across workers.
      fullyParallel: true,
      // Width-independent behavior states run at two viewports only (not generated elsewhere).
      ...(TWO_VIEWPORTS.includes(name) ? {} : { grepInvert: /@two\b/ }),
      use: { ...use, storageState: '.ui-test/admin.json' }
    })),
    // Brand-new empty database: every page, signed out and in, at two viewports. Own server and DB; empty-setup warms it first.
    ...(PART > 1 ? [] : [{ name: 'empty-setup', testMatch: /empty\.setup\.ts/, use: { baseURL: `http://localhost:${EMPTY_PORT}` } }]),
    ...VIEWPORTS.filter((v) => PART <= 1 && TWO_VIEWPORTS.includes(v.name)).map(({ name, ...use }) => ({
      name: `empty-${name}`,
      testMatch: /(emptyDb|home|signup|setup)\.spec\.ts/,
      dependencies: ['empty-setup'], // warms the cold server and sets up two-step sign-in first
      use: { ...use, baseURL: `http://localhost:${EMPTY_PORT}` }
    })),
    // Adds coffees to the shared DB, so it waits for every layout check. (UI_PART > 1 runs layout states only.)
    ...(PART > 1 ? [] : [{
      name: 'perf',
      testMatch: /perf\.spec\.ts/,
      dependencies: VIEWPORTS.map((v) => v.name),
      use: { viewport: { width: 360, height: 800 }, storageState: '.ui-test/admin.json' }
    },
    // Saves through the UI (tests/ui/save.spec.ts), so it runs after everything else.
    {
      name: 'save',
      testMatch: /save\.spec\.ts/,
      dependencies: ['perf'],
      use: { viewport: { width: 480, height: 909 }, deviceScaleFactor: 3, hasTouch: true, storageState: '.ui-test/admin.json' }
    }])
  ]
});
