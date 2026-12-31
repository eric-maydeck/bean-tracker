<script lang="ts">
  import type { ShotSeries } from '#lib/server/shotCurve.ts';
  // One shot against time (#190): pressure and flow share the left scale, weight reads on the right. Plain SVG stretched to
  // the box (non-scaling strokes); the labels are HTML, so their size never scales. No hover: it lives in a tip.
  let { s }: { s: ShotSeries } = $props();

  const nice = (x: number, steps: number[]) => steps.find((v) => v >= x) ?? Math.ceil(x);
  const max = (xs: number[] | undefined) => Math.max(0, ...(xs ?? []));
  const n = $derived(Math.max(s.w.length, s.p?.length ?? 0));
  const dur = $derived(Math.max(1, (n - 1) * s.dt));
  const left = $derived(4 * nice(Math.max(max(s.p), max(s.f)) / 4, [0.5, 1, 1.5, 2, 2.5, 3, 4, 5]));
  const right = $derived(4 * nice(max(s.w) / 4, [2.5, 5, 10, 15, 20, 25, 50, 100]));
  const tStep = $derived(nice(dur / 5, [2, 5, 10, 15, 20, 30, 60]));
  const times = $derived(Array.from({ length: Math.floor(dur / tStep) + 1 }, (_, i) => i * tStep));

  const lines = $derived(
    [
      s.p && { key: 'p', name: 'Pressure (bar)', ys: s.p, top: left },
      { key: 'f', name: 'Flow (g/s)', ys: s.f, top: left },
      { key: 'w', name: 'Weight (g, right)', ys: s.w, top: right }
    ].filter((l) => !!l)
  );
  const path = (ys: number[], top: number) => ys.map((y, i) => `${i ? 'L' : 'M'}${((i * s.dt * 100) / dur).toFixed(2)} ${(100 - (y * 100) / top).toFixed(2)}`).join('');
  const label = $derived(
    `Shot chart over ${Math.round(dur)}s: ${s.p ? `pressure up to ${max(s.p)} bar, ` : ''}flow up to ${max(s.f)}g/s, ${max(s.w)}g in the cup`
  );
</script>

<div class="shot-chart" role="img" aria-label={label}>
  <div class="scale left" aria-hidden="true">{#each [4, 3, 2, 1, 0] as i (i)}<span>{+((left * i) / 4).toFixed(2)}</span>{/each}</div>
  <svg class="plot" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
    {#each [0, 25, 50, 75, 100] as y (y)}<line class="grid" x1="0" x2="100" y1={y} y2={y} />{/each}
    {#each lines as l (l.key)}<path class="line {l.key}" d={path(l.ys, l.top)} />{/each}
  </svg>
  <div class="scale right" aria-hidden="true">{#each [4, 3, 2, 1, 0] as i (i)}<span>{+((right * i) / 4).toFixed(2)}</span>{/each}</div>
  <div class="times" aria-hidden="true">{#each times as t (t)}<span style:left="{(t * 100) / dur}%">{t}s</span>{/each}</div>
  <ul class="legend" aria-hidden="true">
    {#each lines as l (l.key)}<li><svg width="22" height="6"><line class="line {l.key}" x1="1" x2="21" y1="3" y2="3" /></svg>{l.name}</li>{/each}
  </ul>
</div>

<style>
  .shot-chart {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    column-gap: 0.4rem;
    width: 24rem;
    max-width: 100%;
    margin-top: 0.6rem;
    break-inside: avoid;
    font-size: 0.68rem;
    line-height: 1;
    color: var(--color-text-muted);
    font-variant-numeric: tabular-nums;
  }
  /* The labels' middles sit on the gridlines. */
  .scale {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    margin: -0.5em 0;
    text-align: right;
  }
  .scale.right {
    text-align: left;
  }
  .plot {
    display: block;
    width: 100%;
    height: 8.5rem;
    overflow: visible;
  }
  .times {
    grid-column: 2;
    position: relative;
    height: 1em;
    margin-top: 0.35rem;
  }
  .times span {
    position: absolute;
    transform: translateX(-50%);
  }
  .legend {
    grid-column: 1 / -1;
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.25rem 0.75rem;
    margin: 0.4rem 0 0;
    padding: 0;
    list-style: none;
  }
  .legend li {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    white-space: nowrap;
  }
  .grid {
    stroke: var(--color-border);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }
  /* Lines differ by dash as well as colour. */
  .line {
    fill: none;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
  .line.p {
    stroke: var(--series-6-ink);
  }
  .line.f {
    stroke: var(--series-1-ink);
    stroke-dasharray: 6 4;
  }
  .line.w {
    stroke: var(--series-4-ink);
    stroke-dasharray: 0.1 4;
    stroke-width: 2.5;
  }
  @media (max-width: 40rem) {
    .plot {
      height: 6.5rem;
    }
  }
  /* Under its facts in one column of a tip that can't scroll: a 333px phone in landscape has to fit it all. */
  @media (max-height: 30rem) {
    .plot {
      height: 5.5rem;
    }
  }
</style>
