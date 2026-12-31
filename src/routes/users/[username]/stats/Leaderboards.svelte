<script lang="ts" module>
  import { truncTip } from '#lib/components/labelTip.ts';
  import { sortDirLabel, sortDirTip } from '#lib/sortDirLabels.ts';
  import { LIKE_BOARDS, type Board, type Rank } from '#lib/insightsUrl.ts';
  import type { PageData } from './$types';
  import type { JumpLink } from './JumpNav.svelte';
  import { boardTitle } from './chartLink';

  type Rows = NonNullable<PageData['boards']>;
  const BANDS: Board[][] = [['roasters', 'coffees'], ['origins'], ['varieties', 'producers'], ['process', 'roast', 'water', 'dripper', 'filter', 'grinder', 'burrs', 'machine', 'soupbrewer', 'basket', 'caffeine']];
  // Dripper, Burrs, Machine, Soup brewer and Basket show only for a person who has that gear (data.gearBoards).
  // With gear private (gearBoards is then empty) Filter and Grinder, which otherwise always show, go too.
  const shown = (b: Board, gearBoards: Board[], gearHidden: boolean) =>
    !(gearHidden && (b === 'filter' || b === 'grinder')) && (!(['dripper', 'burrs', 'machine', 'soupbrewer', 'basket'] as Board[]).includes(b) || gearBoards.includes(b));
  export function jumpLinks(boards: Rows, cut: Board[], rank: Rank, brewer: string, gearBoards: Board[], gearHidden: boolean): JumpLink[] {
    // A whole tab with nothing to rank is one empty panel: no chips.
    if (!cut.length && BANDS.flat().every((b) => !boards[b].length)) return [];
    return BANDS.flat().filter((b) => (rank !== 'like' || LIKE_BOARDS.includes(b)) && shown(b, gearBoards, gearHidden) && (b !== 'caffeine' || boards.caffeine.length)).map((b) => [`leaderboard-${b}`, boardTitle(b, brewer)] as const);
  }
</script>

