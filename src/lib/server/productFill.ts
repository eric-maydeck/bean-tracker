import type { ProductData } from './productParse';
import { COUNTRY_NAMES } from '../countryFlags';
import type { FillHistoryRow } from './coffees';
import type { CoffeeRow } from '../types';
import { COFFEE_ORIGIN_FIELDS, COFFEE_ORIGIN_LABELS, type CoffeeOriginField } from '../types';
import { LOCKED_FIELDS } from '../standardsDialog.ts';
import { conciseProcess } from '../processGroups';
import { formatOriginField } from '../originFormat.ts';
import { normalizeRoaster } from '../roaster.ts';
import { suggestRest } from '../coffeeFormFill';
import { beanBaseCreditUrl } from './beanBase';
import type { DatabaseSync } from 'node:sqlite';
import { accentsFrom, buildVocab, standardizeField, useVocab, type StdField } from './standards';
import { getRoastNames } from './roastLevels';
import { DEFAULT_ROAST_LEVELS } from '../roastLevels';

export interface UsdRates {
  date: string;
  rates: Record<string, number>;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const titleCase = (s: string) => (s.length <= 3 ? s.toUpperCase() : s.replace(/\b\w/g, (c) => c.toUpperCase()));

// Known values keep the user's spelling; otherwise the vocabulary entry is title-cased.
export function canonical(value: string, known: string[]): string {
  return known.find((k) => k.toLowerCase() === value.toLowerCase()) ?? titleCase(value);
}

const UNIT_RE = /(\d+(?:[.,]\d+)?)\s*(kg|kilos?|grams?|gr|g|ounces?|oz|lbs?)\b/i;

export function parseGrams(text: string): number | null {
  const m = UNIT_RE.exec(text);
  if (!m) return null;
  const n = Number(m[1].replace(/,(?=\d{3}$)/, '').replace(',', '.'));
  const unit = m[2].toLowerCase();
  const grams = unit.startsWith('k') ? n * 1000 : unit.startsWith('o') ? n * 28.3495 : unit.startsWith('l') ? n * 453.592 : n;
  if (!(grams > 0)) return null;
  return /^(g|gr|grams?)$/.test(unit) ? grams : Math.round(grams); // "62.5 g" stays 62.5; oz/lb/kg conversions are whole grams
}

// Drops a trailing " - Site Name" / " | Site Name" / " – Site Name" suffix
// from a page title, when that tail loosely names the site/vendor/resolved
// roaster (same fuzzy comparison findRoaster uses) — the roaster's own
// page-title branding, not part of the coffee's name. The last such
// separator wins (greedy `.+`), and a genuine " - " inside the name (e.g.
// "Colombia - 250g - Pink Bourbon") is left alone since its tail won't
// match any candidate.
export function stripSiteSuffix(title: string, candidates: (string | null | undefined)[]): string {
  // A candidate made up entirely of the words normalizeRoaster strips (e.g.
  // "Coffee Co") normalizes to '' — without filtering that out, any tail
  // that also normalizes to '' (e.g. "The Coffee") would falsely match it.
  const names = new Set(candidates.filter((c): c is string => !!c?.trim()).map(normalizeRoaster).filter(Boolean));
  if (!names.size) return title;
  const m = /^(.+)\s[-–|]\s(.+)$/.exec(title);
  if (!m) return title;
  return names.has(normalizeRoaster(m[2])) ? m[1] : title;
}

const SEP = '[-–/|,]';

export function cleanName(title: string): string {
  return title
    .replace(/[-–|,(]?\s*\broast(?:ed)?\b(?:\s+on)?\s*:?\s*\d{1,4}[/.-]\d{1,2}(?:[/.-]\d{2,4})?\)?/gi, ' ')
    .replace(new RegExp(`\\(?\\s*${UNIT_RE.source}\\s*\\)?`, 'gi'), ' ')
    .replace(/\(\s*\)/g, ' ')
    .replace(new RegExp(`(${SEP})(\\s*${SEP})+`, 'g'), '$1')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s\-–/|,]+|[\s\-–/|,]+$/g, '')
    .trim();
}

