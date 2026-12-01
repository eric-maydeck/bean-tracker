// Tests were written in America/Denver; a test of another zone sets it itself. createDb pins the process
// to the DB's zone (UTC when empty), so each test starts back on America/Denver.
import { beforeEach } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setBrewingZone } from './src/lib/localDate';

// A fresh data dir per test file (vitest isolates modules per file), with account 1 as the default test account.
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'bt-test-'));
const { setTestAccount } = await import('./src/lib/server/db');
setTestAccount(1);

setBrewingZone('America/Denver');
beforeEach(() => setBrewingZone('America/Denver'));
