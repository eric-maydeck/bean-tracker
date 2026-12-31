import { BAG_BOARDS, BOARDS, GROUP_LABEL, LIKE_BOARDS, MON, lowFirst, type Board, type Rank, type Tab } from '#lib/insightsUrl.ts';
import { DESCRIPTION_MAX, fitList, plural, type Card, type Preview, type Thumb } from '#lib/linkPreview.ts';
import { originWithFlag } from '#lib/countryFlags.ts';
import { formatGrams } from '#lib/grams.ts';
import { clock12 } from '#lib/hours.ts';
import { usd, wholeUsd } from '#lib/money.ts';
import { likeGap } from '#lib/components/deltaColor.ts';
import { unitGap } from '#lib/unitGap.ts';
import type { ThumbCtx, ThumbFn } from './thumbTypes';
import { leaderboardTimeThumb } from './thumbs/leaderboards';
import { CONSUMPTION_THUMBS } from './thumbs/consumption';
import { HABITS_THUMBS } from './thumbs/habits';
import { ONHAND_THUMBS } from './thumbs/onhand';
import { SPEND_THUMBS } from './thumbs/spend';
import { BREWING_THUMBS } from './thumbs/brewing';
import { ERAS_THUMBS } from './thumbs/eras';
import type { BoardRow } from '#lib/server/insights/leaderboards.ts';
import type { Fmt, Holder, RecordPick, RecordsTab, Section } from '#lib/server/insights/records.ts';

// The heading link context lives in #lib/headingLink.ts; /stats keeps its old names.
import { provideHeadingLink, useHeadingLink, type HeadingLink } from '#lib/headingLink.ts';
export const provideChartLink = provideHeadingLink;
export const useChartLink = (): HeadingLink => useHeadingLink()!; // /stats always provides one

// ---- Formatters shared by Leaderboards/Records and the link preview (moved verbatim from the components). ----

export const BOARD_TITLE: Record<Board, string> = {
  roasters: 'Roasters', coffees: 'Coffees', origins: 'Origins', varieties: 'Varieties', producers: 'Producers', process: 'Process group', roast: 'Roast level',
  water: 'Water', dripper: 'Dripper', filter: 'Filter', grinder: 'Grinder', burrs: 'Burrs', machine: 'Machine', soupbrewer: 'Soup brewer', basket: 'Basket', caffeine: 'Caffeinated vs. decaf'
};
// A board's title; the dripper board follows the account's brewer word.
export const boardTitle = (b: Board, brewer = 'Dripper'): string => (b === 'dripper' ? brewer : BOARD_TITLE[b]);
export const RANK_LABEL: Record<Rank, string> = { rating: 'Rating', brews: 'Brews', grams: 'Grams', spend: 'Spend', ppg: '$/g', like: 'vs like coffees' };

// `whole`: the board's money format (ui-rules 46: one per list).
export function boardValue(v: number, rank: Rank, perPerson: boolean, whole?: boolean): string {
  if (rank === 'like') return likeGap(v);
  if (rank === 'rating') return v.toFixed(1);
  if (rank === 'grams') return formatGrams(v);
  if (rank === 'spend') return usd(v, whole);
  if (rank === 'ppg') return `${usd(v, whole)}/g`;
  return perPerson && v < 10 ? v.toFixed(1) : Math.round(v).toLocaleString('en-US');
}

export const RECORD_TITLE: Record<Section, string> = {
  taste: 'Taste', volume: 'Volume', freshness: 'Freshness & lifetime', money: 'Money', extremes: 'Brew extremes', gentle: 'Not quite your cup'
};
// "Oct 3, 2026"; a month holder (biggest buying month) is "Mar 2026".
export const holderDate = (d: string): string =>
  d.length === 7 ? `${MON[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}` : `${MON[+d.slice(5, 7) - 1]} ${+d.slice(8)}, ${d.slice(0, 4)}`;
