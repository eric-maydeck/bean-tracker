<script lang="ts">
  // What an upload did: the account page and the setup wizard's import step share it.
  import { page } from '$app/state';
  import { batchUndone } from '#lib/components/LastBatch.svelte';
  import { importSummary } from '#lib/importSummary.ts';
  import type { ImportChanges } from '#lib/server/beanconqueror.ts';

  let { changes, auto, review }: {
    changes: ImportChanges;
    auto: Parameters<typeof importSummary>[1];
    review: string; // where "N waiting for review" leads
  } = $props();
  // Once its coffees are undone, the created and waiting counts are no longer true: drop both, keep a way to the beans.
  const undone = $derived(!!auto?.batchId && batchUndone(page.data.home, auto.batchId));
  const summary = $derived(importSummary(changes, undone ? { ...auto!, created: 0, waiting: 0 } : auto));
  const link = $derived(undone ? 'Review your beans' : summary.waiting);
</script>

{#if summary.headline}<p class="headline">{summary.headline}</p>{/if}
{#if summary.lines.length || link}
  <ul>
    {#each summary.lines as line (line)}
      <li>{line}</li>
    {/each}
    {#if link}<li><a href={review}>{link}</a></li>{/if}
  </ul>
{/if}

<style>
  .headline { margin: 0; }
  ul { margin: 0; padding-left: 1.2em; }
  .headline + ul { margin-top: var(--space-2); }
</style>
