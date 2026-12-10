<script lang="ts" module>
  import type { Trend } from '#lib/insightsUrl.ts';
  import type { ConsumptionTab } from '#lib/server/insights/consumption.ts';
  import type { JumpLink } from './JumpNav.svelte';
  import { TITLE } from './consumptionSeries';
  export function jumpLinks(t: ConsumptionTab, trend: Trend | undefined): JumpLink[] {
    const empty = t.buckets.length === 0;
    return [!empty && ['consumption-chart-brewed', trend ? TITLE[trend] : 'Brewed over time'], !empty && ['consumption-chart-bought', 'Bought vs brewed'], !empty && ['consumption-chart-on-hand', 'On hand over time'], !empty && (t.timeToOpen.toOpen.n > 0 || t.timeToOpen.daysOpen.n > 0) && ['consumption-time-to-open', 'Time to open']];
  }
</script>

<script lang="ts">
  import WholeNote from './WholeNote.svelte';
  import { labelTip } from '#lib/components/labelTip.ts';
  import { useEmptyLine } from './coffeeNote';
  import type { Snippet } from 'svelte';
  import Chart from '#lib/components/Chart.svelte';
  import { formatGrams } from '#lib/grams.ts';
  import { AGG_LABEL, AGGS, BYS, UNITS, type Agg, type BrewFilterKey, type By, type InsightsUrlState, type Unit } from '#lib/insightsUrl.ts';
  import HeadingAnchor from '#lib/components/HeadingAnchor.svelte';
  import { consumptionCharts, consumptionFmt } from './consumptionSeries';
  import ChartToggle from './ChartToggle.svelte';
  import TimeToOpen from './TimeToOpen.svelte';

  let {
    t, wholeKeys, periodLabel, compareLabel, compareDates, unit, trend, ratingOn, ratingTip, agg, offered, choose, tiles, part, placeTip
  }: {
    part?: 'bar'; // 'bar': only the controls (rendered inside the sticky bar), else the tab
    t: ConsumptionTab; wholeKeys: BrewFilterKey[]; periodLabel: string; compareLabel: string; compareDates: string; unit: Unit; trend?: Trend; ratingOn: boolean; ratingTip?: string; agg: Agg; offered: By[];
    choose: (c: InsightsUrlState) => void; tiles: Snippet; placeTip: (e: ToggleEvent) => void;
  } = $props();

  const CAP = (s: string) => s[0].toUpperCase() + s.slice(1);
  const g = $derived(unit === 'grams');
  const empty = $derived(t.buckets.length === 0);
  const note = $derived(t.buckets.some((b) => b.partial) ? ` · * partial ${t.by}` : '');
  const axis = (k: number) => (g ? (k === 1 ? 'g' : 'kg') : '');
  // Per day / per brew day: bars are rates (decimals); Total: whole counts.
  const avg = $derived(agg !== 'total');
  // A tip value carries its unit (ui-rules 36): "1.2kg", "3 bags", "4 brews", "1.2 L".
  const { fmt, brews: fmtBrews, water: fmtWater } = $derived(consumptionFmt(g, avg));
  const fmtRating = (v: number) => `${v.toFixed(1)} avg rating`;
  // Brewed over time: the Unit's measure (grams / bags), or the toggle's Brews / Water / Rating.
  const TRENDS: [Trend | undefined, string][] = [[undefined, ''], ['brews', 'Brews'], ['water', 'Water'], ['rating', 'Rating']];
  const measures = $derived(TRENDS.map(([v, name]) => [v ?? 'unit', v ? name : CAP(unit)] as const));
  const NOUN: Record<Trend, string> = { brews: 'Brews', water: 'Litres of water poured', rating: 'Mean rating' };
  const from = $derived(trend === 'rating' ? t.ratingFrom : 0);
  const ch = $derived(consumptionCharts(t, { unit, trend, agg, periodLabel, compareLabel, compareDates }));
  const k1 = $derived(ch.brewed.k), k2 = $derived(ch.bought.k), k3 = $derived(ch.onHand.k);
  const ratingValues = $derived(ch.brewed.values);
  const noRatings = $derived(!ratingValues.some((v) => v !== null));
  // Average: every bar is a per-day rate, whatever the bucket; Per brew day: a rate per day with a brew.
  const unitNote = $derived(agg === 'total' ? `per ${t.by}` : `${agg === 'brewday' ? 'per brew day' : 'per day'}${t.by === 'day' ? '' : `, averaged by ${t.by}`}`);
  const emptyLine = useEmptyLine();
</script>

