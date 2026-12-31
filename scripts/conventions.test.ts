// Grep-based repo rules. One failure line per violation.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { RESERVED_USERNAMES } from '../src/lib/server/accounts.ts';
import { MOVED } from '../src/lib/server/accountRoute.ts';

function walk(dir: string, match: (f: string) => boolean): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? walk(p, match) : match(p) ? [p] : [];
  });
}

const srcFiles = () => walk('src', (f) => /\.(ts|svelte)$/.test(f) && !/\.test\.ts$/.test(f));

/** `file:line` of every non-comment line in tests/ui matching `re`. */
function uiTestHits(re: RegExp): string[] {
  return walk('tests/ui', (f) => f.endsWith('.ts')).flatMap((f) =>
    readFileSync(f, 'utf8').split('\n').flatMap((l, i) =>
      re.test(l) && !l.trim().startsWith('//') ? [`${f}:${i + 1}`] : []));
}

// let a, b | const x[: type] = new Map/Set/WeakMap/WeakSet(...) (seeded or not, type args may hold parens) | {} | []
const decl = /^(?:export )?(?:let ([\w$]+(?:\s*,\s*[\w$]+)*)|const (\w+)\b(?![^=\n]*readonly)(?:[^=\n]|=>)*= (?:new (?:Map|Set|WeakMap|WeakSet)\b|\{\}|\[\]|Object\.create\(null\)))/i;

