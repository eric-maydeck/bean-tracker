// A grinder's burr sets and dated default. A brew with nothing ticked counts under the default on
// its day; null is the stock burrs, the days no named set covers. Pure: the edit form imports it.

export interface BurrDefault {
	burrs: string | null;
	/** YYYY-MM-DD; null = from the beginning */
	from: string | null;
}

export interface GrinderBurrs {
	sets: string[];
	/** sorted by `from`, null first */
	history: BurrDefault[];
}

/** Sorts, and drops entries that change nothing (a leading stock entry included). */
export function tidy(history: BurrDefault[]): BurrDefault[] {
	const sorted = history.toSorted((a, b) => ((a.from ?? '') < (b.from ?? '') ? -1 : 1));
	return sorted.filter((e, i) => e.burrs !== (sorted[i - 1]?.burrs ?? null));
}

export function defaultOn(history: BurrDefault[], date: string): string | null {
	return history.findLast((e) => e.from === null || e.from <= date)?.burrs ?? null;
}

export function stockListed(history: BurrDefault[]): boolean {
	return history[0]?.from !== null || history.some((e) => e.burrs === null);
}

export function withDefault(history: BurrDefault[], burrs: string | null, from: string | null): BurrDefault[] {
	const kept = from === null ? [] : history.filter((e) => e.from !== from);
	return tidy([...kept, { burrs, from }]);
}

export function withoutSet(g: GrinderBurrs, name: string): GrinderBurrs {
	return { sets: g.sets.filter((s) => s !== name), history: tidy(g.history.filter((e) => e.burrs !== name)) };
}

export function withoutStock(history: BurrDefault[]): BurrDefault[] {
	const named = history.filter((e) => e.burrs !== null);
	return tidy(named.map((e, i) => (i === 0 ? { ...e, from: null } : e)));
}

export function withStockNamed(g: GrinderBurrs, name: string): GrinderBurrs {
	const whole = g.history[0]?.from === null ? g.history : [{ burrs: null, from: null }, ...g.history];
	return {
		sets: g.sets.includes(name) ? g.sets : [...g.sets, name],
		history: tidy(whole.map((e) => ({ ...e, burrs: e.burrs ?? name })))
	};
}