// Earliest match in `text`; at the same position the longest term wins
// (alternation is sorted longest-first). Allows demonym endings so
// "Rwandan"/"Colombian"/"Brazilian" count.
function firstTerm(text: string, terms: string[], suffix = ''): string | null {
  if (!text || terms.length === 0) return null;
  const alts = [...terms].sort((a, b) => b.length - a.length).map(escapeRe).join('|');
  return new RegExp(`\\b(${alts})${suffix}\\b`, 'i').exec(text)?.[1] ?? null;
}

// ponytail: plain country list, so a farmer named "Chad" or "Jordan" in the
// description can false-match; labeled/tags/title are searched first, and
// the user reviews before saving.
export function findOrigin(p: ProductData, knownOrigins: string[]): string | null {
  const terms = [...new Set([...knownOrigins.map((o) => o.toLowerCase()), ...COUNTRY_NAMES])];
  const find = (text: string) => {
    const hit = firstTerm(text, terms, '(?:n|an|ian)?');
    return hit ? canonical(hit, knownOrigins) : null;
  };
  for (const label of ['country', 'origin', 'region']) {
    const hit = p.attributes[label] ? find(p.attributes[label]) : null;
    if (hit) return hit;
  }
  return find(p.tags.join(' , ')) ?? find(p.title ?? '') ?? find(p.description);
}

const BASE_PROCESSES = [
  'washed', 'fully washed', 'semi washed', 'natural', 'pulped natural', 'honey', 'black honey', 'red honey',
  'yellow honey', 'white honey', 'anaerobic', 'anaerobic natural', 'anaerobic washed', 'anaerobic honey',
  'carbonic maceration', 'double fermentation', 'thermal shock', 'wet hulled', 'co-ferment', 'experimental'
];

export function findProcessing(p: ProductData, knownProcessing: string[]): string | null {
  for (const label of ['process', 'processing', 'process method', 'processing method']) {
    const value = p.attributes[label];
    if (value) return canonical(value, knownProcessing);
  }
  const terms = [...new Set([...knownProcessing.map((v) => v.toLowerCase()), ...BASE_PROCESSES])].sort(
    (a, b) => b.length - a.length
  );
  for (const text of [p.tags.join(' , '), p.title ?? '', p.description]) {
    const hit = terms.find((t) => new RegExp(`\\b${escapeRe(t)}\\b`, 'i').test(text));
    if (hit) return canonical(hit, knownProcessing);
  }
  return null;
}

const ORIGIN_LABELS: Record<CoffeeOriginField, string[]> = {
  producer: ['producer', 'producers', 'farmer', 'grower'],
  farm: ['farm', 'farm name', 'estate', 'finca'],
  variety: ['variety', 'varieties', 'varietal', 'varietals', 'cultivar'],
  region: ['region', 'growing region'],
  elevation: ['elevation', 'altitude'],
  harvest_time: ['harvest', 'harvest time', 'harvest date', 'harvested'],
  certification: ['certification', 'certifications'],
  tasting_notes: ['tasting notes', 'flavor notes', 'flavour notes', 'notes']
};

// Labeled values only; a paragraph under the label (long, or with a sentence) is not a detail.
export function findOriginDetail(p: ProductData, field: CoffeeOriginField): string | null {
  for (const label of ORIGIN_LABELS[field]) {
    const v = p.attributes[label]?.trim();
    if (v && v.length <= 60 && !/\.\s|\.$/.test(v)) return formatOriginField(field, v);
  }
  return null;
}

const hostOf = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
};

export function findRoaster(p: ProductData, url: string, history: Pick<FillHistoryRow, 'roaster' | 'product_url'>[]): string | null {
  const host = hostOf(url);
  const byDomain = host ? history.find((r) => r.product_url && hostOf(r.product_url) === host) : undefined;
  if (byDomain) return byDomain.roaster;
  const names = [...new Set(history.map((r) => r.roaster))];
  for (const candidate of [p.vendor, p.siteName, p.brand]) {
    const n = candidate ? normalizeRoaster(candidate) : '';
    const hit = n ? names.find((r) => normalizeRoaster(r) === n) : undefined;
    if (hit) return hit;
  }
  return p.vendor?.trim() || p.siteName?.trim() || p.brand?.trim() || null;
}