describe('conventions', () => {
  it('the module-level state matcher catches a new unmarked Map, Set, let and literal (#157)', () => {
    for (const l of ['const cache = new Map<string, number>();', 'export const seen = new Set();', 'let last: number | null = null;', 'let a, b;', 'const m: Map<string, () => void> = new Map();', 'const bag = {};', 'const rows = [];'])
      expect(decl.test(l), l).toBe(true);
    for (const l of ['const RE = /x/;', 'const names: readonly string[] = [];', '  let inner = 1;', 'const f = () => new Map();'])
      expect(decl.test(l), l).toBe(false);
  });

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

  it('page endpoints under users/[username] refuse a blocked section or, under account, guard with requireAccountPage (they skip the layout load)', () => {
    const root = 'src/routes/users/[username]';
    const missing = walk(root, (f) => f.endsWith('/+server.ts') && !f.startsWith(`${root}/api/`) && !f.startsWith(`${root}/img/`))
      .filter((f) => !/sectionBlocked|requireAccountPage/.test(readFileSync(f, 'utf8'))); // owner-only account endpoints use requireAccountPage instead
    expect(missing).toEqual([]);
  });

  it('no root-absolute per-account path literals in src (use at(home, path))', () => {
    const re = new RegExp(`['"\`]/(${MOVED.join('|')})(\\b|/|\\?)`);
    const skip = ['accountRoute.ts', 'paths.ts'];
    const hits = walk('src', (f) => /\.(ts|svelte)$/.test(f) && !/\.test\.ts$/.test(f) && !skip.some((n) => f.endsWith('/' + n)))
      .flatMap((f) => readFileSync(f, 'utf8').split('\n').flatMap((l, i) =>
        re.test(l) && !l.trim().startsWith('//') ? [`${f}:${i + 1}`] : []));
    expect(hits).toEqual([]);
  });

  it('every load under users/[username] (and the root layout) reads params.username, so Kit reruns it across accounts', () => {
    const loads = [...walk('src/routes/users/[username]', (f) => /\/\+(page|layout)(\.server)?\.ts$/.test(f)), 'src/routes/+layout.server.ts'];
    const bad = loads.filter((f) => !/params\.username|_loadRecipes\(/.test(readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });

  it('no networkidle in tests/ui (use gotoReady/reloadReady)', () => {
    expect(uiTestHits(/networkidle/)).toEqual([]);
  });

  it('withAccount( is only called from the allow-listed files (copySource.readFromAccount is the one nested open, #231)', () => {
    const allowed: Record<string, string> = {
      'src/hooks.server.ts': 'opens the request account, and boot-time per-account jobs',
      'src/lib/server/accountExport.ts': 'snapshots one account for its export',
      'src/lib/server/copySource.ts': 'readFromAccount: the one read of another account, for copy to my account',
      'src/lib/server/db.ts': 'defines it',
      'src/lib/server/viewAs.ts': 'reads the target account when an admin starts viewing as it',
      'src/routes/admin/users/[username]/+page.server.ts': 'admin reads and changes one account',
      'src/routes/admin/users/[username]/bq-export/+server.ts': "admin downloads one account's BQ export",
      'src/routes/signup/+page.server.ts': 'seeds the new account'
    };
    const hits = walk('src', (f) => /\.(ts|svelte)$/.test(f) && !/\.test\.ts$/.test(f))
      .filter((f) => /\bwithAccount\(/.test(readFileSync(f, 'utf8')) && !(f in allowed));
    expect(hits).toEqual([]);
  });

  it('no console.log in tests/ui', () => {
    expect(uiTestHits(/console\.log\(/)).toEqual([]);
  });

  it('every src/routes/{api,users/[username]/api}/**/+server.ts has a sibling authGate.test.ts', () => {
    const missing = [...walk('src/routes/api', (f) => f.endsWith('/+server.ts')), ...walk('src/routes/users/[username]/api', (f) => f.endsWith('/+server.ts'))]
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

  it('no real names (eric, fuhnoo, maydeck) in src, tests or scripts, test files included (the public repo URL is fine)', () => {
    const hits = ['src', 'tests', 'scripts'].flatMap((d) => walk(d, (f) => /\.(ts|svelte)$/.test(f) && f !== 'scripts/conventions.test.ts')).filter(
      (f) => /\b(eric|fuhnoo|maydeck)\b/i.test(readFileSync(f, 'utf8').replaceAll('github.com/eric-maydeck/', ''))
    );
    expect(hits).toEqual([]);
  });

  it('the CI Playwright image tag matches @playwright/test in package.json', () => {
    const want = JSON.parse(readFileSync('package.json', 'utf8')).devDependencies['@playwright/test'];
    const tags = [...readFileSync('.github/workflows/ci.yml', 'utf8').matchAll(/mcr\.microsoft\.com\/playwright:v([\d.]+)-/g)].map((m) => m[1]);
    expect(tags.length).toBeGreaterThan(0);
    expect(new Set(tags)).toEqual(new Set([want]));
  });

  it('every GitHub Action is pinned to a full commit SHA', () => {
    const hits = walk('.github/workflows', (f) => f.endsWith('.yml')).flatMap((f) =>
      readFileSync(f, 'utf8').split('\n').flatMap((l, i) =>
        /^\s*(- )?uses:/.test(l) && !/@[0-9a-f]{40}(\s|$)/.test(l) ? [`${f}:${i + 1}`] : []));
    expect(hits).toEqual([]);
  });

  // Several accounts share one process: module-level mutable state in src/lib/server must be per-account (and say so)
  // or be a deliberate process-wide fact, listed here with its reason.
  it('module-level state in src/lib/server is marked // per-account or allow-listed', () => {
    const ALLOWED: Record<string, string> = {
      'goLink.ts:cache': 'URL liveness, not account data',
      'productFetch.ts:ratesCache': 'public exchange rates',
      'siteConfig.ts:cached': 'site-wide config',
      'shortLinks.ts:createdAt': 'site-wide short link rate limit',
      'sharedDb.ts:singleton': 'the one shared.db connection',
      'sharedDb.ts:singletonPath': 'the one shared.db connection',
      'imageFills.ts:failed': 'URLs that failed to download, a fact about the URL',
      'db.ts:testAccount': 'test-only fallback account',
      'records.ts:memos': 'WeakMap keyed by the request context object',
      'records.ts:bagMaps': 'WeakMap keyed by the facts array',
      'testFixtures.ts:id': 'fixture counter',
      'passwordRules.ts:factory': 'lazy-loaded password dictionaries',
      'loginRateLimit.ts:attempts': 'login rate limit, per IP and account',
      'loginRateLimit.ts:inFlight': 'password-check slots, site-wide',
      'loginRateLimit.ts:waiting': 'password-check queue, site-wide',
      'loginRateLimit.ts:pendingByIp': 'password checks running or queued, per IP'
    };
    const hits = walk('src/lib/server', (f) => f.endsWith('.ts') && !f.endsWith('.test.ts')).flatMap((f) => {
      const lines = readFileSync(f, 'utf8').split('\n');
      return lines.flatMap((l, i) => {
        const m = decl.exec(l);
        const marked = l.includes('// per-account') || lines[i - 1]?.includes('// per-account');
        return (m?.[1]?.split(/\s*,\s*/) ?? (m ? [m[2]] : []))
          .filter((name) => !marked && !(`${f.split('/').at(-1)}:${name}` in ALLOWED))
          .map((name) => `${f}:${i + 1} ${name}`);
      });
    });
    expect(hits).toEqual([]);
  });

  // The override tables are read through temp views that shadow them; a write must name the real table.
  it('writes to roaster_images, roaster_websites, gear_details, image_copies are main.-qualified', () => {
    const write = /\b(?:INSERT(?:\s+OR\s+\w+)?\s+INTO|REPLACE\s+INTO|UPDATE|DELETE\s+FROM)\s+(?!main\.)(?:roaster_images|roaster_websites|gear_details|image_copies)\b/gi;
    const files = [...walk('src', (f) => /\.(ts|svelte)$/.test(f) && !f.endsWith('.test.ts')), ...walk('scripts', (f) => /\.(ts|js|mjs|sh)$/.test(f) && !f.endsWith('.test.ts'))];
    const hits = files.flatMap((f) => {
      const text = readFileSync(f, 'utf8');
      return [...text.matchAll(write)].map((m) => `${f}:${text.slice(0, m.index).split('\n').length} ${m[0]}`);
    });
    expect(hits).toEqual([]);
  });

  // Ratings outside Stats show on the chosen scale: rating.ts formats them (#335). Stats and Recaps stay on 10 (#343).
  // Brew now (coffees/[slug]/brew) is converted later in #335; drop it from the skip then.
  it('no page outside Stats and Recaps formats a rating with toFixed', () => {
    const fixes = (l: string) => /\.toFixed\(/.test(l) && /[Rr]ating|\bavg\b|[Ss]core|groupMean|\.best\b/.test(l);
    expect(fixes("{t.rating.toFixed(1)}")).toBe(true);
    expect(fixes("const avg = (r) => `avg ${r.toFixed(1)}`;")).toBe(true);
    expect(fixes("Avg dose {(t.grams / t.brews).toFixed(1)}g")).toBe(false);
    const hits = walk('src', (f) => f.endsWith('.svelte') && !/\/(stats|recaps|insights)\/|\/coffees\/\[slug\]\/brew\//.test(f))
      .flatMap((f) => readFileSync(f, 'utf8').split('\n').flatMap((l, i) => (fixes(l) ? [`${f}:${i + 1}`] : [])));
    expect(hits).toEqual([]);
  });

  // A coffee's rating is the site's or BQ's by the account's settings (coffeeRating.ts), so nothing else reads BQ's (#335).
  it("only coffeeRating.ts and the import side read a bean's rating", () => {
    const reads = (sql: string) => {
      const alias = /\bbeanconqueror_beans\s+(?:AS\s+)?(\w+)/i.exec(sql)?.[1];
      return /\bSELECT\b(?:(?!\bFROM\b)[^])*?(?<![.\w])rating\b(?:(?!\bFROM\b)[^])*?\bFROM\s+beanconqueror_beans\b/i.test(sql) ||
        /\bbeanconqueror_beans\.rating\b/i.test(sql) || (!!alias && new RegExp(`\\b${alias}\\.rating\\b`, 'i').test(sql));
    };
    expect(reads('(SELECT MAX(rating) FROM beanconqueror_beans WHERE coffee_id = coffees.id AND rating > 0) AS bag_rating')).toBe(true);
    expect(reads('SELECT c.id, bn.rating FROM coffees c JOIN beanconqueror_beans bn ON bn.coffee_id = c.id')).toBe(true);
    expect(reads('SELECT b.rating FROM beanconqueror_brews b JOIN beanconqueror_beans bean ON bean.id = b.bean_id')).toBe(false);
    const allowed = ['coffeeRating.ts', 'bqScales.ts', 'beanconqueror.ts', 'db.ts', 'schema.ts'];
    const hits = srcFiles().filter((f) => !allowed.some((n) => f.endsWith('/' + n)) &&
      (readFileSync(f, 'utf8').replace(/^\s*\/\/.*$/gm, '').match(/`[^`]*`|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g) ?? []).some(reads));
    expect(hits).toEqual([]);
  });

  // A whole coffees row carries the private rating comment: a new reader must strip it (unrated in coffees.ts) before listing it here.
  it('every column of coffees is selected only in the listed files (#335)', () => {
    const re = /\bSELECT\s+(?:[^`;]*?,\s*)?(?:\*|c\.\*)[^`;]*?\bFROM\s+(?:main\.)?coffees\b/i;
    expect(re.test('SELECT c.*, 1 FROM coffees c')).toBe(true);
    expect(re.test('SELECT ri.image_url, c.* FROM coffees c')).toBe(true);
    expect(re.test('SELECT id, COUNT(*) FROM coffees')).toBe(false);
    expect(re.test("SELECT * FROM bq_batches WHERE kind = 'coffees'")).toBe(false);
    const allowed: Record<string, string> = {
      'src/lib/server/accountData.ts': 'the owner\'s own download',
      'src/lib/server/beanconqueror.ts': 'import matching, server-side',
      'src/lib/server/bqExport.ts': 'the owner\'s BQ export',
      'src/lib/server/coffees.ts': 'strips rating and comment from every row it returns',
      'src/lib/server/standards.ts': 'name clean-up, server-side'
    };
    expect(srcFiles().filter((f) => re.test(readFileSync(f, 'utf8')) && !(f in allowed))).toEqual([]);
  });
});