// Day and month records are held by the date itself.
export const isDateHolder = (h: Holder): boolean => /^\d{4}-\d{2}(-\d{2})?$/.test(h.label);
export const holderName = (h: Holder): string => (isDateHolder(h) ? holderDate(h.label) : h.label);

const num = (n: number) => (Number.isInteger(n) ? n.toLocaleString('en-US') : n < 10 ? n.toFixed(1) : Math.round(n).toLocaleString('en-US'));
const grams = (n: number) => (n < 100 && !Number.isInteger(n) ? `${+n.toFixed(1)}g` : formatGrams(n));
const mss = (s: number) => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`;
// [value, small unit after it, the context line when the format moves the detail into the value].
export function recordParts(p: RecordPick, fmt: Fmt): [string, string?, string?] {
  const n = p.value;
  switch (fmt) {
    case 'rating': return [n.toFixed(1)];
    case 'count': return [num(n)];
    case 'grams': case 'ml': return [grams(n)];
    case 'days': return [num(n), n === 1 ? 'day' : 'days'];
    case 'gpd': return [num(n), 'g/day'];
    case 'money': return [usd(n)];
    case 'ppg': return [usd(n), '/g'];
    case 'clock': { const [hm, ap] = clock12(n).split(' '); return [hm, ap]; }
    case 'seconds': return [mss(n)];
    case 'ratio': return [`1:${n.toFixed(1)}`];
    case 'sd': return [`±${n.toFixed(2)}`];
    // Ranked by the adjusted delta (value), shown as the raw one (mean).
    case 'delta': return [`${p.mean! < 0 ? '−' : '+'}${Math.abs(p.mean!).toFixed(2)}`, undefined, 'Vs your average rating'];
    // An encoded setting: the text is the value. A shot or soup recipe ahead of it ("18g → 36g (1:2.0) · 3.2") goes under it.
    case 'grind': { const d = p.detail ?? '', i = d.lastIndexOf(' · '); return i < 0 ? [d] : [d.slice(i + 3), undefined, d.slice(0, i)]; }
    // Rating ÷ $/g isn't readable: the mean rating, "at $0.09/g" under it.
    case 'value': return [p.mean!.toFixed(1), undefined, `At ${usd(p.ppg!)}/g`];
  }
}
export const recordValue = (p: RecordPick, fmt: Fmt): string => {
  const [v, unit, line] = recordParts(p, fmt);
  return [unit ? v + unitGap(unit) + unit : v, line].filter(Boolean).join(' '); // "$0.09/g", "3 days", as the tile shows
};

// ---- The /stats link preview ----

// What each tab is about, in the owner's name (site.contactName from config).
const TAB_SUMMARY: Record<Tab, (n: string) => string> = {
  overview: (n) => `${n}'s brewing at a glance`,
  leaderboards: (n) => `${n}'s top roasters, coffees, origins and gear`,
  habits: (n) => `When and how ${n} brews`,
  consumption: (n) => `How much coffee ${n} buys and drinks`,
  records: (n) => `${n}'s bests and extremes`,
  milestones: (n) => `${n}'s brewing milestones`,
  insights: (n) => `Patterns in what ${n} rates highly`,
  onhand: (n) => `What's on ${n}'s shelf right now`,
  spend: (n) => `What ${n} spends on coffee, and on what`,
  sweetspots: (n) => `The recipes ${n} rates best`,
  brewing: (n) => `How ${n} dials in brews`,
  pours: (n) => `How ${n}'s recipes and pours compare`,
  water: (n) => `How water affects ${n}'s ratings`,
  gear: (n) => `How ${n}'s gear compares`,
  recaps: (n) => `${n}'s year in coffee, one recap per year`
};

interface PreviewInput {
  tab: Tab; owner: string; tabLabel: string; period: string; brews: number; avgRating: number | null; filters: string[]; chart?: string; line?: string; // line: replaces the brews/rating line
  rank: Rank; low?: Board[]; perPerson: boolean; boards: Record<Board, BoardRow[]> | null; records: RecordsTab | null; ctx?: ThumbCtx;
}
// A Records tile's own element id (#record-…): keys like "grindFine:A4Z (Femobook)" slugged.
export const recordAnchor = (key: string): string => `record-${key.replace(/[^a-zA-Z0-9]+/g, '-').replace(/-$/, '')}`;

