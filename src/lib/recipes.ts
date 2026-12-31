// Recipes as data: definition, parser, wording and brew matching (client-safe, no server imports).
import { recipeLabels } from './recipeSteps';
import { FAST_GPS, capital, type PourReading, type Timeline } from './pours';

/** How long a step lasts, start to start of the next: null = unspecified (and always the last step: it runs until drained),
 * `time` = seconds, `low` = until the water runs low. */
export type Length = null | { kind: 'time'; targetS: number; maxS: number } | { kind: 'low' };
export interface RecipePour {
  bloom: boolean;
  grams: number | null;
  share: number | null;
  speed: 'fast' | 'slow';
  rateGps: [number, number] | null;
  agitation: 'high' | 'medium' | 'low' | null;
  tool: string | null;
  swirlAfter: boolean;
  /** Typical values, for the timeline. */
  startS: number | null;
  durationS: number | null;
  length: Length;
}
export interface RecipeDef {
  v: 1;
  pours: RecipePour[];
  pourCount: { min: number; max: number };
  /** Empty only in a draft whose brews have no ratio; the parser rejects it on save. */
  ratio: { targets: number[]; tol: number };
  tempC: number | null;
  totalS: number | null;
  notes: string | null;
  /** Only brews on one of these drippers match; empty = any. */
  drippers: string[];
  /** Pour speed is ignored when matching (a dripper that restricts flow makes it meaningless). */
  anySpeed: boolean;
  /** Every pour is an equal share of the water. */
  equalSplit: boolean;
}
export interface Recipe {
  id: number;
  name: string;
  tags: string[];
  def: RecipeDef;
}

const INVALID = 'Invalid recipe';
type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const numOrNull = (x: unknown, min = 0): number | null => {
  if (x == null) return null;
  if (!isNum(x) || x < min) throw new Error(INVALID);
  return x;
};
const strOrNull = (x: unknown): string | null => {
  if (x == null || x === '') return null;
  if (typeof x !== 'string' || x.length > 40) throw new Error(INVALID);
  return x;
};
const oneOf = <T extends string>(x: unknown, ok: readonly T[]): T => {
  if (!ok.includes(x as T)) throw new Error(INVALID);
  return x as T;
};

function parseLength(t: unknown): Length {
  if (t == null) return null;
  if (!isObj(t)) throw new Error(INVALID);
  if (t.kind === 'low') return { kind: 'low' };
  if (t.kind !== 'time') throw new Error(INVALID);
  if (!isNum(t.targetS) || !isNum(t.maxS)) throw new Error('Enter a step length');
  if (!(t.targetS > 0 && t.maxS >= t.targetS && t.maxS <= 600)) throw new Error('Step length must be at least its target');
  return { kind: 'time', targetS: t.targetS, maxS: t.maxS };
}

/** What starts pour `i`: the previous step's length (null for the first pour). */
export const trigger = (pours: Pick<RecipePour, 'length'>[], i: number): Length => (i > 0 ? pours[i - 1]?.length ?? null : null);

function parsePour(p: unknown): RecipePour {
  if (!isObj(p) || typeof p.bloom !== 'boolean' || typeof p.swirlAfter !== 'boolean') throw new Error(INVALID);
  let rateGps: [number, number] | null = null;
  if (p.rateGps != null) {
    const r = p.rateGps;
    if (!Array.isArray(r) || r.length !== 2 || !isNum(r[0]) || !isNum(r[1]) || r[0] < 0 || r[1] < r[0])
      throw new Error(INVALID);
    rateGps = [r[0], r[1]];
  }
  return {
    bloom: p.bloom,
    grams: numOrNull(p.grams),
    share: numOrNull(p.share),
    speed: oneOf(p.speed, ['fast', 'slow'] as const),
    rateGps,
    agitation: p.agitation == null ? null : oneOf(p.agitation, ['high', 'medium', 'low'] as const),
    tool: strOrNull(p.tool),
    swirlAfter: p.swirlAfter,
    startS: numOrNull(p.startS),
    durationS: numOrNull(p.durationS),
    length: parseLength(p.length)
  };
}

