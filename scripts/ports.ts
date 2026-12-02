// Per-issue ports and preview DB paths, so parallel worktrees don't collide.
// CLI: node scripts/ports.ts <port|uiport|db> [id]   (id: 142 or p12, p ids add 50)
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

// Issue previews use 5300-5399 so they never land on the main checkout's 5199.
export const PREVIEW_BASE = 5300;
export const UI_BASE = 5200;

export function portFor(issue: number, base: number): number {
  return base + (issue % 100);
}

/** "142" -> 142, "p12" -> 62 (can't collide with public #12), anything else -> null. */
export function numFor(id: string | undefined): number | null {
  const m = /^(p?)(\d+)$/.exec(id ?? '');
  return m ? Number(m[2]) + (m[1] ? 50 : 0) : null;
}

/** The copy at base: a prod-copy folder (shared.db + users/1/account.db) wins over an old single-file base.db. */
function existing(base: string): string | null {
  return [base, `${base}.db`].find((p) => existsSync(p)) ?? null;
}

/** Shared by all worktrees: resolved against the main checkout, not the current worktree.
 * With no copy yet, an issue's path takes the shared copy's shape (folder or .db), so preview.sh can clone it there. */
export function previewDbFor(issue: number | null, dir = previewDataDir()): string {
  const shared = join(dir, 'prod-copy');
  if (issue == null) return existing(shared) ?? shared;
  const own = join(dir, `prod-copy-${issue}`);
  return existing(own) ?? (existing(shared)?.endsWith('.db') ? `${own}.db` : own);
}

function previewDataDir(): string {
  const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir']).toString().trim();
  return resolve(dirname(common), '.preview-data');
}

if (process.argv[1]?.endsWith('ports.ts')) {
  const [cmd, id] = process.argv.slice(2);
  const n = numFor(id);
  if (cmd === 'db') console.log(previewDbFor(n));
  else if (cmd === 'port') console.log(n == null ? 5199 : portFor(n, PREVIEW_BASE));
  else if (cmd === 'uiport') console.log(n == null ? 5198 : portFor(n, UI_BASE));
  else { console.error('usage: ports.ts <port|uiport|db> [id]'); process.exit(2); }
}