const MEDAL = ['🥇', '🥈', '🥉'];
// Header line, then one row per entry: a medal (top 3) or "4." and the value first.
// `plain` (Lowest first): numbers only, the lowest row is no winner.
function ranked(header: string, rows: { value: string; name: string }[], plain = false): string {
  const prefix = header + '\n';
  const items = rows.slice(0, 5).map((r, i) => `${(!plain && MEDAL[i]) || `${i + 1}.`} ${r.value} · ${r.name}`);
  return prefix + fitList(items, '\n', false, DESCRIPTION_MAX - prefix.length);
}
// The page card (server/recaps/card.ts): the view's name big, "Stats · period" under it, and the thumbnail. Text is capped at 80 (verifyCard).
const clip = (s: string) => (s.length > 80 ? s.slice(0, 79) + '…' : s);
// On hand has no time range, so its cards say just "Stats" (#123).
const statsCard = (big: string, v: PreviewInput, thumb: Thumb): Card => ({ big, label: v.tab === 'onhand' ? 'Stats' : `Stats · ${v.period}`, thumb });
// Top 5 bars, as long as value ÷ largest (by size, so a negative "vs like coffees" gap still draws).
export function bars(rows: { value: number; text: string; name: string }[], plain: boolean): Thumb {
  const top = Math.max(...rows.map((r) => Math.abs(r.value)), 1e-9);
  return { kind: 'bars', rows: rows.slice(0, 5).map((r) => [clip(r.name), clip(r.text), Math.abs(r.value) / top]), ...(plain && { plain }) };
}
const holderRow = (h: Holder) => [h.sub, h.label].filter(Boolean).join(' · ');

// The Chart.js tabs' thumbnails by chart id. Merged per call: the thumb files import this one, so a module-level spread could hit a half-loaded cycle.
const thumbFor = (chart: string): ThumbFn | undefined => ({ ...CONSUMPTION_THUMBS, ...HABITS_THUMBS, ...ONHAND_THUMBS, ...SPEND_THUMBS, ...BREWING_THUMBS, ...ERAS_THUMBS })[chart];