export function parseRecipeDef(json: unknown): { def: RecipeDef } | { error: string } {
  try {
    if (!isObj(json) || json.v !== 1 || !Array.isArray(json.pours) || json.pours.length > 12)
      throw new Error(INVALID);
    if (!isObj(json.pourCount) || !isObj(json.ratio)) throw new Error(INVALID);
    const pours = json.pours.map(parsePour);
    if (pours.length) pours[pours.length - 1].length = null; // the last step runs until the water drains
    const { min, max } = json.pourCount;
    const { tol } = json.ratio;
    const raw = json.ratio.targets ?? [json.ratio.target];
    if (!Array.isArray(raw) || raw.length > 5 || !raw.every(isNum)) throw new Error(INVALID);
    const targets = [...new Set(raw)].sort((a, b) => a - b);
    if (!isNum(min) || !isNum(max) || !Number.isInteger(min) || !Number.isInteger(max) || !isNum(tol))
      throw new Error(INVALID);
    const tempC = numOrNull(json.tempC, -Infinity);
    const totalS = numOrNull(json.totalS);
    const notes = strOrNull(json.notes);
    const drippers = json.drippers ?? [];
    if (!Array.isArray(drippers) || drippers.length > 10) throw new Error(INVALID);
    for (const d of drippers) if (typeof d !== 'string' || !d || d.length > 40) throw new Error(INVALID);
    if (json.anySpeed != null && typeof json.anySpeed !== 'boolean') throw new Error(INVALID);
    if (json.equalSplit != null && typeof json.equalSplit !== 'boolean') throw new Error(INVALID);
    if (!pours.length) throw new Error('Add at least one pour');
    const blooms = pours.filter((p) => p.bloom).length;
    if (blooms > 3) throw new Error('Blooms come first');
    if (pours.slice(0, blooms).some((p) => !p.bloom)) throw new Error('Blooms come first');
    if (!(min >= 1 && min <= pours.length && pours.length <= max && max <= 12))
      throw new Error('Pour count range must include the pours listed');
    if (!targets.length) throw new Error('Add a ratio');
    if (targets.some((t) => t < 5 || t > 30) || tol < 0.1 || tol > 3) throw new Error('Ratio must be between 1:5 and 1:30');
    if (tempC != null && (tempC < 60 || tempC > 100)) throw new Error('Temperature must be 60-100°C');
    return {
      def: {
        v: 1,
        pours,
        pourCount: { min, max },
        ratio: { targets, tol },
        tempC,
        totalS,
        notes,
        drippers: [...new Set(drippers as string[])],
        anySpeed: json.anySpeed === true,
        equalSplit: json.equalSplit === true
      }
    };
  } catch (e) {
    return { error: e instanceof Error ? e.message : INVALID };
  }
}

/** Fills what older stored defs lack; no validation (they were validated when saved). */
export function withDefaults(raw: unknown): RecipeDef {
  const d = raw as Obj & { ratio: { target?: number | null; targets?: number[]; tol: number }; pours: RecipePour[] };
  const { target, targets, tol } = d.ratio ?? ({} as Partial<typeof d.ratio>); // partial test fixtures have none
  return {
    drippers: [],
    anySpeed: false,
    equalSplit: false,
    ...d,
    pours: (d.pours ?? []).map((p) => ({ ...p, length: p.length ?? null })),
    ratio: { targets: targets ?? (target == null ? [] : [target]), tol }
  } as unknown as RecipeDef;
}

export function parseRecipeInput(
  name: string,
  tags: string
): { name: string; tags: string[] } | { error: string } {
  const n = name.trim();
  if (!n || n.length > 40) return { error: 'Name the recipe' };
  const t = tags.split(',').map((s) => s.trim()).filter(Boolean);
  if (t.length > 10 || t.some((s) => s.length > 40)) return { error: 'Invalid recipe' };
  return { name: n, tags: t };
}

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const round = (x: number | null, d = 1): number | null => (x == null ? null : +x.toFixed(d));

