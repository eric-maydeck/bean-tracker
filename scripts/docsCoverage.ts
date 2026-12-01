// The docs-coverage rule: a PR that changes a .svelte file under a route a guide page `covers:` must also change that page.
// A `covers:` entry names the SvelteKit route folder exactly (`/x/[y]`) and maps to the prefix `src/routes/x/[y]/`, so `/coffees`
// covers `src/routes/coffees/[slug]/+page.svelte` too. #153 (pages moving under /users/[username]) must update the covers entries.
import type { Guide } from '../src/lib/help.ts';

// A line in the PR body opts out, bare or with a reason after a dash, colon or paren (`docs: none (bug fix)`).
export const NO_DOCS = /^docs: none\s*(?:[-—:(].*)?$/m;

// The guide pages that should have changed but did not, each with the .svelte files that call for it.
export function missingDocs(changed: string[], guides: Guide[], prBody = ''): { page: string; files: string[] }[] {
  if (NO_DOCS.test(prBody)) return [];
  const svelte = changed.filter((f) => f.endsWith('.svelte'));
  return guides.flatMap((g) => {
    const files = svelte.filter((f) => g.covers.some((c) => f.startsWith(`src/routes${c}/`)));
    return files.length && !changed.includes(`docs/guide/${g.slug}.md`) ? [{ page: `docs/guide/${g.slug}.md`, files }] : [];
  });
}
