import { describe, it, expect } from 'vitest';
import { missingDocs } from './docsCoverage.ts';

const g = (slug: string, covers: string[]) => ({ slug, title: slug, group: 'pages' as const, covers, body: '' });
const guides = [g('coffees', ['/users/[username]/coffees', '/users/[username]/coffees/[slug]']), g('recipes', ['/users/[username]/recipes/[slug]']), g('index', ['/help'])];

describe('missingDocs', () => {
  it('flags a covered .svelte change whose guide page is untouched', () => {
    expect(missingDocs(['src/routes/users/[username]/coffees/+page.svelte'], guides)).toEqual([{ page: 'docs/guide/coffees.md', files: ['src/routes/users/[username]/coffees/+page.svelte'] }]);
  });
  it('a folder entry covers nested routes', () => {
    expect(missingDocs(['src/routes/users/[username]/coffees/[slug]/brew/+page.svelte'], guides)).toHaveLength(1);
  });
  it('an entry covers only its own folder', () => {
    expect(missingDocs(['src/routes/users/[username]/recipes/+page.svelte', 'src/routes/users/[username]/recipes/RecipeEditor.svelte'], guides)).toEqual([]);
    expect(missingDocs(['src/routes/users/[username]/coffeesX/+page.svelte'], guides)).toEqual([]);
  });
  it('ignores non-svelte files and passes when the page changed too', () => {
    expect(missingDocs(['src/routes/users/[username]/coffees/+page.server.ts'], guides)).toEqual([]);
    expect(missingDocs(['src/routes/users/[username]/coffees/+page.svelte', 'docs/guide/coffees.md'], guides)).toEqual([]);
  });
  it('a "docs: none" line in the PR body opts out', () => {
    expect(missingDocs(['src/routes/users/[username]/coffees/+page.svelte'], guides, 'Fix\n\ndocs: none\n')).toEqual([]);
    expect(missingDocs(['src/routes/users/[username]/coffees/+page.svelte'], guides, 'docs: none (bug fix, guide already right)')).toEqual([]);
    expect(missingDocs(['src/routes/users/[username]/coffees/+page.svelte'], guides, 'docs: none - bug fix')).toEqual([]);
    expect(missingDocs(['src/routes/users/[username]/coffees/+page.svelte'], guides, 'docs: none needed? no')).toHaveLength(1);
  });
});
