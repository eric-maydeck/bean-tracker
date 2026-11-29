// Docs check (CI, .github/workflows/docs.yml): node scripts/docs-coverage.ts -- <changed files>, the PR body in env PR_BODY.
// Fails when a changed .svelte file sits under a route a guide page covers and that page is not in the changed list; a `docs: none` line in the PR body opts out.
import { readdirSync, readFileSync } from 'node:fs';
import { parseGuide } from '../src/lib/help.ts';
import { missingDocs } from './docsCoverage.ts';

const dash = process.argv.indexOf('--');
const changed = dash >= 0 ? process.argv.slice(dash + 1) : [];
const guides = readdirSync('docs/guide').filter((f) => f.endsWith('.md')).map((f) => parseGuide(f.slice(0, -3), readFileSync(`docs/guide/${f}`, 'utf8')));
const missing = missingDocs(changed, guides, process.env.PR_BODY ?? '');
for (const m of missing) console.error(`${m.page} covers ${m.files.join(', ')}: update it, or add a "docs: none" line to the PR description.`);
process.exit(missing.length ? 1 : 0);
