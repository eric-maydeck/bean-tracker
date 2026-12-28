<script lang="ts">
  // What an upload did: the account page and the setup wizard's import step share it.
  import { importSummary } from '#lib/importSummary.ts';
  import type { ImportChanges } from '#lib/server/beanconqueror.ts';

  let { changes, auto, review }: {
    changes: ImportChanges;
    auto: Parameters<typeof importSummary>[1];
    review: string; // where "N waiting for review" leads
  } = $props();
  const summary = $derived(importSummary(changes, auto));
</script>

{#if summary.headline}<p class="headline">{summary.headline}</p>{/if}
{#if summary.lines.length}
  <ul>
    {#each summary.lines as line (line)}
      <li>{#if line.endsWith(' waiting for review')}<a href={review}>{line}</a>{:else}{line}{/if}</li>
    {/each}
  </ul>
{/if}

<style>
  .headline { margin: 0; }
  ul { margin: 0; padding-left: 1.2em; }
  .headline + ul { margin-top: var(--space-2); }
</style>
