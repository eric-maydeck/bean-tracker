import { describe, expect, it } from 'vitest';
import { likeGap } from './components/deltaColor';
import {
	SCALE_PRESETS,
	aboveMaxText,
	averageText,
	bqRatingText,
	customScaleError,
	fromTen,
	gapText,
	isOnScale,
	ratingInputValue,
	scaleKey,
	siteRatingText,
	sliderMarks,
	snapToScale,
	toTen,
	type Scale
} from './rating';

const ten = SCALE_PRESETS['10'];
const scale = (min: number, max: number, step: number): Scale => ({ min, max, step });

describe('conversion', () => {
	it('stores on 10 and reads back', () => {
		expect(toTen(8, 10)).toBe(8);
		expect(toTen(4, 5)).toBe(8);
		expect(toTen(85, 100)).toBe(8.5);
		expect(fromTen(8.5, 100)).toBe(85);
	});

	it('never loses the entered number, whatever scale it was shown on in between', () => {
		const scales = [...Object.values(SCALE_PRESETS), scale(0, 5, 0.75), scale(0, 7, 0.25)];
		for (const own of scales) {
			const values: number[] = [];
			for (let i = 0; own.min + i * own.step < own.max - 1e-9; i++) values.push(+(own.min + i * own.step).toFixed(2));
			values.push(own.max);
			for (const v of values) {
				const stored = toTen(v, own.max);
				for (const other of scales) {
					const text = siteRatingText(stored, other);
					// A real 0 stays 0, even where the scale starts above it.
					expect(stored === 0 ? text === '0' : isOnScale(Number(text), other), `${v} of ${own.max} as ${text}`).toBe(true);
				}
				expect(siteRatingText(stored, own), `${v} of ${own.max}`).toBe(String(v));
			}
		}
	});
});

describe('isOnScale', () => {
	it('accepts the minimum plus whole steps, and the maximum', () => {
		expect(isOnScale(0.3, scale(0, 1, 0.1))).toBe(true);
		expect(isOnScale(5, scale(0, 5, 0.75))).toBe(true);
		expect(isOnScale(4.75, scale(0, 5, 0.75))).toBe(false);
		expect(isOnScale(0, ten)).toBe(false);
		expect(isOnScale(10.5, ten)).toBe(false);
		expect(isOnScale(NaN, ten)).toBe(false);
	});
});

describe('snapToScale', () => {
	it('gives the nearest valid rating, clamped and without float noise', () => {
		expect(snapToScale(8.6, ten)).toBe(8.5);
		expect(snapToScale(4.9, scale(0, 5, 0.75))).toBe(5);
		expect(snapToScale(-3, ten)).toBe(1);
		expect(snapToScale(0.31, scale(0, 1, 0.1))).toBe(0.3);
	});

	it('leaves every valid rating of a fine scale as it is', () => {
		for (const s of [scale(0, 1000, 0.1), scale(0, 1, 0.0001)]) {
			const off = Array.from({ length: 10001 }, (_, i) => +(i * s.step).toFixed(4))
				.filter((v) => snapToScale(v, s) !== v || !isOnScale(v, s));
			expect(off).toEqual([]);
		}
	});
});

describe('customScaleError', () => {
	it('passes a good scale', () => {
		expect(customScaleError(scale(0, 7, 0.25))).toBeNull();
		expect(customScaleError(scale(0, 1, 0.1))).toBeNull();
	});

	it('has its own message for each broken rule', () => {
		const bad = [
			scale(-1, 5, 1),
			scale(5, 5, 1),
			scale(0, 1001, 1),
			scale(0, 5, 0),
			scale(0, 5, 0.75),
			scale(0, 1000, 0.05),
			scale(NaN, 5, 1)
		].map(customScaleError);
		expect(bad.every(Boolean)).toBe(true);
		expect(new Set(bad).size).toBe(bad.length);
		expect(customScaleError(scale(0, Infinity, 1))).toBe(bad.at(-1));
		expect(customScaleError(scale(0, 5, NaN))).toBe(bad.at(-1));
		expect(customScaleError(scale(0, 5, 1e9))).toBe(bad[4]);
	});
});

describe('scaleKey and ratingInputValue', () => {
	const f = (s: Scale, zeroIsScore = false) => ({ scale: s, zeroIsScore });

	it('names a scale by its three numbers', () => {
		expect(scaleKey(ten)).toBe('1-10-0.5');
	});

	it('starts the box on the step nearest the stored rating', () => {
		expect(ratingInputValue(8.3, f(ten))).toBe('8.5');
		expect(ratingInputValue(8.5, f(SCALE_PRESETS['100']))).toBe('85');
		expect(ratingInputValue(null, f(ten))).toBe('');
	});

	it('shows a stored 0 only where 0 is a score', () => {
		expect(ratingInputValue(0, f(scale(0, 5, 1), true))).toBe('0');
		expect(ratingInputValue(0, f(scale(0, 5, 1)))).toBe('');
		expect(ratingInputValue(0, f(ten, true))).toBe('');
	});
});

