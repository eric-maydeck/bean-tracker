import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { getDb, curationDb, withAccount } from './db';
import { getSharedDb } from './sharedDb';
import { createAccount, updateAccount } from './accounts';
import { createCoffee, getCoffeeBySlug, type NewCoffeeInput } from './coffees';
import { setCostHiding } from './costHiding';
import { saveRoastLevels } from './roastLevels';
import { accountImagesRoot, copyPath, sharedImagesRoot } from './imageCopies';
import { OverLimitError } from './accountSize';
import { copyCoffee } from './copyCoffee';

let S: { id: number; username: string }, V: { id: number; username: string };
beforeAll(() => {
  const s = getSharedDb();
  S = { id: createAccount(s, { username: 'cc-src', role: 'user' }).id, username: 'cc-src' };
  V = { id: createAccount(s, { username: 'cc-viewer', role: 'user' }).id, username: 'cc-viewer' };
});

const base = (over: Partial<NewCoffeeInput>): NewCoffeeInput => ({
  roaster: 'Sey', coffee_name: 'Gichathaini', origin: 'Kenya', roast_level: 'Light', processing: 'Washed', amount_g: 62.5, cost: 18,
  roast_date: null, frozen_start_date: null, frozen_end_date: null, rest_days_low: null, rest_days_high: null, image_url: null, ...over
});
const asSource = <T>(fn: () => T) => withAccount(S.id, fn);
const asViewer = <T>(fn: () => T) => withAccount(V.id, fn);
const copy = (slug: string, force = false) => asViewer(() => copyCoffee(V, S, slug, force));
const viewerCount = () => asViewer(() => (getDb().prepare('SELECT COUNT(*) n FROM coffees').get() as { n: number }).n);
const FILE = 'a'.repeat(64) + '.webp';

