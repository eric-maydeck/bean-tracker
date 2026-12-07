<script lang="ts" module>
  import type { EraView } from '#lib/insightsUrl.ts';
  export const ERA_VIEW_OPTIONS = [['bars', 'Bars'], ['lines', 'Lines']] as const satisfies readonly (readonly [EraView, string])[];
</script>

<script lang="ts">
  import Chart from '#lib/components/Chart.svelte';
  import type { Eras } from '#lib/server/insights/lab.ts';
  import StackedBars from './StackedBars.svelte';
  import { seriesColors } from './multiLine';

  // Gear / Water usage over time (one monthly share per line): 100% stacked bars, or one line per item (Lines).
  let { m, view, colors, ariaLabel }: { m: Eras; view: EraView; colors?: string[]; ariaLabel: string } = $props();
  // Lines: the page's per-name colors (Water's recipes), else the same ones the bars take (ui-rules 42).
  let lineColors = $derived(colors ?? seriesColors(m.lines.map((l) => l.label)));

  // The Bars | Lines toggle never moves the plot: the stacked plot is `--plot-h` tall from the top; the line chart's height
  // is tuned until its own plot bottom (canvas data-plot-bottom, set by Chart after each draw) lands on the same y, since
  // its bottom legend wraps with the tile width. ponytail: converges in a frame or two; give Chart a fixed legend band if it flickers.
  // --plot-h is a rem value set in CSS below (so SSR paints the right size and the user's font size counts); read it in px here.
  const plotH = () => parseFloat(getComputedStyle(wrap!).getPropertyValue('--plot-h')) * parseFloat(getComputedStyle(document.documentElement).fontSize);
  let h = $state(250);
  let wrap = $state<HTMLElement>();
  $effect(() => {
    void m;
    const cv = view === 'lines' ? wrap?.querySelector('canvas') : null;
    if (!cv) return;
    let raf = 0, tries = 0;
    const fit = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const p = Number(cv.dataset.plotBottom);
        if (!p) return void (tries++ < 60 && fit()); // not drawn yet
        const t = plotH();
        if (Math.abs(p - t) > 0.5) h = Math.max(120, h + t - p);
      });
    };
    const ro = new ResizeObserver(fit);
    ro.observe(cv);
    fit();
    return () => (ro.disconnect(), cancelAnimationFrame(raf));
  });
</script>

<div class="usage" bind:this={wrap}>
{#if view === 'lines'}
  <Chart type="line" kind="timeline" labels={m.x} values={m.lines[0].values} datasetLabel={m.lines[0].label} series={m.lines.slice(1)} legend
    yMin={0} colors={lineColors} unit="%" format={(v) => `${v}%`} height={h} />
{:else}
  <StackedBars {m} {colors} {ariaLabel} />
{/if}
</div>

<style>
  .usage {
    --plot-h: 12rem; /* StackedBars' plot height */
  }
  @media (max-width: 480px) {
    .usage {
      --plot-h: 10rem;
    }
  }
</style>
