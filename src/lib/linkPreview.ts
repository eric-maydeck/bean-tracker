import { averageText, RATING_MAX } from '#lib/rating.ts';
import { R } from '#lib/paths.ts';
import type { CoffeeRow, SubscriptionRow } from './types';
import { TIP_LABEL, type Drops, type Mode, type Tip } from './lotus';
import type { StatusTab } from './coffeeViewState';
import { formatBag, formatGrams } from './grams';
import { originWithFlag } from './countryFlags';
import { glue, unitGap } from './unitGap';
import { GEAR_KINDS, KIND_PLURAL, kindLabel, fieldsFor, specText, type GearKind, type GearValues } from './gear';
import { BREWER_TYPES, BREWER_LABEL, type BrewerType } from './insightsUrl';
import { KINDS, type ChartTimeline } from './pourShapes';
import type { Recap } from './server/recaps/recap';

// `card`: the text of the default image card (/preview.png) when there's no image; else derived from the title.
// `thumb`: a small picture of a Stats view under the title (server/recaps/card.ts): top-5 bars (label, value, 0..1 length;
// `plain`: no medals, as Lowest first), one record tile (value, holder, date line), or a grid of up to 6 tiles (label, value).
// `vbars`/`lines`: a shape-only chart (src/lib/chartThumb.ts): up to 3 series of 2..40 points, values 0..100, colour = THUMB_TOKENS index.
export const THUMB_TOKENS = [...Array.from({ length: 14 }, (_, i) => `--series-${i + 1}`), '--series-brown-1', '--series-brown-2', '--series-brown-3', '--series-other'] as const;
// `colors`: a per-point colour override (THUMB_TOKENS indices, one per point) on a single vbars series. `x`: tick labels [point index, text] (<=7);
// `y`: the [baseline, top] value labels; `vals`: a label per bar (vbars, <=12 bars). All optional, strings <=12 chars.
export interface ThumbSeries { label: string; color: number; values: (number | null)[]; colors?: number[] }
export interface ThumbLabels { x?: [number, string][]; y?: [string, string]; vals?: string[] }
export type Thumb =
  | { kind: 'bars'; rows: [string, string, number][]; plain?: boolean }
  | ({ kind: 'vbars'; series: ThumbSeries[]; stacked?: boolean } & ThumbLabels)
  | ({ kind: 'lines'; series: ThumbSeries[] } & Omit<ThumbLabels, 'vals'>)
  | { kind: 'tile'; value: string; holder: string; date?: string }
  | { kind: 'grid'; tiles: [string, string][] };
// `coffee`: a coffee's card layout (name from the top, roaster at the bottom), with its saved photo on the right when there is one
// (a local /img/ copy only, never a remote URL) on its backdrop fill.
export interface Card { big: string; label: string; timeline?: ChartTimeline; thumb?: Thumb; coffee?: { photo?: { src: string; fill: string } } }
export const PHOTO_RE = /^(?:\/users\/[a-z0-9_-]{3,30})?\/img\/(coffees|roasters|gear)\/[0-9a-f]{64}\.webp$/;
export interface Preview { title: string; description: string; image?: { src: string; alt: string } | null; card?: Card }

// "Stats: Roasters" -> big "Roasters", label "Stats"; a title without "Page: " is big alone.
export function previewCard(p: Preview): Card {
  if (p.card) return p.card;
  const i = p.title.indexOf(': ');
  return i < 0 ? { big: p.title, label: '' } : { big: p.title.slice(i + 2), label: p.title.slice(0, i) };
}