// Drop the level name's own spaces/hyphens and allow an optional hyphen or
// space between any two of its remaining characters instead, so "Ultralight"
// also matches a page's "Ultra-Light"/"Ultra Light" and "Nordic Light" also
// matches "Nordic-Light" (and vice versa).
const flexPattern = (level: string) =>
  [...level].filter((c) => !/[\s-]/.test(c)).map(escapeRe).join('[\\s-]*');

// Whole phrase, and "Light" must not match inside "Medium/Light".
const phrase = (level: string) => new RegExp(`(?<![\\w/])${flexPattern(level)}(?![\\w/])`, 'i');

export function findRoastLevel(
  p: ProductData,
  levels: string[],
  roaster: string | null,
  history: FillHistoryRow[]
): { level: string; note?: string } | null {
  const counts = new Map<string, number>();
  let total = 0;
  for (const r of history) {
    if (!roaster || r.roaster !== roaster || !r.roast_level) continue;
    counts.set(r.roast_level, (counts.get(r.roast_level) ?? 0) + 1);
    total++;
  }
  // The page's own level name only wins when there's no history for this
  // roaster, or the user has used that level for them before — roasters'
  // words don't map onto the user's scale (XLIII "Extremely Light" is the
  // user's Ultralight/Hyperlight, not Light).
  const trusted = (l: string) => total === 0 || counts.has(l);

  const byLength = [...levels].sort((a, b) => b.length - a.length);
  const roastLabel = p.attributes['roast level'] ?? p.attributes['roast'] ?? p.attributes['roast profile'] ?? '';
  for (const text of [p.tags.join(' , '), roastLabel, p.title ?? '']) {
    const hit = byLength.find((l) => phrase(l).test(text));
    if (hit && trusted(hit)) return { level: hit };
  }
  // Descriptions are tasting notes ("light body", "green apple"), so only
  // an explicit "<level> roast" counts there.
  const described = byLength.find((l) => new RegExp(`${phrase(l).source}\\s+roast`, 'i').test(p.description));
  if (described && trusted(described)) return { level: described };

  const [level, count] = [...counts].filter(([l]) => levels.includes(l)).sort((a, b) => b[1] - a[1])[0] ?? [];
  if (!level || !count) return null;
  const of = count === total ? `${count}` : `${count} of ${total}`;
  return { level, note: `roast level from ${of} ${roaster} coffees` };
}

export function pickVariant(
  grams: (number | null)[],
  preferred: number | null,
  roaster: string | null,
  history: FillHistoryRow[]
): number | null {
  if (preferred != null) return preferred;
  if (grams.length === 1) return 0;
  const inRange = grams.flatMap((g, i) => (g != null && g >= 50 && g <= 250 ? [{ g, i }] : []));
  if (inRange.length === 1) return inRange[0].i;
  if (inRange.length > 1 && roaster) {
    const bought = (g: number) => history.filter((r) => r.roaster === roaster && r.amount_g === g).length;
    const ranked = inRange.map(({ g, i }) => ({ i, n: bought(g) })).sort((a, b) => b.n - a.n);
    if (ranked[0].n > 0 && ranked[0].n !== ranked[1].n) return ranked[0].i;
  }
  return null;
}

export function toUsd(amount: number, currency: string, rates: UsdRates | null): number | null {
  if (currency === 'USD') return Math.round((amount + Number.EPSILON) * 100) / 100;
  const perUsd = rates?.rates[currency];
  if (!perUsd) return null;
  return Math.round(((amount / perUsd) + Number.EPSILON) * 100) / 100;
}

export function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}

export type FillFields = Partial<
  Pick<
    CoffeeRow,
    | 'roaster'
    | 'coffee_name'
    | 'origin'
    | 'processing'
    | 'roast_level'
    | 'amount_g'
    | 'cost'
    | 'image_url'
    | 'rest_days_low'
    | 'rest_days_high'
    | CoffeeOriginField
  >