export function draftFromReadings(readings: PourReading[], tempsC: (number | null)[]): RecipeDef {
  // pour count shared by most readings (the group's structure key makes them agree)
  const counts = new Map<number, number>();
  for (const r of readings) counts.set(r.pours.length, (counts.get(r.pours.length) ?? 0) + 1);
  const n = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 1;
  const rs = readings.filter((r) => r.pours.length === n);
  const col = (i: number, f: (r: PourReading) => number) => median(rs.map(f).filter(isNum)); // pour i
  const grams = Array.from({ length: n }, (_, i) => round(col(i, (r) => r.pours[i].grams)));
  const total = grams.reduce<number>((s, g) => s + (g ?? 0), 0);
  const half = (f: (r: PourReading) => boolean) => rs.filter(f).length * 2 >= rs.length;
  const pours: RecipePour[] = Array.from({ length: n }, (_, i) => ({
    bloom: half((r) => r.pours[i].bloom),
    grams: grams[i],
    share: total > 0 && grams[i] != null ? round(grams[i]! / total, 2) : null,
    speed: half((r) => r.pours[i].speed === 'fast') ? 'fast' : 'slow',
    rateGps: null,
    agitation: null,
    tool: null,
    swirlAfter: half((r) => r.swirls.some((w) => w.afterPour === i)),
    startS: round(col(i, (r) => r.pours[i].startS)),
    durationS: round(col(i, (r) => r.pours[i].durationS)),
    length: null
  }));
  // Each bloom lasts as long as the readings held them (the detector's bloom hold, start to start).
  const med = median(rs.map((r) => r.bloomHoldS).filter(isNum));
  const hold = med == null ? 0 : Math.round(med / 5) * 5; // to 5s, as the hold always read
  if (hold) pours.forEach((p, i) => i < n - 1 && p.bloom && (p.length = { kind: 'time', targetS: hold, maxS: hold }));
  const ratio = median(rs.map((r) => r.ratio).filter(isNum));
  return {
    v: 1,
    pours,
    pourCount: { min: n, max: n },
    ratio: { targets: ratio == null ? [] : [round(ratio)!], tol: 0.5 },
    tempC: round(median(tempsC.filter(isNum))),
    totalS: round(median(rs.map((r) => r.totalS)), 0),
    notes: null,
    drippers: [],
    anySpeed: false,
    equalSplit: false
  };
}

/**
 * Switch every pour between grams and shares of the water. g to %: each pour's share of the summed grams (to 0.1 %,
 * the last pour absorbing rounding so shares sum to 1). % to g: shares times `totalG`, the water remembered from the
 * last grams state; with no total the grams stay null (never invent one) and the shares are kept.
 */
export function convertAmounts(
  pours: RecipePour[],
  to: 'g' | '%',
  totalG: number | null
): { pours: RecipePour[]; totalG: number | null } {
  if (to === '%') {
    const sum = pours.reduce((t, p) => t + (p.grams ?? 0), 0);
    if (sum <= 0) return { pours: pours.map((p) => ({ ...p })), totalG };
    const withGrams = pours.flatMap((p, i) => (p.grams != null ? [i] : []));
    const last = withGrams[withGrams.length - 1];
    let used = 0;
    const out = pours.map((p, i) => {
      if (p.grams == null) return { ...p };
      const share = i === last ? +(1 - used).toFixed(3) : +(Math.round((p.grams / sum) * 1000) / 1000).toFixed(3);
      used += share;
      return { ...p, share, grams: null };
    });
    return { pours: out, totalG: sum };
  }
  return {
    pours: pours.map((p) => ({
      ...p,
      grams: p.share != null && totalG != null ? round(p.share * totalG) : p.grams,
      share: p.share != null && totalG != null ? null : p.share
    })),
    totalG
  };
}

