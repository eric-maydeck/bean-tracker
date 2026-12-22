import { coffeeHaystack, matchQuery, type SearchRow } from './coffeeSearch.ts';

const inflight = new Map<string, Promise<SearchRow[]>>();

/** Fresh rows on each call (callers fetch on every focus, so a coffee added or edited shows next time); concurrent calls per account home share one request. */
export function loadSearchRows(home: string, fetcher: typeof fetch = fetch): Promise<SearchRow[]> {
	let p = inflight.get(home);
	if (!p) {
		p = (async () => {
			const res = await fetcher(`${home}/api/coffees/search`);
			if (!res.ok) throw new Error(`search ${res.status}`);
			return ((await res.json()) as { coffees: SearchRow[] }).coffees;
		})().finally(() => inflight.delete(home));
		inflight.set(home, p);
	}
	return p;
}

const STATUS = { open: 0, backlog: 1, archive: 2 } as const;

export function rankResults(rows: SearchRow[], query: string, limit = 8): { shown: SearchRow[]; total: number; fuzzy: Set<string> } {
	const hits = rows.flatMap((r) => {
		const m = matchQuery(coffeeHaystack(r), query);
		return m ? [{ r, fz: m === 'fuzzy' }] : [];
	});
	hits.sort((a, b) => +a.fz - +b.fz || STATUS[a.r.status] - STATUS[b.r.status] || a.r.coffee_name.localeCompare(b.r.coffee_name));
	return { shown: hits.slice(0, limit).map((h) => h.r), total: hits.length, fuzzy: new Set(hits.filter((h) => h.fz).map((h) => h.r.slug)) };
}

type Data = { home?: string | null; accountHome?: string | null; visible?: string[] | null; signedIn?: boolean };

/** The account to search, or null to hide the box (spec 5, "Which account"). */
export function searchHome(data: Data, onAccountPage: boolean): string | null {
	if (onAccountPage) return data.visible?.includes('coffees') ? (data.home ?? null) : null;
	return data.signedIn ? (data.accountHome ?? null) : null;
}

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** `text` split into runs, the ones containing a typed word marked (accents and case ignored). */
export function highlight(text: string, query: string): { t: string; m: boolean }[] {
	const words = fold(query).split(/\s+/).filter(Boolean);
	const on = new Array<boolean>(text.length).fill(false);
	// ponytail: folds per UTF-16 unit; a char whose fold changes length (rare, or an emoji's surrogate pair) leaves the whole text unmarked.
	const f = [...text].map((c) => fold(c));
	if (f.some((c) => c.length !== 1)) return [{ t: text, m: false }];
	const folded = f.join('');
	for (const w of words) for (let i = folded.indexOf(w); i >= 0; i = folded.indexOf(w, i + 1)) on.fill(true, i, i + w.length);
	const out: { t: string; m: boolean }[] = [];
	for (let i = 0; i < text.length; i++) {
		if (out.length && out.at(-1)!.m === on[i]) out.at(-1)!.t += text[i];
		else out.push({ t: text[i], m: on[i] });
	}
	return out.length ? out : [{ t: text, m: false }];
}
