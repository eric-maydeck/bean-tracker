<script lang="ts" module>
  import type { RecordsTab, RecordTile } from '#lib/server/insights/records.ts';
  import type { JumpLink } from './JumpNav.svelte';
  import { RECORD_TITLE } from './chartLink';

  const TITLE = RECORD_TITLE;
  const sectionList = (t: RecordsTab) => t.sections.map((s) => ({ ...s, title: TITLE[s.key] }));
  export function jumpLinks(t: RecordsTab): JumpLink[] {
    return sectionList(t).map((s) => [`records-${s.key}`, s.title] as const);
  }
</script>

<script lang="ts">
  import { page } from '$app/state';
  import { linkable } from '#lib/paths.ts';
  import { formatDate } from '#lib/formatDate.ts';
  import { unitGap } from '#lib/unitGap.ts';
  import WholeNote from './WholeNote.svelte';
  import { setting } from '#lib/settingName.ts';
  import Usd from '#lib/components/Usd.svelte';
  import { useEmptyLine } from './coffeeNote';
  import Icon from '#lib/components/Icon.svelte';
  import TipBody from '#lib/components/TipBody.svelte';
  import CoffeeName from '#lib/components/CoffeeName.svelte';
  import { DIAL_HELP, GROUP_LABEL, RATINGS_LABEL, type BrewFilterKey, type BrewGroup, type InsightsUrlState, type Ratings, type Dial, type Top } from '#lib/insightsUrl.ts';
  import type { Fmt, Holder, RecordPick } from '#lib/server/insights/records.ts';
  import { rowVars } from './rows';
  import { holderDate, isDateHolder, holderName, recordAnchor, recordParts, recordValue } from './chartLink';
  import HeadingAnchor from '#lib/components/HeadingAnchor.svelte';
  import LikeLine from './LikeLine.svelte';
  import GroupSwitch from './GroupSwitch.svelte';
  import UnlinkedName from './UnlinkedName.svelte';
  import ShowMore from './ShowMore.svelte';
  import TileCaption from './TileCaption.svelte';
  import CapItem from '#lib/components/CapItem.svelte';

  let {
    t, wholeKeys, ratings, dial, top, topc, perPerson, allRange, compareLabel, ratingsHelp, personHelp, placeTip, choose, link: pageLink
  }: {
    t: RecordsTab; wholeKeys: BrewFilterKey[]; ratings: Ratings; dial: Dial; top: Top | undefined; topc: Top | undefined; perPerson: boolean;
    allRange: boolean; compareLabel: string;
    ratingsHelp: Record<Ratings, string>; personHelp: string; placeTip: (e: ToggleEvent) => void; choose: (c: InsightsUrlState) => void; link: (href: string) => string;
  } = $props();
  // Holder links to the Leaderboards carry the Period and filters; the rest are unchanged.
  const into = (href?: string) => (href?.startsWith('/') ? pageLink(href) : href);

  const anchor = recordAnchor;
  const date = (d: string) => (d.length === 10 ? formatDate(d) : holderDate(d)), isDate = isDateHolder,
    name = (h: Parameters<typeof holderName>[0]) => (isDate(h) ? date(h.label) : h.label), parts = recordParts, plain = recordValue;
  // The record's inputs (what its value is made of), on their own line: a derived value shows its working.
  // Roaster money records count bags bought in the period: the line says which window.
  const BOUGHT = new Set(['roasterSpend', 'roasterBags']);
  const inputs = (p: RecordPick, fmt: Fmt, key = '') =>
    parts(p, fmt)[2] ?? (fmt === 'grind' ? undefined : BOUGHT.has(key) ? `${p.detail}${allRange ? ', all time' : ' this period'}` : p.detail);
  // Badge: a snapshot ("Now"), an all-time-only record, or a period holder that is the all-time record
  // (not when the period covers all the data, where every record is).
  // The compare line names its window, as the Compare menu does ("Previous 12 months" → "Prev. 12
  // months"); a label too long for a tile line (custom dates) says "Previous period".
  let wasLabel = $derived.by(() => {
    const l = compareLabel.replace(/^Previous /, 'Prev. ');
    return l && l.length <= 16 ? l : 'Previous period';
  });
  const BADGE_HELP = {
    record: 'Holds the all-time record.',
    alltime: 'Counted over all time, whatever the Period.',
    now: 'Right now, whatever the Period.'
  };
  const badge = (r: RecordTile) => (r.scope === 'now' ? 'Now' : r.scope || (r.allTime === null && !t.coversAll) ? 'All-time' : null);

  // A cut-off line or name shows its full text on hover (mouse) or focus (keyboard, tap): one shared
  // tip, placed like placeTip's. A cut line with no link inside gets a tabindex so it can take focus.
  let fullTip = $state<HTMLElement>();
  const cut = (el: HTMLElement) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
  function full(el: HTMLElement) {
    const show = () => {
      // A line with its own tip trigger (an unlinked BQ name) opens that tip instead: the trigger's phone tap padding reads as cut.
      if (!fullTip || el.querySelector('.mode-tip-button') || !cut(el)) return;
      fullTip.replaceChildren(...[...el.childNodes].map((n) => n.cloneNode(true))); // keeps a coffee name's color
      const r = el.getBoundingClientRect(), below = r.bottom + 96 < innerHeight;
      fullTip.style.setProperty('--x', `${r.left + r.width / 2}px`);
      fullTip.style.setProperty('--y', `${below ? r.bottom : r.top}px`);
      fullTip.toggleAttribute('data-above', !below);
      fullTip.showPopover();
    };
    const hide = () => fullTip?.matches(':popover-open') && fullTip.hidePopover();
    const over = (e: PointerEvent) => e.pointerType === 'mouse' && show();
    const ro = new ResizeObserver(() => {
      if (el.querySelector('a, button')) return;
      if (cut(el)) el.tabIndex = 0;
      else el.removeAttribute('tabindex');
    });
    ro.observe(el);
    const on: [string, EventListener][] = [['pointerenter', over as EventListener], ['pointerleave', hide], ['focusin', show], ['focusout', hide]];
    for (const [e, f] of on) el.addEventListener(e, f);
    return { destroy: () => { ro.disconnect(); hide(); for (const [e, f] of on) el.removeEventListener(e, f); } };
  }

  // A grind tile naming a burr set, not only its grinder.
  const namesSet = (key: string) => /^grind(Fine|Coarse):/.test(key) && !page.data.brewOptions.grinders.some((g: { name: string }) => key.endsWith(`:${g.name}`));
  let sections = $derived(sectionList(t));
  const emptyLine = useEmptyLine();