export const recipeSpeed = (p: RecipePour): 'fast' | 'slow' =>
  p.rateGps ? ((p.rateGps[0] + p.rateGps[1]) / 2 >= FAST_GPS ? 'fast' : 'slow') : p.speed;
export const mmss = (s: number) => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`;
const fmtHold1 = (s: number) => +s.toFixed(1);

export function describeRecipe(def: RecipeDef): string {
  const blooms = def.pours.filter((p) => p.bloom).length;
  const wait = def.pours[0]?.length; // the first bloom's length
  const hold = wait?.kind === 'time' && blooms
    ? `${wait.maxS > wait.targetS ? `${fmtHold1(wait.targetS)}–${fmtHold1(wait.maxS)}` : fmtHold1(wait.targetS)}s `
    : '';
  const parts: string[] = [];
  if (blooms === 1) parts.push(`${hold}bloom`);
  else if (blooms > 1) parts.push(`${['', '', 'two', 'three'][blooms] ?? blooms} ${hold}blooms`);
  const kinds: { kind: 'fast' | 'slow' | 'any'; n: number }[] = [];
  for (const p of def.pours.slice(blooms)) {
    const kind = def.anySpeed ? 'any' : recipeSpeed(p);
    const l = kinds[kinds.length - 1];
    if (l?.kind === kind) l.n++;
    else kinds.push({ kind, n: 1 });
  }
  const names = { fast: ['fast pour', 'fast pours'], slow: ['slow pour', 'slow pours'], any: ['pour', 'pours'] };
  kinds.forEach((k, i) => {
    let lo = k.n;
    let hi = k.n;
    if (i === kinds.length - 1) {
      lo = Math.max(1, k.n - (def.pours.length - def.pourCount.min));
      hi = k.n + (def.pourCount.max - def.pours.length);
    }
    parts.push(`${lo === hi ? lo : `${lo}-${hi}`} ${names[k.kind][hi === 1 ? 0 : 1]}`);
  });
  const out = [parts.join(' + ')];
  const sw = def.pours.flatMap((p, i) => (p.swirlAfter ? [i] : []));
  if (sw.length > 2) out.push(`${sw.length} swirls`);
  else if (sw.length)
    out.push(sw.map((i) => (i < blooms ? 'swirl after bloom' : `swirl after pour ${i + 1}`)).join(', '));
  const ts = def.ratio.targets.map((t) => +t.toFixed(1));
  out.push(ts.length ? `~1:${ts.join(', ').replace(/, ([^,]*)$/, ' or $1')}` : 'ratio unknown');
  if (def.anySpeed) out.push('any pour speed');
  if (def.drippers.length) out.push(`on ${def.drippers.join(', ').replace(/, ([^,]*)$/, ' or $1')}`);
  return capital(out.join(' · '));
}

/** For each timed bloom step: where the bloom runs from and to (its length's target). */
export function triggerWindows(def: RecipeDef, startsS: number[]): NonNullable<Timeline['windows']> {
  return startsS.flatMap((_, i) => {
    const t = trigger(def.pours, i);
    return t?.kind === 'time' && def.pours[i - 1].bloom
      ? [{ startS: startsS[i - 1], targetS: startsS[i - 1] + t.targetS, bloom: def.pours.slice(0, i - 1).filter((p) => p.bloom).length, pour: i - 1 }]
      : [];
  });
}

// A flow-controlling dripper's pours all run at one moderate rate (speed doesn't matter there).
const FLOW_GPS = FAST_GPS / 2;
export function recipeTimeline(def: RecipeDef): Timeline {
  const flow = controlsFlow(def);
  let t = 0;
  let gap = 40; // flow recipes: the space between pours 2, 3, 4...: pour 3's own gap after pour 2, else the bloom's 40s
  const pours: Timeline['pours'] = [];
  def.pours.forEach((p, i) => {
    const trig = trigger(def.pours, i);
    let startS = trig?.kind === 'time' ? pours[i - 1].startS + trig.targetS : (p.startS ?? t);
    if (flow && i >= 2) {
      const prev = def.pours[1]; // the gap as stored: pour 3's start minus pour 2's end
      if (i === 2 && p.startS != null && prev.startS != null && prev.durationS != null) gap = Math.max(0, p.startS - prev.startS - prev.durationS);
      startS = t + gap;
    }
    const grams = p.grams ?? (p.share ?? 0) * 100; // a % recipe: shares at 100g per 100 %, the chart only needs proportions
    const durationS = flow && !p.bloom ? grams / FLOW_GPS : (p.durationS ?? 0);
    t = startS + durationS;
    pours.push({
      startS,
      durationS,
      grams,
      kind: p.bloom ? 'bloom' : flow ? 'medium' : recipeSpeed(p)
    });
  });
  const swirls = def.pours.flatMap((p, i) => (p.swirlAfter ? [pours[i].startS + pours[i].durationS] : []));
  return { pours, swirls, ...recipeLabels(def), totalS: def.totalS ?? t, windows: triggerWindows(def, pours.map((p) => p.startS)) };
}

/** The recipe without its brewers, for someone who may not see the account's gear: every text and chart follows. */
export const withoutDrippers = (def: RecipeDef): RecipeDef => ({ ...def, drippers: [] });

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Index of the first whole-word, case-insensitive hit of `term` in `text`, -1 for none. */
export function hasWord(text: string, term: string): number {
  return new RegExp(`(?<![A-Za-z0-9])${esc(term)}(?![A-Za-z0-9])`, 'i').exec(text)?.index ?? -1;
}
export const ADVICE_WORDS: readonly string[] = [
  'try', 'maybe', 'next', 'either', 'instead', 'should', 'could', 'would', 'switch', 'supposed', 'forgot', 'prefer', 'or', 'go', 'do', 'think'
];
/**
 * Every recipe carrying the note's winning name/tag, as whole words. A hit at the note's first token always counts;
 * any other hit is skipped when its sentence (split on . ! ? plus whitespace) has an advice word. Earliest hit wins,
 * the longest term at the same spot; several recipes may share the term.
 */
export function noteTag(note: string | null, recipes: Recipe[]): Recipe[] {
  if (!note) return [];
  const first = note.search(/\S/);
  const cuts = [...note.matchAll(/(?<=[.!?])\s+/g)].map((m) => m.index!);
  const advice = (at: number) => {
    const from = cuts.filter((c) => c < at).pop() ?? 0;
    const sentence = note.slice(from, cuts.find((c) => c >= at) ?? note.length);
    return ADVICE_WORDS.some((w) => hasWord(sentence, w) >= 0);
  };
  let best: { at: number; term: string } | null = null;
  for (const r of recipes)
    for (const raw of [r.name, ...r.tags]) {
      const term = raw.trim();
      if (!term) continue;
      for (const m of note.matchAll(new RegExp(`(?<![A-Za-z0-9])${esc(term)}(?![A-Za-z0-9])`, 'gi'))) {
        if (m.index !== first && advice(m.index)) continue;
        if (!best || m.index < best.at || (m.index === best.at && term.length > best.term.length)) best = { at: m.index, term };
        break;
      }
    }
  if (!best) return [];
  const win = best.term.toLowerCase();
  return recipes.filter((r) => [r.name, ...r.tags].some((t) => t.trim().toLowerCase() === win));
}

export type Match = {
  recipeId: number;
  how: 'logged' | 'match' | 'modified';
  diffs: { text: string; modified: boolean }[];
  distance: number;
};
export interface MatchBrew {
  notes: string | null;
  reading: PourReading | null;
  tempC: number | null;
  dripper?: string | null;
}

// ponytail: matched by BQ dripper name; becomes a gear property when multi-user lands (backlog #18).
export const FLOW_CONTROL_DRIPPERS: ReadonlySet<string> = new Set(['Gabi Master A']);
/** A recipe only for flow-controlling drippers: amounts, count, triggers and speed can't matter; dripper and ratio decide. */
export const controlsFlow = (def: Pick<RecipeDef, 'drippers'>) =>
  def.drippers.length > 0 && def.drippers.every((d) => FLOW_CONTROL_DRIPPERS.has(d));
/** The fixed-length chips the editor offers (seconds); any other time is "Range". */
export const LENGTH_CHIP_SECONDS = [20, 30, 45, 60];
/** Which editor button a length shows: a chip's seconds, 'custom' (one other time), 'range' (target below max), 'low' or '' (unset). */
export const lengthChip = (t: Length): string =>
  t?.kind === 'low' ? 'low' : t?.kind === 'time' ? (t.targetS !== t.maxS ? 'range' : LENGTH_CHIP_SECONDS.includes(t.targetS) ? String(t.targetS) : 'custom') : '';

/** "90s", "2m" or "1m30s" (whole numbers, any case, spaces ignored) as seconds; null for anything else or outside 1s-10m. */
export function parseDuration(text: string): number | null {
  const m = /^(?:(\d+)m)?(?:(\d+)s)?$/.exec(text.replace(/\s+/g, '').toLowerCase());
  if (!m || (m[1] == null && m[2] == null)) return null;
  const s = (m[1] ? +m[1] * 60 : 0) + (m[2] ? +m[2] : 0);
  return s >= 1 && s <= 600 && (m[2] == null || +m[2] < 60 || m[1] == null) ? s : null;
}
/** A ratio target typed as "16", "16.7" or "18,5" (water per 1 of coffee), 1:5 to 1:30, to 2 decimals; null for anything else. */
export function parseRatioTarget(text: string): number | null {
  const t = text.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const n = Math.round(+t * 100) / 100;
  return n >= 5 && n <= 30 ? n : null;
}
/** Seconds as "50s", "1m", "1m15s". */
export const formatDuration = (s: number): string => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m${s % 60 ? `${s % 60}s` : ''}`);