describe('formatting', () => {
	it('rounds a site rating to the shown step, never to 0 when above it', () => {
		expect(siteRatingText(8.6, ten)).toBe('8.5');
		expect(siteRatingText(8.5, SCALE_PRESETS['100'])).toBe('85');
		expect(siteRatingText(0.1, scale(0, 10, 1))).toBe('1');
		expect(siteRatingText(0, scale(0, 10, 1))).toBe('0');
		expect(siteRatingText(0, ten)).toBe('0');
	});

	it('keeps a BQ rating off the step grid', () => {
		expect(bqRatingText(7.75, 10)).toBe('7.75');
		expect(bqRatingText(8, 10)).toBe('8');
		expect(bqRatingText(7.77, 100)).toBe('77.7');
		expect(bqRatingText(7.5, 5)).toBe('3.75');
	});

	it('picks an average and gap precision by the maximum', () => {
		expect(averageText(8.24, 10)).toBe('8.2');
		expect(averageText(8.24, 5)).toBe('4.12');
		expect(averageText(8.24, 100)).toBe('82');
		expect(gapText(0.4, 10)).toBe('+0.4');
		expect(gapText(-0.4, 5)).toBe('−0.20');
		expect(gapText(0.4, 100)).toBe('+4');
		expect(gapText(0.01, 10)).toBe('0.0');
		expect(gapText(0.4, 10)).toBe(likeGap(0.4));
	});
});

describe('slider marks', () => {
	it('numbers a wide interval and notches a narrower one', () => {
		const half = sliderMarks(ten);
		expect(half.labeled).toEqual([1, 2, 4, 6, 8, 10]);
		expect(half.small.slice(0, 5)).toEqual([1.5, 2.5, 3, 3.5, 4.5]);
		const five = sliderMarks(SCALE_PRESETS['5']);
		expect(five.labeled).toEqual([1, 2, 3, 4, 5]);
		expect(five.small).toHaveLength(12);
		const hundred = sliderMarks(SCALE_PRESETS['100']);
		expect(hundred.labeled).toEqual([1, 20, 40, 60, 80, 100]);
		expect(hundred.small).toEqual([5, 10, 15, 25, 30, 35, 45, 50, 55, 65, 70, 75, 85, 90, 95]);
		expect(sliderMarks(scale(0, 10, 0.25)).small.slice(0, 3)).toEqual([0.5, 1, 1.5]);
	});

	it('has about half the short notches for a narrow slider', () => {
		expect(sliderMarks(ten).few).toEqual([3, 5, 7, 9]);
		expect(sliderMarks(SCALE_PRESETS['100']).few).toEqual([10, 30, 50, 70, 90]);
		expect(sliderMarks(scale(0, 100, 5)).few).toEqual([10, 30, 50, 70, 90]);
	});

	it('falls back to every n-th step where no round interval fits', () => {
		const m = sliderMarks(scale(0, 5, 0.75));
		expect(m.labeled).toEqual([0, 1.5, 3, 4.5, 5]);
		expect(m.small).toEqual([0.75, 2.25, 3.75]);
	});

	it('stays short on a scale with thousands of steps', () => {
		const m = sliderMarks(scale(0, 1000, 0.1));
		expect(m.small.length + m.labeled.length).toBeLessThanOrEqual(23);
		expect(m.labeled).toEqual([0, 200, 400, 600, 800, 1000]);
	});

	it('never marks a tiny scale twice', () => {
		const { small, labeled } = sliderMarks(scale(0, 0.00001, 0.000001));
		const all = [...small, ...labeled];
		expect(new Set(all).size).toBe(all.length);
	});

	it('only marks real ratings', () => {
		for (const s of [...Object.values(SCALE_PRESETS), scale(0, 5, 0.75), scale(0.1, 0.8, 0.1)]) {
			const { small, labeled } = sliderMarks(s);
			for (const v of [...small, ...labeled]) {
				expect(isOnScale(v, s), `${v} on ${s.min}-${s.max}`).toBe(true);
				expect(String(v).length, `${v} has no float noise`).toBeLessThanOrEqual(5);
			}
		}
	});
});

it('says which maximum an imported rating is above', () => {
	expect(aboveMaxText(7, 5, true)).toBe('Your export has a rating of 7, above the maximum you set (5), so it counts as 5. Raise the maximum, then import again.');
	expect(aboveMaxText(7.5, 5, false)).toBe("Your export has a rating of 7.5, above BQ's maximum (5), so it counts as 5. Raise the maximum, then import again.");
});
