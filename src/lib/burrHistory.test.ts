import { describe, expect, it } from 'vitest';
import {
	defaultOn,
	periods,
	withFrom,
	withoutPeriod,
	stockListed,
	withDefault,
	withoutSet,
	withoutStock,
	withStockNamed,
	type BurrDefault
} from './burrHistory';

const h: BurrDefault[] = [
	{ burrs: 'A', from: null },
	{ burrs: 'B', from: '2026-03-10' }
];
const aba: BurrDefault[] = [...h, { burrs: 'A', from: '2026-05-01' }];

describe('burr history', () => {
	it('finds the default on a day', () => {
		expect(defaultOn([], '2026-01-01')).toBeNull();
		expect(defaultOn(h, '2026-03-09')).toBe('A');
		expect(defaultOn(h, '2026-03-10')).toBe('B');
		expect(defaultOn([{ burrs: 'B', from: '2026-03-10' }], '2026-03-09')).toBeNull(); // stock before it
	});

	it('knows whether stock is listed', () => {
		expect([stockListed([]), stockListed(h), stockListed([{ burrs: 'B', from: '2026-03-10' }])]).toEqual([true, false, true]);
		expect(stockListed([...h, { burrs: null, from: '2026-04-01' }])).toBe(true);
	});

	it('sets a default', () => {
		expect(withDefault(h, 'C', null)).toEqual([{ burrs: 'C', from: null }]);
		expect(withDefault(h, 'C', '2026-03-10')).toEqual([h[0], { burrs: 'C', from: '2026-03-10' }]); // same date replaces
		expect(withDefault(h, 'B', '2026-04-01')).toEqual(h); // no change of set, no entry
	});

	it('keeps later entries and stays sorted', () => {
		expect(withDefault(h, 'B', '2026-02-01')).toEqual([h[0], { burrs: 'B', from: '2026-02-01' }]);
		expect(withDefault(h, 'C', '2026-02-01')).toEqual([h[0], { burrs: 'C', from: '2026-02-01' }, h[1]]);
	});

	it('goes back to stock from a date', () => {
		expect(withDefault(h, null, '2026-04-01')).toEqual([...h, { burrs: null, from: '2026-04-01' }]);
	});

	it('drops a leading stock entry', () => {
		expect(withDefault(h, null, null)).toEqual([]);
		expect(withDefault([], null, '2026-04-01')).toEqual([]);
	});

	it('removes a set', () => {
		expect(withoutSet({ sets: ['A', 'B'], history: h }, 'B')).toEqual({ sets: ['A'], history: [h[0]] });
		expect(withoutSet({ sets: ['A'], history: [h[0]] }, 'A')).toEqual({ sets: [], history: [] });
	});

	it('leaves the removed first set on stock, not the next set', () => {
		expect(withoutSet({ sets: ['A', 'B'], history: h }, 'A')).toEqual({ sets: ['B'], history: [h[1]] });
	});

	it('merges the entries either side of a removed set', () => {
		expect(withoutSet({ sets: ['A', 'B'], history: aba }, 'B')).toEqual({ sets: ['A'], history: [h[0]] });
	});

	it('removes stock days', () => {
		expect(withoutStock([{ burrs: 'B', from: '2026-03-10' }])).toEqual([{ burrs: 'B', from: null }]);
		expect(withoutStock([])).toEqual([]);
		expect(withoutStock([...h, { burrs: null, from: '2026-04-01' }, { burrs: 'B', from: '2026-05-01' }])).toEqual(h);
	});

	it('names stock burrs', () => {
		expect(withStockNamed({ sets: [], history: [] }, 'A')).toEqual({ sets: ['A'], history: [{ burrs: 'A', from: null }] });
		expect(withStockNamed({ sets: ['B'], history: [{ burrs: 'B', from: '2026-03-10' }] }, 'A')).toEqual({ sets: ['B', 'A'], history: h });
	});

	it('gives the name later stock days too, and may name an existing set', () => {
		const history: BurrDefault[] = [{ burrs: 'B', from: '2026-03-10' }, { burrs: null, from: '2026-04-01' }];
		expect(withStockNamed({ sets: ['A', 'B'], history }, 'A')).toEqual({
			sets: ['A', 'B'],
			history: [...h, { burrs: 'A', from: '2026-04-01' }]
		});
	});

	it('does not mutate its input', () => {
		const history: BurrDefault[] = [{ burrs: 'B', from: '2026-03-10' }, { burrs: null, from: '2026-04-01' }];
		const g = { sets: ['B'], history };
		const before = structuredClone(g);
		withDefault(history, 'C', '2026-01-01');
		withoutSet(g, 'B');
		withoutStock(history);
		withStockNamed(g, 'A');
		expect(g).toEqual(before);
	});
});

describe('burr history periods', () => {
	const late: BurrDefault[] = [{ burrs: 'A', from: '2026-03-10' }];

	it('shows the stock days before the first dated entry', () => {
		expect(periods(late)).toEqual([{ burrs: null, from: null }, ...late]);
		expect(periods(aba)).toEqual(aba);
		expect(periods([])).toEqual([{ burrs: null, from: null }]);
	});

	it('moves the day a period starts', () => {
		expect(withFrom(late, 1, '2026-04-01')).toEqual([{ burrs: 'A', from: '2026-04-01' }]);
		expect(withFrom(h, 1, '2026-04-01')).toEqual([{ burrs: 'A', from: null }, { burrs: 'B', from: '2026-04-01' }]);
	});

	it('gives a removed period to the one after it', () => {
		expect(withoutPeriod(late, 0)).toEqual([{ burrs: 'A', from: null }]); // the stock days
		expect(withoutPeriod(aba, 1)).toEqual([{ burrs: 'A', from: null }]); // A either side merges
		expect(withoutPeriod(aba, 0)).toEqual([{ burrs: 'B', from: null }, { burrs: 'A', from: '2026-05-01' }]);
	});
});
