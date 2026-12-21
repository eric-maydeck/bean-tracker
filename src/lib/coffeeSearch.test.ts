import { describe, expect, it } from 'vitest';
import { coffeeHaystack, matchQuery, matchesQuery } from './coffeeSearch';

const mugaya = coffeeHaystack({
	roaster: 'Ceto',
	coffee_name: 'Mugaya AA',
	origin: 'Kenya',
	processing: 'Washed',
	decaf: 0
});

describe('matchQuery', () => {
	it('matches words in any order, case-insensitive, as substrings', () => {
		for (const q of ['ceto mugaya', 'mugaya ceto', 'MUG']) expect(matchQuery(mugaya, q)).toBe('exact');
		expect(matchQuery(mugaya, 'ceto banana')).toBeNull();
		expect(matchQuery(mugaya, '')).toBe('exact');
		expect(matchQuery(mugaya, '   ')).toBe('exact');
	});

	it('tolerates one typo per word of 4+ letters', () => {
		for (const q of ['mugya ceto', 'mugyaa', 'mgaya', 'mugaay']) {
			expect(matchQuery(mugaya, q)).toBe('fuzzy');
		}
		expect(matchQuery(mugaya, 'mud')).toBeNull();
		const guji = coffeeHaystack({ roaster: 'X', coffee_name: 'Ethiopia Guji' });
		expect(matchQuery(guji, 'etiopia')).toBe('fuzzy');
	});

	it('folds accents on both sides', () => {
		const h = coffeeHaystack({ roaster: 'X', coffee_name: 'Y', region: 'La Convención, Cusco' });
		expect(matchQuery(h, 'convencion')).toBe('exact');
		expect(matchQuery(h, 'CONVENCIÓN')).toBe('exact');
	});

	it('treats query characters literally', () => {
		const h = coffeeHaystack({ roaster: 'XLIII', coffee_name: 'Nueva Alianza Sidra #4736' });
		expect(matchesQuery(h, '#4736')).toBe(true);
		for (const q of ['+', '(', '.*']) expect(() => matchesQuery(h, q)).not.toThrow();
	});
});

describe('coffeeHaystack', () => {
	it('includes decaf flag and detail fields', () => {
		const base = { roaster: 'R', coffee_name: 'N' };
		expect(coffeeHaystack({ ...base, decaf: 1 })).toContain('decaf');
		expect(coffeeHaystack({ ...base, decaf: 0 })).toContain('caffeinated');
		const h = coffeeHaystack({ ...base, tasting_notes: 'jammy', producer: 'Pedro', farm: 'Finca Z', variety: 'Gesha' });
		for (const w of ['jammy', 'pedro', 'finca z', 'gesha']) expect(h.toLowerCase()).toContain(w);
	});
});