// base64url of [big, label, timeline?, thumb?, coffee? ([] or [photo src, fill])] (UTF-8; a missing field before a present one is null): no characters that need escaping in a URL or an HTML attribute. The server signs
// it (server/previewCard.ts). The timeline is compact: pours [startS, durationS, grams, kind index], swirls, totalS, windows [startS, targetS, bloom].
const r1 = (n: number) => Math.round(n * 10) / 10;
const wire = (t: ChartTimeline) => [
  t.pours.map((p) => [r1(p.startS), r1(p.durationS), r1(p.grams), KINDS.indexOf(p.kind)]),
  t.swirls.map(r1), r1(t.totalS), (t.windows ?? []).map((w) => [r1(w.startS), r1(w.targetS), w.bloom])
];
const wireSeries = (t: { series: ThumbSeries[] }) => t.series.map((s) => (s.colors ? [s.label, s.color, s.values, s.colors] : [s.label, s.color, s.values]));
const trim = <T extends unknown[]>(a: T): T => { while (a.length && a.at(-1) === null) a.pop(); return a; };
const wireThumb = (t: Thumb) => t.kind === 'bars' ? ['bars', t.rows.map(([l, v, f]) => [l, v, Math.round(f * 1000) / 1000]), t.plain ? 1 : 0]
  : t.kind === 'vbars' ? trim(['vbars', wireSeries(t), t.stacked ? 1 : 0, t.x ?? null, t.y ?? null, t.vals ?? null]) : t.kind === 'lines' ? trim(['lines', wireSeries(t), t.x ?? null, t.y ?? null])
  : t.kind === 'tile' ? ['tile', t.value, t.holder, t.date ?? ''] : ['grid', t.tiles];
