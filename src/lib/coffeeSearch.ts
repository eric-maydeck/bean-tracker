export type SearchableCoffee = {
	roaster: string;
	coffee_name: string;
	origin?: string | null;
	region?: string | null;
	producer?: string | null;
	farm?: string | null;
	variety?: string | null;
	processing?: string | null;
	roast_level?: string | null;
	tasting_notes?: string | null;
	decaf?: number | boolean | null;
};

export function coffeeHaystack(c: SearchableCoffee): string {
	return [
		c.roaster,
		c.coffee_name,
		c.origin,
		c.region,
		c.producer,
		c.farm,
		c.variety,
		c.processing,
		c.roast_level,
		c.tasting_notes,
		c.decaf ? 'decaf' : 'caffeinated'
	]
		.filter(Boolean)
		.join(' ');
}

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Optimal-string-alignment distance (insert, delete, substitute, adjacent swap). */
function osa(a: string, b: string): number {
	const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i]);
	for (let j = 1; j <= b.length; j++) d[0][j] = j;
	for (let i = 1; i <= a.length; i++) {
		for (let j = 1; j <= b.length; j++) {
			const cost = a[i - 1] === b[j - 1] ? 0 : 1;
			d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
			if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
				d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
			}
		}
	}
	return d[a.length][b.length];
}

export function matchQuery(haystack: string, query: string): 'exact' | 'fuzzy' | null {
	const h = fold(haystack);
	const words = fold(query).split(/\s+/).filter(Boolean);
	const hWords = h.split(/[^\p{L}\p{N}#]+/u).filter(Boolean);
	let fuzzy = false;
	for (const w of words) {
		if (h.includes(w)) continue;
		const hit =
			w.length >= 4 &&
			hWords.some((hw) =>
				[w.length - 1, w.length, w.length + 1].some(
					(n) => hw.length >= n && osa(w, hw.slice(0, n)) <= 1
				)
			);
		if (!hit) return null;
		fuzzy = true;
	}
	return fuzzy ? 'fuzzy' : 'exact';
}

export const matchesQuery = (haystack: string, query: string): boolean =>
	matchQuery(haystack, query) !== null;

export type SearchRow = SearchableCoffee & {
	slug: string;
	status: 'backlog' | 'open' | 'archive';
	image: { src: string; fill: string } | null;
};
