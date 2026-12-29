import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import Page from './+page.svelte';

vi.mock('$app/state', () => ({
  page: { url: new URL('https://beans.example/users/x/account/bean-conqueror/export'), data: { home: '/users/x' } },
  navigating: {}, updated: {}
}));
vi.mock('$app/navigation', () => ({ snapshot: () => {}, invalidateAll: () => {}, replaceState: () => {}, afterNavigate: () => {} }));
vi.mock('$app/forms', () => ({ enhance: () => {} }));

describe('export to bq, server render', () => {
  it('keeps Download disabled until the page is mounted', () => {
    const view = {
      exportedAt: '2026-12-20T09:14:00', stale: false, coffees: [], notes: [],
      newBeans: [{ id: 1, slug: 'a', name: 'Alpha', roaster: 'Acme', key: '1:new', sig: 'new', ticked: true, looksLike: null }]
    };
    const html = render(Page, { props: { data: { view } } as never }).body;
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*disabled[^>]*>Download: 0 changes, 1 new bean</);
  });
});