{#snippet bar()}
<div class="insights-bar">
  <div class="form-field group-field">
    <span>Unit</span>
    <div class="tab-group" role="group" aria-label="Unit">
      {#each UNITS as u (u)}<button aria-pressed={unit === u} onclick={() => choose({ unit: u })}>{CAP(u)}</button>{/each}
    </div>
  </div>
  <div class="form-field group-field">
    <span>Group by</span>
    <div class="tab-group" role="group" aria-label="Group by">
      {#each BYS as b (b)}
        <button
          aria-pressed={t.by === b}
          aria-disabled={!offered.includes(b)}
          use:labelTip={offered.includes(b) ? undefined : b === 'day' ? 'Too many bars for this period' : 'Too few bars for this period'}
          onclick={() => offered.includes(b) && choose({ by: b })}>{CAP(b)}</button
        >
      {/each}
    </div>
  </div>
  <div class="form-field group-field">
    <span>Show</span>
    <div class="tab-group" role="group" aria-label="Show">
      {#each AGGS as a (a)}<button aria-pressed={agg === a} aria-disabled={trend === 'rating'}
        use:labelTip={trend === 'rating' ? 'Applies when the Measure is not Rating' : undefined}
        onclick={() => trend !== 'rating' && choose({ agg: a })}>{AGG_LABEL[a]}</button>{/each}
    </div>
  </div>
</div>
{/snippet}

<!-- Notes that change with a control: sentence, then the suffix on its own line (a blank one when there is none), so a switch never moves the page. -->
{#snippet nwNote(main: string, suffix: string)}<p class="chart-note" data-switched-note>{main}<br>{suffix.replace(' · ', '') || '\u00a0'}</p>{/snippet}
{#snippet whole()}{#if wholeKeys.length}<WholeNote keys={wholeKeys} />{/if}{/snippet}

{#if part === 'bar'}{@render bar()}{:else}
{@render tiles()}

<!-- Nothing in the period: one short panel, not three tall blank charts (rule 28). -->
{#if empty}
  <section class="chart-panel"><p class="hl-empty">{emptyLine('No data in this period.')}</p></section>
{:else}
  <div class="insights-charts pair">
    <section class="chart-panel">
      <div class="chart-panel-header">
        <!-- Every measure's title stacked in one cell (only the current one visible): the heading keeps the longest one's
             width, so switching measures never rewraps the header and moves the page. -->
        <HeadingAnchor id="consumption-chart-brewed"><span class="title-stack"><span>{trend ? TITLE[trend] : 'Brewed over time'}</span>{#each ['Brewed over time', ...Object.values(TITLE)] as other}<span class="title-sizer" aria-hidden="true">{other}</span>{/each}</span></HeadingAnchor>
        <ChartToggle label="Measure" options={measures} off={ratingOn ? {} : { rating: ratingTip }} value={trend ?? 'unit'} pick={(v) => choose({ trend: v === 'unit' ? undefined : (v as Trend) })} />
      </div>
      <div class="panel-body">
      {#if trend === 'rating'}
        {#if noRatings}
          <p class="hl-empty">{emptyLine('No rated brews in this period.')}</p>
        {:else}
          <Chart type="line" kind="timeline" labels={ch.brewed.labels} values={ratingValues} datasetLabel={periodLabel} series={ch.brewed.series} legend
            dashGaps yMin={ch.brewed.yMin} format={fmtRating} height={260} />
        {/if}
        {@render nwNote(`Mean rating per ${t.by}${from ? ` from ${t.labels[from]}` : ''}`, `${note}${ratingValues.some((v) => v === null) ? ' · Dashed: no rated brews' : ''}`)}
      {:else}
        <Chart type="bar" kind="timeline" labels={t.labels} values={ch.brewed.values} datasetLabel={periodLabel} series={ch.brewed.series} legend integer={(!g || !!trend) && !avg && trend !== 'water'}
          format={trend === 'brews' ? fmtBrews : trend === 'water' ? fmtWater : fmt(k1)} unit={trend === 'water' ? 'L' : trend ? '' : axis(k1)} height={260} />
        {@render nwNote(`${trend ? NOUN[trend] : g ? 'Grams brewed' : 'Bags finished'} ${unitNote}`, note)}
        {#if !g && !trend}{@render whole()}{/if}
      {/if}
      </div>
    </section>
    <section class="chart-panel">
      <div class="chart-panel-header plain"><HeadingAnchor id="consumption-chart-bought">Bought vs brewed</HeadingAnchor></div>
      <div class="panel-body">
      <Chart type="bar" kind="timeline" labels={t.labels} values={ch.bought.values} datasetLabel="Bought"
        series={ch.bought.series} legend integer={!g && !avg} format={fmt(k2)} unit={axis(k2)} height={260} />
      {@render nwNote(`${g ? 'Grams' : 'Bags'} ${unitNote}`, note)}
      {@render whole()}
      </div>
    </section>
  </div>
  <section class="chart-panel">
    <HeadingAnchor id="consumption-chart-on-hand">On hand over time</HeadingAnchor>
    <Chart type="line" kind="timeline" labels={t.labels} values={ch.onHand.values} datasetLabel="On hand" integer={!g} format={fmt(k3)} unit={axis(k3)} height={260} />
    {@render nwNote(`${g ? 'Grams left' : 'Bags'} on hand at the end of each ${t.by}`, note)}
    {@render whole()}
  </section>
  {#if t.timeToOpen.toOpen.n > 0 || t.timeToOpen.daysOpen.n > 0}
    {#snippet wholeFoot()}{@render whole()}{/snippet}
    <TimeToOpen t={t.timeToOpen} {placeTip} foot={wholeFoot} />
  {/if}
{/if}
{/if}

<style>
  .chart-panel-header :global(h2) {
    margin: 0;
  }
  /* The two panels share header and body tracks (subgrid): both headers are as tall as the toggle's, the plain
     heading stays at the top, and the spare height falls under it, so the paired plots sit level. */
  .pair > .chart-panel {
    display: grid;
    grid-template-rows: subgrid;
    grid-row: span 2;
    gap: 0;
  }
  .pair .chart-panel-header.plain {
    align-items: flex-start;
  }
  .panel-body {
    min-width: 0;
  }
  .title-stack {
    display: inline-grid;
  }
  .title-stack > span {
    grid-area: 1 / 1;
  }
  .title-sizer {
    visibility: hidden;
  }
</style>