>;
export interface FillVariant {
  label: string;
  grams: number | null;
  costUsd: number | null;
  originalPrice: string | null;
}
export interface FillSuccess {
  fields: FillFields;
  variants: FillVariant[];
  selected: number | null;
  notes: string[];
  // Surfaced separately (not folded into `notes`) so the form can show it
  // once, directly below the rest-days fields, instead of duplicating it in
  // the top status note.
  restNote: string | null;
  // Set when Bean Base matched: the id is saved with the coffee; `fields` are the ones it filled (credit shows only when non-empty).
  beanBase: { id: string; url: string; fields: (keyof FillFields)[] } | null;
}
export type FillResult = FillSuccess | { error: string };
export interface FillContext {
  url: string;
  history: FillHistoryRow[];
  roastLevels: string[];
  // The number behind each name, for the rest suggestion; default: the default names'.
  roastDegrees?: ReadonlyMap<string, number>;
  origins: string[];
  processing: string[];
  rates: UsdRates | null;
}

const DEFAULT_DEGREES: ReadonlyMap<string, number> = new Map(DEFAULT_ROAST_LEVELS.map((l) => [l.roast_level, l.degrees_of_roast]));

export function buildFill(p: ProductData, ctx: FillContext): FillSuccess {
  const currency = p.currency ?? 'USD';
  const roaster = findRoaster(p, ctx.url, ctx.history);
  const pageGrams =
    parseGrams(p.title ?? '') ??
    parseGrams(p.attributes['net weight'] ?? p.attributes['weight'] ?? p.attributes['size'] ?? '');
  const variants: FillVariant[] = p.variants.map((v) => ({
    label: v.label,
    // The label's own weight text wins when present, then the whole-
    // product pageGrams guess (title/attributes) — both are the page's own
    // stated bag size. Shopify's numeric `grams` is often the *shipping*
    // weight (packaging included), not the bag size — e.g. a 200g bag
    // shipping as `grams: 226`, or two different-sized variants both
    // reporting the same `grams` — so it's only trusted as a last resort,
    // when neither the label nor the page states a weight at all.
    grams: parseGrams(v.label) ?? pageGrams ?? v.grams,
    costUsd: toUsd(v.price, currency, ctx.rates),
    originalPrice: currency === 'USD' ? null : `${formatMoney(v.price, currency)} ${currency}`
  }));
  const variantId = Number(new URL(ctx.url).searchParams.get('variant'));
  const preferred = variantId ? p.variants.findIndex((v) => v.id === variantId) : -1;
  const selected = variants.length
    ? pickVariant(variants.map((v) => v.grams), preferred >= 0 ? preferred : null, roaster, ctx.history)
    : null;
  const chosen = selected != null ? variants[selected] : null;
  const roast = findRoastLevel(p, ctx.roastLevels, roaster, ctx.history);
  const degrees = roast && (ctx.roastDegrees ?? DEFAULT_DEGREES).get(roast.level);
  const rest = suggestRest(roaster, roast && degrees !== undefined && degrees !== null ? { name: roast.level, degrees } : null, ctx.history);

  const fields: FillFields = {};
  const put = <K extends keyof FillFields>(key: K, value: FillFields[K] | null | undefined) => {
    if (value != null && value !== '') fields[key] = value;
  };
  put('roaster', roaster);
  const bareTitle = p.title ? stripSiteSuffix(p.title, [roaster, p.vendor, p.siteName, p.brand]) : null;
  put('coffee_name', bareTitle ? cleanName(bareTitle) : null);
  put('origin', findOrigin(p, ctx.origins));
  put('processing', conciseProcess(findProcessing(p, ctx.processing)));
  for (const f of COFFEE_ORIGIN_FIELDS) put(f, findOriginDetail(p, f));
  put('roast_level', roast?.level);
  put('rest_days_low', rest?.low);
  put('rest_days_high', rest?.high);
  put('image_url', p.image);
  if (chosen) {
    put('amount_g', chosen.grams);
    put('cost', chosen.costUsd);
  } else if (variants.length === 0) {
    put('amount_g', pageGrams);
  }

  const notes = [`Filled ${Object.keys(fields).length} fields`];
  if (!fields.origin) notes.push('origin not found');
  if (!fields.processing) notes.push('processing not found');
  if (roast?.note) notes.push(roast.note);
  else if (!roast) notes.push('roast level not found');
  if (!p.currency && variants.length) notes.push('currency not stated on the page, assumed USD');
  if (currency !== 'USD' && variants.length) {
    const original = chosen?.originalPrice ?? variants[0].originalPrice;
    if (!ctx.rates?.rates[currency]) notes.push(`${original} — couldn't convert to USD, cost left blank`);
    else if (chosen?.costUsd != null) notes.push(`${original} → ${formatMoney(chosen.costUsd, 'USD')} USD (rate ${ctx.rates.date})`);
    else notes.push(`prices converted from ${currency} (rate ${ctx.rates.date})`);
  }
  if (variants.length > 1 && selected == null) notes.push('pick a bag size below');

  return {
    fields,
    variants: variants.length > 1 ? variants : [],
    selected: variants.length > 1 ? selected : null,
    notes,
    restNote: rest?.note ?? null,
    beanBase: null
  };
}

