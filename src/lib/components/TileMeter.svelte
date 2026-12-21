<!-- The summary tiles' segmented bar with a marker (coffee page Bag and Freshness tiles). Tones are the urgency colors; gray is "not yet". -->
<script lang="ts" module>
  export type MeterSegment = { key: string; tone: 'gray' | 'green' | 'yellow' | 'red'; pct: number };
</script>

<script lang="ts">
  // `disabled`: no data to draw (a bag with no grams-left figure): one grayed-out bar, no marker.
  let { segments, marker, label, disabled = false }: { segments: MeterSegment[]; marker: number; label: string; disabled?: boolean } = $props();
</script>

<div class="meter" class:disabled role="img" aria-label={label}>
  {#if disabled}
    <i data-tone="gray" style:width="100%"></i>
  {:else}
    {#each segments as seg (seg.key)}<i data-state={seg.key} data-tone={seg.tone} style:width="{seg.pct}%"></i>{/each}
    <b class="marker" style:left="{marker}%"></b>
  {/if}
</div>

<style>
  .meter {
    position: relative;
    display: flex;
    height: 8px;
    margin: var(--space-3) 0 var(--space-1);
  }
  /* No gaps: the segments' widths are the bar's percentages, so the marker lines up; a 1px divider inside each edge. */
  i {
    display: block;
    box-sizing: border-box;
    height: 100%;
    background: var(--seg);
  }
  i:not(:last-of-type) {
    border-right: 1px solid var(--color-surface);
  }
  i[data-tone='gray'] { --seg: color-mix(in srgb, var(--color-text-muted) 45%, var(--color-surface)); }
  i[data-tone='green'] { --seg: var(--color-urgency-low); }
  i[data-tone='yellow'] { --seg: var(--color-urgency-mid); }
  i[data-tone='red'] { --seg: var(--color-urgency-high); }
  .disabled i {
    opacity: 0.55;
  }
  .marker {
    position: absolute;
    top: -4px;
    bottom: -4px;
    width: 4px;
    margin-left: -2px;
    border-radius: 2px;
    background: var(--color-text);
    box-shadow: 0 0 0 2px var(--color-surface);
  }
</style>
