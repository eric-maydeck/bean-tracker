import { Marked } from 'marked';
import { parse } from 'yaml';
import { at } from './paths.ts';

// The user guide (docs/guide/*.md): parsing and rendering. Pure, so tests and scripts can use it; the files are loaded in src/routes/help/guides.ts.
export const GROUPS = ['start', 'how-to', 'pages', 'about'] as const;
export const GROUP_LABEL: Record<(typeof GROUPS)[number], string> = { start: 'Start here', 'how-to': 'How to', pages: 'Pages', about: 'About' };
export type Guide = { slug: string; title: string; group: (typeof GROUPS)[number]; covers: string[]; body: string; toc?: boolean };

export function parseGuide(slug: string, src: string): Guide {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(src);
  const meta = (m ? parse(m[1]) : {}) as { title?: string; group?: string; covers?: string[]; toc?: boolean };
  const group = GROUPS.find((g) => g === meta.group) ?? 'pages';
  return { slug, title: meta.title ?? slug, group, covers: meta.covers ?? [], toc: meta.toc === true, body: m ? m[2] : src };
}

// The one place an in-app path in the guide becomes a URL: guide links name account-relative pages, `home` (/users/<name>) is the reader's account, else the owner's.
export const appHref = (path: string, home: string): string => at(home, path);

const GUIDE_LINK = /^([\w-]+)\.md(#.*)?$/;

// Every link in a guide body, as written.
export function guideLinks(body: string): string[] {
  const hrefs: string[] = [];
  new Marked({ walkTokens: (t) => { if (t.type === 'link') hrefs.push(t.href); } }).parse(body);
  return hrefs;
}

// GitHub-style heading ids: lowercase, punctuation stripped, spaces to hyphens; a repeat gets -1, -2 ...
function slugger() {
  const seen = new Map<string, number>();
  return (text: string): string => {
    const base = text.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s/g, '-');
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n ? `${base}-${n}` : base;
  };
}

// The `##` headings of a page, with the ids renderGuide gives them.
export function headingIds(body: string): { text: string; id: string }[] {
  const slug = slugger();
  return new Marked().lexer(body).flatMap((t) => (t.type === 'heading' ? [{ depth: t.depth, text: t.text, id: slug(t.text) }] : [])).filter((h) => h.depth === 2);
}

// `recipes.md` (works on GitHub) becomes /help/recipes; app paths go through appHref.
export function renderGuide(body: string, home: string, toc = false): string {
  const slug = slugger();
  const contents = toc ? `<nav class="toc" aria-label="On this page"><ul>${headingIds(body).map((h) => `<li><a href="#${h.id}">${h.text}</a></li>`).join('')}</ul></nav>` : '';
  return new Marked({
    renderer: {
      // Every heading gets an id; a page with `toc: true` gets its contents list right after the h1.
      heading({ tokens, depth, text }) {
        return `<h${depth} id="${slug(text)}">${this.parser.parseInline(tokens)}</h${depth}>\n${depth === 1 ? contents : ''}`;
      }
    },
    walkTokens: (t) => {
      if (t.type !== 'link') return;
      const g = GUIDE_LINK.exec(t.href);
      t.href = g ? `/help/${g[1]}${g[2] ?? ''}` : t.href.startsWith('/') ? appHref(t.href, home) : t.href;
    }
  }).parse(body, { async: false });
}

// /help/<page>: the slug names a guide page other than the index (that is /help itself). Case-insensitive like other hand-built URLs.
export const pageFor = (guides: Guide[], slug: string): Guide | undefined =>
  slug.toLowerCase() === 'index' ? undefined : guides.find((g) => g.slug === slug.toLowerCase());

// The nav panel's page list: the pages under their group headings, each group in index order.
export function helpGroups(guides: Guide[]): { label: string; pages: { slug: string; title: string }[] }[] {
  const ordered = navOrder(guides);
  return GROUPS.map((g) => ({ label: GROUP_LABEL[g], pages: ordered.filter((p) => p.group === g).map(({ slug, title }) => ({ slug, title })) })).filter((g) => g.pages.length);
}

// The links under a page: the neighbours in nav order (index first), running across groups.
export function neighbours(guides: Guide[], slug: string): { prev?: { slug: string; title: string }; next?: { slug: string; title: string } } {
  const o = navOrder(guides), i = o.findIndex((g) => g.slug === slug);
  const pick = (g?: Guide) => (g ? { slug: g.slug, title: g.title } : undefined);
  return i < 0 ? {} : { prev: pick(o[i - 1]), next: pick(o[i + 1]) };
}

// Index first, then the pages in the order the index lists them. A page linked twice counts at its last link: the lists come after the intro.
export function navOrder(guides: Guide[]): Guide[] {
  const index = guides.find((g) => g.slug === 'index');
  const listed = guideLinks(index?.body ?? '').flatMap((h) => GUIDE_LINK.exec(h)?.[1] ?? []);
  const once = listed.filter((s, i) => listed.lastIndexOf(s) === i);
  return [...(index ? [index] : []), ...once.flatMap((s) => guides.find((g) => g.slug === s) ?? [])];
}
