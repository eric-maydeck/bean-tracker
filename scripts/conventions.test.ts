// Grep-based repo rules. One failure line per violation.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { RESERVED_USERNAMES } from '../src/lib/server/accounts.ts';

function walk(dir: string, match: (f: string) => boolean): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? walk(p, match) : match(p) ? [p] : [];
  });
}

/** `file:line` of every non-comment line in tests/ui matching `re`. */
function uiTestHits(re: RegExp): string[] {
  return walk('tests/ui', (f) => f.endsWith('.ts')).flatMap((f) =>
    readFileSync(f, 'utf8').split('\n').flatMap((l, i) =>
      re.test(l) && !l.trim().startsWith('//') ? [`${f}:${i + 1}`] : []));
}

describe('conventions', () => {
  it('every top-level route is a reserved username', () => {
    // Route groups are transparent; names failing the username rule (robots.txt, s) can never be usernames.
    const top = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        !e.isDirectory() || e.name.startsWith('[') ? [] : /^\(.*\)$/.test(e.name) ? top(join(dir, e.name)) : [e.name]);
    const missing = top('src/routes').filter((n) => /^[a-z0-9_-]{3,30}$/.test(n) && !RESERVED_USERNAMES.includes(n));
    expect(missing).toEqual([]);
    for (const n of ['owner', 'root', 'administrator', 'support', 'users', 'admin', 'api', 'login', 'logout', 'signup', 'invite', 'reset'])
      expect(RESERVED_USERNAMES).toContain(n);
  });

  it('no networkidle in tests/ui (use gotoReady/reloadReady)', () => {
    expect(uiTestHits(/networkidle/)).toEqual([]);
  });

  it('no console.log in tests/ui', () => {
    expect(uiTestHits(/console\.log\(/)).toEqual([]);
  });

  it('every src/routes/api/**/+server.ts has a sibling authGate.test.ts', () => {
    const missing = walk('src/routes/api', (f) => f.endsWith('/+server.ts'))
      .map((f) => f.replace('+server.ts', 'authGate.test.ts'))
      .filter((t) => !existsSync(t));
    expect(missing).toEqual([]);
  });

  it('no seeded recipe names in src (tests and fixtures excepted)', () => {
    const hits = walk('src', (f) => /\.(ts|svelte)$/.test(f) && !f.endsWith('.test.ts') && !f.includes('/fixtures/')).filter(
      (f) => /\b(BBS|BBJ|BBF|4SY|5SY)\b/.test(readFileSync(f, 'utf8'))
    );
    expect(hits).toEqual([]);
  });

  it('no personal vocabulary (yeet, melodrip) in src (tests and fixtures excepted)', () => {
    const hits = walk('src', (f) => /\.(ts|svelte)$/.test(f) && !f.endsWith('.test.ts') && !f.includes('/fixtures/') && !['src/lib/server/recipes.ts', 'src/lib/server/recipeFixes.ts'].includes(f)).filter(
      (f) => /\b(yeets?|melodrip)\b/i.test(readFileSync(f, 'utf8'))
    );
    expect(hits).toEqual([]);
  });

  it('every GitHub Action is pinned to a full commit SHA', () => {
    const hits = walk('.github/workflows', (f) => f.endsWith('.yml')).flatMap((f) =>
      readFileSync(f, 'utf8').split('\n').flatMap((l, i) =>
        /^\s*(- )?uses:/.test(l) && !/@[0-9a-f]{40}(\s|$)/.test(l) ? [`${f}:${i + 1}`] : []));
    expect(hits).toEqual([]);
  });
});
