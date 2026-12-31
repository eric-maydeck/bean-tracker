// The server image installs with --omit=dev, so a command line script that reaches a devDependency at runtime (kit is
// one) dies there with ERR_MODULE_NOT_FOUND. Each runs here as plain node with every devDependency made unresolvable.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';

const dev = Object.keys((JSON.parse(readFileSync('package.json', 'utf8')) as { devDependencies: Record<string, string> }).devDependencies);
const hook = `import { registerHooks } from 'node:module';
const dev = ${JSON.stringify(dev)};
registerHooks({ resolve(specifier, context, next) {
  if (dev.some((d) => specifier === d || specifier.startsWith(d + '/'))) throw new Error('devDependency at runtime: ' + specifier);
  return next(specifier, context);
} });`;
const dataDir = mkdtempSync(join(tmpdir(), 'bt-image-'));
afterAll(() => rmSync(dataDir, { recursive: true, force: true }));

it.each([
  [['scripts/accounts.ts', 'list'], 0, ''],
  [['scripts/bq-account.ts', 'export', 'nobody'], 1, 'no such account: nobody']
])('%j runs without devDependencies', (args, status, message) => {
  const r = spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(hook)}`, ...args], {
    env: { ...process.env, DATA_DIR: dataDir }, encoding: 'utf8'
  });
  expect(r.stderr).not.toContain('devDependency at runtime');
  expect(r.stderr).toContain(message);
  expect(r.status).toBe(status);
});