export function insightsPreview(v: PreviewInput): Preview {
  const chart = v.chart ?? '';
  const board = BOARDS.find((b) => chart === `leaderboard-${b}`);
  // A board linked in its Over time view draws lines; the List view falls through to #118's bars. The text stays the page's own.
  // An Over time view with no drawable thumb (timed is null) falls back to the List bars below.
  const timed = board && v.ctx && leaderboardTimeThumb(v.ctx, board);
  if (timed) return { ...pagePreview(v), card: statsCard(timed.title, v, timed.thumb) };
  const all = board && v.boards?.[board];
  const rows = all && board && v.low?.includes(board) ? lowFirst(board, all) : all;
  // The board shows under this rank (hidden by rank=like, or unranked: spend/$ per g on a non-bag board).
  const shown = board && (v.rank !== 'like' || LIKE_BOARDS.includes(board)) && !((v.rank === 'spend' || v.rank === 'ppg') && !BAG_BOARDS.includes(board));
  if (board && rows?.length && shown) {
    const whole = (v.rank === 'spend' || v.rank === 'ppg') && wholeUsd(rows.map((r) => r.value));
    const lowest = !!v.low?.includes(board);
    const header = `${v.rank === 'rating' ? 'Avg rating' : RANK_LABEL[v.rank]} · ${v.period}${lowest ? ' · lowest first' : ''}`;
    const items = rows.map((r) => ({ value: boardValue(r.value, v.rank, v.perPerson, whole), name: board === 'origins' ? originWithFlag(r.label) : r.label }));
    return {
      title: `Stats: ${boardTitle(board, v.ctx?.data.brewer?.dripperLabel)}`,
      description: ranked(header, items, lowest),
      card: statsCard(boardTitle(board, v.ctx?.data.brewer?.dripperLabel), v, bars(rows.map((r, i) => ({ value: r.value, text: items[i].value, name: items[i].name })), lowest))
    };
  }
  const rec = v.records;
  if (rec && chart === 'records-top-coffees' && rec.topCoffees.length) {
    const items = rec.topCoffees.map((c) => ({ value: c.mean.toFixed(1), name: holderRow(c.holder) }));
    return { title: 'Stats: Top coffees', description: ranked(`Avg rating · ${v.period}`, items), card: statsCard('Top coffees', v, bars(items.map((x, i) => ({ value: rec.topCoffees[i].mean, text: x.value, name: x.name })), false)) };
  }
  // Roaster and coffee only: the brewer and filter would leave room for 3 rows, not 5 (user, 2026-10-25).
  if (rec && chart === 'records-top-brews' && rec.topBrews.length) {
    const items = rec.topBrews.map((b) => ({ value: b.rating.toFixed(1), name: [b.roaster, b.holder.label].filter(Boolean).join(' · ') }));
    return { title: 'Stats: Top brews', description: ranked(`Rating · ${v.period}`, items), card: statsCard('Top brews', v, bars(items.map((x, i) => ({ value: rec.topBrews[i].rating, text: x.value, name: x.name })), false)) };
  }
  const section = rec?.sections.find((s) => chart === `records-${s.key}`);
  if (section?.tiles.length) {
    const prefix = `${v.period}\n`;
    const items = section.tiles.map((t) => `${t.label} · ${recordValue(t, t.fmt)}`);
    const grid: Thumb = { kind: 'grid', tiles: section.tiles.slice(0, 6).map((t) => [clip(t.label), clip(recordValue(t, t.fmt))]) };
    return { title: `Stats: ${RECORD_TITLE[section.key]}`, description: prefix + fitList(items, '\n', false, DESCRIPTION_MAX - prefix.length), card: statsCard(RECORD_TITLE[section.key], v, grid) };
  }
  const tile = rec?.sections.flatMap((s) => s.tiles).find((t) => chart === recordAnchor(t.key));
  if (tile) {
    // A date holder is its own ISO date; any other holder shows its date (when) on its own line.
    const lines = [
      v.period, recordValue(tile, tile.fmt), isDateHolder(tile.holder) ? tile.holder.label : holderRow(tile.holder),
      !isDateHolder(tile.holder) && tile.holder.date, tile.ties.length > 0 && `Tied with ${tile.ties.length} more`
    ].filter(Boolean) as string[];
    const date = isDateHolder(tile.holder);
    const thumb: Thumb = { kind: 'tile', value: clip(recordValue(tile, tile.fmt)), holder: clip(date ? holderName(tile.holder) : tile.key === 'leastOrigin' ? originWithFlag(tile.holder.label) : holderRow(tile.holder)), ...(!date && tile.holder.date && { date: tile.holder.date }) };
    const name = tile.group ? `${tile.label} · ${GROUP_LABEL[tile.group]}` : tile.label; // a per-group extreme names its group
    return { title: `Stats: ${name}`, description: fitList(lines, '\n', false), card: statsCard(name, v, thumb) };
  }
  const page = pagePreview(v);
  const t = v.ctx && thumbFor(chart)?.(v.ctx);
  return t ? { ...page, card: statsCard(t.title, v, t.thumb) } : page;
}

function pagePreview(v: PreviewInput): Preview {
  return {
    title: `Stats: ${v.tabLabel}`,
    description: [
      TAB_SUMMARY[v.tab](v.owner),
      [v.period, ...v.filters].join(' · '),
      v.line ?? [plural(v.brews, 'brew'), v.avgRating != null && `Avg rating ${v.avgRating.toFixed(1)}`].filter(Boolean).join(' · ')
    ].join('\n')
  };
}