describe('copyCoffee', () => {
  it('copies the bean, not the taste', () => {
    const slug = asSource(() => {
      const { slug } = createCoffee(getDb(), base({
        roast_date: '2026-11-01', producer: 'Fam', variety: 'SL28', tasting_notes: 'plum', status: 'archive', moved_date: '2026-11-20'
      } as Partial<NewCoffeeInput>));
      getDb().prepare(`UPDATE coffees SET opened_date = '2026-11-05' WHERE slug = ?`).run(slug);
      return slug;
    });
    const out = copy(slug);
    expect(out).toMatchObject({ ok: true });
    const c = asViewer(() => getCoffeeBySlug(getDb(), (out as { href: string }).href.split('/').pop()!))!;
    expect(c).toMatchObject({ roaster: 'Sey', coffee_name: 'Gichathaini', origin: 'Kenya', processing: 'Washed', roast_level: 'Light', producer: 'Fam', variety: 'SL28', tasting_notes: 'plum', cost: 18, amount_g: 62.5, status: 'backlog', roast_date: null });
    expect((out as { href: string }).href).toBe(`/users/cc-viewer/coffees/${c.slug}`);
    expect(asSource(() => getCoffeeBySlug(getDb(), slug))!.status).toBe('archive');
  });

  it("copies the exact roast number and shows the viewer's own name", () => {
    try {
      asViewer(() => saveRoastLevels(getDb(), new Map([[2, 'Viewer Two']]), 'up'));
      const slug = asSource(() => {
        saveRoastLevels(getDb(), new Map([[1.5, 'Source Secret']]), 'on');
        return createCoffee(getDb(), base({ coffee_name: 'Exact', roast_level: 'Source Secret' })).slug;
      });
      const out = copy(slug) as { href: string };
      const stored = asViewer(() => getDb().prepare(`SELECT roast_degrees, roast_level FROM coffees WHERE slug = ?`).get(out.href.split('/').pop()!));
      expect(stored).toEqual({ roast_degrees: 1.5, roast_level: 'Viewer Two' });
    } finally {
      asViewer(() => saveRoastLevels(getDb(), new Map([[2, 'Nordic']]), 'on'));
      asSource(() => saveRoastLevels(getDb(), new Map([[1.5, 'Nordic Light']]), 'on'));
    }
  });

  it('leaves the rating and comment behind', () => {
    const slug = asSource(() => {
      const made = createCoffee(getDb(), base({ coffee_name: 'Rated' }));
      getDb().prepare(`UPDATE coffees SET rating = 8.5, rating_comment = 'PRIVATE-COMMENT' WHERE id = ?`).run(made.id);
      return made.slug;
    });
    const out = copy(slug) as { href: string };
    const stored = asViewer(() => getDb().prepare(`SELECT rating, rating_comment FROM coffees WHERE slug = ?`).get(out.href.split('/').pop()!));
    expect(stored).toEqual({ rating: null, rating_comment: null });
  });

  it('hidden costs stay hidden', () => {
    const slug = asSource(() => {
      setCostHiding(getDb(), { all: true, backlog: true, stats: false });
      return createCoffee(getDb(), base({ coffee_name: 'Hidden' })).slug;
    });
    const out = copy(slug) as { href: string };
    expect(asViewer(() => getCoffeeBySlug(getDb(), out.href.split('/').pop()!))!.cost).toBeNull();
    asSource(() => setCostHiding(getDb(), { all: false, backlog: false, stats: false }));
  });

  it("uses the visitor's roaster spelling", () => {
    asViewer(() => createCoffee(getDb(), base({ roaster: 'ZED Coffee', coffee_name: 'Other' })));
    const slug = asSource(() => createCoffee(getDb(), base({ roaster: 'Zed', coffee_name: 'Spelling' })).slug);
    const out = copy(slug) as { href: string };
    expect(asViewer(() => getCoffeeBySlug(getDb(), out.href.split('/').pop()!))!.roaster).toBe('ZED Coffee');
  });

  it('warns on the same product URL, force adds anyway', () => {
    asViewer(() => {
      const { slug } = createCoffee(getDb(), base({ roaster: 'X', coffee_name: 'Dupe', product_url: 'https://x.com/products/a/', status: 'archive', moved_date: '2026-10-01' }));
      expect(slug).toBeTruthy();
    });
    const slug = asSource(() => createCoffee(getDb(), base({ roaster: 'Q', coffee_name: 'Dupe2', product_url: 'https://X.com/collections/all/products/a' })).slug);
    const n = viewerCount();
    expect(copy(slug)).toMatchObject({ conflict: { kind: 'coffee', status: 'archive', movedDate: '2026-10-01' } });
    expect(viewerCount()).toBe(n);
    expect(copy(slug, true)).toMatchObject({ ok: true });
    expect(viewerCount()).toBe(n + 1);
  });

  it('falls back to roaster and name', () => {
    asViewer(() => createCoffee(getDb(), base({ roaster: 'Fall', coffee_name: 'Gichathaini' })));
    const slug = asSource(() => createCoffee(getDb(), base({ roaster: 'Fall Coffee', coffee_name: 'gichathaini', product_url: 'https://fall.com/products/g' })).slug);
    expect(copy(slug)).toMatchObject({ conflict: { kind: 'coffee', status: 'backlog' } });
  });

  it('copies the photo file', () => {
    const url = 'https://img.example/p1.jpg';
    const slug = asSource(() => {
      const { slug } = createCoffee(getDb(), base({ coffee_name: 'Photo', image_url: url }));
      curationDb().prepare(`INSERT INTO main.image_copies (url, kind, file) VALUES (?, 'coffees', ?)`).run(url, FILE);
      return slug;
    });
    const p = copyPath(accountImagesRoot(S.id), 'coffees', FILE);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, 'webp');
    const out = copy(slug) as { href: string };
    expect(existsSync(copyPath(accountImagesRoot(V.id), 'coffees', FILE))).toBe(true);
    expect(asViewer(() => getCoffeeBySlug(getDb(), out.href.split('/').pop()!))!.image_copy).toBe(`/users/cc-viewer/img/coffees/${FILE}`);
  });

  it('owner as the visitor: the photo lands in the shared folder and shared curation db', () => {
    const O = { id: createAccount(getSharedDb(), { username: 'cc-owner', role: 'owner' }).id, username: 'cc-owner' };
    const url = 'https://img.example/p-owner.jpg';
    const file = 'c'.repeat(64) + '.webp';
    const slug = asSource(() => {
      const { slug } = createCoffee(getDb(), base({ coffee_name: 'ForOwner', image_url: url }));
      curationDb().prepare(`INSERT INTO main.image_copies (url, kind, file) VALUES (?, 'coffees', ?)`).run(url, file);
      return slug;
    });
    const p = copyPath(accountImagesRoot(S.id), 'coffees', file);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, 'webp');
    const out = withAccount(O.id, () => {
      const r = copyCoffee(O, S, slug, false) as { href: string };
      return {
        r,
        coffee: getCoffeeBySlug(getDb(), r.href.split('/').pop()!),
        row: getSharedDb().prepare(`SELECT file FROM image_copies WHERE url = ? AND kind = 'coffees'`).get(url)
      };
    });
    expect(existsSync(copyPath(sharedImagesRoot(), 'coffees', file))).toBe(true);
    expect(out.row).toEqual({ file });
    expect(out.coffee).toMatchObject({ coffee_name: 'ForOwner', status: 'backlog' });
    expect(existsSync(p)).toBe(true);
    expect(asSource(() => getDb().prepare('SELECT COUNT(*) n FROM coffees WHERE coffee_name = ?').get('ForOwner'))).toEqual({ n: 1 });
  });

  it('missing photo file', () => {
    const url = 'https://img.example/p2.jpg';
    const file = 'b'.repeat(64) + '.webp';
    const slug = asSource(() => {
      const { slug } = createCoffee(getDb(), base({ coffee_name: 'NoFile', image_url: url }));
      curationDb().prepare(`INSERT INTO main.image_copies (url, kind, file) VALUES (?, 'coffees', ?)`).run(url, file);
      return slug;
    });
    expect(copy(slug)).toMatchObject({ ok: true });
    expect(asViewer(() => getDb().prepare(`SELECT 1 FROM image_copies WHERE url = ?`).get(url))).toBeUndefined();
  });

  it('over the limit writes nothing', () => {
    const url = 'https://img.example/p3.jpg';
    const file = 'c'.repeat(64) + '.webp';
    const slug = asSource(() => {
      const { slug } = createCoffee(getDb(), base({ coffee_name: 'Big', image_url: url }));
      curationDb().prepare(`INSERT INTO main.image_copies (url, kind, file) VALUES (?, 'coffees', ?)`).run(url, file);
      return slug;
    });
    const sp = copyPath(accountImagesRoot(S.id), 'coffees', file);
    mkdirSync(dirname(sp), { recursive: true });
    writeFileSync(sp, 'webp');
    updateAccount(getSharedDb(), V.id, { sizeLimitMb: 0 });
    const n = viewerCount();
    expect(() => copy(slug)).toThrow(OverLimitError);
    expect(viewerCount()).toBe(n);
    updateAccount(getSharedDb(), V.id, { sizeLimitMb: 250 });
  });

  it('ignores a row whose file is not a stored copy name', () => {
    const url = 'https://img.example/evil.jpg';
    const slug = asSource(() => {
      const { slug } = createCoffee(getDb(), base({ coffee_name: 'Evil', image_url: url }));
      curationDb().prepare(`INSERT INTO main.image_copies (url, kind, file) VALUES (?, 'coffees', ?)`).run(url, '../evil.webp');
      return slug;
    });
    const outside = copyPath(accountImagesRoot(S.id), 'coffees', '../evil.webp');
    mkdirSync(dirname(outside), { recursive: true });
    writeFileSync(outside, 'x');
    expect(copy(slug)).toMatchObject({ ok: true });
    expect(existsSync(copyPath(accountImagesRoot(V.id), 'coffees', '../evil.webp'))).toBe(false);
    expect(asViewer(() => getDb().prepare(`SELECT 1 FROM image_copies WHERE url = ?`).get(url))).toBeUndefined();
  });

  it('unknown slug', () => {
    expect(copy('nope')).toBeNull();
  });
});