/** The length the step before a newly added pour (at `index`) gets: flow-controlling drippers pour from the 3rd pour on when the water is low. */
export const defaultLength = (def: Pick<RecipeDef, 'drippers'>, index: number): Length =>
  index >= 2 && controlsFlow(def) ? { kind: 'low' } : { kind: 'time', targetS: 20, maxS: 20 };
export const flowNote = (drippers: string[]) =>
  controlsFlow({ drippers }) ? `${drippers.join(' and ')} control${drippers.length > 1 ? '' : 's'} the flow: pour amounts, pour count and speed don't matter.` : null;

export const SHARE_TOL = 0.06, TRIGGER_GRACE_S = 5, TEMP_TOL_C = 2;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** Target share per brew pour (length n), or null when the share gate doesn't apply. */
export function recipeShares(def: RecipeDef, n: number): number[] | null {
  if (def.equalSplit) return Array<number>(n).fill(1 / n);
  if (n !== def.pours.length) return null;
  const amounts = def.pours.map((p) => p.share ?? p.grams);
  const total = sum(amounts.map((a) => a ?? 0));
  return amounts.some((a) => a == null) || total <= 0 ? null : amounts.map((a) => a! / total);
}
const sharesFor = (def: RecipeDef, r: PourReading) =>
  sum(r.pours.map((p) => p.grams)) > 0 ? recipeShares(def, r.pours.length) : null;

