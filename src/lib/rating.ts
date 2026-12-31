import { signed } from '#lib/components/deltaColor.ts';

// Bean Conqueror's rating scale is 0-10; it may become per-account later.
export const RATING_MAX = 10;
export const COMMENT_MAX = 2000;
// The comment boxes show their counter from here.
export const COMMENT_COUNT_FROM = 1900;

/** Two rating boxes holding the same thing: "4" and "4.0" are. */
export const sameNumber = (a: string, b: string): boolean => a === b || (a !== '' && b !== '' && Number(a) === Number(b));

// Ratings are stored on 10 at full precision; a scale's minimum never affects conversion.
export type Scale = { min: number; max: number; step: number };
export type BqScale = { max: number; step: number };

export const SCALE_PRESETS: { '10': Scale; '5': Scale; '100': Scale } = {
	'10': { min: 1, max: 10, step: 0.5 },
	'5': { min: 1, max: 5, step: 0.25 },
	'100': { min: 1, max: 100, step: 1 }
};

export const BQ_STEPS = [1, 0.75, 0.5, 0.25, 0.1] as const;

// How far off a whole number of steps still counts as on it (float noise).
const EPS = 1e-6;
const clean = (x: number) => +x.toFixed(10);

export const toTen = (value: number, max: number): number => (value * RATING_MAX) / max;
export const fromTen = (stored: number, max: number): number => (stored * max) / RATING_MAX;

/** The coffee form's Rating group: what the inputs need and what they start with. */
export type RatingField = { scale: Scale; zeroIsScore: boolean; value: string; comment: string };

export const offScaleText = ({ min, max, step }: Scale): string => `Use ${min} to ${max} in steps of ${step}.`;

/** Valid ratings are the minimum plus whole steps, and always the maximum. */
export function isOnScale(value: number, { min, max, step }: Scale): boolean {
	const steps = (value - min) / step;
	if (Math.abs(value - max) / step <= EPS) return true;
	return value < max && steps > -EPS && Math.abs(steps - Math.round(steps)) <= EPS;
}

export function snapToScale(value: number, { min, max, step }: Scale): number {
	const v = Math.min(max, Math.max(min, value));
	const below = min + Math.floor((v - min) / step) * step;
	const above = Math.min(max, below + step);
	return clean(above - v <= v - below + EPS * step ? above : below);
}

export function customScaleError({ min, max, step }: Scale): string | null {
	if (![min, max, step].every(Number.isFinite)) return 'Minimum, maximum and step must all be numbers.';
	if (min < 0) return 'The minimum must be 0 or more.';
	if (max <= min) return 'The maximum must be above the minimum.';
	if (max > 1000) return 'The maximum can be at most 1,000.';
	if (step <= 0) return 'The step must be above 0.';
	const steps = (max - min) / step;
	if (steps > 10000 + EPS) return 'That step is too small: a scale can have at most 10,000 steps.';
	if (steps < 1 - EPS || Math.abs(steps - Math.round(steps)) > EPS) return 'The step must divide the range exactly.';
	return null;
}

/** Posted with every rating, so one typed on a scale that changed since is refused. */
export const scaleKey = ({ min, max, step }: Scale): string => `${min}-${max}-${step}`;

/** What the rating box starts with; posting it back leaves the stored rating alone. */
export function ratingInputValue(stored: number | null, f: { scale: Scale; zeroIsScore: boolean }): string {
	// A stored 0 is a rating only where 0 is a score.
	if (stored === null || (stored === 0 && !(f.zeroIsScore && f.scale.min === 0))) return '';
	return siteRatingText(stored, f.scale);
}

/** A site rating, rounded to the step of the scale it is shown on. A real 0 stays 0; above 0 never shows as 0. */
export function siteRatingText(stored: number, s: Scale): string {
	if (stored === 0) return '0';
	return String(snapToScale(fromTen(stored, s.max), s) || s.step);
}

/** A BQ rating (bean or brew) is not rounded to a step. */
export const bqRatingText = (stored: number, max: number): string =>
	String(+fromTen(stored, max).toFixed(max <= 10 ? 2 : 1));

const averageDecimals = (max: number) => (max <= 5 ? 2 : max < 100 ? 1 : 0);

export const averageText = (stored: number, max: number): string =>
	fromTen(stored, max).toFixed(averageDecimals(max));

/** Signed like the site's other gaps: a true minus, and no sign on a gap that rounds to 0. */
export const gapText = (gap: number, max: number): string => signed(fromTen(gap, max), averageDecimals(max));

/** Slider notches: short ones at a round interval (`few`: a wider one, for a narrow slider), long numbered ones at a wider one still. */
export function sliderMarks(s: Scale): { small: number[]; few: number[]; labeled: number[] } {
	const { min, max, step } = s;
	// An endless maximum keeps a maximum that is off the step grid from counting as a round mark.
	const onGrid = (v: number) => isOnScale(v, { min, max: Infinity, step });
	const every = (limit: number): number[] => {
		const intervals = [step];
		for (let p = 10 ** Math.floor(Math.log10(step)); p <= max; p *= 10)
			intervals.push(...[p, 2 * p, 5 * p].filter((i) => i > step));
		for (const i of intervals) {
			const first = Math.ceil(min / i - EPS);
			const count = Math.floor(max / i + EPS) - first + 1;
			if (count < 2 || count > limit) continue;
			const marks = Array.from({ length: count }, (_, n) => clean((first + n) * i));
			if (marks.every(onGrid)) return marks;
		}
		const steps = Math.floor((max - min) / step + EPS);
		const n = Math.floor(steps / limit) + 1;
		return Array.from({ length: Math.floor(steps / n) + 1 }, (_, k) => clean(min + k * n * step));
	};
	const gap = ((max - min) / 12) * (1 - EPS);
	const labeled = [min, ...every(6).filter((v) => v - min >= gap && max - v >= gap), max];
	const short = (limit: number) => every(limit).filter((v) => !labeled.includes(v));
	return { small: short(21), few: short(11), labeled };
}

/** A rating in the last export above the BQ maximum in use (the person's own, or BQ's). */
export const aboveMaxText = (rating: number, max: number, setByYou: boolean): string =>
	`Your export has a rating of ${rating}, above ${setByYou ? 'the maximum you set' : "BQ's maximum"} (${max}), so it counts as ${max}. Raise the maximum, then import again.`;