// Rule 7d: per field, the first usable value wins, page then Bean Base. A locked field neither can convert is
// dropped with a note; any other field keeps the page value as is.
type StdFn = (field: string, v: string) => { value: string | null; review?: string };
export function mergeBeanBase(fill: FillSuccess, bb: { id: string; fields: FillFields } | null, std: StdFn): FillSuccess {
  const fields: Record<string, unknown> = { ...fill.fields };
  const notes = [...fill.notes];
  const added: (keyof FillFields)[] = [];
  const check = (k: string, v: unknown) => {
    if (v == null || v === '') return null;
    if (typeof v !== 'string') return { value: v };
    const r = std(k, v);
    return r.value != null && !r.review ? { value: r.value } : null;
  };
  for (const k of new Set([...Object.keys(fill.fields), ...Object.keys(bb?.fields ?? {})])) {
    const pv = fields[k], bv = (bb?.fields as Record<string, unknown> | undefined)?.[k];
    const page = check(k, pv), theirs = check(k, bv);
    if (page) fields[k] = page.value;
    else if (theirs) { fields[k] = theirs.value; added.push(k as keyof FillFields); }
    else if ((LOCKED_FIELDS as readonly string[]).includes(k)) {
      delete fields[k];
      const shown = pv ?? bv;
      if (shown != null && shown !== '') notes.push(`${COFFEE_ORIGIN_LABELS[k as CoffeeOriginField] ?? k[0].toUpperCase() + k.slice(1)} "${shown}" couldn't be converted, not filled`);
    }
  }
  if (notes[0]?.startsWith('Filled ')) notes[0] = `Filled ${Object.keys(fields).length} fields`;
  if (!bb) return { ...fill, fields: fields as FillFields, notes, beanBase: null };
  return { ...fill, fields: fields as FillFields, notes, beanBase: { id: bb.id, url: beanBaseCreditUrl(bb.id), fields: added } };
}

const STD_FIELDS = ['origin', 'roast_level', 'processing', 'variety', 'region', 'elevation', 'harvest_time', 'certification', 'tasting_notes', 'producer'];

// The one standardizer for fill values, shared by Fill from URL and the Bean Base picker so they cannot drift.
export function fillStandardizer(db: DatabaseSync): StdFn {
  const vocab = buildVocab(db.prepare('SELECT producer, farm, variety, region FROM coffees').all());
  const roastNames = getRoastNames(db).map((n) => n.name);
  return (field, v) => {
    if (!STD_FIELDS.includes(field)) return { value: v };
    const r = standardizeField(field as StdField, v, roastNames);
    return r.review ? r : { value: useVocab(field, r.value, vocab) };
  };
}

// Bean Base drops accents; the page text (already fetched) may have them. Site spelling then wins inside std.
export function standardizeBeanBase(fill: FillSuccess, hit: { id: string; fields: FillFields } | null, opts: { db: DatabaseSync; pageText?: string }): FillSuccess {
  const { pageText } = opts;
  const bb = hit && pageText != null
    ? { ...hit, fields: Object.fromEntries(Object.entries(hit.fields).map(([k, v]) => [k, typeof v === 'string' ? accentsFrom(v, pageText) : v])) as FillFields }
    : hit;
  return mergeBeanBase(fill, bb, fillStandardizer(opts.db));
}
