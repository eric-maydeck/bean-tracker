<script module lang="ts">
  // Legend charts side by side (a legend wraps to its own line count; the note under a chart too, which moves the chart's
  // bottom): each pulls its plot bottom up to the row's highest (bottom layout padding), so the plots end level. Keyed by
  // canvas; a row = the same top edge. `at` is the plot bottom with no padding.
  const MIN_PLOT = 40; // px: the shortest plot a wrapped legend may leave
  const legendRows = new Map<HTMLElement, { at: number; fit: () => void }>();
</script>

<script lang="ts">
  import { Chart as ChartJS, registerables, type Plugin } from 'chart.js';
  import { seriesToken } from './chartColor';
  import { sampleField, type Sample } from '#lib/sample.ts';
  import { anchorOf, type Hit } from './chartAnchor';
  import { categoriesRows, fitLines, type ChartKind } from './chartKinds';
  import FloatTip from './FloatTip.svelte';
  import TipBody, { tipText, type Tip } from './TipBody.svelte';

  // A keyboard-stepped bar gets an outline in the text color (Chart.js's own hover tint is too faint on the pastel bars).
  const keyMarkPlugin: Plugin = {
    id: 'keyMark',
    afterDatasetsDraw(chart) {
      if (!chart.canvas.dataset.kbd) return;
      for (const { element } of chart.getActiveElements()) {
        const { x, y, base, width, height } = element.getProps(['x', 'y', 'base', 'width', 'height'], true) as Record<string, number>;
        if (![x, y, base].every(Number.isFinite)) continue;
        chart.ctx.save();
        chart.ctx.strokeStyle = getComputedStyle(chart.canvas).getPropertyValue('--color-text').trim() || '#000';
        chart.ctx.lineWidth = 2;
        if (!(element as unknown as { horizontal?: boolean }).horizontal) chart.ctx.strokeRect(x - width / 2, Math.min(y, base), width, Math.abs(base - y));
        else chart.ctx.strokeRect(Math.min(x, base), y - height / 2, Math.abs(base - x), height);
        chart.ctx.restore();
      }
    }
  };

  ChartJS.register(...registerables, keyMarkPlugin);

  let {
    type,
    labels,
    values,
    datasetLabel = '',
    height = 320,
    padTop = 0,
    valueAxisMax,
    trendValues,
    trendLabel = '',
    unit = '',
    kind,
    rows,
    series = [],
    yMin,
    samples,
    barTokens,
    format,
    tickFormat,
    tipOf,
    tipLink,
    label = '',
    tipFormat,
    titles,
    integer = false,
    dashGaps = false,
    legend = false,
    colors,
    stacked = false,
    band
  }: {
    type: 'bar' | 'line';
    // What the chart shows; the kind sets orientation and axis-label rules (chartKinds.ts, design-system "Chart kinds").
    kind: ChartKind;
    // Categories only: the page's pair decision (charts sharing a row flip together); unset = by bar count and tile width.
    rows?: boolean;
    labels: string[];
    values: (number | null)[];
    datasetLabel?: string;
    padTop?: number; // px of empty space above the plot (a control laid over the corner)
    height?: number | 'fill'; // 'fill': the parent's height (a definite one)
    // Bar charts only: pins the value axis's upper bound so it doesn't
    // rescale as the data changes. A suggestedMax, not a hard max, so
    // Chart.js still rounds it up to a clean tick.
    valueAxisMax?: number;
    // Line charts only: a smoothed series of the same measure drawn bold on
    // top, with `values` demoted to a faint raw line underneath (e.g. daily
    // counts under their rolling average). Same hue, so it reads as one
    // measure at two levels of noise rather than two competing series.
    trendValues?: number[];
    trendLabel?: string;
    // Trend charts only: suffix for y-axis ticks and tooltip values (e.g. 'g').
    unit?: string;
    // Extra series after `values`: faded = the compare window in the same hue; dashed = a
    // line overlay; trend = a bold solid rolling-average line over bars; otherwise a paired series in the next palette color.
    // `hue` ("var(--series-brown-2)"): a faded or dashed series in that series' color, not the first one's.
    // `names`: per-bar dates for the tooltip when a series' bar covers other days than the axis label says.
    series?: { label: string; values: (number | null)[]; faded?: boolean; dashed?: boolean; trend?: boolean; names?: (string | null)[]; hue?: string }[];
    // Upright bars and plain lines: a fitted value axis floor (a 1–10 rating scale), instead of zero.
    yMin?: number;
    // The tooltip's value text, and rows' value labels.
    format?: (v: number) => string;
    // The value axis's tick text of an upright bar or a line chart (money: "$1,200", ui-rules 46); `unit` applies when unset.
    tickFormat?: (v: number) => string;
    // The tip's whole content for a hovered index, in place of the one built from the datasets' lines (a tip grouped by period).
    tipOf?: (i: number) => Tip;
    // A sticky tooltip (ui-rules 54): a link under the hovered mark's tip (series, bucket). The tip then stays open while the
    // pointer moves onto it, and a click or tap on the mark pins it until a click outside, Escape or the link.
    tipLink?: (series: number, i: number) => { href: string; label: string } | null;
    // The chart's accessible name; with it (or `tipLink`) the canvas is also one tab stop that arrow keys step through the marks of.
    label?: string;
    // The tooltip's value text when it differs from the label's (money: the label rounds, the tip has the cents; a
    // second unit in parentheses, "1,750 g (14 bags)", from the bar's index `i`). A tip value carries its unit
    // (ui-rules 36).
    tipFormat?: (v: number, i: number) => string;
    // Upright bars: tooltip titles, when the axis labels are abbreviated.
    titles?: string[];
    // Plain lines: a null (no data) is bridged by a dashed segment in the line's color; isolated points join their neighbors.
    dashGaps?: boolean;
    // Value axis: whole-number ticks (counts), never 0.1 steps.
    integer?: boolean;
    // Bars: per-bar samples (sample.ts); a small one is striped over its color (a corner fold marks it), its tip adds a Sample row.
    samples?: Sample[];
    // Upright bars: a series token (`--series-brown-3`) per bar to colour it differently (null = the series colour), e.g. Habits' weekend bars.
    barTokens?: (string | null)[];
    // Always show the legend, so paired charts' plot areas line up.
    legend?: boolean;
    // Lines: one color token per line (`var(--series-3)`, the page's per-name colors), in line order; else by position.
    colors?: string[];
    // Upright bars: the plain series stack in one column; a `faded` series stands in its own column beside it.
    stacked?: boolean;
    // Lines: shade the plot behind these category indexes (first, last), e.g. the selected Period within all history.
    band?: [number, number];
  } = $props();

  let canvasEl: HTMLCanvasElement;
  let chart: ChartJS | undefined;
  let probe: HTMLDivElement | undefined; // carries the --axis-* tokens, so their container-relative units resolve here
  let upright = true; // this chart's orientation, decided at render (a Categories chart flips with its tile)
  let tok = { font: 12, lh: 14, rowW: 120 }; // the tokens in px, re-read on resize
  const AXIS_PAD = 8; // px under the label lines (tick length + gap)
  const AXIS_FAMILY = ChartJS.defaults.font.family;
  function readTokens() {
    if (!probe) return;
    const cs = getComputedStyle(probe);
    const font = parseFloat(cs.fontSize) || 12;
    tok = { font, lh: parseFloat(cs.lineHeight) || font * 1.15, rowW: probe.getBoundingClientRect().width || 120 };
  }
  const axisFont = () => ({ size: tok.font, lineHeight: tok.lh / tok.font });
  const measureOf = (c: ChartJS) => (t: string) => { c.ctx.save(); c.ctx.font = `${tok.font}px ${AXIS_FAMILY}`; const w = c.ctx.measureText(t).width; c.ctx.restore(); return w; };
  const keyboard = $derived(!!(tipLink || label)); // one tab stop, arrows step through the marks

  function themeColor(name: string): string {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  // One tip look (ui-rules 36, T1): Chart.js draws no tooltip of its own; its tooltip model renders as the shared
  // HTML tip (TipBody in a FloatTip) at the caret: the x label as the title, each "Series: value" line as a
  // label/value row (a line without a value stays a line).
  let tipAt = $state<{ x: number; y: number; h: number; w?: number; tip: Tip; beside?: boolean; link?: { href: string; label: string }; key?: string } | null>(null);
  let pinned = $state(false);
  let kbd = $state(false); // the tip was opened from the keyboard: it is announced, and focus leaving the chart closes it
  let reveal = $state(false); // ...and may scroll the page to show itself whole (FloatTip)
  let box: HTMLDivElement | undefined = $state();
  let cur: { s: number; i: number; name: string } | null = null; // the last-stepped mark: arrows resume from it after Escape or a re-focus; its name goes stale with the data
  let timer: ReturnType<typeof setTimeout> | undefined;
  let overTip = false; // the pointer is on the tip: Chart.js's repeated "no mark" updates must not close it
  const keep = () => clearTimeout(timer);
  const later = () => (keep(), overTip || (timer = setTimeout(() => !pinned && !overTip && (tipAt = null), 100)));
  let tipAnchor: HTMLSpanElement | undefined = $state();
  let pointerX = 0; // the pointer's x on the canvas (onHover): a sticky tip on a horizontal bar sits at the pointer, not at the bar's end
  const anchor = (tooltip: { caretX: number; caretY: number; dataPoints?: Hit[] }, area: { top: number; bottom: number; left?: number; right?: number }) =>
    anchorOf({ type, upright, stacked, sticky: !!tipLink, pointerX }, tooltip, area);
  // Whatever closes the tip also ends "the pointer is on it": a tip unmounted under the pointer never fires pointerleave.
  $effect(() => { if (!tipAt) overTip = false; });
  const external = ({ chart, tooltip }: { chart: { chartArea: { top: number; bottom: number; left: number; right: number } }; tooltip: { opacity: number; caretX: number; caretY: number; title?: string[]; body?: { lines: string[] }[]; dataPoints?: Hit[] } }) => {
    const hit = tooltip.dataPoints?.[0];
    const key = hit ? `${hit.datasetIndex}:${hit.dataIndex}` : undefined;
    if (tipLink) {
      // A sticky tip: leaving the mark closes it after a beat (so the pointer can cross onto the tip); pinned, it holds.
      if (!tooltip.opacity) return later();
      if (pinned && tipAt?.key === key) return;
      keep();
      pinned = false;
    } else if (!tooltip.opacity) return (tipAt = null);
    const at = { ...anchor(tooltip, chart.chartArea), key, link: hit && tipLink ? (tipLink(hit.datasetIndex, hit.dataIndex) ?? undefined) : undefined };
    const all = (tooltip.body ?? []).flatMap((b) => b.lines);
    const split = all.map((l) => [l, l.lastIndexOf(': ')] as const);
    const rows = split.filter(([, i]) => i > 0).map(([l, i]): [string, string] => [l.slice(0, i), l.slice(i + 2)]);
    const lines = split.filter(([, i]) => i <= 0).map(([l]) => l);
    const title = (tooltip.title ?? []).join(' ');
    // No title: one row's label is the title over its value; several rows keep all of them under no title.
    const dp = tooltip.dataPoints?.[0];
    if (tipOf && dp) return (tipAt = { ...at, tip: tipOf(dp.dataIndex) });
    const sample = dp && dp.datasetIndex === 0 && samples?.[dp.dataIndex] ? sampleField(samples[dp.dataIndex]) : {};
    // The tip's anchor is the hovered mark (anchorOf): above it (below when there's no room above), never over it.
    tipAt = { ...at, tip: { ...(title ? { title, rows, lines } : rows.length > 1 ? { title: '', rows, lines } : { title: rows[0]?.[0] ?? lines[0] ?? '', rows: [], lines: rows[0] ? [rows[0][1]] : lines.slice(1) }), ...sample } };
  };

  // Keyboard reach for a sticky-tip chart: the marks in reading order (bucket, then series; empty ones skipped), the current
  // one in Chart.js's active state (its hover look) with its tip open and pinned. ponytail: the canvas holds the one tab stop
  // and keeps the keys itself, so the Spend value map's DOM-focus `rove` has no elements to move over.
  function step(by: number, to?: 'home' | 'end') {
    if (!chart || !chart.tooltip) return;
    const marks: [number, number][] = [];
    for (let i = 0; i < chart.data.datasets[0].data.length; i++) chart.data.datasets.forEach((d, s) => !chart!.getDatasetMeta(s).hidden && Number(d.data[i]) > 0 && marks.push([s, i]));
    if (!marks.length) return;
    const nameOf = (s: number, i: number) => `${chart!.data.labels?.[i]}|${chart!.data.datasets[s].label}`;
    const at = marks.findIndex(([s, i]) => cur?.s === s && cur.i === i && cur.name === nameOf(s, i));
    const [s, i] = marks[to === 'home' ? 0 : to === 'end' ? marks.length - 1 : Math.min(marks.length - 1, Math.max(0, at < 0 ? (by >= 0 ? 0 : marks.length - 1) : at + by))];
    cur = { s, i, name: nameOf(s, i) };
    const active = [{ datasetIndex: s, index: i }];
    const pos = chart.getDatasetMeta(s).data[i].tooltipPosition(true);
    pointerX = pos.x as number;
    kbd = reveal = true;
    canvasEl.dataset.kbd = '1';
    // A closed tip (Escape) leaves its mark active, and Chart.js only re-renders its tooltip for a changed one: clear it first.
    if (!tipAt) (chart.tooltip.setActiveElements([], { x: 0, y: 0 }), keep());
    chart.setActiveElements(active);
    chart.tooltip.setActiveElements(active, { x: pos.x as number, y: pos.y as number });
    chart.render();
    pinned = true;
  }
  function keys(e: KeyboardEvent) {
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    const edge = ({ Home: 'home', End: 'end' } as const)[e.key as 'Home' | 'End'];
    if (by) step(by);
    else if (edge) step(0, edge);
    else if (e.key === 'Enter' || e.key === ' ') step(0);
    else return;
    e.preventDefault();
  }

  // The site's palette by position (ui-rules 42).
  function paletteColors(count: number): string[] {
    const colors: string[] = [];
    for (let i = 0; i < count; i++) {
      colors.push(themeColor(seriesToken(i % 14, count)));
    }
    return colors;
  }

  // The canvas twin of --thin-hatch: surface stripes over the bar's full color (ui-rules 29).
  function hatch(color: string, stripe: string): CanvasPattern | string {
    const t = document.createElement('canvas');
    t.width = t.height = 8;
    const g = t.getContext('2d');
    if (!g) return color;
    g.fillStyle = color;
    g.fillRect(0, 0, 8, 8);
    g.strokeStyle = stripe;
    g.globalAlpha = 0.7;
    g.lineWidth = 3;
    for (const k of [0, 8, 16]) { g.beginPath(); g.moveTo(k, 0); g.lineTo(0, k); g.stroke(); }
    return g.createPattern(t, 'repeat') ?? color;
  }

  function render() {
    readTokens();
    // Orientation by kind: sequences, timelines and lines stand upright, rankings lie in rows; Categories follow the page's
    // pair decision (`rows`), else flip to rows when there are too many labels for the tile's width.
    const up = type === 'line' || (kind !== 'ranking' && (kind !== 'categories' || !(rows ?? categoriesRows(labels.length, box?.clientWidth || Infinity))));
    upright = up;
    const textColor = themeColor('--color-text');
    const gridColor = themeColor('--color-border');
    const surfaceColor = themeColor('--color-surface');
    // Every bar's outline, current and compare alike: the dark brown (user, 2026-10-26).
    const barLine = themeColor('--slice-line');

    // A line chart is a single trend over time, not a set of discrete
    // categories — one line color (for the line and its point markers)
    // reads more naturally than the bar per-category palette, and
    // filling the area under the line would visually overstate a rating
    // scale that doesn't start at 0.
    // ui-rules 42: 1-3 colored series are the browns (light, medium, dark), 4+ the slots. A trend or dashed overlay is no
    // category of its own.
    // The trend line counts as a series (a single bar series + trend are 2: light and dark brown).
    const palette = 1 + series.filter((x) => !x.dashed).length;
    // Each series' color position: the colored series before it, plus the first (a dashed overlay takes none).
    const at = series.map((_, i) => 1 + series.slice(0, i).filter((y) => !y.dashed).length);
    const tokAt = (k: number) => (colors?.[k] ? colors[k].slice(4, -1) : seriesToken(k % 14, palette));
    const hueTok = (x: { hue?: string }) => x.hue!.slice(4, -1);
    const hasTrend = series.some((x) => x.trend);
    const nearX = hasTrend || series.some((x) => x.dashed) || (type === 'bar' && up && !tipLink); // upright bars, alone or with a line over them; a sticky-link chart stays on the mark (each segment has its own link)
    // Bars are a little see-through with an opaque outline (ui-rules 42), a trend line on top.
    const soft = (c: string) => `${c}b3`;
    const lineColor = themeColor(tokAt(0)); // brown up to 3 series, else the palette's first slot
    const lineInk = themeColor(`${tokAt(0)}-ink`); // strokes and outlines: pastel fills fail 3:1 alone
    // Categories are one series (the settle bars): the lone-highlight brown, not a palette color per bar (ui-rules 42).
    const bgColors = kind === 'categories' ? labels.map(() => themeColor('--chart-color-1')) : paletteColors(labels.length);
    const vbar = type === 'bar' && up && kind !== 'categories'; // upright bars in one hue (a distribution); Categories and rows take the palette
    const catUp = type === 'bar' && up && kind === 'categories'; // upright Categories: value above each bar, no value axis
    const rowsBars = type === 'bar' && !up;
    const gapped = dashGaps ? { spanGaps: true, segment: { borderDash: (c: { p0: { skip?: boolean }; p1: { skip?: boolean } }) => (c.p0.skip || c.p1.skip ? [6, 4] : undefined) } } : {};
    // The site's line style (ui-rules 42): smooth (monotone), 3.5px, no dots at rest (a hover point only); a line with one
    // drawn value keeps a dot, or it would vanish.
    const look = (vals: (number | null)[]) => ({
      borderWidth: 3.5, cubicInterpolationMode: 'monotone' as const, pointRadius: vals.filter((v) => v !== null).length === 1 ? 4 : 0,
      pointHoverRadius: 6, pointBorderWidth: 0, ...gapped
    });

    chart?.destroy();
    tipAt = null; // a rebuilt chart never fires the old hover's close
    pinned = kbd = reveal = false;
    chart = new ChartJS(canvasEl, {
      type,
      data: {
        labels,
        datasets: [
          type === 'line' && trendValues
            ? {
                // Thin full-width bars rather than a second line: a daily
                // count zigzags between 0 and N, which as a line is a dense
                // comb; as bars it reads as a soft volume backdrop.
                type: 'bar' as const,
                label: datasetLabel,
                data: values,
                // ponytail: assumes the color is 6-digit hex. 7-digit hex + alpha byte: the raw series stays visible as
                // texture without competing with the trend line.
                backgroundColor: `${lineInk}4d`,
                borderColor: barLine,
                borderWidth: 0.75,
                barPercentage: 1,
                categoryPercentage: 1
              }
            : type === 'line'
            ? {
                label: datasetLabel,
                data: values,
                borderColor: lineInk,
                backgroundColor: lineInk,
                pointBackgroundColor: lineInk,
                ...look(values),
                fill: false
              }
            : vbar
            ? { label: datasetLabel, data: values, backgroundColor: samples || barTokens ? values.map((_, i) => { const c = barTokens?.[i] ? themeColor(barTokens[i]!) : lineColor; return samples ? (samples[i]?.small ? hatch(c, surfaceColor) : c) : soft(c); }) : soft(lineColor), borderColor: barTokens ? values.map((_, i) => (barTokens[i] ? themeColor(`${barTokens[i]}-ink`) : barLine)) : barLine, borderWidth: 0.75, ...(stacked && { stack: 'main' }) }
            : {
                label: datasetLabel,
                data: values,
                backgroundColor: bgColors.map((c, i) => (samples ? (samples[i]?.small ? hatch(c, surfaceColor) : c) : soft(c))),
                borderWidth: 0.75,
                borderColor: labels.map(() => barLine)
              },
          ...(type === 'line' && trendValues
            ? [
                {
                  label: trendLabel,
                  data: trendValues,
                  order: -1,
                  borderColor: lineInk,
                  backgroundColor: lineInk,
                  borderWidth: 2.5,
                  pointRadius: 0,
                  pointHoverRadius: 4,
                  tension: 0.25,
                  fill: false
                }
              ]
            : []),
          ...series.map((x, i) =>
            x.trend
              ? { type: 'line' as const, order: -1, label: x.label, data: x.values, borderColor: themeColor(`${tokAt(at[i])}-ink`), backgroundColor: themeColor(`${tokAt(at[i])}-ink`), pointBackgroundColor: themeColor(`${tokAt(at[i])}-ink`), ...look([]), fill: false }
            : x.dashed
              ? { type: 'line' as const, label: x.label, data: x.values, borderColor: x.hue ? themeColor(`${hueTok(x)}-ink`) : lineInk, pointBackgroundColor: x.hue ? themeColor(`${hueTok(x)}-ink`) : lineInk, borderDash: [6, 4], borderWidth: type === 'line' ? 2.5 : 1.5, pointRadius: 0, pointHoverRadius: 4, fill: false }
              : { label: x.label, data: x.values, backgroundColor: x.faded ? `${x.hue ? themeColor(`${hueTok(x)}-ink`) : lineInk}4d` : soft(themeColor(tokAt(at[i]))), borderColor: type === 'line' ? themeColor(`${tokAt(at[i])}-ink`) : barLine, borderWidth: 0.75, ...(stacked && vbar && { stack: x.faded ? 'compare' : 'main' }),
                // A multi-line chart: the first line's look for every line, in its own color.
                ...(type === 'line' && { ...look(x.values), pointBackgroundColor: themeColor(`${tokAt(at[i])}-ink`), backgroundColor: themeColor(`${tokAt(at[i])}-ink`) }) }
          )
        ]
      },
      // The amber corner fold of a small-sample bar (top left, 9px like the HTML .small-sample-mark; ui-rules 29): the
      // bar's top edge, its base for a bar below 0.
      plugins: [...(rowsBars || catUp ? [<Plugin>{
        // End-of-bar value labels (Chart.js has none): rows right of the bar, upright Categories above it. Per chart, not
        // registered globally: a global plugin would keep the first instance's tok font for every later chart.
        id: 'valueLabels',
        afterDatasetsDraw(chart) {
          const { ctx } = chart;
          const textColor = getComputedStyle(document.documentElement).getPropertyValue('--color-text').trim();
          chart.data.datasets.forEach((dataset, datasetIndex) => {
            const meta = chart.getDatasetMeta(datasetIndex);
            if (meta.hidden) return;
            meta.data.forEach((element, index) => {
              const value = dataset.data[index];
              if (value == null) return;
              const { x, y } = element.tooltipPosition(true);
              if (x == null || y == null) return;
              ctx.save();
              ctx.fillStyle = textColor;
              ctx.font = `${tok.font}px ${AXIS_FAMILY}`;
              ctx.textAlign = rowsBars ? 'left' : 'center';
              ctx.textBaseline = rowsBars ? 'middle' : 'bottom';
              // `format` when set: money as usd (ui-rules 46).
              ctx.fillText(format ? format(Number(value)) : Number(value).toLocaleString('en-US'), rowsBars ? x + 6 : x, rowsBars ? y : y - 4);
              ctx.restore();
            });
          });
        }
      }] : []), ...(band && type === 'line' ? [{
        id: 'band',
        beforeDatasetsDraw(c) {
          const { ctx, chartArea: a, scales: { x } } = c;
          const half = (x.getPixelForValue(1) - x.getPixelForValue(0)) / 2 || 0;
          const l = Math.max(a.left, x.getPixelForValue(band[0]) - half), r = Math.min(a.right, x.getPixelForValue(band[1]) + half);
          ctx.save();
          ctx.fillStyle = `${themeColor('--series-other')}40`; // the muted gray, see-through, in both themes
          ctx.fillRect(l, a.top, r - l, a.bottom - a.top);
          ctx.restore();
        }
      } as Plugin] : []), ...(samples && type === 'bar' ? [<Plugin>{
        id: 'sampleFold',
        afterDatasetsDraw(c) {
          const ctx = c.ctx, chip = themeColor('--chip');
          c.getDatasetMeta(0).data.forEach((bar, i) => {
            const { x, y, base, width, height } = bar.getProps(['x', 'y', 'base', 'width', 'height'], true) as { x: number; y: number; base: number; width: number; height: number };
            if (!samples[i]?.small || values[i] == null || !Number.isFinite(y) || !Number.isFinite(x)) return;
            // Upright: the bar's top-left corner; rows: the same turned 90 degrees, its base-top corner.
            const w = Math.min(9, up ? width : height), l = up ? x - width / 2 : Math.min(x, base), top = up ? Math.min(y, base) : y - height / 2;
            ctx.save();
            ctx.fillStyle = chip;
            ctx.beginPath(); ctx.moveTo(l, top); ctx.lineTo(l + w, top); ctx.lineTo(l, top + w); ctx.closePath(); ctx.fill();
            ctx.restore();
          });
        }
      }] : []),
        // A tick label cut to "…" names itself in the native title while the pointer is over it (any kind; onHover only fires
        // inside the plot, so this reads afterEvent; touch has no hover, so none there).
        { id: 'tickTitle', afterEvent(c: ChartJS, { event: e }: { event: { x: number | null; y: number | null } }) {
          const s = c.scales[up ? 'x' : 'y'];
          let full = '';
          if (s && e.x != null && e.y != null && e.x >= s.left && e.x <= s.right && e.y >= s.top && e.y <= s.bottom) {
            const pos = up ? e.x : e.y;
            const near = s.ticks.reduce((b, t, k) => (Math.abs(s.getPixelForTick(k) - pos) < Math.abs(s.getPixelForTick(b) - pos) ? k : b), 0);
            const shown = s.ticks[near]?.label as string | string[] | undefined;
            if ((Array.isArray(shown) ? shown.join(' ') : (shown ?? '')).includes('…')) full = labels[s.ticks[near].value] ?? '';
          }
          if (full !== (canvasEl.getAttribute('title') ?? '')) { if (full) canvasEl.title = full; else canvasEl.removeAttribute('title'); }
        } },
        // Upright charts expose their plot bottom (CSS px) so the layout check can compare charts sharing a row; rows charts carry neither. Bar charts also count their bars and small samples (test hooks).
        { id: 'plotBottom', afterDraw: (c: ChartJS) => { if (type === 'bar') (canvasEl.dataset.bars = String(labels.length)), (canvasEl.dataset.smallSamples = String(samples?.filter((x) => x.small).length ?? 0)); if (up) (canvasEl.dataset.plot = ''), (canvasEl.dataset.plotBottom = String(c.chartArea.bottom)); else delete canvasEl.dataset.plot, delete canvasEl.dataset.plotBottom; } },
        ...(legend || trendValues || series.length > 0 ? [<Plugin>{
          id: 'legendBand',
          // Chart.js caps a legend at half the available height, so a 5-row legend in a short card ran off the canvas (#271): let it
          // take its full height (the plot gives way; the card grows by --legend-need below). ponytail: wraps Legend.fit, drop on a Chart.js that lets a legend size itself.
          // Chart.js internals used here: legend.fit/maxHeight/legendHitBoxes/top/bottom. A Chart.js bump that changes them shows up as
          // checkLayout 11 (plots not level) or 12 (legend clipped) failing in CI's full UI run.
          // No update loop: `at` comes from the legend's row count and the canvas height, never from the pad; the card height --legend-need sets is a fixed point (need = at + axis + legend), so it settles in a pass or two.
          beforeLayout(c) {
            const l = c.legend as (typeof c.legend & { _full?: boolean; maxHeight: number }) | undefined;
            if (!l || l._full) return;
            l._full = true;
            const fit = l.fit.bind(l);
            l.fit = () => ((l.maxHeight = c.height), fit());
          },
          // A shorter legend sits centered in the band the row's tallest legend sets: the spare height (the levelling pad) splits above and below it.
          afterLayout(c) {
            const l = c.legend, g = ((c.options.layout?.padding as { bottom?: number } | undefined)?.bottom ?? 0) / 2;
            if (l && g > 0) (l.top += g), (l.bottom += g);
          },
          afterDraw(c) {
            const now = () => (c.options.layout?.padding as { bottom?: number } | undefined)?.bottom ?? 0;
            const top = Math.round(canvasEl.getBoundingClientRect().top);
            const fit = () => {
              let min = at;
              for (const [el, e] of legendRows) if (el.isConnected && Math.round(el.getBoundingClientRect().top) === top) min = Math.min(min, e.at);
              need(min);
              const pad = Math.round(at - min);
              if (Math.abs(pad - now()) > 1) queueMicrotask(() => c.canvas?.isConnected && ((c.options.layout = { padding: { ...(c.options.layout?.padding as object), bottom: pad } }), c.update('none')));
            };
            // A legend never clips: Chart.js caps it at the height left over (a 5-row legend in a short card ran off the canvas, #271).
            // The canvas reports any overflow (checkLayout reads it) and asks its parent for the height that holds the row's
            // levelled plot bottom, the axis and the whole legend (--legend-need; Leaderboards' .time-chart uses it).
            const l = c.legend as (typeof c.legend & { legendHitBoxes: { top: number; height: number }[] }) | undefined, hb = l?.legendHitBoxes ?? [];
            const natural = hb.length ? new Set(hb.map((h) => Math.round(h.top))).size * (hb[0].height + (l!.options.labels.padding ?? 10)) + 10 : 0;
            if (hb.length) canvasEl.dataset.legendOverflow = String(Math.max(0, Math.round(Math.max(...hb.map((h) => h.top + h.height)) - c.height)));
            // The plot bottom with no padding and the whole legend: from the legend's rows, not the chart area (a padded or capped
            // legend would read its own squeeze back as the target).
            const at = hb.length ? c.height - natural - (c.scales.x?.height ?? 0) : c.chartArea.bottom + now();
            const need = (min: number) => hb.length && box?.parentElement?.style.setProperty('--legend-need', `${Math.floor(Math.max(min, c.chartArea.top + MIN_PLOT) + (c.scales.x?.height ?? 0) + natural)}px`);
            legendRows.set(canvasEl, { at, fit });
            for (const [el, e] of legendRows) { if (!el.isConnected) legendRows.delete(el); else if (Math.round(el.getBoundingClientRect().top) === top) e.fit(); }
          }
        }] : []),
        // dashGaps: how many dashed segments Chart.js really drew per line (the ui tests read it), after every draw.
        ...(dashGaps ? [{ id: 'dashCount', afterDraw: (c: ChartJS) => { canvasEl.dataset.dashedSegments = c.data.datasets.map((_, i) => (c.getDatasetMeta(i).dataset as unknown as { segments?: { style?: { borderDash?: unknown } }[] } | undefined)?.segments?.filter((s) => s.style?.borderDash).length ?? 0).join(','); } }] : [])],
      options: {
        indexAxis: rowsBars ? 'y' : undefined,
        responsive: true,
        maintainAspectRatio: false,
        animation: {
          duration: 400,
          // Chart.js 4.6.1 parks a resize that lands mid-animation (_resizeBeforeDraw) for the next frame's draw, but an
          // animation whose last frame already ran ends without one: the canvas kept its old width (Expand then Shrink
          // left the chart overflowing its card, #40). Draw once more to apply it. ponytail: private field; drop on a fixed Chart.js.
          onComplete: ({ chart: c }) => (c as unknown as { _resizeBeforeDraw?: object })._resizeBeforeDraw && c.draw(),
        },
        // A tip opens only on a mark (ui-rules 50): a bar or a slice, never the plot's empty space. A line chart's tip opens
        // for the nearest x anywhere in the plot (every line chart, as Runway at your pace) and shows every series there (index mode).
        // Upright bar charts too, with or without a line over them (trend, dashed average): a bar's whole column opens its tip, bars and lines listed together.
        // Horizontal bars still need the pointer on the bar.
        interaction: { mode: type === 'line' || nearX ? 'index' : 'nearest', intersect: type !== 'line' && !nearX },
        elements: { point: { hitRadius: 8 } },
        onClick: (_e, els) => {
          if (!tipLink) return;
          if (!els.length) (pinned = false), (tipAt = null); // a click on empty plot closes it; on a mark without a link it leaves the tip alone
          else if (tipAt?.link) pinned = !pinned;
        },
        onHover: (e) => { if (e.x != null) (pointerX = e.x), (kbd = reveal = false), delete canvasEl.dataset.kbd; },
        // The arrow everywhere on a chart: the help cursor is for help text and icons (user, 2026-10-26).
        // Leaves room on the right so the value-label plugin's text doesn't
        // get clipped when a bar's own value already reaches the chart edge.
        layout: { padding: { ...(rowsBars && { right: 48 }), top: padTop + (catUp ? 18 : 0) } },
        onResize: () => {
          readTokens(); // the scriptable axis font and afterFit read tok on the update this resize triggers
          if (kind === 'categories' && rows === undefined && type === 'bar' && categoriesRows(labels.length, box?.clientWidth || Infinity) === up) queueMicrotask(render); // crossed the tile-width flip
        },
        plugins: {
          legend: { display: legend || !!trendValues || series.length > 0, position: 'bottom', labels: { color: textColor } },
          // Trend charts: raw values are whole counts/grams, the average gets
          // one decimal — never a 15-digit float in the tooltip.
          tooltip: { enabled: false, external, ...((format || tipFormat) && !trendValues
            ? { callbacks: { ...(titles && { title: (c) => titles[c[0].dataIndex] }), label: (ctx) => {
              const when = series[ctx.datasetIndex - 1]?.names?.[ctx.dataIndex];
              // Rows: x is the value.
              const p = ctx.parsed as number | { x: number; y: number };
              const v = (typeof p === 'number' ? p : rowsBars ? p.x : p.y) ?? 0;
              const line = `${ctx.dataset.label}${when ? ` (${when})` : ''}: ${tipFormat ? tipFormat(v, ctx.dataIndex) : format!(v)}`;
              return line;
            } } }
            : trendValues
            ? {
                callbacks: {
                  label: (ctx) =>
                    `${ctx.dataset.label}: ${(ctx.parsed.y ?? 0).toFixed(ctx.datasetIndex === 0 ? 0 : 1)}${unit}`
                }
              }
            : {}) }
        },
        scales: type === 'bar' && !up
          ? {
              // Rows: the value axis sits under the bars (Categories shows the value at each bar's end instead).
              x: { display: kind !== 'categories', suggestedMax: valueAxisMax, ticks: { color: textColor, ...(format && { callback: (v: string | number) => format(Number(v)) }) }, grid: { color: gridColor } }, // money ticks as usd too
              y: {
                ticks: {
                  color: textColor,
                  font: axisFont,
                  // Cut by measured width to the row-label token, so the space Chart.js reserves for the labels (and the
                  // plot's width) is the same on every chart; the tooltip still names the whole label.
                  callback(_value, index) {
                    return fitLines(labels[index] ?? '', tok.rowW - AXIS_PAD, measureOf(this.chart), 1)[0];
                  }
                },
                grid: { display: false },
                afterFit(scale) {
                  scale.width = tok.rowW;
                }
              }
            }
          : {
              x: {
                stacked: up && stacked,
                // Two label lines are always reserved (afterFit), so every upright chart's plot bottom lines up across a row.
                // Categories wrap to 2 lines by the bar's width, "…" on the second; sequences and timelines keep their one-line
                // labels and skip crowded ones (never rotated).
                ticks: {
                  color: textColor, maxRotation: 0, minRotation: 0, font: axisFont, autoSkip: kind !== 'categories', autoSkipPadding: type === 'line' ? 16 : 8,
                  ...(kind === 'categories' && { callback(this: { chart: ChartJS; width: number }, _v: string | number, i: number) { return fitLines(labels[i] ?? '', this.width / labels.length - 6, measureOf(this.chart)); } })
                },
                grid: type === 'line' ? { color: gridColor } : { display: false },
                afterFit(scale) {
                  scale.height = 2 * tok.lh + AXIS_PAD;
                }
              },
              y: catUp
                ? { display: false, beginAtZero: true, suggestedMax: valueAxisMax }
                : {
                    stacked: up && stacked,
                    beginAtZero: type === 'line' ? !!trendValues && yMin === undefined : yMin === undefined,
                    min: yMin,
                    ticks: { color: textColor, ...(integer && { precision: 0 }), ...(unit && { callback: (v: string | number) => `${v}${unit}` }), ...(tickFormat && { callback: (v: string | number) => tickFormat(Number(v)) }) },
                    grid: { color: gridColor }
                  }
            }
      }
    });
  }

  // Chart.js reads CSS custom properties once, at construction time, so a
  // theme toggle (which only flips a data-theme attribute, not any of this
  // component's props) needs its own listener to pick up the new colors.
  // A new-but-equal prop (a page reload of the same data: any navigation re-runs the load) must not rebuild the chart and
  // replay its animation: the data inputs are compared by value (their JSON). The formats derive from them.
  let lastSig = '';
  $effect(() => {
    void format;
    void tipFormat;
    void tickFormat;
    const sig = JSON.stringify([type, labels, values, datasetLabel, valueAxisMax, trendValues, trendLabel, unit, kind, rows, series, yMin, samples, barTokens, integer, dashGaps, legend, colors, stacked, band, !!tipOf]);
    if (chart && sig === lastSig) return;
    lastSig = sig;
    render();
  });
  $effect(() => {
    const observer = new MutationObserver(render);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    return () => {
      observer.disconnect();
      chart?.destroy();
      chart = undefined;
      legendRows.delete(canvasEl);
      tipAt = null;
    };
  });
</script>

<div class="chart-container" bind:this={box} style="height: {height === 'fill' ? '100%' : `${height}px`}"
  onfocusout={(e) => kbd && !box?.contains(e.relatedTarget as Node | null) && ((pinned = kbd = false), (tipAt = null))}>
  <!-- With a sticky-tip link, the canvas is one tab stop (as the Spend value map): arrows step through the marks, Enter or
       Space shows the tip, Tab moves on to its link (the tip follows the canvas in the DOM), Escape closes. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
  <canvas bind:this={canvasEl} data-dash-gaps={dashGaps || undefined}
    role={keyboard ? 'group' : undefined} tabindex={keyboard ? 0 : undefined}
    aria-label={keyboard ? `${label || 'Chart'}. Arrow keys step through the bars${tipLink ? '; Tab reaches the link' : ''}.` : undefined}
    onfocus={keyboard ? () => !tipAt && canvasEl.matches(':focus-visible') && step(cur ? 0 : 1) : undefined}
    onkeydown={keyboard ? keys : undefined}></canvas>
  <div class="axis-probe" bind:this={probe} aria-hidden="true"></div>
  {#if keyboard}<span class="sr-only" aria-live="polite">{kbd && tipAt ? `${tipText(tipAt.tip)}${tipAt.link ? `. ${tipAt.link.label}` : ''}` : ''}</span>{/if}
  <span class="tip-anchor" bind:this={tipAnchor} style:left="{tipAt?.x ?? 0}px" style:top="{tipAt?.y ?? 0}px" style:height="{tipAt?.h ?? 1}px" style:width="{tipAt?.w ?? 1}px"></span>
  {#if tipAt && tipAnchor}
    <!-- onclose: a tip that another tip dismisses unmounts, so only one .cell-tip is ever in the page (a hidden one
         left mounted broke insights-habits-rating-compare whenever the pointer sat on a chart). -->
    {#key `${tipAt.x},${tipAt.y},${tipAt.tip.title}`}<FloatTip follow={!tipLink} anchor={tipAnchor} beside={tipAt.beside} {reveal} onclose={() => ((tipAt = null), (pinned = false))}>
      {#if tipAt.link}
        <!-- svelte-ignore a11y_no_static_element_interactions (a mouse-only bridge from the mark onto the tip; the link is a real link) -->
        <div class="chart-tip-body" onclick={() => (pinned = true)} onpointerenter={() => ((overTip = true), keep())} onpointerleave={(e) => ((overTip = false), e.pointerType === 'mouse' && !pinned && later())}><TipBody tip={tipAt.tip} /><a class="tip-link" href={tipAt.link.href} onclick={(e) => (e.stopPropagation(), (pinned = false), (tipAt = null))}>{tipAt.link.label}</a></div>
      {:else}<TipBody tip={tipAt.tip} />{/if}
    </FloatTip>{/key}
  {/if}
</div>
<!-- A line chart's tip (no link) closes on a press anywhere off the chart: on a phone Chart.js never sees the tap, so the tip would stay. -->
<svelte:document onpointerdown={(e) => tipAt && !tipLink && !kbd && e.target !== canvasEl && !(e.target as Element).closest('.cell-tip') && (chart?.tooltip?.setActiveElements([], { x: 0, y: 0 }), (tipAt = null))} onclick={(e) => pinned && e.target !== canvasEl && !(e.target as Element).closest('.chart-tip-body') && ((pinned = false), (tipAt = null))} onkeydown={(e) => e.key === 'Escape' && pinned && (box?.contains(document.activeElement) && canvasEl.focus(), (pinned = kbd = false), (tipAt = null))} />

<style>
  /* A sticky tip's body takes the pointer (the popover itself is click-through): the whole tip box is the bridge. */
  .chart-tip-body {
    margin: -0.5rem -0.75rem;
    padding: 0.5rem 0.75rem;
    pointer-events: auto;
    cursor: default;
  }
  canvas:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: 2px;
  }
  .tip-link {
    display: block;
    margin-top: 0.35rem;
    color: var(--color-accent);
  }
  /* Carries the axis label tokens (app.css :root) where their container-relative units resolve; read by readTokens(). */
  .axis-probe {
    position: absolute;
    visibility: hidden;
    pointer-events: none;
    height: 0;
    width: var(--row-label-w);
    font-size: var(--axis-font);
    line-height: var(--axis-lh);
  }
  /* The tooltip's anchor: a 1px-wide strip at the hovered x down the plot (FloatTip places the tip from its rect). */
  .tip-anchor {
    position: absolute;
    width: 1px;
    height: 1px;
    pointer-events: none;
  }
</style>