</script>

{#snippet caption(id: string, label: string, rating: boolean, every: boolean, pp: boolean, chart: string)}
  <TileCaption {chart} {label}
    >{#if rating}<CapItem><button class="mode-tip-button" popovertarget="tip-{id}" aria-describedby="tip-{id}"
        ><span class="tip-text">{every && dial === 'dialed' ? 'Always all brews' : RATINGS_LABEL[ratings]}</span><Icon name="question" /></button
      ></CapItem>{/if}{#if pp}<CapItem><button class="mode-tip-button" popovertarget="tip-pp-{id}" aria-describedby="tip-pp-{id}"
        ><span class="tip-text">per person</span><Icon name="question" /></button
      ></CapItem>{/if}</TileCaption
  >
  {#if rating}<div class="mode-tip" id="tip-{id}" popover onbeforetoggle={placeTip}><TipBody tip={{ title: RATINGS_LABEL[ratings], lines: [ratingsHelp[ratings], every ? `${setting('Always all brews')}: this record is about dial-in.` : DIAL_HELP[dial]] }} /></div>{/if}
  {#if pp}<div class="mode-tip" id="tip-pp-{id}" popover onbeforetoggle={placeTip}><TipBody tip={{ title: 'Per person', lines: [personHelp] }} /></div>{/if}
{/snippet}

<!-- Holders are coffees, brews, roasters, gear or dates: `text` colors only the coffee names in them. -->
{#snippet link(h: Holder)}{#if h.unlinked}<UnlinkedName name={h.label} />{:else if h.href && linkable(page.data.visible, h.href)}<a href={into(h.href)}><CoffeeName text={name(h)} /></a>{:else}<CoffeeName text={name(h)} />{/if}{/snippet}

{#snippet holderLine(q: string, p: RecordPick, fmt: Fmt)}
  <span class="hl-line" use:full>{q}: {plain(p, fmt)} · {@render link(p.holder)}</span>
{/snippet}

<!-- A list tip: one row per entry, the name cut to a line and its date muted at the right. -->
{#snippet tipList(id: string, head: string | null, rows: { name: string; side: string; href?: string }[])}
  <div class="mode-tip tip-list" id={id} popover onbeforetoggle={placeTip}>
    {#if head}<strong class="tip-title"><CoffeeName text={head} /></strong>{/if}
    <ul>{#each rows as row, i (i)}<li><span>{#if row.href && linkable(page.data.visible, row.href)}<a href={into(row.href)}><CoffeeName text={row.name} /></a>{:else}<CoffeeName text={row.name} />{/if}</span>{#if row.side}<small>{row.side}</small>{/if}</li>{/each}</ul>
  </div>
{/snippet}

{#snippet tile(r: RecordTile, id: string, style: string)}
  {@const [v, unit] = parts(r, r.fmt)}
  {@const b = badge(r)}
  {@const why = inputs(r, r.fmt, r.key)}
  <!-- Lines come in groups (holder + its sub; inputs + date; All-time + Was), tight inside, a little
       apart between. -->
  <div class="hl-card" id={anchor(r.key)} data-burrs={namesSet(r.key) || undefined} {style}>
    <span class="hl-value">{#if r.fmt === 'money' || r.fmt === 'ppg'}<Usd n={r.value} tipSuffix={r.fmt === 'ppg' ? '/g' : ''} />{:else}<CoffeeName text={v} />{/if}{#if unit}<small>{`${unitGap(unit)}${unit}`}</small>{/if}</span>
    <div class="grp">
      <span class="hl-holder" use:full>{@render link(r.holder)}</span>
      {#if r.holder.sub}<span class="hl-line" use:full>{r.holder.sub}</span>{/if}
    </div>
    {#if why || !isDate(r.holder)}
      <div class="grp">
        {#if r.fmt === 'value' && r.ppg != null}<span class="hl-line at">At <Usd n={r.ppg} suffix={'/g'} /></span>
        {:else if why}<span class="hl-line" use:full><CoffeeName text={why} /></span>{/if}
        {#if !isDate(r.holder)}<span class="hl-line">{date(r.holder.date)}</span>{/if}
      </div>
    {/if}
    {#if r.ties.length}
      <button class="mode-tip-button hl-line record-ties" popovertarget="ties-{id}" aria-describedby="ties-{id}"
        ><span class="tip-text">+{r.ties.length} tied</span><Icon name="question" /></button
      >
      {@render tipList(`ties-${id}`, `Also ${plain(r, r.fmt)}:`, r.ties.map((h) => ({ name: name(h), side: isDate(h) ? '' : date(h.date), href: h.href })))}
    {/if}
    {#if r.key === 'mostTens' && t.perfectTens.length > r.ties.length + 1}
      <button class="mode-tip-button hl-line" popovertarget="tens-list" aria-describedby="tens-list"
        ><span class="tip-text">{t.perfectTens.length} coffees with a 10</span><Icon name="question" /></button
      >
      {@render tipList('tens-list', 'Perfect 10s by coffee:', t.perfectTens.map((p) => ({ name: p.holder.label, side: `${p.count}×`, href: p.holder.href })))}
    {/if}
    {#if (!b && r.allTime) || r.was}
      <div class="grp">
        {#if !b && r.allTime}{@render holderLine('All-time', r.allTime, r.fmt)}{/if}
        {#if r.was}{@render holderLine(wasLabel, r.was, r.fmt)}{/if}
      </div>
    {/if}
    {#if b}
      <div class="badge-tip">
        <button class="mode-tip-button" popovertarget="badge-{id}" aria-describedby="badge-{id}"
          ><span class="badge hl-badge">{b}</span></button
        >
        <div class="mode-tip" id="badge-{id}" popover onbeforetoggle={placeTip}><TipBody tip={{ title: b, lines: [BADGE_HELP[r.scope ?? 'record']] }} /></div>
      </div>
    {/if}
    {@render caption(id, r.label, r.rating, r.dialIn, r.perDay && perPerson, anchor(r.key))}
  </div>
{/snippet}

<!-- A ranked list (top coffees, top brews): 10 → 20 → 50 and back a step at a time; Show less sits left. -->
{#snippet topList(id: string, noun: string, rows: { score: number; holder: Holder; line: string; like?: { gap: number; label: string } }[], n: Top | undefined, set: (v: Top | undefined) => unknown)}
  {@const shown = rows.slice(0, n ?? 10)}
  <!-- svelte-check hoists this snippet out of the instance (a module script exists) unless an expression names `full`; a bare use:fit does not count. -->
  {@const fit = full}
  <HeadingAnchor {id} level={3} class="top-title">Top {shown.length} {noun}</HeadingAnchor>
  <ol class="top-brews">
    {#each shown as row, i (i)}
      <li>
        <span class="rank">{i + 1}</span>
        <span class="top-rating">{row.score.toFixed(1)}</span>
        <span class="who">
          {#if row.holder.unlinked}<span><UnlinkedName name={row.holder.label} line /></span>{:else if row.holder.href && linkable(page.data.visible, row.holder.href)}<a href={into(row.holder.href)} use:fit><CoffeeName text={row.holder.label} /></a>{:else}<span use:fit><CoffeeName text={row.holder.label} /></span>{/if}
          <small use:fit><CoffeeName text={row.line} /></small>

          {#if row.like}<LikeLine like={row.like} />{/if}
        </span>
      </li>
    {/each}
  </ol>
  <ShowMore count={rows.length} {n} {set} />
{/snippet}

{#if !sections.length}
  <section class="chart-panel"><p class="hl-empty">{emptyLine('No brews in this period.')}</p></section>
{/if}
{#each sections as s (s.key)}
  <section class="chart-panel">
    {#if s.key === 'extremes'}
      <!-- The brew extremes read one brew group: the page-wide switch (2+ groups). -->
      <div class="chart-panel-header">
        <HeadingAnchor id="records-{s.key}">{s.title}</HeadingAnchor>
        <GroupSwitch {choose} />
      </div>
    {:else}
      <HeadingAnchor id="records-{s.key}">{s.title}</HeadingAnchor>
    {/if}
    {#if !s.tiles.length}
      <p class="hl-empty">{emptyLine('No brews in this period.')}</p>
    {:else}
      {#if s.key === 'extremes' && page.data.groups.length >= 2 && !s.tiles.some((r) => r.group)}
        <p class="hl-empty">{GROUP_LABEL[page.data.group as BrewGroup]}: no brew extremes in this period.</p>
      {/if}
      {@const vars = rowVars(s.tiles.length)}
      <div class="hl-grid record-grid">
        {#each s.tiles as r, i (r.key)}{@render tile(r, `${s.key}-${i}`, vars[i])}{/each}
      </div>
      <!-- One note per section, naming its whole-bag cards (the rest of the section follows the filters). -->
      {#if wholeKeys.length && s.tiles.some((r) => r.whole)}
        <WholeNote keys={wholeKeys} items={s.tiles.filter((r) => r.whole).map((r) => (r.group ? `${r.label} · ${GROUP_LABEL[r.group]}` : r.label))} />
      {/if}
    {/if}
    {#if s.key === 'taste'}
      {#if t.topCoffees.length}
        {@render topList('records-top-coffees', 'coffees', t.topCoffees.map((c) => ({
          score: c.mean, holder: c.holder, like: c.like, line: [c.holder.sub, `${c.brews} rated brews`].filter(Boolean).join(' · ')
        })), topc, (v) => choose({ topc: v }))}
      {/if}
      {#if t.topBrews.length}
        {@render topList('records-top-brews', 'brews', t.topBrews.map((b) => ({
          score: b.rating, holder: b.holder, line: [date(b.holder.date), b.brewer].filter(Boolean).join(' · ')
        })), top, (v) => choose({ top: v }))}
      {/if}
    {/if}
  </section>
{/each}
<div class="mode-tip" popover="manual" bind:this={fullTip}></div>

<style>
  /* "At $0.08/g" is always short; on phones Usd's tap padding (12px past its end) would trip the ellipsis. */
  .hl-line.at {
    overflow: visible;
  }
  /* Card grid and card base: .hl-grid / .hl-card, :global in app.css (Milestones shares them). */
  /* A tip button's phone padding (its 44px tap target) is canceled by negative margins, so it
     needs no room in the card: 100% would squeeze its text out of a narrow card. */
  button.hl-line {
    max-width: none;
  }
  /* Captions keep their lines (ui-rules 44): two, three on mid cards (3-up, 520-719px grid), four on the narrowest (360 px), top aligned, so the first
     lines sit level across a row however many a caption wraps to. */
  :global(.record-grid .hl-caption .stat-label) {
    min-height: 2lh;
  }
  /* A grid with a burr set tile holds a third line (the set wraps to two), so its rows stay level. :where keeps the
     narrower cards' rules below in charge. */
  :global(.record-grid:where(:has([data-burrs])) .hl-caption .stat-label) {
    min-height: 3lh;
  }
  /* 3-up cards of about 165-235px (a 704px column beside the collapsed sidebar) wrap to three lines. */
  @container (min-width: 520px) and (max-width: 719px) {
    :global(.record-grid .hl-caption .stat-label) {
      min-height: 3lh;
    }
  }
  @container (max-width: 399px) {
    :global(.record-grid .hl-caption .stat-label) {
      min-height: 4lh;
    }
  }
  /* A long grinder and burr set wraps to two lines, then is cut (the caption's tip has it whole). */
  :global(.record-grid [data-burrs] .hl-caption) {
    align-self: stretch;
    min-width: 0;
  }
  :global(.record-grid [data-burrs] .hl-caption .stat-label) {
    min-width: 0;
  }
  :global(.record-grid [data-burrs] .cap-item) {
    vertical-align: top;
  }
  :global(.record-grid [data-burrs] .cap-part) {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
  }
  /* The badge sits at the foot, just above the caption, on every card. */
  /* Flex: the badge's tip button is its own row (checkLayout rule 5), apart from "+N tied". */
  .badge-tip {
    display: flex;
    justify-content: center;
    margin-top: auto;
    /* Hugs the caption: the card's 0.4rem gap is for line groups. */
    margin-bottom: -0.2rem;
    line-height: 1;
  }
  .badge-tip + :global(.hl-caption) {
    margin-top: 0;
    padding-top: var(--space-1);
  }
  .hl-card {
    gap: 0.4rem;
    scroll-margin-top: var(--space-2);
  }
  .grp {
    display: flex;
    flex-direction: column;
    align-items: center;
    width: 100%;
    min-width: 0;
  }
  .grp :global(.hl-line),
  .grp :global(.hl-holder) {
    line-height: 1.3;
  }
  .chart-panel :global(.top-title) {
    margin: var(--space-4) 0 var(--space-2);
    font-size: 1rem;
  }
  /* Two columns on wider screens, filled a row at a time (1 left, 2 right, 3 left ...); one column on phones. */
  .top-brews {
    display: grid;
    column-gap: var(--space-5);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  @media (min-width: 641px) {
    .top-brews {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  .top-brews li {
    display: grid;
    grid-template-columns: 1.5rem 2.75rem minmax(0, 1fr);
    align-items: center;
    gap: var(--space-2);
    min-height: 3rem;
    border-top: 1px solid var(--color-border);
  }
  .rank {
    color: var(--color-text-muted);
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .top-rating {
    font-size: 1.35rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .who {
    display: grid;
    min-width: 0;
    line-height: 1.25;
  }
  .who > a,
  .who > span,
  .who small {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .who small {
    color: var(--color-text-muted);
    font-size: 0.75rem;
  }
</style>