function diffsOf(def: RecipeDef, r: PourReading, tempC: number | null, sharesApplied = false) {
  const out: Match['diffs'] = [];
  const n = r.pours.length;
  if (!controlsFlow(def) && (n < def.pourCount.min || n > def.pourCount.max)) out.push({ text: `${n} pours`, modified: true });
  const blooms = def.pours.filter((p) => p.bloom).length;
  if (!sharesApplied && !controlsFlow(def) && r.bloomCount !== blooms)
    out.push({
      text: r.bloomCount === 2 ? 'two blooms' : r.bloomCount === 0 ? 'no bloom' : `${r.bloomCount} bloom${r.bloomCount === 1 ? '' : 's'}`,
      modified: true
    });
  if (tempC && def.tempC && Math.abs(tempC - def.tempC) > 1)
    out.push({ text: `${+tempC.toFixed(1)}°C vs ${+def.tempC.toFixed(1)}°C`, modified: Math.abs(tempC - def.tempC) > TEMP_TOL_C });
  if (def.totalS != null && Math.abs(r.totalS - def.totalS) > 20)
    out.push({ text: `${mmss(r.totalS)} total vs ${mmss(def.totalS)}`, modified: false });
  return out;
}

export interface Fit {
  pass: boolean;
  failed: 'dripper' | 'count' | 'pattern' | 'shares' | 'ratio' | 'blooms' | null;
  how: 'match' | 'modified';
  diffs: Match['diffs'];
  distance: number;
}
/** How well a recipe fits a brew: the first failed gate (diffs and distance are filled in regardless, for ranking). */
export function fitRecipe(def: RecipeDef, brew: MatchBrew, ctx: { recipes: Recipe[]; locked: ReadonlySet<string> }): Fit {
  const { reading: r } = brew;
  if (!r || r.ratio == null || !r.pours.length) return { pass: false, failed: 'count', how: 'match', diffs: [], distance: Infinity };
  const n = r.pours.length;
  // A recipe tied to drippers never matches another; a locked dripper's brews match only recipes listing it (the lock only counts while a recipe lists it).
  const d = brew.dripper;
  const dripperBad = def.drippers.length
    ? !d || !def.drippers.includes(d)
    : !!d && ctx.locked.has(d) && ctx.recipes.some((x) => x.def.drippers.includes(d));
  const flow = controlsFlow(def);
  const countBad = !flow && (n < def.pourCount.min || n > def.pourCount.max);

  const speeds = def.pours.map(recipeSpeed);
  const aligned = r.pours.map((_, i) => speeds[Math.min(i, speeds.length - 1)]);
  const patternBad = !def.anySpeed && !flow && aligned.map((s) => (s === 'fast' ? 'F' : 'S')).join('') !== r.pattern.toUpperCase();

  const shares = flow ? null : sharesFor(def, r);
  const trig = (i: number) => trigger(def.pours, i);
  let devs: number[] = [];
  if (shares) {
    const total = sum(r.pours.map((p) => p.grams));
    const groups: number[][] = [];
    for (let i = 0; i < n; i++) {
      if (i > 0 && trig(i)?.kind === 'low' && trig(i - 1)?.kind === 'low') groups[groups.length - 1].push(i);
      else groups.push([i]);
    }
    devs = groups.map((g) => Math.abs(sum(g.map((i) => r.pours[i].grams / total)) - sum(g.map((i) => shares[i]))));
  }
  const dev = devs.length ? sum(devs) / devs.length : 0;
  const sharesBad = devs.some((x) => x > SHARE_TOL + 1e-9);

  const off = Math.min(...def.ratio.targets.map((t) => Math.abs(r.ratio! - t)));
  const ratioBad = !(off <= def.ratio.tol);
  const bloomsBad = !flow && !shares && def.anySpeed && r.bloomCount !== def.pours.filter((p) => p.bloom).length;

  const diffs = diffsOf(def, r, brew.tempC, !!shares);
  if (shares) {
    for (let i = 1; i < n; i++) {
      const t = trig(i);
      if (t?.kind !== 'time') continue;
      const gap = r.pours[i].startS - r.pours[i - 1].startS;
      if (gap < t.targetS - TRIGGER_GRACE_S || gap > t.maxS + TRIGGER_GRACE_S)
        diffs.push({ text: `pour ${i + 1} after ${Math.round(gap)}s`, modified: true });
    }
  }
  // Ranged waits with the same window are linked (both blooms 20 s or both 30 s); a mix is a variant.
  if (shares) {
    const lens = new Map<string, Set<boolean>>();
    for (let i = 1; i < n; i++) {
      const t = trig(i);
      if (t?.kind !== 'time' || t.maxS <= t.targetS) continue;
      const k = `${t.targetS}/${t.maxS}`;
      lens.set(k, (lens.get(k) ?? new Set()).add(r.pours[i].startS - r.pours[i - 1].startS > (t.targetS + t.maxS) / 2));
    }
    if ([...lens.values()].some((v) => v.size > 1)) diffs.push({ text: 'mixed bloom times', modified: true });
  }
  const speedException = patternBad && !!shares && !sharesBad && !ratioBad && !countBad;
  if (speedException) {
    const wrong = [...r.pattern.toUpperCase()].filter((c, i) => c !== (aligned[i] === 'fast' ? 'F' : 'S'));
    diffs.push({ text: wrong.every((c) => c === 'S') ? 'slow pours' : wrong.every((c) => c === 'F') ? 'fast pours' : 'pour speeds', modified: true });
  }
  // Speed is the only thing telling equal-split recipes apart, so its diff counts double.
  const mods = 0.5 * diffs.filter((x) => x.modified).length + (speedException ? 0.5 : 0);

  const failed = dripperBad ? 'dripper' : countBad ? 'count'
    : patternBad && !speedException ? 'pattern' : sharesBad ? 'shares' : ratioBad ? 'ratio' : bloomsBad ? 'blooms' : null;
  const tempTerm = brew.tempC && def.tempC ? Math.abs(brew.tempC - def.tempC) / TEMP_TOL_C : 0;
  return {
    pass: failed == null, failed, how: diffs.some((x) => x.modified) ? 'modified' : 'match', diffs,
    distance: off / def.ratio.tol + mods + dev / SHARE_TOL + tempTerm
  };
}