export function encodeCard(c: Card): string {
  const a = [c.big, c.label, c.timeline?.pours.length ? wire(c.timeline) : null, c.thumb ? wireThumb(c.thumb) : null, c.coffee ? (c.coffee.photo ? [c.coffee.photo.src, c.coffee.photo.fill] : []) : null];
  while (a.at(-1) === null) a.pop();
  return btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(a)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const DESCRIPTION_MAX = 300;

// A `/…` path gets the origin, an http(s) URL is kept, anything else (data: URIs) gives no image.
export function absoluteImage(src: string, origin: string): string | null {
  if (src.startsWith('/') && !src.startsWith('//')) return origin + src;
  return /^https?:\/\//i.test(src) ? src : null;
}

export const plural = (n: number, word: string): string => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;

const f1 = (n: number) => n.toFixed(1).replace(/\.0$/, '');
// An average rating on the brew scale in use (#335); on 10 it reads as f1 does.
const avgText = (stored: number, max: number) => averageText(stored, max).replace(/\.0+$/, '');
const join = (parts: (string | null | undefined | false)[], sep = ' · ') => parts.filter(Boolean).join(sep);

export function fitList(items: string[], sep: string, more: boolean, max = DESCRIPTION_MAX): string {
  let text = '';
  for (let k = items.length; k >= 1; k--) {
    const dropped = items.length - k;
    text = items.slice(0, k).join(sep) + (more && dropped ? `${sep}…and ${dropped} more` : '');
    if (text.length <= max) return text;
  }
  return text.length > max ? text.slice(0, max - 1) + '…' : text; // lone first item over max
}

export function coffeePreview(
  c: Pick<CoffeeRow, 'roaster' | 'coffee_name' | 'origin' | 'processing' | 'amount_g' | 'roast_date' | 'grams_left'>,
  image: { src: string; alt: string; fill?: string } | null
): Preview {
  const details = join([
    c.origin?.trim() && originWithFlag(c.origin.trim()),
    c.processing?.trim(),
    c.amount_g != null && formatBag(c.amount_g, c.grams_left != null && c.grams_left < c.amount_g ? c.grams_left : null),
    c.roast_date && `Roasted ${c.roast_date}`
  ]);
  // Always the coffee card (no bare photo), with the saved photo when there's a local copy.
  const card: Card = { big: c.coffee_name, label: c.roaster ?? '', coffee: image?.fill && PHOTO_RE.test(image.src) ? { photo: { src: image.src, fill: image.fill } } : {} };
  return { title: c.coffee_name, description: fitList([c.roaster, details].filter(Boolean), '\n', false), image: null, card };
}

export function waterPreview(w: { mode: Mode; tip: Tip; recipe: string; ml: number; drops: Drops; gh: number; kh: number; target?: { gh: number; kh: number }; idealMl?: number[] }): Preview {
  const title = w.mode === 'recipe' ? `Water: ${w.recipe}` : w.mode === 'drops' ? 'Water: Custom drops' : 'Water: Custom target';
  const d = w.drops;
  const drops = (n: number) => `${n} drop${n === 1 ? '' : 's'}`;
  // What each value is aiming for, after it: the recipe's (its ideal mLs, `idealMl`) or the typed-in target.
  const word = w.mode === 'recipe' ? 'recipe' : 'target';
  const aim = (n: number | undefined, unit: string) => (w.mode !== 'drops' && n != null ? ` (${word} ${f1(n)}${unit})` : '');
  const lines = [
    'Lotus drop calculator',
    `Water: ${w.ml}mL${w.mode === 'recipe' && w.idealMl ? ` (recipe ${w.idealMl.join('mL or ')}mL)` : ''}`,
    `Dropper: ${TIP_LABEL[w.tip]}`,
    `Ca: ${drops(d.ca)}`, `Mg: ${drops(d.mg)}`, `Na: ${drops(d.na)}`, `K: ${drops(d.k)}`,
    `GH: ${f1(w.gh)}ppm${aim(w.target?.gh, 'ppm')}`, `KH: ${f1(w.kh)}ppm${aim(w.target?.kh, 'ppm')}`
  ];
  return { title, description: lines.join('\n') };
}

export function onDeckPreview(view: 'open' | 'next', show: 'all' | 'caffeinated' | 'decaf', coffees: Pick<CoffeeRow, 'coffee_name' | 'roaster'>[]): Preview {
  const title = join(['On Deck: ' + (view === 'open' ? 'Currently open' : 'Next up'), show === 'caffeinated' ? 'Caffeinated' : show === 'decaf' ? 'Decaf' : null]);
  const lines = coffees.map((c, i) => `${i + 1}. ${c.roaster} · ${c.coffee_name}`);
  return { title, description: lines.length ? fitList(lines, '\n', true) : view === 'open' ? 'Nothing open right now.' : 'Backlog is empty.' };
}

export const pickPreview = (kind?: 'coffee' | 'brewer'): Preview => ({ title: 'Pick for me', description: `Spin a wheel or roll a D20 to choose ${kind === 'brewer' ? 'a brewer' : 'what to brew next'}.` });

// The budget is the project's documented one; adjust if Discord truncates.
export const RECIPE_PREVIEW_MAX = DESCRIPTION_MAX;

// One recipe's link preview: its one-liner, steps, temperature and notes, then how many brews matched and their average
// rating. The one-liner goes first when the lot is over the budget; still over, fitList cuts it.
export function recipePreview(r: { timeline?: ChartTimeline | null; name: string; description: string; steps: string; tempNotes: string | null; n: number; avgRating: number | null; brewTime?: string | null }, brewMax = RATING_MAX): Preview {
  const stats = join([plural(r.n, 'brew'), r.avgRating != null && `avg ${avgText(r.avgRating, brewMax)}`, r.brewTime && `most brews took ${r.brewTime}`]);
  const rest = [r.steps, r.tempNotes, stats].filter(Boolean) as string[];
  const all = [r.description, ...rest].filter(Boolean).join('\n');
  return { title: r.name, description: all.length <= RECIPE_PREVIEW_MAX ? all : fitList(rest, '\n', false, RECIPE_PREVIEW_MAX), card: { big: r.name, label: 'Recipes', ...(r.timeline ? { timeline: r.timeline } : {}) } };
}

export function recipesPreview(names: string[]): Preview {
  if (!names.length) return { title: 'Recipes', description: 'No saved recipes.' };
  return { title: 'Recipes', description: fitList([plural(names.length, 'recipe'), ...names], '\n', true), card: { big: 'Recipes', label: plural(names.length, 'recipe') } };
}

export function subscriptionsPreview(subs: Pick<SubscriptionRow, 'roaster_service' | 'subscription_name'>[]): Preview {
  if (!subs.length) return { title: 'Subscriptions', description: 'No subscriptions.' };
  const lines = subs.map((s) => join([s.roaster_service, s.subscription_name]));
  return { title: 'Subscriptions', description: fitList([plural(subs.length, 'subscription'), ...lines], '\n', true), card: { big: 'Subscriptions', label: plural(subs.length, 'subscription') } };
}

const STATUS_LABEL: Record<StatusTab, string> = { backlog: 'Backlog', open: 'Open', archive: 'Archive', all: 'All' };

export function coffeesPreview(v: { count: number; grams: number; status: StatusTab[]; query: string; chips: string[] }): Preview {
  const q = v.query.trim();
  const lines = [v.status.map((s) => STATUS_LABEL[s]).join(' + '), join([...v.chips, q && `“${q}”`]), join([plural(v.count, 'coffee'), formatGrams(v.grams)])];
  return { title: 'Coffee Collection', description: fitList(lines.filter(Boolean), '\n', false), card: { big: 'Coffee Collection', label: plural(v.count, 'coffee') } };
}

// A recap link: the cover (bare URL, an unknown slide) or one slide, with its card image (server/recaps/card.ts).
// The card URL carries, for an admin's preview year, preview=1 (the card endpoint 404s it otherwise).
export function recapPreview(r: Recap, slideId: string | undefined, home: string): Preview {
  const s = r.slides.find((x) => x.id === slideId);
  const id = s ? s.id : slideId === 'poster' ? 'poster' : 'cover';
  const head = `${r.year} in coffee`;
  const title = !s ? head
    : s.roaster ? `${head} · ${s.lead} ${s.roaster} · ${s.big}`
    : `${head} · ${s.lead} ${glue(s.big)}${s.unit ? unitGap(s.unit) + s.unit : ''}`;
  const q = new URLSearchParams();
  if (r.preview) q.set('preview', '1');
  const qs = q.size ? `?${q}` : '';
  return {
    title,
    description: fitList([s ? s.context : `${r.poster.sub} ${r.poster.footer}`], ' ', false),
    image: { src: `${home}${R.recaps}/${r.year}/card/${id}.png${qs}`, alt: title }
  };
}

// The Gear page: counts by kind (kinds with none left out).
export function gearsPreview(list: { kind: GearKind }[], brewer?: string): Preview {
  const lines = GEAR_KINDS.map((k) => [k, list.filter((g) => g.kind === k).length] as const).filter(([, n]) => n).map(([k, n]) => (k === 'accessory' && n > 1 ? `${n} ${KIND_PLURAL[k].toLowerCase()}` : plural(n, kindLabel(k, brewer).toLowerCase())));
  return { title: 'Gear', description: lines.join('\n'), card: { big: 'Gear', label: plural(list.length, 'piece') + ' of gear' } };
}

const CARD_LABEL_MAX = 60; // cardFontSize keeps the label at 40px up to here (server/recaps/card.ts)

// One piece of gear: name, kind, rating, brews, grams and its filled specs; its photo (a local /img/ copy) on the card.
export function gearPreview(t: { kind: GearKind; name: string; rating: number | null; brews: number; grams: number; values: GearValues; image: { src: string; fill: string } | null; adjustableSpeed: boolean; brewType?: BrewerType | null }, brewer?: string, brewMax = RATING_MAX): Preview {
  // A brewer's specs follow its brew type (given, else read back from the card's saved brewType label).
  const brewType = t.brewType ?? BREWER_TYPES.find((x) => BREWER_LABEL[x] === t.values.brewType);
  const specs = fieldsFor(t.kind, { adjustableSpeed: t.adjustableSpeed, brewType })
    .filter((f) => f.type !== 'url' && t.values[f.key] !== undefined)
    .map((f) => `${f.label}: ${specText(f, t.values[f.key])}`);
  // On 10 the average is rounded half up first, as it always was.
  const avg = t.rating != null && `${avgText(brewMax === RATING_MAX ? Math.round(t.rating * 10) / 10 : t.rating, brewMax)} avg`;
  const description = fitList([kindLabel(t.kind, brewer), avg || null, plural(t.brews, 'brew'), `${formatGrams(t.grams)} brewed`, ...specs].filter(Boolean) as string[], '\n', false);
  let label = join([kindLabel(t.kind, brewer), avg, plural(t.brews, 'brew')]);
  const spec = specs.find((s) => [...join([label, s])].length <= CARD_LABEL_MAX);
  if (spec) label = join([label, spec]);
  return { title: t.name, description, image: null, card: { big: t.name, label, coffee: t.image && PHOTO_RE.test(t.image.src) ? { photo: t.image } : {} } };
}
