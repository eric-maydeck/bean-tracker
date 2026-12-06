<script lang="ts">
  import { page } from '$app/state';
  import { GROUP_LABEL, type BrewGroup, type InsightsUrlState } from '#lib/insightsUrl.ts';
  import ChartToggle from './ChartToggle.svelte';

  // The page-wide Brew group switch (like Ratings and Brews): every figure that reads `group=` follows it.
  // Shown only when the filtered brews hold two or more groups.
  let { choose, labelled = true }: { choose: (c: InsightsUrlState) => void; labelled?: boolean } = $props();
  const d = $derived(page.data as { groups: BrewGroup[]; group: BrewGroup });
</script>

{#if d.groups.length >= 2}
  <ChartToggle {labelled} label="Brew group" options={d.groups.map((g) => [g, GROUP_LABEL[g]] as const)} value={d.group} pick={(g) => choose({ group: g })} />
{/if}