/** The recipe a brew is logged as or looks like, or null. */
export function matchBrew(brew: MatchBrew, recipes: Recipe[], locked: ReadonlySet<string> = new Set()): Match | null {
  const { reading: r } = brew;
  const tagged = noteTag(brew.notes, recipes);
  if (tagged.length) {
    // Shared tag: the closest carrier by distance (gates ignored), ties to the lower id; no reading, the first by id.
    const fits = tagged.map((t) => ({ t, fit: r ? fitRecipe(t.def, brew, { recipes, locked }) : null }));
    const [pick] = fits.sort((x, y) => (x.fit?.distance ?? 0) - (y.fit?.distance ?? 0) || x.t.id - y.t.id);
    return { recipeId: pick.t.id, how: 'logged', diffs: !r ? [] : Number.isFinite(pick.fit!.distance) ? pick.fit!.diffs : diffsOf(pick.t.def, r, brew.tempC), distance: 0 };
  }
  if (!r || r.ratio == null || !r.pours.length) return null;
  let best: Match | null = null;
  for (const { id, def } of recipes) {
    const fit = fitRecipe(def, brew, { recipes, locked });
    if (fit.pass && (!best || fit.distance < best.distance || (fit.distance === best.distance && id < best.recipeId)))
      best = { recipeId: id, how: fit.how, diffs: fit.diffs, distance: fit.distance };
  }
  return best;
}

// What a recipe's brews actually took (total brew time): the middle half of them, so it reads as a spread, not a goal.
export function middleHalf(seconds: number[]): { lo: number; hi: number; n: number } | null {
  const v = seconds.filter((s) => s > 0).sort((a, b) => a - b);
  if (v.length < 4) return null;
  const at = (q: number) => {
    const i = (v.length - 1) * q;
    return v[Math.floor(i)] + (v[Math.ceil(i)] - v[Math.floor(i)]) * (i - Math.floor(i));
  };
  return { lo: Math.round(at(0.25)), hi: Math.round(at(0.75)), n: v.length };
}

export const fmtRange = (r: { lo: number; hi: number }) => `${mmss(r.lo)}–${mmss(r.hi)}`;
