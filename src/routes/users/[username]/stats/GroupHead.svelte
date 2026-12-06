<script lang="ts">
  import HeadingAnchor from '#lib/components/HeadingAnchor.svelte';
  import { GROUP_LABEL, type BrewGroup } from '#lib/insightsUrl.ts';

  // The sub-heading over a brew group's figures (Filter, Espresso, Soup), id "<section>-<group>".
  let { group, section }: { group: BrewGroup; section: string } = $props();
</script>

<HeadingAnchor id="{section}-{group}" level={3}>{GROUP_LABEL[group]}</HeadingAnchor>
