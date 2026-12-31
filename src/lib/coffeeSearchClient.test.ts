import { describe, expect, it, vi } from 'vitest';
import { highlight, loadSearchRows, rankResults, searchHome } from './coffeeSearchClient.ts';
import type { SearchRow } from './coffeeSearch.ts';

const row = (slug: string, o: Partial<SearchRow> = {}): SearchRow => ({ slug, roaster: 'Ceto', coffee_name: slug, status: 'open', image: null, ...o });
const ok = (rows: SearchRow[]) => vi.fn(async () => ({ ok: true, json: async () => ({ coffees: rows }) }) as Response);

describe('loadSearchRows', () => {
	it('shares an in-flight request per account home, and refetches once it settles', async () => {
		const f = ok([row('a')]);
		const [a, b] = await Promise.all([loadSearchRows('/users/a1', f), loadSearchRows('/users/a1', f)]);
		expect(a).toBe(b);
		expect(f).toHaveBeenCalledTimes(1);
		expect(f).toHaveBeenCalledWith('/users/a1/api/coffees/search');
		await loadSearchRows('/users/a1', f);
		await loadSearchRows('/users/b1', f);
		expect(f).toHaveBeenCalledTimes(3);
	});
	it('does not cache a failure', async () => {
		const bad = vi.fn(async () => ({ ok: false }) as Response);
		await expect(loadSearchRows('/users/c1', bad)).rejects.toThrow();
		const good = ok([row('a')]);
		expect(await loadSearchRows('/users/c1', good)).toHaveLength(1);
		const boom = vi.fn(async () => { throw new Error('net'); });
		await expect(loadSearchRows('/users/c2', boom)).rejects.toThrow('net');
		await loadSearchRows('/users/c2', good);
		expect(good).toHaveBeenCalledTimes(2);
	});
});

describe('rankResults', () => {
	it('orders exact before fuzzy, then status, then name, and caps', () => {
		const rows = [
			row('z-archive', { status: 'archive', coffee_name: 'Mugaya A' }),
			row('b-backlog', { status: 'backlog', coffee_name: 'Mugaya B' }),
			row('a-open', { status: 'open', coffee_name: 'Mugaya Z' }),
			row('m-open', { status: 'open', coffee_name: 'Mugaya M' }),
			row('typo', { status: 'open', coffee_name: 'Mugayo' }),
			...Array.from({ length: 5 }, (_, i) => row(`x${i}`, { status: 'archive', coffee_name: `Mugaya X${i}` })),
			row('other', { coffee_name: 'Nothing' })
		];
		const r = rankResults(rows, 'mugaya');
		expect(r.total).toBe(10);
		expect(r.shown).toHaveLength(8);
		expect(r.shown.slice(0, 4).map((x) => x.slug)).toEqual(['m-open', 'a-open', 'b-backlog', 'z-archive']);
		expect(r.fuzzy.has('typo')).toBe(true);
		expect(r.shown.at(-1)!.slug).not.toBe('typo');
		expect(r.fuzzy.size).toBe(1);
	});
});

describe('searchHome', () => {
	it('uses the viewed account when coffees are visible', () => {
		expect(searchHome({ home: '/users/a', visible: ['coffees'] }, true)).toBe('/users/a');
		expect(searchHome({ home: '/users/a', visible: ['stats'] }, true)).toBeNull();
	});
	it('off account pages uses the signed-in home', () => {
		expect(searchHome({ accountHome: '/users/me', signedIn: true }, false)).toBe('/users/me');
		expect(searchHome({ accountHome: null, signedIn: false }, false)).toBeNull();
	});
});

describe('highlight', () => {
	it('marks matched words, accent-insensitive', () => {
		expect(highlight('Café Mugaya', 'cafe mug')).toEqual([{ t: 'Café', m: true }, { t: ' ', m: false }, { t: 'Mug', m: true }, { t: 'aya', m: false }]);
		expect(highlight('Plain', '')).toEqual([{ t: 'Plain', m: false }]);
	});
});
