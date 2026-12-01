import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { GROUPS, guideLinks, headingIds, helpGroups, navOrder, neighbours, pageFor, parseGuide, renderGuide } from './help.ts';
import { TABS } from './insightsUrl.ts';

const guides = readdirSync('docs/guide').filter((f) => f.endsWith('.md')).map((f) => parseGuide(f.slice(0, -3), readFileSync(`docs/guide/${f}`, 'utf8')));

// A route exists when its folder chain under src/routes (a [param] folder matches any segment) holds a page or endpoint.
function routeExists(path: string, dir = 'src/routes'): boolean {
  const [seg, ...rest] = path.split('/').filter(Boolean);
  if (seg === undefined) return readdirSync(dir).some((f) => /^\+(page|server)\./.test(f));
  const next = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && (e.name === seg || /^\[.+\]$/.test(e.name)));
  return next.some((e) => routeExists(`/${rest.join('/')}`, `${dir}/${e.name}`));
}

describe('guide pages', () => {
  it('have a title and every covers: route exists', () => {
    for (const g of guides) {
      expect(g.title, g.slug).not.toBe(g.slug);
      for (const c of g.covers) expect(routeExists(c), `${g.slug} covers ${c}`).toBe(true);
    }
  });

  it('every link resolves: guide pages exist, app links reach a route, ?tab= names a Stats tab', () => {
    const slugs = guides.map((g) => g.slug);
    for (const g of guides) {
      for (const href of guideLinks(g.body)) {
        const where = `${g.slug}: ${href}`;
        if (/^https?:/.test(href)) continue;
        if (href.startsWith('#')) continue;
        if (href.endsWith('.md') || href.includes('.md#')) {
          expect(slugs, where).toContain(href.split('#')[0].replace(/\.md$/, ''));
          continue;
        }
        const u = new URL(href, 'http://x');
        expect(href.startsWith('/'), where).toBe(true);
        // Links are still the old root paths until #153 task 7 rewrites them; a per-account page is reached via /users/x.
        expect(routeExists(u.pathname) || routeExists(`/users/x${u.pathname}`), where).toBe(true);
        if (u.pathname === '/stats' && u.searchParams.has('tab')) expect(TABS as readonly string[], where).toContain(u.searchParams.get('tab'));
      }
    }
  });

  it('every page names a valid group in its frontmatter', () => {
    for (const f of readdirSync('docs/guide')) {
      const group = /^group: (.+)$/m.exec(readFileSync(`docs/guide/${f}`, 'utf8'))?.[1];
      expect(GROUPS as readonly string[], f).toContain(group);
    }
  });

  it('every page is reachable from the index', () => {
    expect(navOrder(guides).map((g) => g.slug).sort()).toEqual(guides.map((g) => g.slug).sort());
  });
});

describe('helpGroups', () => {
  it('lists every page once, under its group, the index first', () => {
    const groups = helpGroups(guides);
    expect(groups.map((g) => g.label)).toEqual(['Start here', 'How to', 'Pages']);
    expect(groups[0].pages[0].slug).toBe('index');
    expect(groups.flatMap((g) => g.pages).length).toBe(guides.length);
  });
});

describe('heading ids and contents', () => {
  it('slugs like GitHub, repeats get a suffix, and the contents list matches the ids', () => {
    const md = '# T\n\n## Why is it, "so"?\n\n## Why is it so\n\n## Why is it so\n';
    expect(headingIds(md).map((h) => h.id)).toEqual(['why-is-it-so', 'why-is-it-so-1', 'why-is-it-so-2']);
    const html = renderGuide(md, true);
    for (const h of headingIds(md)) { expect(html).toContain(`<h2 id="${h.id}">`); expect(html).toContain(`href="#${h.id}"`); }
    expect(renderGuide(md)).not.toContain('class="toc"');
  });
  it('every faq heading id is unique', () => {
    const ids = headingIds(guides.find((g) => g.slug === 'faq')!.body).map((h) => h.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('neighbours', () => {
  it('runs in nav order: the front page has only next, the last page only previous', () => {
    const o = navOrder(guides);
    expect(neighbours(guides, 'index')).toEqual({ prev: undefined, next: { slug: o[1].slug, title: o[1].title } });
    expect(neighbours(guides, o[1].slug).prev?.slug).toBe('index');
    expect(neighbours(guides, o[1].slug).next?.slug).toBe(o[2].slug);
    expect(neighbours(guides, o.at(-1)!.slug).next).toBeUndefined();
    expect(neighbours(guides, o.at(-1)!.slug).prev?.slug).toBe(o.at(-2)!.slug);
  });
});

describe('/help/[page] slug', () => {
  it('accepts a guide slug, case-insensitively', () => {
    expect(pageFor(guides, 'coffees')?.slug).toBe('coffees');
    expect(pageFor(guides, 'Recipes')?.slug).toBe('recipes');
  });
  it('rejects unknown slugs and the index (that is /help)', () => {
    expect(pageFor(guides, 'nope')).toBeUndefined();
    expect(pageFor(guides, 'index')).toBeUndefined();
  });
});

describe('renderGuide', () => {
  it('rewrites guide links to /help and leaves app links alone', () => {
    const html = renderGuide('[a](recipes.md) [b](recipes.md#x) [c](/stats?tab=habits) [d](https://example.com)');
    expect(html).toContain('href="/help/recipes"');
    expect(html).toContain('href="/help/recipes#x"');
    expect(html).toContain('href="/stats?tab=habits"');
    expect(html).toContain('href="https://example.com"');
  });
  it('parseGuide strips the frontmatter', () => {
    const g = parseGuide('x', '---\ntitle: T\ngroup: how-to\ncovers:\n  - /a/[b]\n---\n# Hi\n');
    expect(g).toEqual({ slug: 'x', title: 'T', group: 'how-to', covers: ['/a/[b]'], toc: false, body: '# Hi\n' });
  });
});