<script lang="ts">
  import { page } from '$app/state';
  import { linkable } from '#lib/paths.ts';
  import WholeNote from './WholeNote.svelte';
  import HeadingAnchor from '#lib/components/HeadingAnchor.svelte';
  import { bottomInView } from '#lib/scrollToBottom.ts';
  import { setting } from '#lib/settingName.ts';
  import Usd from '#lib/components/Usd.svelte';
  import { usd, wholeUsd } from '#lib/money.ts';
  import { useEmptyLine } from './coffeeNote';
  import SampleNote from '#lib/components/SampleNote.svelte';
  import Icon from '#lib/components/Icon.svelte';
  import TipBody from '#lib/components/TipBody.svelte';
  import TextTip from '#lib/components/TextTip.svelte';
  import CoffeeName from '#lib/components/CoffeeName.svelte';
  import { formatGrams } from '#lib/grams.ts';
  import WorldMap from '#lib/components/WorldMap.svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { allShownLine, hiddenLine, BAG_MIN_BREWS, POOLED_MIN_BAGS, POOLED_MIN_BREWS, scoredLine, withinNoise } from '#lib/sample.ts';
  import type { Tip } from '#lib/components/TipBody.svelte';
  import { BAG_BOARDS, BOARDS, boardNoun, lowFirst, COFFEES_AVG, DEFAULT_AVG, RANKS, boardAvg, type Avg, type BrewFilterKey, type BoardView, type BoardViews, type InsightsUrlState } from '#lib/insightsUrl.ts';
  import LikeLine from './LikeLine.svelte';
  import { RANK_LABEL, boardValue } from './chartLink';
  import { boardSize, boardView } from './multiLine';
  import { labelTip } from '#lib/components/labelTip.ts';
  import Chart from '#lib/components/Chart.svelte';
  import type { BoardSeries } from '#lib/server/insights/leaderboards.ts';
  import { deltaColor, deltaInk, likeGap } from '#lib/components/deltaColor.ts';

  let {
    boards, gearBoards, gearHidden, coverage, wholeKeys, cut, small, rank, avg, open, low, views, series, comparing, perPerson, placeTip, choose, link, part
  }: {
    part?: 'bar'; // 'bar': only the Rank by / Score controls (rendered inside the sticky bar), else the boards
    // avg: the URL's Score; undefined = each board's default (boardAvg).
    boards: Rows; gearBoards: Board[]; gearHidden: boolean; coverage: PageData['boardCoverage'] & {}; wholeKeys: BrewFilterKey[]; cut: Board[]; small: Partial<Record<Board, number>>; rank: Rank; avg: Avg | undefined; open: Board[]; low: Board[]; comparing: boolean; perPerson: boolean;
    placeTip: (e: ToggleEvent) => void; choose: (c: InsightsUrlState) => void;
    // views: the small boards' Over time pick, `wide` when expanded (URL; absent = List); series: Over time's lines (server,
    // only boards on it).
    views: BoardViews | undefined; series: Record<string, BoardSeries> | null;
    link: (href: string) => string; // the page's Period, Ratings and Coffees filter carried onto a row's link
  } = $props();

  // Top 10 where there are many items, top 5 for small sets (spec "Boards").
  const SIZE = boardSize;

  // Each board's Show all is its own: toggling one leaves the others as they are.
  const toggle = (b: Board) => {
    const next = BOARDS.filter((x) => (x === b ? !open.includes(x) : open.includes(x)));
    choose({ open: next.length ? next : undefined });
  };
  // Lowest first: the board's rows, lowest value first (one-bag groups left out), its own switch.
  const toggleLow = (b: Board) => {
    const next = BOARDS.filter((x) => (x === b ? !low.includes(x) : low.includes(x)));
    choose({ low: next.length ? next : undefined });
  };
  const listed = (b: Board) => (low.includes(b) ? lowFirst(b, boards[b]) : boards[b]);
  const VIEWS = [['list', 'List'], ['time', 'Over time']] as const;
  // v: undefined = List. Switching to Over time keeps an expansion already there.
  const setView = (b: Board, v: BoardView | undefined) => {
    const next = { ...views, [b]: v };
    choose({ views: Object.values(next).some(Boolean) ? next : undefined });
  };
  // The first and last non-null values bound a gap: a null between them is a period with no data (drawn dashed).
  const gappy = (vs: (number | null)[]) => vs.some((v, i) => v === null && vs.slice(0, i).some((x) => x !== null) && vs.slice(i).some((x) => x !== null));

  const plural = (n: number, w: string) => `${n.toLocaleString('en-US')} ${w}${n === 1 ? '' : 's'}`;
  // `whole`: the board's money format (ui-rules 46: one per list).
  const fmt = (v: number, whole?: boolean) => boardValue(v, rank, perPerson, whole);
  type Row = Rows[Board][number];
  const detail = (r: Row, costWhole?: boolean, b?: Board) =>
    [
      r.sub,
      ...(b === 'coffees' && r.beanRated ? ['rated as a whole'] // one bean rating, no brews to count
        : avg?.startsWith('best') && rank === 'rating' && r.atBest
        ? [`${plural(r.atBest, 'brew')} at ${r.best?.toFixed(1)}`, plural(r.bags, 'bag')]
        : rank === 'ppg' && r.cost !== undefined
          ? [plural(r.bags, 'bag'), usd(r.cost, costWhole), formatGrams(r.grams!)]
          : [plural(r.bags, 'bag'), r.brews ? plural(r.brews, 'brew') : null])
    ].filter(Boolean).join(' · ');
  const move = (m: Row['move']) =>
    m === undefined ? null
    : m === 'new' ? { text: 'new', cls: '', label: 'new' }
    : m > 0 ? { text: `▲${m}`, cls: 'trend-good', label: `up ${m} ${m === 1 ? 'place' : 'places'}` }
    : m < 0 ? { text: `▼${-m}`, cls: 'trend-bad', label: `down ${-m} ${m === -1 ? 'place' : 'places'}` }
    : { text: '=', cls: '', label: 'unchanged' };
  const ranks = $derived(page.data.hideCosts ? RANKS.filter((r) => r !== 'spend' && r !== 'ppg') : RANKS);
  const RANK_HELP: Record<Rank, string> = {
    rating: 'Average of your ratings.',
    brews: 'Number of brews.',
    grams: 'Grams brewed.',
    spend: 'Money spent on bags bought in the period.',
    ppg: 'Price per gram of bags bought in the period.',
    like: "Rating minus similar coffees' (same roast; process, roaster and origin too when there are enough)."
  };
  const AVG_LABEL: Record<Avg, string> = {
    raw: 'Raw average', min3: 'Average (3+ bags)', k2: 'Confidence adj. (light)', adjusted: 'Confidence adj. (strong)',
    best: 'Best brew', 'best-k2': 'Best, conf. adj. (light)', 'best-k5': 'Best, conf. adj. (strong)'
  };
  const AVG_HELP: Record<Avg, string> = {
    raw: "Average of each bag's rating, all groups ranked together.",
    min3: 'Leaves out coffees with under 4 rated brews and groups under 3 bags or 10 rated brews.',
    k2: "Adjusted for confidence: pulled toward your overall average until a group has about 2 bags, a coffee about 2 brews (light).",
    adjusted: 'Adjusted for confidence: pulled strongly toward your overall average until a group has about 5 bags, a coffee about 5 brews (strong).',
    best: 'The highest single brew rating in the group.',
    'best-k2': 'Best single brew, adjusted for confidence: pulled toward your overall average until the group has hit that score about 2 times (light).',
    'best-k5': 'Best single brew, adjusted for confidence: pulled toward your overall average until the group has hit that score about 5 times (strong).'
  };
  // How scores work dialog: examples assume an overall average of 7.0 and use the real formulas.
  const HOW: { group: string; items: { id: Avg; text: string; eg: string }[] }[] = [
    { group: 'Average', items: [
      { id: 'raw', text: "The average of each bag's rating; a bag counts once, weighted by its rated brews (n/(n+2): 1 brew a third, 4 brews two thirds, 10 brews 0.83), so a sachet brewed once can't outvote a full bag.", eg: 'Bags at 9 (10 brews) and 6 (1 brew) → 8.1. A one-bag roaster at 9.5 ranks above them.' },
      { id: 'min3', text: 'The same average; rows marked Low confidence are left out: coffees with under 4 rated brews, groups under 3 bags or 10 rated brews.', eg: 'A one-bag roaster at 9.5 is not listed; a 3-bag, 12-brew roaster at 8 is.' },
      { id: 'k2', text: "Adjusted for confidence: the average pulled toward your overall average, as if every group had 2 extra bags at that average (light). A coffee (one bag) gets 2 extra brews instead, so one lucky brew can't top the board.", eg: "A roaster's one 10-brew bag at 10 → 7.9; four at 9.5 → 8.6. A coffee at 9 over 6 brews → 8.5." },
      { id: 'adjusted', text: 'The same, with 5 extra bags, or 5 extra brews for a coffee (strong): small groups stay close to your overall average.', eg: 'One 10-brew bag at 10 → 7.4; four at 9.5 → 8.0. A coffee at 9 over 6 brews → 8.1.' }
    ] },
    { group: 'Peak', items: [
      { id: 'best', text: 'The highest single brew rating in the group.', eg: 'Brews of 8, 9 and 10 → 10.' },
      { id: 'best-k2', text: 'The best brew, pulled toward your overall average as if you had 2 extra brews at that average. A score hit repeatedly counts for more than a single lucky one.', eg: 'One 10 → 8.0. Four 9.5s → 8.7.' },
      { id: 'best-k5', text: 'The same, with 5 extra brews.', eg: 'One 10 → 7.5. Four 9.5s → 8.1.' }
    ] }
  ];
  const DEFAULT_HELP = `Coffees: ${AVG_LABEL[COFFEES_AVG]}. Other boards: ${AVG_LABEL[DEFAULT_AVG]}.`;
  // A rating row's value tip: a Coffees row under k2/adjusted shows the shrunk score beside the plain average it came
  // from (2 decimals: they can round to the same 1-decimal value); a group row its score ± 1 SE (user ruling
  // 2026-10-17). null: no tip (other ranks, peak modes).
  // Either way, when dial-in brews were skipped the tip says both counts (the row shows the scored one).
  // A tip (and its dotted underline) only when it adds something the row lacks (user, 2026-10-17): both counts, a ±, or
  // a plain average that differs from the score. Raw with every brew scored, or a tip that repeats the row: none.
  const valueTip = (b: Board, r: Row): Tip | null => {
    const base = scoreTip(b, r), counts = rank === 'rating' || rank === 'like' ? scoredLine(r.sample) : null;
    return counts ? { ...(base ?? { title: r.label }), lines: [`${counts}.`] } : base;
  };
  const scoreTip = (b: Board, r: Row): Tip | null =>
    rank === 'like' ? { title: r.label, rows: [[setting(RANK_LABEL.like), likeGap(r.value), deltaInk(r.value)]] } // the signed gap, inked like the row's
    : rank !== 'rating' ? null
    : b === 'coffees' && r.mean !== undefined && r.atBest === undefined
      ? r.value.toFixed(2) === r.mean.toFixed(2) ? null // it would only repeat the row
      : { title: r.label, rows: [[setting(AVG_LABEL[boardAvg(b, avg)]), r.value.toFixed(2)], ['Plain average', r.mean.toFixed(2)]] }
    : r.se !== undefined
      ? { title: r.label, rows: [[setting(AVG_LABEL[boardAvg(b, avg)]), `${r.value.toFixed(1)} ± ${r.se.toFixed(1)}`]], note: '± is the standard error, how sure this average is. The true one is usually within it.' }
    : null;
  // Rating boards whose rows differ by less than their noise (withinNoise), named in one line under the boards.
  const noisy = $derived(rank === 'rating' ? BANDS.flat().filter((b) => b !== 'caffeine' && withinNoise(boards[b])) : []);
  const names = (bs: Board[]) => {
    const xs = bs.map((b) => boardNoun(b, page.data.brewer.dripperLabel));
    const s = xs.length < 2 ? xs[0] : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`;
    return s[0].toUpperCase() + s.slice(1);
  };
  let help = $state<HTMLDialogElement>();
  const footed = (band: Board[]) => band.some((x) => listed(x).length > SIZE(x) && !unranked(x));
  const unranked = (b: Board) => (rank === 'spend' || rank === 'ppg') && !BAG_BOARDS.includes(b);
  const emptyText = () =>
    rank === 'spend' || rank === 'ppg' ? 'No bags bought in this period.'
    : rank === 'like' ? 'No coffees with a like group to compare in this period.' : 'No brews in this period.';
  // A board the confident cutoff emptied says what its rows lacked, not "No brews" (every other Score shows every
  // rated group, each bag weighted by its brews).
  // The Expand button (CSS: wider than 640) sits over the chart's corner; the plot starts below it.
  const roomy = new MediaQuery('min-width: 641px');
  const need = (b: Board) => `${b === 'coffees' ? `${BAG_MIN_BREWS}+ rated brews` : `${POOLED_MIN_BAGS}+ bags and ${POOLED_MIN_BREWS}+ rated brews`}`;
  const boardEmpty = (b: Board) =>
    cut.includes(b) ? `No ${boardNoun(b, page.data.brewer.dripperLabel)} with ${need(b)} in this period.` : emptyText();
  // A board the confident cutoff trimmed (some rows left): one line under the rows saying what it ranks and how many are hidden,
  // with the way to show them (a Score that keeps every group, each with its Low confidence chip). Every card of a band
  // reserves the band's longest such line, so the cards stay level.
  const SHOW_ALL_AVG: Avg = 'adjusted';
  // Under the board's default Score the line offers the hidden groups; under another one it says all are shown and offers the way back.
  const showingAll = (b: Board) => boardAvg(b, avg) !== boardAvg(b, undefined);
  const smallLine = (b: Board) => showingAll(b) ? allShownLine(boardNoun(b, page.data.brewer.dripperLabel), need(b), boards[b].length) : hiddenLine(boardNoun(b, page.data.brewer.dripperLabel), need(b), small[b] ?? 0);
  const BEAN_NOTE = 'Includes coffees rated as a whole, not per brew.';
  const hasSmallNote = (b: Board) => !!small[b] && boards[b].length > 0 && !unranked(b) && b !== 'caffeine';
  const notesOf = (b: Board) => [hasSmallNote(b) ? smallLine(b).lead + smallLine(b).show : '', boards[b].some((r) => r.beanRated) ? BEAN_NOTE : ''].filter(Boolean);
  // The note lines to reserve under a card, per layout: the fullest set (most lines, then most text) among the cards that
  // share its visual row when the band has `cols` columns (cards in order; Caffeinated vs. decaf has its own row at 2). A row where no card
  // shows a note reserves nothing. Which layout shows is CSS: .twin-2 / .twin-3 (a band of 2 or 6 to 11 cards; 1 column otherwise).
  const twinNotes = (b: Board, cards: Board[], cols: 2 | 3) => {
    const flow = cards.filter((x) => cols === 3 || x !== 'caffeine');
    const at = flow.indexOf(b);
    if (at < 0) return [];
    const row = flow.slice(at - (at % cols), at - (at % cols) + cols).map(notesOf);
    return row.reduce((a, n) => (n.length > a.length || (n.length === a.length && n.join('').length > a.join('').length) ? n : a), [] as string[]);
  };
  const emptyLine = useEmptyLine();
</script>

{#snippet bar()}
<div class="rank-bar">
  <div class="form-field">
    <span><button class="mode-tip-button" popovertarget="tip-rank" aria-describedby="tip-rank"><span class="tip-text">Rank by</span><Icon name="question" /></button></span>
    <select
      aria-label="Rank by"
      value={rank}
      onchange={(e) => {
        const r = e.currentTarget.value as Rank;
        // A board that can't rank by the new Rank by is not shown, so it is not left open (or Lowest first).
        const gone = (b: Board) => ((r === 'spend' || r === 'ppg') && !BAG_BOARDS.includes(b)) || (r === 'like' && !LIKE_BOARDS.includes(b));
        const keep = open.filter((b) => !gone(b)), keepLow = low.filter((b) => !gone(b));
        choose({
          rank: r,
          ...(keep.length < open.length ? { open: keep.length ? keep : undefined } : {}),
          ...(keepLow.length < low.length ? { low: keepLow.length ? keepLow : undefined } : {})
        });
      }}
    >
      {#each ranks as r (r)}<option value={r} title={RANK_HELP[r]}>{RANK_LABEL[r]}</option>{/each}
    </select>
  </div>
  <div class="mode-tip" id="tip-rank" popover onbeforetoggle={placeTip}>
    <TipBody tip={{ title: 'Rank by', lines: ranks.map((r) => `${setting(RANK_LABEL[r])}: ${RANK_HELP[r][0].toLowerCase()}${RANK_HELP[r].slice(1)}`) }} />
  </div>
    <div class="mode-tip" id="tip-score" popover onbeforetoggle={placeTip}><TipBody tip={{ title: 'Score', lines: ['How each score is worked out.', 'Click for the full explanation.'] }} /></div>
    <div class="form-field" class:off={rank !== 'rating'} use:labelTip={rank === 'rating' ? undefined : 'Applies when ranking by Rating'}>
      <span><button class="mode-tip-button" aria-haspopup="dialog" data-tip="tip-score" onclick={() => help?.showModal()}><span class="tip-text">Score</span><Icon name="question" /></button></span>
      <!-- Default (no avg param): each board's own Score (boardAvg); any other pick applies to every board. -->
      <select aria-label="Score" aria-disabled={rank !== 'rating'} tabindex={rank === 'rating' ? undefined : -1} value={avg ?? ''} onchange={(e) => rank === 'rating' && choose({ avg: (e.currentTarget.value || undefined) as Avg | undefined })}>
        <option value="" title={DEFAULT_HELP}>Default</option>
        <optgroup label="Average">
          {#each ['raw', 'min3', 'k2', 'adjusted'] as const as a (a)}<option value={a} title={AVG_HELP[a]}>{AVG_LABEL[a]}</option>{/each}
        </optgroup>
        <optgroup label="Peak">
          {#each ['best', 'best-k2', 'best-k5'] as const as a (a)}<option value={a} title={AVG_HELP[a]}>{AVG_LABEL[a]}</option>{/each}
        </optgroup>
      </select>
    </div>
</div>

<dialog
  bind:this={help}
  class="how-dialog"
  aria-labelledby="how-title"
  onclick={(e) => e.target === help && help.close()}
>
  <header>
    <h2 id="how-title">How scores work</h2>
    <button class="button button-ghost close" aria-label="Close" onclick={() => help?.close()}>×</button>
  </header>
  <div class="how-body">
    <!-- A group header like Average's and Peak's, though redundant: one design language in the tip (user, 2026-10-17). -->
    <h3>Default</h3>
    <p><b class="setting-name">Default.</b> Coffees: <span class="setting-name">{AVG_LABEL[COFFEES_AVG]}</span>. Other boards: <span class="setting-name">{AVG_LABEL[DEFAULT_AVG]}</span>.</p>
    {#each HOW as g (g.group)}
      <h3>{g.group}</h3>
      {#each g.items as it (it.id)}
        <p>
          <b class="setting-name">{AVG_LABEL[it.id]}</b>{#if it.id === COFFEES_AVG}{' '}<span class="setting-note">(default for Coffees)</span>{:else if it.id === DEFAULT_AVG}{' '}<span class="setting-note">(default for other boards)</span>{/if}.
          {it.text} <span class="eg">{it.eg}</span>
        </p>
      {/each}
    {/each}
    <p class="eg">Examples assume your overall average is 7.0.</p>
  </div>
  <footer><button class="button" onclick={() => help?.close()}>Close</button></footer>
</dialog>
{/snippet}

{#snippet board(b: Board, cards: Board[])}
  {@const rows = boards[b]}
  {@const size = SIZE(b)}
  {@const isOpen = open.includes(b)}
  <!-- One money format per board (ui-rules 46): whole dollars for all when any amount is $1,000+. -->
  {@const whole = (rank === 'spend' || rank === 'ppg') && wholeUsd(rows.map((r) => r.value))}
  {@const costWhole = rank === 'ppg' && wholeUsd(rows.map((r) => r.cost))}
  {@const fixed = b === 'caffeine'}
  {@const ownBean = rows.some((r) => r.beanRated)}
  {@const ownNotes = [hasSmallNote(b), ownBean].filter(Boolean)}
  {@const isLow = low.includes(b) && !fixed}
  {@const bv = boardView(rows, series?.[b], { board: b, low, open, views, rank })}
  {@const ordered = bv.ordered}
  {@const shown = isOpen ? ordered : ordered.slice(0, size)}
  {@const top = Math.max(...shown.map((r) => r.value), 0)}
  <!-- Over time under Lowest first: the lowest groups' lines, lowest first (the server sends them best first). -->
  {@const pool = bv.pool}
  <!-- rank=like: a zero-centred bar, scaled to the board's largest |gap| (signed values, ui gate P4). -->
  {@const span = Math.max(...rows.map((r) => Math.abs(r.value)), 1e-9)}
  {@const { switchable, pick, view } = bv}
  <!-- Caffeine is always Over time: no List, Lowest first or Expand. Alone in its row its chart is 200px; beside other cards it is as tall as they are (CSS). -->
  {@const wide = pick === 'wide'}
  <section class="chart-panel board" class:fill={unranked(b)} class:open={isOpen} class:timeview={view === 'time'} class:fixed class:wide data-board={b} style:--rows={size}
    data-lines={view === 'time' ? (isOpen ? pool.length : Math.min(size, pool.length)) : undefined}>
    <div class="board-head">
      <HeadingAnchor id="leaderboard-{b}">{boardTitle(b, page.data.brewer?.dripperLabel)}</HeadingAnchor>
      <div class="board-tools">
        <!-- First in the tools, one box pressed or not; gone (the head keeps its height) where there is nothing to order. -->
        {#if rows.length && !unranked(b) && !fixed}
          <button class="icon-button low-switch" aria-pressed={isLow} aria-label={sortDirLabel(isLow ? 'asc' : 'desc')} use:labelTip={sortDirTip(isLow ? 'asc' : 'desc')}
            onclick={() => toggleLow(b)}><Icon name={isLow ? 'sort-ascending' : 'sort-descending'} /></button>
        {/if}
        {#if switchable}
          <div class="form-field group-field">
            <span class="sr-only">Shown as</span>
            <div class="tab-group tab-group-compact" role="group" aria-label="{boardTitle(b, page.data.brewer?.dripperLabel)} shown as">
              {#each VIEWS as [v, label] (v)}<button aria-pressed={view === v} onclick={() => setView(b, v === 'list' ? undefined : (pick ?? 'time'))}>{label}</button>{/each}
            </div>
          </div>
        {/if}
      </div>
    </div>
    {#if b === 'origins' && rows.length}<p class="like-note">Counts coffee you've consumed, not coffee you've bought.</p>{/if}
    {#if (b === 'varieties' || b === 'producers') && rows.length}
      {@const c = coverage[b]}
      <p class="like-note">{#if b === 'varieties'}{rank === 'spend' || rank === 'ppg' ? 'A bag counts' : 'A brew counts'} toward each of its coffee's varieties.{' '}{/if}{c.with} of {c.of} bags{rank === 'spend' || rank === 'ppg' ? ' bought' : ''} have a {b === 'varieties' ? 'variety' : 'producer'}.</p>
    {/if}
    <div class="board-body" class:time={view === 'time'}>
      {#if b === 'origins' && rows.length}<div class="board-map"><WorldMap rows={rows.map((r) => ({ ...r, href: r.href && linkable(page.data.visible, r.href) ? link(r.href) : undefined }))} {rank} valueText={(v) => fmt(v, whole)} valueLabel={RANK_LABEL[rank]} /></div>{/if}
      {#if unranked(b)}
        <p class="board-note fill">Not ranked by {RANK_LABEL[rank]}: it's per bag.</p>
      {:else if !rows.length}
        <p class="board-note">{emptyLine(boardEmpty(b))}</p>
      {:else if view === 'time'}
        {@const sr = series?.[b]}
        <!-- The server sends every group's line, best first (colors follow that order, so Show all keeps the top ones'). -->
        {@const lines = bv.lines}
        {#if sr && lines.length && sr.labels.length}
          <!-- The chart fills the List's body height, so neither switching views nor Show all resizes the card (the legend grows
               inside it). -->
          <div class="time-chart">
            <!-- In the chart's top-right corner, not the head: the head is the same in List and Over time and never wraps for it.
                 Only where the band has columns to span (CSS hides it on a phone). -->
            {#if !fixed}<button class="icon-button expand" aria-label={wide ? 'Shrink chart' : 'Expand chart'} aria-pressed={wide} use:labelTip={wide ? 'Shrink chart' : 'Expand chart'}
              onclick={() => setView(b, wide ? 'time' : 'wide')}><Icon name={wide ? 'arrows-in-simple' : 'arrows-out-simple'} /></button>{/if}
            <Chart type="line" kind="timeline" padTop={roomy.current && !fixed ? 36 : 0} labels={sr.labels} values={lines[0].values} datasetLabel={lines[0].label}
              series={lines.slice(1)} legend dashGaps integer={rank === 'brews'} format={(v) => fmt(v)} height="fill" />
          </div>
          <p class="chart-note">{RANK_LABEL[rank]} per {sr.by}, {lines.length === pool.length ? (lines.length > 1 ? `all ${lines.length} ` : '') : `${isLow ? 'lowest' : 'top'} ${lines.length} `}{boardNoun(b, page.data.brewer.dripperLabel)}{#if lines.some((l) => gappy(l.values))}{' · '}Dashed: {sr.by}s with no data{/if}{#if fixed && ordered.some((r) => r.sample?.small)}{' · '}Few brews: {ordered.filter((r) => r.sample?.small).map((r) => r.label).join(', ')}{/if}</p>
        {:else}<p class="board-note">{emptyLine('No data in this period.')}</p>{/if}
      {:else}
        <ol class="board-rows" class:diverge={rank === 'like'}>
          {#each shown as r, i (r.key)}
            {@const m = comparing ? move(isLow ? r.lowMove : r.move) : null}
            {@const half = rank === 'like' ? Math.abs(r.value) / span / 2 : 0}
            <li class="board-row bar" class:liked={r.like && rank !== 'like'} class:small-sample={r.sample?.small}
              style:--share={rank === 'like' ? half : top > 0 ? Math.max(0, r.value / top) : 0}
              style:--left={rank === 'like' ? (r.value < 0 ? 0.5 - half : 0.5) : undefined}
              style:--bar-color={rank === 'like' ? deltaColor(r.value) : undefined}>
              <span class="rank">{i + 1}</span>
              <span class="who">
                <!-- Only the coffees board's labels are coffee names (the others: roasters, origins, gear…). -->
                {#snippet who()}{#if b === 'coffees'}<CoffeeName name={r.label} />{:else}{r.label}{/if}{/snippet}
                {#if r.href && linkable(page.data.visible, r.href)}<a href={link(r.href)}>{@render who()}</a>{:else}<span class="name">{@render who()}</span>{/if}

                <span class="who-line"><small use:truncTip>{detail(r, costWhole, b)}</small>{#if r.sample?.small}<SampleNote s={r.sample} />{/if}</span>
                <!-- Under rank=like the value already is this gap. -->
                {#if r.like && rank !== 'like'}<LikeLine like={r.like} />{/if}
              </span>
              <span class={rank === 'like' ? `val ${deltaInk(r.value)}` : 'val'}
                >{#if valueTip(b, r)}<TextTip value label={fmt(r.value)} tip={valueTip(b, r)!} />{:else if rank === 'spend' || rank === 'ppg'}<Usd n={r.value} {whole} suffix={rank === 'ppg' ? '/g' : ''} />{:else}{fmt(r.value)}{/if}</span>
              {#if comparing}<span class="move {m?.cls ?? ''}" role="img" aria-label={m?.label}>{m?.text}</span>{/if}
            </li>
          {/each}
          {#each { length: Math.max(0, size - shown.length) } as _, i (i)}
            <li class="board-row placeholder" aria-hidden="true"><span class="rank">{shown.length + i + 1}</span><span class="who">—</span></li>
          {/each}
        </ol>
      {/if}
      {#if isLow && !unranked(b) && ordered.length < rows.length}<p class="chart-note">Groups with one bag are left out.</p>{/if}
    </div>
    <!-- Notes sit right under the rows, so a band's note lines start at the same y (rows are level). Each card takes its own height;
         the hidden twin is the band's fullest set of note lines as they are now (nothing for an expanded state that isn't showing),
         so no card has an empty strip. A stacked band needs none (CSS). -->
    {#if ownNotes.length || twinNotes(b, cards, 2).length || twinNotes(b, cards, 3).length}
      <div class="notes">
        <div class="notes-real">
          {#if hasSmallNote(b)}<p class="chart-note small-note">{smallLine(b).lead}<button class="link-like" onclick={() => choose({ avg: showingAll(b) ? undefined : rank === 'like' ? 'raw' : SHOW_ALL_AVG })}>{smallLine(b).show}</button></p>{/if}
          {#if ownBean}<p class="chart-note bean-note">{BEAN_NOTE}</p>{/if}
        </div>
        {#each [2, 3] as const as cols (cols)}<div class="notes-twin twin-{cols}" aria-hidden="true">{#each twinNotes(b, cards, cols) as t, i (i)}<p class="chart-note">{t}</p>{/each}</div>{/each}
      </div>
    {/if}
    <!-- The footer exists only for a Show all button. A band with one reserves that space in its other cards (.has-foot,
         CSS), so cards are level by their own content, not by stretching: a card that opens can't resize the others. -->
    {#if ordered.length > size && !unranked(b)}
      <footer class="board-foot">
        <button class="button button-ghost" aria-expanded={isOpen} onclick={(e) => bottomInView(e.currentTarget.closest('.board-foot'), () => toggle(b))}
          >{isOpen ? `Show top ${size}` : `Show all (${ordered.length})`}</button
        >
      </footer>
    {/if}
  </section>
{/snippet}

{#if part === 'bar'}{@render bar()}{:else}
<!-- A whole tab with nothing to rank is one empty panel, not ten empty boards (rule 28). -->
{#if !cut.length && BANDS.flat().every((b) => !boards[b].length)}
  <section class="chart-panel"><p class="hl-empty">{emptyLine(emptyText())}</p></section>
{:else}
  <!-- Under like only coffees and roasters rank; the rest are left out, with one line saying so (no empty cards). -->
  {#each BANDS as full, i (i)}
    {@const band = full.filter((b) => (rank !== 'like' || LIKE_BOARDS.includes(b)) && shown(b, gearBoards, gearHidden) && (b !== 'caffeine' || boards.caffeine.length))}
    {#if band.length}
      <div class="board-band band-{band.length}" class:has-like={rank !== 'like' && band.some((b) => boards[b].some((r) => r.like))} class:has-foot={footed(band)}>
        {#each band as b (b)}{@render board(b, band)}{/each}
      </div>
    {/if}
  {/each}
  {#if wholeKeys.length && (rank === 'spend' || rank === 'ppg')}<WholeNote keys={wholeKeys} />{/if}
  {#if noisy.length}<p class="like-note noise-note">{names(noisy)} differ by less than their noise: their order can change with the next few bags. Each value's tip gives its ±.</p>{/if}
  {#if rank === 'like'}<p class="like-note"><span class="setting-name">{RANK_LABEL.like}</span> ranks coffees and roasters only. Decaf is compared with decaf, caffeinated with caffeinated. A roaster is compared with other roasters' coffees. Coffees with too few like coffees to compare, or under 4 rated brews, are left out.</p>{/if}
{/if}
{/if}

<style>
  /* .mode-tip / .mode-tip-button base styles are in app.css. */
  .rank-bar {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-3);
  }
  .rank-bar .form-field {
    margin-bottom: 0;
  }
  /* All three fields share one label line and one control height (checked in test:ui). */
  .rank-bar .form-field > span {
    display: block;
    line-height: 1.2;
  }
  .rank-bar .mode-tip-button {
    min-height: 0;
    font-size: inherit;
    line-height: inherit;
  }
  /* A control that doesn't apply keeps its place, greyed; the field carries the tip. */
  .rank-bar .form-field.off select {
    pointer-events: none;
  }
  .rank-bar select {
    min-height: 2.25rem;
    margin: 0;
    font-size: 0.85rem;
  }
  /* Cards in a band share one height: fixed rows, placeholders for empty slots; the grid stretches
     them level (the Show all footer exists only on boards that need it). */
  .board-band {
    --row-h: 3rem;
    display: grid;
    grid-template-columns: repeat(var(--cols, 1), minmax(0, 1fr));
    align-items: stretch;
    gap: var(--space-3);
    margin-bottom: var(--space-3);
  }
  /* A row with a vs-like line is taller (.liked, --row-h-like). Side by side, the whole band takes that height so the
     cards stay level; stacked, only rows with a line grow. */
  @media (min-width: 641px) {
    .board-band.has-like {
      --row-h: var(--row-h-like);
    }
  }
  /* An opened List card alone grows; its neighbors keep their own height. An opened Over time card doesn't grow (Show all only
     adds lines), so it doesn't start this. */
  .board-band:has(.board.open:not(.timeview)) {
    align-items: start;
  }
  /* An Over time card never stretches: only a List card grows, and only by its own Show all. */
  .board.timeview {
    align-self: start;
  }
  @media (min-width: 641px) {
    .band-2,
    .band-6,
    .band-7,
    .band-8,
    .band-9,
    .band-10,
    .band-11 {
      --cols: 2;
    }
  }
  /* viewport ~1280px. Three across only where the widest head (title + tools, 284px, plus 4) fits one row: a 3-up card head is
     ~288px at 992px of band width (measured), so 996px keeps a little room. Below that it is 2-up; heads stack only once 2-up
     or 1-up can't fit either (see the stacking rules at .board-head). */
  @container insights (min-width: 996px) {
    .band-6,
    .band-7,
    .band-8,
    .band-9,
    .band-10,
    .band-11 {
      --cols: 3;
    }
    /* 3-up (the 6-to-11-board band only): a last card alone in its row spans all three, one of two spans two (3n+1 / 3n+2). */
    :is(.band-6, .band-7, .band-8, .band-9, .band-10, .band-11) > .board:last-child:nth-child(odd):not(.wide) {
      grid-column: auto;
    }
    :is(.band-6, .band-7, .band-8, .band-9, .band-10, .band-11) > .board:last-child:nth-child(3n + 1):not(.wide) {
      grid-column: 1 / -1;
    }
    :is(.band-6, .band-7, .band-8, .band-9, .band-10, .band-11) > .board:last-child:nth-child(3n + 2):not(.wide) {
      grid-column: span 2;
    }
  }
  .board {
    margin: 0;
  }
  /* 2-up: a lone last card (odd count) takes the whole row. The 3-up rules in the container query above override it. */
  @media (min-width: 641px) {
    .board-band > .board:last-child:nth-child(odd) {
      grid-column: 1 / -1;
    }
  }
  /* Below 3-up, Caffeinated vs. decaf (a 200px chart there) takes its own row, so it never sits beside a
     taller list; the card before it then follows the lone-last-card rule. */
  @container insights (max-width: 995.98px) {
    .board-band > .board.fixed,
    .board-band > .board:nth-child(odd):has(+ .board.fixed:last-child) {
      grid-column: 1 / -1;
    }
  }
  /* An expanded Over time card spans the band's row; dense flow lets the cards after it fill the gap it leaves, at their
     normal width. */
  .board.wide {
    grid-column: 1 / -1;
  }
  .board-band:has(.board.wide) {
    grid-auto-flow: dense;
  }
  /* Expand / Shrink (inside .time-chart, over its top-right corner): only where the band has more than one column. */
  .expand {
    display: none;
  }
  @media (min-width: 641px) {
    .expand {
      display: inline-flex;
      position: absolute;
      top: 0;
      right: 0;
      z-index: 1;
      width: 2.25rem;
      height: 2.25rem;
    }
  }
  .low-switch {
    width: 2.25rem;
    height: 2.25rem;
  }
  .low-switch[aria-pressed='true'] {
    background: color-mix(in srgb, var(--color-accent) 18%, var(--color-surface));
    border-color: var(--color-accent);
  }
  @media (max-width: 640px) {
    .low-switch {
      width: 44px;
      height: 44px;
    }
  }
  .board-tools {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  .board-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-1) 0;
    margin-bottom: var(--space-3);
    min-height: 2.25rem;
  }
  @media (max-width: 640px) {
    .board-head {
      min-height: 44px;
    }
  }
  /* Where the widest head (title + tools, 284px, plus 4) can't fit one row, ALL heads stack: title, then the tools. CSS on the
     band's width, not measured per head, so it holds from first paint (no shift under a jump target) and never depends on a
     board's title. 1-up: head = band - 34px, so under 335px; 2-up: head = band / 2 - 39.5px, so under 656px (measured). 3-up never
     stacks (it starts at 996px, see above). */
  @media (max-width: 640px) {
    @container insights (max-width: 334px) {
      .board-head {
        flex-direction: column;
        align-items: flex-start;
        min-height: 0;
      }
      .board:not(.fixed) .board-head .board-tools {
        min-height: 44px; /* a head without tools keeps the same two-row height */
      }
    }
  }
  @media (min-width: 641px) {
    @container insights (max-width: 655px) {
      .board-head {
        flex-direction: column;
        align-items: flex-start;
        min-height: 0;
      }
      .board:not(.fixed) .board-head .board-tools {
        min-height: 2.25rem;
      }
    }
  }
  .board-head :global(h2),
  .board-head :global(.form-field) {
    margin: 0;
  }
  /* "Brewing device" plus the List / Over time tools must fit one row on the narrowest card (360 px phone, or a 3-up landscape card). */
  .board-head :global(h2) {
    white-space: nowrap;
    font-size: 0.95rem;
  }
  .board-head :global(.tab-group) {
    flex-wrap: nowrap;
  }
  .board-head :global(.tab-group button) {
    min-height: 2.25rem;
    margin: 0;
    padding-inline: 0.3rem;
  }
  @media (max-width: 640px) {
    .board-head :global(.tab-group button) {
      min-height: 44px;
      min-width: 44px;
      padding-inline: 0.15rem;
    }
  }
  /* A value's tip (TextTip) sits over the row's stretched link, so hover and tap reach it (ui-rules 41). */
  .board :global(.val .text-tip) {
    position: relative;
    z-index: 1;
  }
  /* Phones: a 1-decimal value is ~20px wide; side padding (pulled back by the margin) grows its target to 44 (rule 4). */
  @media (max-width: 640px) {
    .board :global(.val .text-tip) {
      padding-inline: 12px;
      margin-inline: -12px;
    }
  }
  /* The row rules (.board-rows, .board-row, .rank, .who, .val) are :global() in +page.svelte,
     shared with the lab tabs. */
  /* The per-bag note keeps the band's row height; an empty board is one short line (gate 3), its panel
     stretched to the row like every board. */
  .board-note {
    margin: 0;
    padding: var(--space-4) 0;
  }
  .like-note {
    margin: 0;
    padding: var(--space-4) 0;
    text-align: center;
    color: var(--color-text-muted);
  }
  .board-note.fill {
    min-height: calc(var(--rows) * var(--row-h));
  }
  .board-note {
    display: grid;
    place-items: center;
    text-align: center;
    color: var(--color-text-muted);
  }
  /* rank=like: the zero line the bars grow from. */
  .board-rows.diverge {
    background: linear-gradient(var(--color-border), var(--color-border)) 50% 0 / 1px 100% no-repeat;
  }
  .move {
    min-width: 2.5rem;
    text-align: right;
    font-size: 0.8rem;
    color: var(--color-text-muted);
    font-variant-numeric: tabular-nums;
  }
  /* ui-rules 29: the overview's trend colors (same tokens). */
  .move.trend-good {
    color: var(--color-fresh);
  }
  .move.trend-bad {
    color: var(--color-urgent);
  }
  .placeholder {
    color: var(--color-text-muted);
    opacity: 0.45;
  }
  /* Over time: the body is the List's height (rows × row height), the chart takes what the caption leaves. */
  .board.timeview {
    display: flex;
    flex-direction: column;
  }
  .board-body.time {
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    min-height: calc(var(--rows) * var(--row-h));
  }
  /* The chart is laid out inside this box (absolute), whatever height the card is stretched to. A sane minimum keeps the
     plot readable under a wrapped legend. */
  .time-chart {
    position: relative;
    flex: 1 1 0;
    min-height: max(12rem, var(--legend-need, 0px)); /* Chart.svelte sets --legend-need: a long legend grows the card rather than clip */
  }
  /* Caffeine alone in its row: the chart's own height, not the List's (it has no List). */
  .fixed .board-body.time {
    min-height: 0;
  }
  /* Its note leads into the chart, and its head has no tools to make room for. */
  .fixed .board-head {
    min-height: 0;
  }
  .fixed .time-chart {
    flex: none;
    height: 200px;
  }
  /* 3-up it shares its row (unless it is the lone last card, 3n+1): the same head, body and footer space as the cards beside it. */
  @container insights (min-width: 996px) {
    .fixed:not(:nth-child(3n + 1)) .board-body.time {
      min-height: calc(var(--rows) * var(--row-h));
    }
    .fixed:not(:nth-child(3n + 1)) .board-head {
      min-height: 2.25rem;
    }
    .fixed:not(:nth-child(3n + 1)) .time-chart {
      flex: 1 1 0;
      height: auto;
    }
    .has-foot > .fixed:not(:nth-child(3n + 1))::after {
      content: '';
      display: block;
      height: 2.75rem;
    }
  }
  .time-chart :global(.chart-container) {
    position: absolute;
    inset: 0;
  }
  /* The real lines and a hidden twin (the fullest note lines of the cards in this visual row) share a cell: the card is as tall as
     the row needs. Which twin applies follows the band's columns (see the band-N rules above): 2-up from 641px, 3-up from a
     996px container for 6 to 11 cards; a single column needs none. */
  .notes {
    display: grid;
  }
  .notes > * {
    grid-area: 1 / 1;
  }
  .notes-twin {
    display: none;
    visibility: hidden;
  }
  @media (min-width: 641px) {
    :is(.band-2, .band-6, .band-7, .band-8, .band-9, .band-10, .band-11) .twin-2 {
      display: block;
    }
  }
  @container insights (min-width: 996px) {
    :is(.band-6, .band-7, .band-8, .band-9, .band-10, .band-11) .twin-2 {
      display: none;
    }
    :is(.band-6, .band-7, .band-8, .band-9, .band-10, .band-11) .twin-3 {
      display: block;
    }
  }
  .link-like {
    all: unset;
    cursor: pointer;
    color: var(--color-accent);
    text-decoration: underline;
  }
  /* Phones: padding grows the target to 44 (rule 4), the negative margin keeps the line as it was. */
  @media (max-width: 640px) {
    .link-like {
      display: inline-block;
      padding: 13px 8px;
      margin: -13px -8px;
    }
  }
  .link-like:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: 2px;
  }
  /* Caffeine alone in its row has nothing to level with; 3-up it gets the same space (the .fixed rules above). */
  .has-foot > .board:not(.fixed):not(:has(.board-foot))::after {
    content: '';
    display: block;
    height: 2.75rem;
  }
  .board-foot {
    display: flex;
    justify-content: center;
    align-items: center;
    height: 2.75rem;
  }
  .board-foot button {
    margin: 0;
  }
  @media (max-width: 640px) {
    .board-foot button {
      min-height: 44px;
    }
    .rank-bar .form-field {
      flex: 1 1 0;
      min-width: 0;
    }
    .rank-bar select {
      min-height: 44px;
      font-size: 16px;
    }
  }
  /* Origins: map beside its list on wide screens (list column fixed, map takes the rest and
     sits at the top), above it below 1100px at its natural height. */
  /* viewport 1100px */
  @container insights (min-width: 1068px) {
    .board[data-board='origins'] .board-body {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(16rem, 20rem);
      gap: var(--space-3);
      align-items: stretch;
    }
    /* The map is cropped (slice) to the list's height, so it fills the column edge to edge;
       the cropped strips are empty Pacific. */
    .board-map {
      height: calc(var(--rows) * var(--row-h));
    }
  }
  .how-dialog {
    width: min(34rem, 100% - 2rem);
    max-height: calc(100dvh - 1rem);
    padding: 0;
    border: 1px solid var(--color-border);
    border-radius: var(--radius);
    background: var(--color-surface);
    color: inherit;
  }
  .how-dialog[open] {
    display: flex;
    flex-direction: column;
  }
  .how-dialog::backdrop {
    background: rgb(0 0 0 / 0.45);
  }
  .how-dialog header,
  .how-dialog footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: var(--space-2) var(--space-3);
  }
  .how-dialog footer {
    justify-content: flex-end;
    border-top: 1px solid var(--color-border);
  }
  .how-dialog h2 {
    margin: 0;
    font-size: 1.1rem;
  }
  .how-dialog h3 {
    margin: var(--space-3) 0 var(--space-1);
    font-size: 0.8rem;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--color-text-muted);
  }
  .how-dialog .button {
    margin: 0;
    min-height: 2.25rem;
  }
  .how-dialog .close {
    min-width: 2.25rem;
    font-size: 1.4rem;
    line-height: 1;
  }
  .how-body {
    overflow-y: auto;
    padding: 0 var(--space-3) var(--space-3);
    font-size: 0.9rem;
    line-height: 1.4;
  }
  .how-body h3:first-child {
    margin-top: 0;
  }
  .how-body p {
    margin: 0 0 var(--space-2);
  }
  .eg {
    color: var(--color-text-muted);
  }
  @media (max-width: 640px) {
    .how-dialog .button {
      min-height: 44px;
      min-width: 44px;
    }
  }
</style>
