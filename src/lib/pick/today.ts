import type { D20Pose, Game, GameRules, Held, PickResult, PickToday, Slot } from './types';

export function freshToday(date: string, game: Game = 'd20'): PickToday {
	return { v: 1, date, out: [], brewed: [], game, board: null, result: null, wheelAngle: 0, d20Pose: null };
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isInts = (x: unknown): x is number[] => Array.isArray(x) && x.every((n) => Number.isInteger(n));
const isNums = (x: unknown, len: number) => Array.isArray(x) && x.length === len && x.every((n) => typeof n === 'number' && Number.isFinite(n));

function validSlot(s: unknown): s is Slot {
	if (!isObj(s) || !Number.isInteger(s.n)) return false;
	if (s.kind === 'item') return Number.isInteger(s.id);
	return s.kind === 'success' || s.kind === 'fail' || s.kind === 'crossed';
}

function validResult(r: unknown): r is PickResult {
	return isObj(r) && Number.isInteger(r.id) && (r.via === 'normal' || r.via === 'success' || r.via === 'fail')
		&& (r.n === undefined || Number.isInteger(r.n));
}

const validHeld = (h: unknown): h is Held => isObj(h) && typeof h.name === 'string' && (h.ref === undefined || typeof h.ref === 'string');

/** State saved before the engine took any item: a slot or result named its coffee `coffeeId`, and a coffee slot's kind was 'coffee'. */
// ponytail: delete once a day has passed after this release (stored state is dropped on a new day).
function renamed(x: unknown): unknown {
	if (!isObj(x) || !('coffeeId' in x)) return x;
	const { coffeeId, ...rest } = x;
	return { ...rest, id: coffeeId, ...(rest.kind === 'coffee' ? { kind: 'item' } : {}) };
}

function parseResult(raw: unknown): PickResult | null {
	const r = renamed(raw);
	if (!validResult(r)) return null;
	const { pair, ...rest } = r;
	return validHeld(pair) ? r : rest;
}

function validPose(p: unknown): p is D20Pose {
	return isObj(p) && isNums(p.pos, 3) && isNums(p.quat, 4) && Number.isInteger(p.sym) && typeof p.lensAngle === 'number';
}

export function parseToday(raw: unknown): PickToday | null {
	if (!isObj(raw) || raw.v !== 1) return null;
	if (typeof raw.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.date)) return null;
	if (!isInts(raw.out) || !isInts(raw.brewed)) return null;
	if (raw.game !== 'wheel' && raw.game !== 'd20') return null;
	const board = Array.isArray(raw.board) ? raw.board.map(renamed) : null;
	return {
		v: 1,
		date: raw.date,
		out: raw.out,
		brewed: raw.brewed,
		game: raw.game,
		board: board?.every(validSlot) ? board : null,
		result: parseResult(raw.result),
		wheelAngle: typeof raw.wheelAngle === 'number' && Number.isFinite(raw.wheelAngle) ? raw.wheelAngle : 0,
		d20Pose: validPose(raw.d20Pose) ? raw.d20Pose : null
	};
}

export function todayFor(raw: unknown, date: string): PickToday {
	const p = parseToday(raw);
	if (p?.date === date) return p;
	return freshToday(date); // a new day starts on the D20; only today's own choice comes back
}

const add = (a: number[], id: number) => (a.includes(id) ? a : [...a, id]);

export function discard(t: PickToday, id: number): PickToday {
	return { ...t, out: add(t.out, id), board: null };
}

export function markBrewed(t: PickToday, id: number, rules: GameRules): PickToday {
	const brewed = add(t.brewed, id);
	return rules.repeats ? { ...t, brewed } : { ...t, brewed, out: add(t.out, id), board: null };
}

export function resetDay(t: PickToday): PickToday {
	return { ...t, out: [], brewed: [], board: null, result: null };
}
